const axios = require("axios");
const express = require("express");

// Dirección del backend .NET al que este agente le pide notas y le reporta resultados.
const BACKEND = "http://localhost:5002";
// Dirección de Ollama, donde se ejecuta el modelo de IA local.
const OLLAMA = "http://localhost:11434";
// Tiempo de espera entre ciclos de búsqueda de notas pendientes.
const POLL_INTERVAL_MS = 10000;
// Tiempo máximo para esperar una respuesta del backend.
const BACKEND_REQUEST_TIMEOUT_MS = 15000;
// Retardo base para reintentos exponenciales.
const RETRY_BASE_DELAY_MS = 1000;
// Límite superior del retardo entre reintentos.
const RETRY_MAX_DELAY_MS = 8000;
// Máximo backoff cuando el bucle principal falla repetidamente.
const LOOP_BACKOFF_MAX_MS = 60000;
// Número máximo de reintentos antes de dar por fallida una operación.
const MAX_RETRIES = 3;
// Cantidad de repeticiones consecutivas antes de considerar una nota bloqueada.
const STUCK_THRESHOLD = 3;
// Tiempo durante el cual una nota marcada como bloqueada no se vuelve a procesar.
const STUCK_COOLDOWN_MS = 5 * 60 * 1000;
// Modelo principal de Ollama; puede venir de variables de entorno.
const OLLAMA_MODEL = process.env.SMARTNOTES_OLLAMA_MODEL || "llama3:latest";

// Lee una variable de entorno entera positiva o devuelve un valor alternativo.
function readPositiveIntEnv(varName, fallbackValue) {
    const raw = process.env[varName];
    if (!raw) {
        return fallbackValue;
    }

    const parsed = parseInt(raw, 10);
    if (!Number.isFinite(parsed) || parsed <= 0) {
        warn(`Valor inválido para ${varName}: "${raw}". Usando ${fallbackValue}.`);
        return fallbackValue;
    }

    return parsed;
}

// Timeout para las llamadas a Ollama.
const OLLAMA_REQUEST_TIMEOUT_MS = readPositiveIntEnv("SMARTNOTES_OLLAMA_TIMEOUT_MS", 360000);
// Reintentos permitidos por cada modelo de Ollama.
const OLLAMA_PER_MODEL_RETRIES = readPositiveIntEnv("SMARTNOTES_OLLAMA_PER_MODEL_RETRIES", 2);
// Espera mínima antes de procesar una nota recién creada.
const AGENT_PROCESS_DELAY_MS = readPositiveIntEnv("SMARTNOTES_AGENT_DELAY_MS", 5000);
// Límite de texto para evitar prompts demasiado grandes.
const MAX_TEXT_LENGTH = readPositiveIntEnv("SMARTNOTES_MAX_TEXT_LENGTH", 50000); // 50KB máximo
// Modelos alternativos que se prueban si el principal falla.
const OLLAMA_ALTERNATES = process.env.SMARTNOTES_OLLAMA_ALTERNATES
    ? process.env.SMARTNOTES_OLLAMA_ALTERNATES.split(",").map((s) => s.trim()).filter(Boolean)
    : ["deepseek-r1:7b"];

// Cliente HTTP para el backend con su base URL y timeout.
const backendClient = axios.create({
    baseURL: BACKEND,
    timeout: BACKEND_REQUEST_TIMEOUT_MS
});

// Cliente HTTP para Ollama con su base URL y timeout.
const ollamaClient = axios.create({
    baseURL: OLLAMA,
    timeout: OLLAMA_REQUEST_TIMEOUT_MS
});

// Conjunto de notas ya procesadas localmente para evitar duplicados.
const processedNotes = new Set();
// Mapa de notas marcadas como atascadas temporalmente.
const stuckNotes = new Map();

// Buffer circular de logs para el endpoint /agent/logs
// Cantidad máxima de entradas de log que se conservan en memoria.
const MAX_LOGS = 100;
// Lista en memoria con las últimas entradas de log.
const logsBuffer = [];

// Añade una entrada al buffer de logs en memoria.
function addLogEntry(level, message) {
    const entry = {
        timestamp: timestamp(),
        level,
        message
    };

    logsBuffer.push(entry);
    if (logsBuffer.length > MAX_LOGS) {
        logsBuffer.shift();
    }
}

// Sistema de cola para evitar llamadas paralelas a Ollama
// Bandera que indica si ya hay una llamada a Ollama en curso.
let ollamaProcessing = false;
// Cola de IDs de notas que esperan turno para procesarse.
const noteQueue = [];

// Agrega una nota a la cola si todavía no está en ella.
function enqueueNote(noteId) {
    if (!noteQueue.includes(noteId)) {
        noteQueue.push(noteId);
        log(`Nota ${noteId} agregada a la cola. Tamaño actual: ${noteQueue.length}`);
    }
}

// Extrae la siguiente nota pendiente de la cola.
function dequeueNote() {
    return noteQueue.shift();
}

// Última nota detectada durante el seguimiento de repetición.
let lastSeenNoteId = null;
// Veces consecutivas que se ha visto la misma nota.
let lastSeenNoteCount = 0;
// Indica si el bucle principal está ejecutándose en este momento.
let loopRunning = false;
// Número de fallos consecutivos del bucle para calcular backoff.
let failureStreak = 0;
// Temporizador del próximo ciclo programado.
let nextTimer = null;

// Devuelve la hora actual en formato ISO.
function timestamp() {
    return new Date().toISOString();
}

// Escribe un mensaje informativo en consola y en el buffer de logs.
function log(...args) {
    const message = args.join(' ');
    console.log(`[${timestamp()}]`, message);
    addLogEntry('INFO', message);
}

// Escribe un mensaje de advertencia en consola y en el buffer de logs.
function warn(...args) {
    const message = args.join(' ');
    console.warn(`[${timestamp()}]`, message);
    addLogEntry('WARN', message);
}

// Escribe un mensaje de error en consola y en el buffer de logs.
function errorLog(...args) {
    const message = args.join(' ');
    console.error(`[${timestamp()}]`, message);
    addLogEntry('ERROR', message);
}

// Suspende la ejecución durante la cantidad de milisegundos indicada.
function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

// Normaliza un ID de nota a cadena para usarlo de forma consistente como clave.
function normalizeNoteId(id) {
    return String(id ?? "");
}

// Convierte un error en un mensaje legible para logs y respuestas.
function describeError(err) {
    if (axios.isAxiosError(err)) {
        const status = err.response?.status;
        const responseData = err.response?.data;
        const prefix = status ? `HTTP ${status}` : "Network error";

        if (typeof responseData === "string") {
            return `${prefix}: ${responseData}`;
        }

        if (responseData && typeof responseData === "object") {
            try {
                return `${prefix}: ${JSON.stringify(responseData)}`;
            } catch {
                return `${prefix}: [unserializable response]`;
            }
        }

        return `${prefix}: ${err.message}`;
    }

    return err instanceof Error ? err.message : String(err);
}

// Indica si el error merece reintento automático.
function shouldRetryError(err) {
    if (!axios.isAxiosError(err)) {
        return true;
    }

    if (!err.response) {
        return true;
    }

    const status = err.response.status;
    return status >= 500 || status === 408 || status === 429;
}

// Calcula el retardo de espera para el intento actual.
function getRetryDelayMs(attempt) {
    return Math.min(RETRY_BASE_DELAY_MS * Math.pow(2, attempt - 1), RETRY_MAX_DELAY_MS);
}

// Ejecuta una operación con reintentos y backoff exponencial.
async function retryWithBackoff(operationName, operation, maxRetries = MAX_RETRIES) {
    let lastError = null;

    for (let attempt = 1; attempt <= maxRetries; attempt += 1) {
        try {
            if (attempt > 1) {
                warn(`${operationName}: intento ${attempt}/${maxRetries}`);
            }

            return await operation(attempt);
        } catch (err) {
            lastError = err;

            if (!shouldRetryError(err) || attempt === maxRetries) {
                throw err;
            }

            const delayMs = getRetryDelayMs(attempt);
            warn(`${operationName} falló: ${describeError(err)}. Reintentando en ${delayMs} ms.`);
            await sleep(delayMs);
        }
    }

    throw lastError;
}

// Intenta convertir un bloque de texto en un objeto JSON completo.
function extractJsonObject(text) {
    if (typeof text !== "string") {
        return null;
    }

    const startIndex = text.indexOf("{");
    const endIndex = text.lastIndexOf("}");

    if (startIndex === -1 || endIndex === -1 || endIndex <= startIndex) {
        return null;
    }

    const candidate = text.slice(startIndex, endIndex + 1);

    try {
        return JSON.parse(candidate);
    } catch {
        return null;
    }
}

// Extrae campos JSON parciales cuando la respuesta no es JSON válido completo.
function extractJsonFields(text) {
    if (typeof text !== "string") {
        return null;
    }

    const result = {};

    // Extraer summary con regex
    const summaryMatch = text.match(/"?summary"?\s*:\s*"([^"]*(?:\\.[^"]*)*)"/i);
    if (summaryMatch) {
        result.summary = summaryMatch[1]
            .replace(/\\"/g, '"')
            .replace(/\\n/g, ' ')
            .replace(/\\t/g, ' ')
            .trim();
    }

    // Extraer category con regex
    const categoryMatch = text.match(/"?category"?\s*:\s*"([^"]*(?:\\.[^"]*)*)"/i);
    if (categoryMatch) {
        result.category = categoryMatch[1]
            .replace(/\\"/g, '"')
            .trim();
    }

    // Extraer tags con regex
    const tagsMatch = text.match(/"?tags"?\s*:\s*\[(.*?)\]/i);
    if (tagsMatch) {
        const tagsStr = tagsMatch[1];
        const tagsArray = tagsStr.match(/"([^"]*)"/g) || [];
        result.tags = tagsArray.map(tag => tag.replace(/"/g, '').trim());
    }

    return Object.keys(result).length > 0 ? result : null;
}

// Normaliza una lista de etiquetas para que sea única, limpia y acotada.
function normalizeTags(tags) {
    if (Array.isArray(tags)) {
        return [...new Set(tags.map((tag) => String(tag).trim()).filter(Boolean))].slice(0, 10);
    }

    if (typeof tags === "string") {
        return [...new Set(tags.split(",").map((tag) => tag.trim()).filter(Boolean))].slice(0, 10);
    }

    return ["auto"];
}

// Convierte la respuesta de IA en un formato estable para el backend.
function parseAIResponse(text) {
    const fallback = {
        summary: "No summary generated",
        category: "uncategorized",
        tags: ["auto"]
    };

    if (typeof text !== "string" || !text.trim()) {
        return fallback;
    }

    // Intentar extraer JSON válido
    let parsed = extractJsonObject(text);

    // Si falla, intentar extraer con regex
    if (!parsed) {
        parsed = extractJsonFields(text);
    }

    if (parsed && typeof parsed === "object") {
        return {
            summary: cleanSummary(parsed.summary ?? fallback.summary),
            category: typeof parsed.category === "string" && parsed.category.trim()
                ? parsed.category.trim().slice(0, 100)
                : fallback.category,
            tags: normalizeTags(parsed.tags)
        };
    }

    const cleanedText = text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
    if (!cleanedText) {
        return fallback;
    }

    return {
        summary: cleanSummary(cleanedText),
        category: "general",
        tags: ["auto"]
    };
}

// Limpia el resumen para quitar ruido, caracteres extra y restos de JSON.
function cleanSummary(text) {
    if (typeof text !== "string") {
        return "No summary generated";
    }

    let cleaned = text
        // Remover caracteres de control y escape
        .replace(/\\"/g, '"')
        .replace(/\\n/g, ' ')
        .replace(/\\t/g, ' ')
        .replace(/\\r/g, '')
        // Remover comillas al inicio y fin
        .replace(/^["'`]+|["'`]+$/g, '')
        // Remover llaves
        .replace(/[{}]/g, '')
        // Remover corchetes
        .replace(/[\[\]]/g, '')
        // Limpiar espacios múltiples
        .replace(/\s+/g, ' ')
        .trim();

    // Si el resultado aún empieza/termina con comillas, removerlas
    if ((cleaned.startsWith('"') && cleaned.endsWith('"')) ||
        (cleaned.startsWith("'") && cleaned.endsWith("'"))) {
        cleaned = cleaned.slice(1, -1).trim();
    }

    // Remover palabras clave que pueden quedar del JSON
    cleaned = cleaned
        .replace(/^(summary|category|tags|note)[\s:]*["']?/i, '')
        .replace(/["']?[\s]*(summary|category|tags|note)[\s:]*["']?/gi, ' ')
        .trim();

    // Remover caracteres especiales al inicio/fin (: , ; etc)
    cleaned = cleaned
        .replace(/^[\s:,;.!\-_"'`\[\]{}|\\/@#$%^&*()+=~?<>]+/, '')
        .replace(/[\s:,;.!\-_"'`\[\]{}|\\/@#$%^&*()+=~?<>]+$/, '')
        .trim();

    return cleaned || "No summary generated";
}

// Verifica que un objeto tenga la forma mínima esperada para una nota válida.
function isValidNote(note) {
    return note
        && typeof note === "object"
        && (typeof note.id === "string" || typeof note.id === "number")
        && (typeof note.text === "string" || typeof note.content === "string" || typeof note.body === "string");
}

// Obtiene el texto principal de una nota desde el campo que esté disponible.
function getNoteText(note) {
    if (!note || typeof note !== "object") {
        return "";
    }

    return note.text ?? note.content ?? note.body ?? "";
}

// Comprueba si una nota está temporalmente bloqueada por repetición.
function noteIsStuck(noteId) {
    const key = normalizeNoteId(noteId);
    const stuckUntil = stuckNotes.get(key);

    if (!stuckUntil) {
        return false;
    }

    if (stuckUntil <= Date.now()) {
        stuckNotes.delete(key);
        return false;
    }

    return true;
}

// Actualiza el conteo de repeticiones consecutivas de la misma nota.
function recordNoteEncounter(noteId) {
    const key = normalizeNoteId(noteId);

    if (key === lastSeenNoteId) {
        lastSeenNoteCount += 1;
    } else {
        lastSeenNoteId = key;
        lastSeenNoteCount = 1;
    }

    if (processedNotes.has(key)) {
        return { repeated: true, stuck: false, count: lastSeenNoteCount };
    }

    if (lastSeenNoteCount >= STUCK_THRESHOLD) {
        const repeatedCount = lastSeenNoteCount;
        stuckNotes.set(key, Date.now() + STUCK_COOLDOWN_MS);
        lastSeenNoteId = null;
        lastSeenNoteCount = 0;
        return { repeated: true, stuck: true, count: repeatedCount };
    }

    return { repeated: lastSeenNoteCount > 1, stuck: false, count: lastSeenNoteCount };
}

// Reinicia el seguimiento de repetición para una nota concreta.
function resetEncounter(noteId) {
    const key = normalizeNoteId(noteId);

    if (lastSeenNoteId === key) {
        lastSeenNoteId = null;
        lastSeenNoteCount = 0;
    }
}

// Construye el prompt que se envía a Ollama para clasificar la nota.
function buildPrompt(text) {
    let processedText = String(text ?? "");

    // Validar y truncar texto si es demasiado grande
    if (processedText.length > MAX_TEXT_LENGTH) {
        warn(`Texto truncado: ${processedText.length} bytes reducido a ${MAX_TEXT_LENGTH} bytes`);
        processedText = processedText.slice(0, MAX_TEXT_LENGTH);
    }

    const language = detectLanguage(processedText);
    const languageInstruction = {
        es: "Responde en español.",
        en: "Respond in English.",
        uk: "Відповідай українською."
    }[language];

    return [
        "Responde solo con JSON válido y sin explicación extra.",
        languageInstruction,
        '{"summary":"...","category":"...","tags":["..."]}',
        "summary debe tener como máximo 200 caracteres.",
        "category debe ser una etiqueta corta.",
        "tags debe ser un array de 1 a 5 etiquetas.",
        "",
        `Nota:\n${processedText}`
    ].join("\n");
}

// Detecta el idioma dominante del texto para elegir la instrucción correcta.
function detectLanguage(text) {
    const value = String(text ?? "");

    if (/[áéíóúñ¿¡]/i.test(value) || /\b(el|la|los|las|de|que|y|para|con|una|un|es|en)\b/i.test(value)) {
        return "es";
    }

    if (/[іїєґ]/i.test(value) || /\b(і|та|це|що|для|як|але|не|у)\b/i.test(value)) {
        return "uk";
    }

    return "en";
}

// Pide al backend la siguiente nota pendiente disponible.
async function getPendingNote() {
    return retryWithBackoff("GET /notes/pending", async () => {
        const res = await backendClient.get("/notes/pending");

        if (res.status === 204) {
            return null;
        }

        if (!isValidNote(res.data)) {
            throw new Error("Respuesta inválida del backend en /notes/pending");
        }

        const createdRaw = res.data?.createdAt ?? res.data?.created_at ?? res.data?.created ?? null;
        const createdMs = createdRaw ? Date.parse(String(createdRaw)) : null;

        return {
            id: normalizeNoteId(res.data.id),
            text: getNoteText(res.data),
            createdAt: Number.isFinite(createdMs) ? createdMs : null
        };
    });
}

// Ejecuta el flujo de clasificación con Ollama probando varios modelos si hace falta.
async function processWithOllama(text) {
    ollamaProcessing = true;
    log("Iniciando procesamiento con Ollama...");

    try {
        const models = [...new Set([OLLAMA_MODEL, ...OLLAMA_ALTERNATES])];

        for (const model of models) {
            for (let attempt = 1; attempt <= OLLAMA_PER_MODEL_RETRIES; attempt += 1) {
                try {
                    log(`Intentando modelo Ollama: ${model} (intento ${attempt}/${OLLAMA_PER_MODEL_RETRIES})`);

                    const res = await ollamaClient.post("/api/chat", {
                        model,
                        format: "json",
                        keep_alive: "10m",
                        options: {
                            num_predict: 512,
                            temperature: 0,
                            top_p: 0.9,
                            repeat_penalty: 1.1
                        },
                        stream: false,
                        messages: [
                            { role: "user", content: buildPrompt(text) }
                        ]
                    });

                    const content = res.data?.message?.content;
                    if (typeof content === "string" && content.trim()) {
                        log(`Ollama (${model}) devolvió contenido válido.`);
                        return {
                            content: content.trim(),
                            model,
                            attempt
                        };
                    }

                    warn(`Ollama (${model}) devolvió una respuesta vacía o inválida (intento ${attempt}).`);

                    // if not last attempt for this model, small delay then retry
                    if (attempt < OLLAMA_PER_MODEL_RETRIES) {
                        await sleep(getRetryDelayMs(attempt));
                        continue;
                    }

                    // otherwise try next model
                    break;
                } catch (err) {
                    const desc = describeError(err);
                    warn(`Error llamando Ollama (${model}): ${desc}`);

                    if (attempt < OLLAMA_PER_MODEL_RETRIES && shouldRetryError(err)) {
                        const delay = getRetryDelayMs(attempt);
                        warn(`Reintentando modelo ${model} en ${delay} ms...`);
                        await sleep(delay);
                        continue;
                    }

                    // if this error is not retryable or we've exhausted attempts for this model, move to next model
                    break;
                }
            }
        }

        warn(`Ollama no devolvió contenido válido con ninguno de los modelos probados (${models.join(",")}). Se usará fallback local.`);
        return {
            content: null,
            model: null,
            attempt: 0
        };
    } finally {
        ollamaProcessing = false;
        log("Procesamiento con Ollama completado. Liberando semáforo.");
    }
}

// Envía al backend el resultado procesado de una nota.
async function sendProcessedNote(id, summary, category, tags) {
    try {
        await retryWithBackoff(`POST /notes/${id}/process`, async () => {
            await backendClient.post(`/notes/${id}/process`, {
                summary,
                category,
                tags
            });
        });

        return { ok: true, alreadyProcessed: false };
    } catch (err) {
        if (axios.isAxiosError(err) && err.response?.status === 409) {
            warn(`El backend indicó que la nota ${id} ya estaba procesada.`);
            return { ok: true, alreadyProcessed: true };
        }

        throw err;
    }
}

// Ejecuta un ciclo completo: buscar nota, clasificarla y reportarla.
async function processCycle() {
    log("Buscando nota pendiente...");

    // Si Ollama está ocupado, encolar nota y esperar
    if (ollamaProcessing) {
        log("Ollama está ocupado procesando. Esperando turno...");
        const note = await getPendingNote();
        if (note) {
            const noteId = normalizeNoteId(note.id);
            enqueueNote(noteId);
        }
        return;
    }

    const note = await getPendingNote();
    if (!note) {
        log("No hay notas pendientes.");
        return;
    }

    const noteId = normalizeNoteId(note.id);
    // If the note was created very recently, skip processing for a short grace period
    if (note.createdAt && (Date.now() - note.createdAt) < AGENT_PROCESS_DELAY_MS) {
        const ageMs = Date.now() - note.createdAt;
        log(`La nota ${noteId} es nueva (edad ${ageMs} ms). Se omite durante la ventana de gracia de ${AGENT_PROCESS_DELAY_MS} ms.`);
        return;
    }

    if (processedNotes.has(noteId)) {
        warn(`La nota ${noteId} ya fue procesada localmente. Se omite.`);
        return;
    }

    if (noteIsStuck(noteId)) {
        lastSeenNoteId = null;
        lastSeenNoteCount = 0;
        warn(`La nota ${noteId} está en cooldown por repetición. Se omite temporalmente.`);
        return;
    }

    const encounter = recordNoteEncounter(noteId);
    if (encounter.stuck) {
        warn(`La nota ${noteId} apareció ${encounter.count} veces seguidas. Se marca como stuck y se salta.`);
        return;
    }

    log("Procesando nota:", noteId, encounter.repeated ? "(repetida)" : "");

    const ollamaResult = await processWithOllama(getNoteText(note));
    if (ollamaResult.model) {
        log(`Modelo usado para la nota ${noteId}: ${ollamaResult.model} (intento ${ollamaResult.attempt}/${OLLAMA_PER_MODEL_RETRIES})`);
    }

    const { summary, category, tags } = parseAIResponse(ollamaResult.content);

    const result = await sendProcessedNote(noteId, summary, category, tags);

    processedNotes.add(noteId);
    resetEncounter(noteId);

    if (result.alreadyProcessed) {
        warn(`La nota ${noteId} ya estaba marcada como procesada en el backend.`);
    } else {
        log("Nota procesada:", noteId);
    }
}

// Programa la siguiente ejecución del bucle principal.
function scheduleNextRun(delayMs) {
    if (nextTimer) {
        clearTimeout(nextTimer);
    }

    nextTimer = setTimeout(() => {
        void runLoop();
    }, delayMs);
}

// Bucle principal del agente con protección contra reentradas y backoff.
async function runLoop() {
    if (loopRunning) {
        warn("Se intentó iniciar otra iteración mientras la anterior seguía activa. Se ignora.");
        scheduleNextRun(POLL_INTERVAL_MS);
        return;
    }

    loopRunning = true;

    try {
        await processCycle();
        failureStreak = 0;
        scheduleNextRun(POLL_INTERVAL_MS);
    } catch (err) {
        failureStreak += 1;
        errorLog("Error en el ciclo del agente:", describeError(err));

        const backoffMs = Math.min(POLL_INTERVAL_MS * Math.pow(2, failureStreak - 1), LOOP_BACKOFF_MAX_MS);
        warn(`Aplicando backoff de ${backoffMs} ms antes del siguiente intento.`);
        scheduleNextRun(backoffMs);
    } finally {
        loopRunning = false;
    }
}

log("SmartNotes Agent iniciado. Ejecutando cada 10 segundos con backoff y protección contra loops...");

// ==========================================
// HTTP Server - Endpoint /agent/chat
// ==========================================

// Instancia Express que expone los endpoints del agente.
const app = express();
// Puerto donde escucha el servidor HTTP del agente.
const AGENT_PORT = 5003;

// Activa el parser JSON para las peticiones entrantes.
app.use(express.json());

// Endpoint de chat que reenvía la pregunta al modelo local.
app.post("/agent/chat", async (req, res) => {
    try {
        const { message } = req.body;

        // ======================================================
        // 🧠 PARSER DE COMANDOS DEL CHAT
        // ======================================================
        // ======================================================
        // 🤖 DETECCIÓN AUTOMÁTICA DE INTENCIÓN (antes del parser de comandos)
        // ======================================================

        // Solo si NO empieza por "/"
        if (!message.startsWith("/")) {

            try {
                log("Detectando intención del mensaje...");

                // Mini prompt para detectar intención
                const intentPrompt = `
                    Analiza el siguiente mensaje y responde SOLO con una palabra:
                    "create", "todo", "summary", "search" o "chat".
                    No añadas explicaciones.
                    Mensaje:
                    ${message}
                `;

                // Llamada rápida a Ollama
                const intentRes = await axios.post(
                    `${OLLAMA}/api/generate`,
                    {
                        model: OLLAMA_MODEL,
                        prompt: intentPrompt,
                        stream: false
                    },
                    { timeout: OLLAMA_REQUEST_TIMEOUT_MS }
                );

                let intent = intentRes.data?.response?.trim().toLowerCase();
                log(`Intención detectada: ${intent}`);

                // Normalizar
                const validIntents = ["create", "todo", "summary", "search", "chat"];
                if (!validIntents.includes(intent)) {
                    intent = "chat";
                }

                // ======================================================
                // 🔄 Redirigir según intención
                // ======================================================

                // 📝 Crear nota automáticamente
                if (intent === "create") {
                    req.body.message = `/create ${message}`;
                    log("Redirigiendo a comando /create");
                }

                // ✔ Crear tarea automáticamente
                if (intent === "todo") {
                    req.body.message = `/todo ${message}`;
                    log("Redirigiendo a comando /todo");
                }

                // 🧠 Resumir automáticamente
                if (intent === "summary") {
                    req.body.message = `/summary ${message}`;
                    log("Redirigiendo a comando /summary");
                }

                // 🔍 Buscar automáticamente
                if (intent === "search") {
                    req.body.message = `/search ${message}`;
                    log("Redirigiendo a comando /search");
                }

                // Si es chat → seguimos normal
                // No hacemos return, dejamos que el flujo continúe

            } catch (err) {
                const desc = describeError(err);
                errorLog(`Error detectando intención: ${desc}`);
                // Si falla, seguimos como chat normal
            }
        }

        // 1. Comprobar si el mensaje empieza por "/"
        if (message.startsWith("/")) {



            // 2. Separar comando y argumentos
            const parts = message.trim().split(" ");
            const command = parts[0].toLowerCase();   // ejemplo: "/create"
            const args = parts.slice(1).join(" ").trim(); // el resto del texto

            log(`Comando detectado: ${command} | Args: ${args}`);

            // ======================================================
            // 📌 /help — Mostrar lista de comandos
            // ======================================================
            if (command === "/help") {
                return res.status(200).json({
                    reply:
                        "📘 *Comandos disponibles*\n" +
                        "• `/create <texto>` → Crear una nota\n" +
                        "• `/todo <texto>` → Crear una tarea\n" +
                        "• `/help` → Mostrar esta ayuda"
                });
            }

            // ======================================================
            // 📌 /create — Crear una nota normal
            // ======================================================
            if (command === "/create") {

                if (!args) {
                    return res.status(400).json({
                        reply: "❗ Debes escribir algo después de /create"
                    });
                }

                try {
                    // Llamar al backend para crear la nota
                    const createRes = await backendClient.post("/notes", {
                        title: "Nota creada desde chat",
                        text: args
                    });

                    return res.status(200).json({
                        reply: `✅ Nota creada correctamente (ID: ${createRes.data.id})`
                    });

                } catch (err) {
                    const desc = describeError(err);
                    errorLog(`Error creando nota desde /create: ${desc}`);

                    return res.status(500).json({
                        reply: "❌ No pude crear la nota en el backend."
                    });
                }
            }

            // ======================================================
            // 📌 /todo — Crear una nota tipo tarea
            // ======================================================
            if (command === "/todo") {

                if (!args) {
                    return res.status(400).json({
                        reply: "❗ Debes escribir algo después de /todo"
                    });
                }

                try {
                    const createRes = await backendClient.post("/notes", {
                        title: "Tarea",
                        text: args,
                        tags: ["todo"]
                    });

                    return res.status(200).json({
                        reply: `📝 Tarea añadida (ID: ${createRes.data.id})`
                    });

                } catch (err) {
                    const desc = describeError(err);
                    errorLog(`Error creando tarea desde /todo: ${desc}`);

                    return res.status(500).json({
                        reply: "❌ No pude crear la tarea en el backend."
                    });
                }
            }
            // ======================================================
            // 📌 /summary — Resumir texto y crear nota
            // ======================================================
            if (command === "/summary") {

                if (!args) {
                    return res.status(400).json({
                        reply: "❗ Debes escribir un texto después de /summary"
                    });
                }

                try {
                    log("Procesando /summary con Ollama...");

                    // Prompt especial para resumir
                    const summaryPrompt = `
                                Resume el siguiente texto en máximo 4 líneas.
                                No añadas explicaciones adicionales.
                                Texto:
                                ${args}
                            `;

                    // Llamada a Ollama
                    const ollamaResponse = await axios.post(
                        `${OLLAMA}/api/generate`,
                        {
                            model: OLLAMA_MODEL,
                            prompt: summaryPrompt,
                            stream: false
                        },
                        { timeout: OLLAMA_REQUEST_TIMEOUT_MS }
                    );

                    const summary = ollamaResponse.data?.response?.trim();

                    if (!summary) {
                        return res.status(500).json({
                            reply: "❌ No pude generar el resumen con la IA."
                        });
                    }

                    // Crear nota con el resumen
                    const createRes = await backendClient.post("/notes", {
                        text: summary,
                        tags: ["summary"]
                    });

                    return res.status(200).json({
                        reply: `🧠 Resumen creado y guardado como nota (ID: ${createRes.data.id}).`
                    });

                } catch (err) {
                    const desc = describeError(err);
                    errorLog(`Error en /summary: ${desc}`);

                    return res.status(500).json({
                        reply: "❌ Ocurrió un error al generar el resumen."
                    });
                }
            }


            // ======================================================
            // 📌 Comando desconocido
            // ======================================================
            return res.status(400).json({
                reply: "❓ Comando no reconocido. Usa `/help` para ver la lista."
            });
        }

        // Validar que el mensaje no esté vacío
        if (!message || typeof message !== "string" || !message.trim()) {
            log("Chat request recibido con mensaje vacío.");
            return res.status(400).json({ error: "Message cannot be empty" });
        }

        log(`Chat request recibido: ${message}`);
        log(`🔵 Semáforo ANTES: ollamaProcessing = ${ollamaProcessing}`);
        ollamaProcessing = true;
        log(`🔵 Semáforo DESPUÉS: ollamaProcessing = ${ollamaProcessing}`);

        // Llamar a Ollama con la API de generate (más simple para chat)
        const ollamaPayload = {
            model: OLLAMA_MODEL,
            prompt: message,
            stream: false
        };

        log(`Llamando a Ollama (${OLLAMA}/api/generate) con modelo ${OLLAMA_MODEL}...`);

        const ollamaResponse = await axios.post(
            `${OLLAMA}/api/generate`,
            ollamaPayload,
            { timeout: OLLAMA_REQUEST_TIMEOUT_MS }
        );

        const reply = ollamaResponse.data?.response;

        if (!reply || typeof reply !== "string") {
            log("Ollama devolvió una respuesta inválida o vacía.");
            return res.status(500).json({ error: "No response from Ollama" });
        }

        log(`Ollama respondió: ${reply.substring(0, 100)}...`);
        log(`📤 Enviando respuesta al cliente...`);
        return res.status(200).json({ reply: reply.trim() });

    } catch (err) {
        const desc = describeError(err);
        errorLog(`Error en endpoint /agent/chat: ${desc}`);
        return res.status(503).json({ error: "AI service unavailable" });
    } finally {
        log(`🟢 Liberando semáforo...`);
        ollamaProcessing = false;
        log(`🟢 Semáforo LIBERADO: ollamaProcessing = ${ollamaProcessing}`);
    }
});

// Endpoint que devuelve los últimos logs en memoria.
app.get("/agent/logs", (req, res) => {
    try {
        const limit = parseInt(req.query.limit) || 50;
        const filteredLogs = logsBuffer.slice(-limit);
        return res.status(200).json({ logs: filteredLogs });
    } catch (err) {
        const desc = describeError(err);
        errorLog(`Error en endpoint /agent/logs: ${desc}`);
        return res.status(500).json({ error: "Failed to retrieve logs" });
    }
});

// Inicia el servidor HTTP del agente.
app.listen(AGENT_PORT, () => {
    log(`SmartNotes Agent HTTP server escuchando en puerto ${AGENT_PORT}`);
});

void runLoop();
