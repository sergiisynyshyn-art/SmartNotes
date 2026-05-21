namespace SmartNotes.Domain;

public class Note
{
    public Guid Id { get; set; }
    public string Text { get; set; }
    public string? Title { get; set; }
    public string? Summary { get; set; }
    public string? Category { get; set; }
    public List<string>? Tags { get; set; }
    public string Status  { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? ProcessedAt { get; set; }
    
}