using Microsoft.AspNetCore.Mvc;
using SmartNotes.Api.Dtos;

namespace SmartNotes.Api.Controllers;

[ApiController]
[Route("api/[controller]")]
public class ChatController : ControllerBase
{
    private readonly HttpClient _httpClient;
    private readonly ILogger<ChatController> _logger;
    private const string AgentBaseUrl = "http://localhost:5003";
    private const string ChatEndpoint = "/agent/chat";

    public ChatController(HttpClient httpClient, ILogger<ChatController> logger)
    {
        _httpClient = httpClient;
        _logger = logger;
    }

    [HttpPost]
    public async Task<ActionResult<ChatResponse>> Chat([FromBody] ChatRequest request)
    {
        try
        {
            // Validar que el mensaje no esté vacío
            if (string.IsNullOrWhiteSpace(request?.Message))
            {
                _logger.LogWarning("Chat request received with empty message.");
                return BadRequest(new { error = "Message cannot be empty" });
            }

            _logger.LogInformation("Chat request received: {Message}", request.Message);

            // Preparar la solicitud al agente IA
            var agentRequest = new { message = request.Message };
            var content = new StringContent(
                System.Text.Json.JsonSerializer.Serialize(agentRequest),
                System.Text.Encoding.UTF8,
                "application/json");

            // Llamar al agente IA
            var agentUrl = $"{AgentBaseUrl}{ChatEndpoint}";
            _logger.LogInformation("Calling AI agent at: {Url}", agentUrl);

            var response = await _httpClient.PostAsync(agentUrl, content);

            if (!response.IsSuccessStatusCode)
            {
                _logger.LogError("AI agent returned status code: {StatusCode}", response.StatusCode);
                return StatusCode((int)response.StatusCode, new { error = "Failed to get response from AI agent" });
            }

            // Leer la respuesta del agente
            var responseContent = await response.Content.ReadAsStringAsync();
            _logger.LogInformation("AI agent response: {Response}", responseContent);

            // Parsear la respuesta
            var agentResponse = System.Text.Json.JsonSerializer.Deserialize<Dictionary<string, string>>(responseContent);
            var reply = agentResponse?["reply"] ?? "No response from AI agent";

            _logger.LogInformation("Chat response prepared: {Reply}", reply);

            return Ok(new ChatResponse { Reply = reply });
        }
        catch (HttpRequestException ex)
        {
            _logger.LogError(ex, "HTTP error while calling AI agent");
            return StatusCode(503, new { error = "AI agent service unavailable" });
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Unexpected error in Chat endpoint");
            return StatusCode(500, new { error = "Internal server error" });
        }
    }

    [HttpGet("logs")]
    public async Task<ActionResult> GetAgentLogs([FromQuery] int limit = 50)
    {
        try
        {
            _logger.LogInformation("Fetching agent logs with limit: {Limit}", limit);

            var agentLogsUrl = $"{AgentBaseUrl}/agent/logs?limit={limit}";
            var response = await _httpClient.GetAsync(agentLogsUrl);

            if (!response.IsSuccessStatusCode)
            {
                _logger.LogWarning("Failed to fetch agent logs: {StatusCode}", response.StatusCode);
                return StatusCode((int)response.StatusCode, new { error = "Failed to fetch agent logs" });
            }

            var logsContent = await response.Content.ReadAsStringAsync();
            var logsData = System.Text.Json.JsonSerializer.Deserialize<Dictionary<string, object>>(logsContent);

            return Ok(logsData);
        }
        catch (HttpRequestException ex)
        {
            _logger.LogError(ex, "HTTP error while fetching agent logs");
            return StatusCode(503, new { error = "Agent service unavailable" });
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Unexpected error fetching agent logs");
            return StatusCode(500, new { error = "Internal server error" });
        }
    }
}
