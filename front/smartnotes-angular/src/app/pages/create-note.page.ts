import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { NotesService } from '../services/note.service';

@Component({
  selector: 'app-create-note-page',
  imports: [ReactiveFormsModule],
  template: `
    <section class="panel" aria-labelledby="create-note-title">
      <h2 id="create-note-title">Crear nota</h2>
      <p class="help">Ponle un nombre corto y luego escribe el contenido que quieres guardar.</p>

      <form (submit)="submit($event)" novalidate>
        <label for="noteTitle">Nombre de la nota</label>
        <input
          id="noteTitle"
          type="text"
          [formControl]="titleControl"
          maxlength="80"
          placeholder="Ejemplo: Resumen de la semana"
        />

        <div class="meta-row">
          <small>{{ titleControl.value.length }}/80 caracteres</small>
          @if (titleControl.invalid && titleControl.touched) {
            <small class="error">El nombre es obligatorio (max 80).</small>
          }
        </div>

        <label for="noteText">Contenido de la nota</label>
        <textarea
          id="noteText"
          [formControl]="textControl"
          rows="7"
          placeholder="Ejemplo: Preparar resumen semanal y tareas prioritarias"
        ></textarea>

        <div class="meta-row">
          <small>{{ textControl.value.length }}/800 caracteres</small>
          @if (textControl.invalid && textControl.touched) {
            <small class="error">El texto es obligatorio (max 800).</small>
          }
        </div>

        <button type="submit" [disabled]="titleControl.invalid || textControl.invalid || saving()">
          @if (saving()) {
            Guardando...
          } @else {
            Crear nota
          }
        </button>
      </form>

      @if (createdId()) {
        <p class="ok" role="status">Nota creada. ID: {{ createdId() }}</p>
      }

      @if (errorMessage()) {
        <p class="error" role="alert">{{ errorMessage() }}</p>
      }
    </section>
  `,
  styles: `
    .panel {
      display: grid;
      gap: 0.9rem;
      padding: 0.25rem 0.1rem;
    }

    h2 {
      margin: 0;
      color: var(--text);
    }

    .help {
      color: var(--muted);
      margin: 0;
    }

    form {
      display: grid;
      gap: 0.7rem;
    }

    label {
      font-weight: 600;
      color: var(--text);
    }

    input {
      border: 1px solid var(--border);
      border-radius: 0.7rem;
      padding: 0.75rem;
      font: inherit;
      background: rgba(255, 255, 255, 0.03);
      color: var(--text);
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.03);
    }

    input:focus-visible {
      outline: 2px solid var(--accent);
      outline-offset: 1px;
    }

    textarea {
      resize: vertical;
      border: 1px solid var(--border);
      border-radius: 0.7rem;
      padding: 0.75rem;
      font: inherit;
      min-height: 9.5rem;
      background: rgba(255, 255, 255, 0.03);
      color: var(--text);
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.03);
    }

    textarea:focus-visible {
      outline: 2px solid var(--accent);
      outline-offset: 1px;
    }

    .meta-row {
      display: flex;
      justify-content: space-between;
      gap: 0.8rem;
      min-height: 1.2rem;
      flex-wrap: wrap;
    }

    button {
      justify-self: start;
      border: 0;
      border-radius: 0.65rem;
      padding: 0.6rem 1rem;
      background: linear-gradient(135deg, var(--danger), var(--accent));
      color: #fff;
      font: inherit;
      font-weight: 700;
      cursor: pointer;
      box-shadow: 0 10px 24px rgba(244, 63, 94, 0.18);
    }

    button:disabled {
      opacity: 0.65;
      cursor: not-allowed;
    }

    .ok {
      color: #d1fae5;
      background: rgba(20, 184, 166, 0.12);
      padding: 0.6rem 0.75rem;
      border-radius: 0.6rem;
      margin: 0;
      border: 1px solid rgba(20, 184, 166, 0.2);
    }

    .error {
      color: #fecaca;
      margin: 0;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class CreateNotePage {
  private readonly notesService = inject(NotesService);
  private readonly router = inject(Router);

  protected readonly titleControl = new FormControl('', {
    nonNullable: true,
    validators: [Validators.required, Validators.maxLength(80)]
  });

  protected readonly textControl = new FormControl('', {
    nonNullable: true,
    validators: [Validators.required, Validators.maxLength(800)]
  });

  protected readonly saving = signal(false);
  protected readonly createdId = signal<string | null>(null);
  protected readonly errorMessage = signal<string | null>(null);

  protected submit(event?: Event): void {
    event?.preventDefault();
    console.log('[SmartNotes] submit invoked');

    if (this.titleControl.invalid || this.textControl.invalid || this.saving()) {
      console.log('[SmartNotes] submit blocked', {
        titleInvalid: this.titleControl.invalid,
        invalid: this.textControl.invalid,
        saving: this.saving(),
        titleLength: this.titleControl.value.length,
        valueLength: this.textControl.value.length
      });
      this.titleControl.markAsTouched();
      this.textControl.markAsTouched();
      return;
    }

    this.saving.set(true);
    this.errorMessage.set(null);
    this.createdId.set(null);

    const title = this.titleControl.getRawValue().trim();
    const text = this.textControl.getRawValue().trim();
    console.log('[SmartNotes] creating note', { titleLength: title.length, textLength: text.length });

    this.notesService.createNote({ text, title }).subscribe({
      next: (response) => {
        console.log('[SmartNotes] create note success', response);
        const id = getIdFromResponse(response);
        this.createdId.set(id ?? 'sin-id');
        this.titleControl.reset('');
        this.textControl.reset('');
        // Notify other parts of the app that a note was created
        try {
          window.dispatchEvent(new CustomEvent('noteCreated', { detail: id ?? null }));
        } catch {
          // ignore in non-browser environments
        }

        void this.router.navigate(['/notes']);
        this.saving.set(false);
      },
      error: (err) => {
        console.error('[SmartNotes] create note failed', err);
        // Log to console to help debugging in browser devtools
        try {
          // Some environments may not have console
          console.error('createNote error', err);
        } catch { }

        const status = (err && (err.status || err.statusCode)) ? ` (status ${err.status || err.statusCode})` : '';
        this.errorMessage.set('No se pudo crear la nota. Verifica que la API este activa.' + status);
        this.saving.set(false);
      }
    });
  }
}

function getIdFromResponse(response: unknown): string | null {
  if (!isRecord(response)) {
    return null;
  }

  const possible = response['id'];
  return typeof possible === 'string' && possible.length > 0 ? possible : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
