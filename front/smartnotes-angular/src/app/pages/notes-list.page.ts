import { ChangeDetectionStrategy, Component, inject, signal, OnDestroy } from '@angular/core';
import { NoteItem, NotesService } from '../services/note.service';
import { Subscription } from 'rxjs';

@Component({
  selector: 'app-notes-list-page',
  template: `
    <section class="panel" aria-labelledby="notes-title">
      <div class="header-row">
        <div>
          <h2 id="notes-title">Lista de notas</h2>
          <p>Vista general de notas disponibles desde la API.</p>
        </div>
        <button type="button" (click)="refresh()" [disabled]="loading()">Recargar</button>
      </div>

      @if (loading()) {
        <p class="muted">Cargando notas...</p>
      }

      @if (errorMessage()) {
        <p class="error" role="alert">{{ errorMessage() }}</p>
      }

      @if (!loading() && !errorMessage() && notes().length === 0) {
        <p class="muted">No se encontraron notas.</p>
      }

      @if (notes().length > 0) {
        <ul class="list" aria-label="Lista de notas">
          @for (note of notes(); track note.id ?? $index) {
            <li>
              <div class="headline">
                <strong>{{ getDisplayTitle(note) }}</strong>
                <span class="badge">{{ note.status ?? 'desconocido' }}</span>
              </div>
              <p>{{ getDisplayBody(note) }}</p>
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
      padding: 0.25rem 0.1rem;
    }

    .header-row {
      display: flex;
      gap: 0.75rem;
      justify-content: space-between;
      align-items: start;
      flex-wrap: wrap;
    }

    h2,
    p {
      margin: 0;
    }

    h2 {
      color: var(--text);
    }

    .header-row p {
      color: var(--muted);
    }

    button {
      border: 1px solid rgba(255, 255, 255, 0.08);
      border-radius: 0.6rem;
      padding: 0.5rem 0.8rem;
      background: linear-gradient(135deg, rgba(244, 63, 94, 0.2), rgba(14, 165, 233, 0.22));
      color: var(--text);
      font: inherit;
      font-weight: 600;
      cursor: pointer;
      box-shadow: 0 10px 24px rgba(0, 0, 0, 0.22);
    }

    button:disabled {
      opacity: 0.7;
      cursor: not-allowed;
    }

    .muted {
      color: var(--muted);
    }

    .error {
      margin: 0;
      color: #fecaca;
    }

    .list {
      list-style: none;
      margin: 0;
      padding: 0;
      display: grid;
      gap: 0.7rem;
    }

    li {
      border: 1px solid var(--border);
      border-radius: 0.75rem;
      padding: 0.75rem;
      background: linear-gradient(180deg, rgba(255, 255, 255, 0.03), rgba(0, 0, 0, 0.16));
      display: grid;
      gap: 0.35rem;
      box-shadow: 0 10px 28px rgba(0, 0, 0, 0.28);
    }

    .headline {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 0.5rem;
      flex-wrap: wrap;
    }

    .badge {
      border-radius: 999px;
      background: rgba(14, 165, 233, 0.12);
      color: #bae6fd;
      padding: 0.2rem 0.55rem;
      font-size: 0.75rem;
      text-transform: capitalize;
      border: 1px solid rgba(14, 165, 233, 0.18);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class NotesListPage implements OnDestroy {
  private readonly notesService = inject(NotesService);

  protected readonly notes = signal<NoteItem[]>([]);
  protected readonly loading = signal(true);
  protected readonly errorMessage = signal<string | null>(null);
  private subscription: Subscription | null = null;

  constructor() {
    this.refresh();

    try {
      this.subscription = this.notesService.notesChanged$.subscribe(() => this.refresh());
    } catch {
      // ignore if RxJS not available or in non-browser env
    }
  }

  ngOnDestroy(): void {
    try {
      this.subscription?.unsubscribe();
    } catch { }
  }

  protected refresh(): void {
    this.loading.set(true);
    this.errorMessage.set(null);

    this.notesService.listNotes().subscribe({
      next: (notes) => {
        this.notes.set(notes);
        this.loading.set(false);
      },
      error: () => {
        this.errorMessage.set('No se pudieron cargar las notas.');
        this.loading.set(false);
      }
    });
  }

  protected getDisplayTitle(note: NoteItem): string {
    return firstText(note.title, note.summary, note.processedText, note.text) || 'Sin título';
  }

  protected getDisplayBody(note: NoteItem): string {
    return firstText(note.text, note.summary, note.processedText) || 'Sin contenido disponible.';
  }
}

function firstText(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value !== 'string') {
      continue;
    }

    const normalized = value.replace(/\s+/g, ' ').trim();
    if (normalized) {
      return normalized;
    }
  }

  return '';
}
