using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using SmartNotes.Domain;
using SmartNotes.Infrastructure;

var builder = WebApplication.CreateBuilder(args);

const string PendingStatus = "pending";
const string ProcessedStatus = "processed";

builder.Services.AddDbContext<AppDbContext>(options =>
    options.UseNpgsql(builder.Configuration.GetConnectionString("Default")));

builder.Services.ConfigureHttpJsonOptions(options =>
{
    options.SerializerOptions.PropertyNamingPolicy = JsonNamingPolicy.CamelCase;
    options.SerializerOptions.DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull;
});

builder.Services.AddEndpointsApiExplorer();
builder.Services.AddControllers();
builder.Services.AddHttpClient();
builder.Services.AddCors(options =>
{
    options.AddPolicy("AngularDev", policy =>
        policy.SetIsOriginAllowed(IsLocalDevelopmentOrigin)
            .AllowAnyHeader()
            .AllowAnyMethod());
});

// Configurar límites de tamaño para solicitudes grandes
builder.WebHost.ConfigureKestrel(options =>
{
    options.Limits.MaxRequestBodySize = 52428800; // 50MB máximo para textos grandes
});


var app = builder.Build();

app.UseCors("AngularDev");
app.MapControllers();

// Aplicar migraciones automáticamente al iniciar la aplicación.
// Esto garantiza que la tabla "Notes" exista en la base de datos cuando las rutas accedan a ella.
using (var scope = app.Services.CreateScope())
{
    var services = scope.ServiceProvider;
    var logger = services.GetRequiredService<ILogger<Program>>();
    try
    {
        var db = services.GetRequiredService<AppDbContext>();
        db.Database.Migrate();
        logger.LogInformation("Database migrations applied successfully.");
    }
    catch (Exception ex)
    {
        logger.LogError(ex, "An error occurred while migrating the database on startup.");
        throw; // Rethrow to fail fast if DB is not available / migration failed
    }
}



app.MapPost("/notes", async (AppDbContext db, NoteDto dto) =>
{
    try
    {
        if (dto?.Text == null)
            return Results.BadRequest("Text is required");

        var note = new Note()
        {
            Id = Guid.NewGuid(),
            Text = dto.Text,
            Title = dto.Title,
            Status = PendingStatus,
            CreatedAt = DateTime.UtcNow
        };

        db.Notes.Add(note);
        int rowsAffected = await db.SaveChangesAsync();
        
        Console.WriteLine($"Note created: Id={note.Id}, Text={note.Text}, RowsAffected={rowsAffected}");

        return Results.Ok(note);
    }
    catch (Exception ex)
    {
        Console.WriteLine($"Error creating note: {ex}");
        return Results.StatusCode(500);
    }
});

app.MapGet("/notes", async (AppDbContext db) =>
{
    var notes = await db.Notes
        .OrderByDescending(n => n.CreatedAt)
        .ToListAsync();

    return Results.Ok(notes);
});

app.MapGet("/notes/pending", async (AppDbContext db) =>
{
    var note = await db.Notes
        .Where(n => n.Status == PendingStatus)
        .OrderBy(n => n.CreatedAt)
        .FirstOrDefaultAsync();

    return note is null ? Results.NoContent() : Results.Ok(note);
});

app.MapGet("/notes/processed", async (AppDbContext db) =>
{
    var notes = await db.Notes
        .Where(n => n.Status == ProcessedStatus || !string.IsNullOrEmpty(n.Summary))
        .OrderByDescending(n => n.ProcessedAt ?? n.CreatedAt)
        .ToListAsync();

    return Results.Ok(notes);
});

app.MapPost("/notes/{id}/process", async (AppDbContext db, Guid id, ProcessDto dto, ILogger<Program> logger) =>
{
    try
    {
        if (string.IsNullOrWhiteSpace(dto.Summary))
            return Results.BadRequest("Summary is required");

        if (string.IsNullOrWhiteSpace(dto.Category))
            return Results.BadRequest("Category is required");

        var note = await db.Notes.FindAsync(id);
        if (note is null)
            return Results.NotFound();

        if (!string.Equals(note.Status, PendingStatus, StringComparison.OrdinalIgnoreCase))
        {
            logger.LogWarning("Attempted to process note {NoteId} but its status is {Status}.", id, note.Status);
            return Results.Conflict(new
            {
                message = $"Note {id} is already in status '{note.Status}'."
            });
        }

        var normalizedTags = (dto.Tags ?? [])
            .Where(tag => !string.IsNullOrWhiteSpace(tag))
            .Select(tag => tag.Trim())
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();

        note.Summary = dto.Summary.Trim();
        note.Category = dto.Category.Trim();
        note.Tags = normalizedTags;
        note.Status = ProcessedStatus;
        note.ProcessedAt = DateTime.UtcNow;

        await db.SaveChangesAsync();

        logger.LogInformation("Note {NoteId} processed successfully.", id);
        return Results.Ok(note);
    }
    catch (DbUpdateException ex)
    {
        logger.LogError(ex, "Database error while processing note {NoteId}.", id);
        return Results.Problem("Unable to persist processed note.", statusCode: StatusCodes.Status500InternalServerError);
    }
    catch (Exception ex)
    {
        logger.LogError(ex, "Unexpected error while processing note {NoteId}.", id);
        return Results.Problem("Unexpected error while processing note.", statusCode: StatusCodes.Status500InternalServerError);
    }
});

app.MapGet("/notes/{id}", async (AppDbContext db, Guid id) =>
{
    var note = await db.Notes.FindAsync(id);
    return note is null ? Results.NotFound() : Results.Ok(note);
});

app.Run();

static bool IsLocalDevelopmentOrigin(string origin)
{
    if (!Uri.TryCreate(origin, UriKind.Absolute, out var uri))
    {
        return false;
    }

    return uri.Scheme is "http" or "https"
        && (
            uri.Host.Equals("localhost", StringComparison.OrdinalIgnoreCase) ||
            uri.Host.Equals("127.0.0.1", StringComparison.OrdinalIgnoreCase) ||
            uri.Host.Equals("::1", StringComparison.OrdinalIgnoreCase)
        );
}

record NoteDto(string Text, string? Title = null);
record ProcessDto(string Summary, string Category, List<string>? Tags);