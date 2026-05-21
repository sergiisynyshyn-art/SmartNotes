using Microsoft.EntityFrameworkCore;
using SmartNotes.Domain;

namespace SmartNotes.Infrastructure;

public class AppDbContext : DbContext
{
    public DbSet<Note> Notes => Set<Note>();

    public AppDbContext(DbContextOptions<AppDbContext> options)
        : base(options)
    {
    }

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.Entity<Note>()
            .Property(n => n.Tags)
            .HasColumnType("text[]");
    }
}