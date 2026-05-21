import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { NoteItem, NotesService } from '../services/note.service';

@Component({
  selector: 'app-processed-notes-page',
  template: `
    <section class="panel rock" aria-labelledby="processed-title">
      <div class="header-row">
        <div>
          <h2 id="processed-title">Notas procesadas</h2>
          <p class="subtitle">Resúmenes y elementos completados</p>
        </div>
        <div class="controls">
          <button type="button" (click)="refresh()" [disabled]="loading()" class="btn-primary">Actualizar</button>
        </div>
      </div>

      @if (loading()) {
        <p class="muted">Cargando notas procesadas...</p>
      }

      @if (errorMessage()) {
        <p class="error" role="alert">{{ errorMessage() }}</p>
      }

      @if (!loading() && !errorMessage() && notes().length === 0) {
        <p class="muted">Aun no hay notas procesadas.</p>
      }

      @if (notes().length > 0) {
        <ul class="grid" aria-label="Lista de notas procesadas">
          @for (note of notes(); track note.id ?? $index) {
            <li class="card-rock">
              <div class="card-top">
                <div class="left">
                  <h3 class="note-title">{{ getDisplayTitle(note) }}</h3>
                </div>
                <div class="right">
                  <span class="status-chip">{{ note.status ?? 'processed' }}</span>
                </div>
              </div>

              <!-- Categoría -->
              @if (getCategory(note)) {
                <div class="info-section">
                  <span class="info-label">📌 Categoría</span>
                  <div class="info-content category-badge">{{ getCategory(note) }}</div>
                </div>
              }

              <!-- Resumen -->
              <div class="info-section summary-section">
                <span class="info-label">✓ Resumen</span>
                <p class="note-body">{{ getSummary(note) }}</p>
              </div>

              <!-- Tags -->
              @if (getTags(note).length > 0) {
                <div class="info-section">
                  <span class="info-label">🏷️ Etiquetas</span>
                  <div class="tags">
                    @for (tag of getTags(note); track $index) {
                      <span class="tag">{{ tag }}</span>
                    }
                  </div>
                </div>
              }

              <div class="meta-row">
                <small>{{ getCreatedAt(note) }}</small>
                <div class="note-icon" title="Nota procesada correctamente">
                  <span aria-hidden="true">⚡</span>
                </div>
              </div>
            </li>
          }
        </ul>
      }
    </section>
  `,
  styles: `
    .panel {
      display: grid;
      gap: 0.9rem;
      padding: 18px;
    }

    /* Rock theme */
    .rock {
      background: linear-gradient(180deg, #050505 0%, #0d0f12 100%);
      color: #e6eef8;
      min-height: 100vh;
    }

    .subtitle { color: #9aa6ae; margin-top:6px }

    .header-row {
      display: flex;
      gap: 0.75rem;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      padding: 8px 0 4px 0;
    }

    h2,
    h3,
    p {
      margin: 0;
    }

    .muted {
      color: #5c6f74;
    }

    .error {
      margin: 0;
      color: #b42318;
    }

    .btn-primary {
      background: linear-gradient(90deg,#0ea5e9 0%,#7c3aed 100%);
      border: none;
      color: #fff;
      padding: 10px 14px;
      border-radius: 8px;
      font-weight:700;
      box-shadow: 0 6px 18px rgba(124,58,237,0.18);
      cursor: pointer;
    }

    .btn-primary:disabled { opacity: 0.6; cursor:not-allowed }

    .grid {
      list-style: none;
      margin: 0;
      padding: 0;
      display: grid;
      gap: 1.25rem;
      grid-template-columns: repeat(auto-fit, minmax(360px, 1fr));
    }

    .card-rock {
      position: relative;
      border-radius: 18px;
      padding: 20px;
      display: grid;
      gap: 12px;
      min-height: auto;
      background:
        linear-gradient(180deg, rgba(255,255,255,0.04), rgba(0,0,0,0.14)),
        linear-gradient(135deg, rgba(244,63,94,0.08), transparent 45%, rgba(14,165,233,0.08));
      border: 1px solid rgba(255,255,255,0.06);
      box-shadow: 0 10px 34px rgba(2,6,23,0.65);
      transition: transform .18s ease, box-shadow .18s ease, border-color .18s ease;
      overflow: visible;
    }

    .card-rock::before {
      content: '';
      position: absolute;
      inset: 0 auto 0 0;
      width: 4px;
      background: linear-gradient(180deg, #f43f5e 0%, #0ea5e9 100%);
    }

    .card-rock:hover {
      transform: translateY(-6px);
      box-shadow: 0 20px 48px rgba(0,0,0,0.72);
      border-color: rgba(255,255,255,0.1);
    }

    .card-top {
      display:flex;
      justify-content:space-between;
      align-items:flex-start;
      gap: 12px;
    }

    .left {
      flex: 1;
      min-width: 0;
    }

    .note-title {
      font-size: 1.08rem;
      line-height: 1.25;
      margin:0;
      color:#fff;
      text-shadow: 0 2px 8px rgba(124,58,237,0.22)
    }

    .note-body {
      color: #cbd5e1;
      margin:0;
      line-height: 1.55;
      min-height: auto;
      word-wrap: break-word;
      overflow-wrap: break-word;
      white-space: pre-wrap;
    }

    .status-chip {
      background: linear-gradient(90deg,#db2777 0%,#1e3a8a 100%);
      color:#fff;
      padding:8px 12px;
      border-radius:999px;
      font-weight:700;
      white-space: nowrap;
    }

    .meta-row {
      display:flex;
      justify-content:space-between;
      align-items:flex-end;
      gap:12px;
      margin-top: 4px;
    }

    .tags {
      display:flex;
      flex-wrap:wrap;
      gap: 8px;
    }

    .tag {
      background: rgba(255,255,255,0.04);
      color:#93c5fd;
      padding:6px 10px;
      border-radius:999px;
      font-size:12px;
      border: 1px solid rgba(255,255,255,0.06);
    }

    .info-section {
      display: flex;
      flex-direction: column;
      gap: 8px;
      padding-bottom: 2px;
    }

    .info-label {
      font-size: 0.85rem;
      font-weight: 600;
      color: #cbd5e1;
      text-transform: uppercase;
      letter-spacing: 0.5px;
    }

    .info-content {
      color: #e6eef8;
      font-size: 0.95rem;
    }

    .category-badge {
      background: linear-gradient(135deg, rgba(124, 58, 237, 0.2), rgba(14, 165, 233, 0.15));
      border: 1px solid rgba(124, 58, 237, 0.3);
      padding: 10px 14px;
      border-radius: 8px;
      font-weight: 500;
      display: inline-block;
      width: fit-content;
    }

    .summary-section {
      padding: 12px 0;
      border-top: 1px solid rgba(255,255,255,0.05);
      border-bottom: 1px solid rgba(255,255,255,0.05);
    }

    .summary-section .note-body {
      color: #cbd5e1;
      font-size: 0.95rem;
      line-height: 1.6;
      margin-top: 6px;
    }

    small {
      color: #5c6f74;
      font-size: 0.8rem;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ProcessedNotesPage {
  private readonly notesService = inject(NotesService);

  protected readonly notes = signal<NoteItem[]>([]);
  protected readonly loading = signal(true);
  protected readonly errorMessage = signal<string | null>(null);

  constructor() {
    this.refresh();
  }

  protected getDisplayTitle(note: NoteItem): string {
    // Priority: user-provided title > processed category/summary > text extract > fallback
    if (note['title']) {
      return String(note['title']).trim();
    }

    // Try to build a clean theme name from processed data
    const theme = buildThemeName(note);
    if (theme) {
      return theme;
    }

    // Last resort: extract first few words from the original text
    if (note.text) {
      return extractThemeFromText(note.text);
    }

    return 'Nota sin nombre';
  }

  protected refresh(): void {
    this.loading.set(true);
    this.errorMessage.set(null);

    this.notesService.getProcessedNotes().subscribe({
      next: (notes) => {
        this.notes.set(notes);
        this.loading.set(false);
      },
      error: () => {
        this.errorMessage.set('No se pudieron cargar las notas procesadas.');
        this.loading.set(false);
      }
    });
  }

  protected getCategory(note: NoteItem): string {
    const category = note['category'];
    return typeof category === 'string' ? category.trim() : '';
  }

  protected getTags(note: NoteItem): string[] {
    const tags = note['tags'];
    if (!Array.isArray(tags)) {
      return [];
    }
    return tags.filter((tag) => typeof tag === 'string').map((tag) => String(tag).trim());
  }

  protected getCreatedAt(note: NoteItem): string {
    const createdAt = note['createdAt'];
    if (!createdAt) {
      return '';
    }
    try {
      const date = new Date(String(createdAt));
      return date.toLocaleDateString('es-ES', { year: 'numeric', month: 'short', day: 'numeric' });
    } catch {
      return '';
    }
  }

  protected getSummary(note: NoteItem): string {
    const summary = note.summary ?? note.processedText ?? note.text ?? 'Sin contenido disponible.';
    if (typeof summary !== 'string') {
      return 'Sin contenido disponible.';
    }

    // Limpiar el texto de JSON, llaves y comillas
    let cleaned = summary
      .replace(/[{}[\]]/g, '')              // Remover llaves y corchetes
      .replace(/^["'`]+|["'`]+$/g, '')      // Remover comillas al inicio/fin
      .replace(/\\"/g, '"')                 // Desescapar comillas
      .replace(/\\n/g, ' ')                 // Remover saltos de línea escapados
      .replace(/\\t/g, ' ')                 // Remover tabs escapados
      .replace(/\s+/g, ' ')                 // Múltiples espacios a uno
      .trim();

    // Remover palabras clave que puedan quedar del JSON
    cleaned = cleaned
      .replace(/^(summary|category|tags|note)[\s:]*["']?/gi, '')
      .replace(/["']?[\s]*(summary|category|tags|note)[\s:]*["']?/gi, ' ')
      .trim();

    // Si queda JSON entre comillas, extraer el contenido
    if ((cleaned.startsWith('"') && cleaned.endsWith('"')) ||
      (cleaned.startsWith("'") && cleaned.endsWith("'"))) {
      cleaned = cleaned.slice(1, -1).trim();
    }

    // Remover caracteres especiales al inicio/fin (: , ; etc)
    cleaned = cleaned
      .replace(/^[\s:,;.!\-_"'`\[\]{}|\\/@#$%^&*()+=~?<>]+/, '')
      .replace(/[\s:,;.!\-_"'`\[\]{}|\\/@#$%^&*()+=~?<>]+$/, '')
      .trim();

    return cleaned || 'Sin contenido disponible.';
  }
}

function buildThemeName(note: NoteItem): string {
  // Use category or summary as the theme source, prioritize category
  const themeCandidate = firstString(
    note['category'],
    note.summary,
    note['topic'],
    note['name'],
    firstTag(note)
  );

  if (!themeCandidate) {
    return '';
  }

  return shortenTheme(themeCandidate);
}

function firstTag(note: NoteItem): string {
  const tags = note['tags'];
  if (!Array.isArray(tags)) {
    return '';
  }

  return firstString(...tags);
}

function firstString(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value !== 'string') {
      continue;
    }

    const normalized = normalizeText(value);
    if (normalized) {
      return normalized;
    }
  }

  return '';
}

function shortenTheme(value: string): string {
  const sentence = value.split(/[\.\n\r]/)[0] ?? value;
  const words = sentence.trim().split(/\s+/).filter(Boolean);
  const themeWords = words.slice(0, 4).join(' ');
  const capitalized = titleCase(themeWords || sentence.trim());

  return capitalized.length > 32 ? `${capitalized.slice(0, 29).trimEnd()}...` : capitalized;
}

function normalizeText(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function titleCase(value: string): string {
  return value
    .split(' ')
    .map((word) => {
      if (word.length === 0) {
        return word;
      }

      return `${word[0].toUpperCase()}${word.slice(1).toLowerCase()}`;
    })
    .join(' ');
}

function extractThemeFromText(text: string): string {
  const normalized = String(text ?? '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!normalized) {
    return 'Nota sin nombre';
  }

  // Extract first sentence or up to ~50 chars
  const firstSentence = normalized.split(/[.!?。！？]/)[0]?.trim() || normalized;
  const words = firstSentence.split(/\s+/).filter(Boolean).slice(0, 5);
  const theme = words.join(' ');

  return theme.length > 42 ? `${theme.slice(0, 39).trimEnd()}...` : theme;
}
