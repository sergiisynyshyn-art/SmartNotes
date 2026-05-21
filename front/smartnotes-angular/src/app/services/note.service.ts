import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { catchError, map, Observable, of, BehaviorSubject, tap } from 'rxjs';
import { inject } from '@angular/core';

export interface NoteItem {
  id?: string;
  title?: string;
  text?: string;
  status?: string;
  summary?: string;
  processedText?: string;
  [key: string]: unknown;
}

export interface CreateNoteDto {
  text: string;
  title?: string;
}

export interface ProcessNoteDto {
  summary: string;
  category: string;
  tags: string[];
}

type NotesResponse =
  | NoteItem[]
  | NoteItem
  | { items?: NoteItem[]; notes?: NoteItem[]; data?: NoteItem[] }
  | null
  | undefined;

@Injectable({ providedIn: 'root' })
export class NotesService {
  private readonly http = inject(HttpClient);
  private readonly api = 'http://localhost:5002';
  private readonly notesChanged = new BehaviorSubject<number>(0);
  readonly notesChanged$ = this.notesChanged.asObservable();

  /**
   * Create a new note with the provided text.
   */
  createNote(dto: CreateNoteDto): Observable<NoteItem> {
    console.log('[SmartNotes] NotesService.createNote POST /notes');

    const payload: CreateNoteDto = {
      text: dto.text,
      ...(dto.title ? { title: dto.title } : {})
    };

    return this.http.post<NoteItem>(`${this.api}/notes`, payload).pipe(
      tap(() => {
        try {
          console.log('[SmartNotes] NotesService.createNote success');
          this.notesChanged.next(this.notesChanged.value + 1);
        } catch {
          // ignore
        }
      })
    );
  }

  /**
   * Get a specific note by ID.
   */
  getNoteById(id: string): Observable<NoteItem> {
    return this.http.get<NoteItem>(cacheBust(`${this.api}/notes/${id}`));
  }

  /**
   * Get the first pending note (if any).
   */
  getPending(): Observable<NoteItem | null> {
    return this.http.get<NotesResponse>(cacheBust(`${this.api}/notes/pending`)).pipe(
      map((response) => toNoteArray(response)[0] ?? null),
      catchError(() => of(null))
    );
  }

  /**
   * Get all notes from the API.
   */
  getNotes(): Observable<NoteItem[]> {
    return this.http.get<NotesResponse>(cacheBust(`${this.api}/notes`)).pipe(
      map(toNoteArray),
      catchError(() => this.getPending().pipe(map((note) => (note ? [note] : []))))
    );
  }

  /**
   * Get only processed notes (status = done or has summary).
   */
  getProcessed(): Observable<NoteItem[]> {
    return this.http.get<NotesResponse>(cacheBust(`${this.api}/notes/processed`)).pipe(
      map(toNoteArray),
      catchError(() => of([]))
    );
  }

  /**
   * Process a note with summary, category and tags.
   */
  processNote(id: string, dto: ProcessNoteDto): Observable<NoteItem> {
    return this.http.post<NoteItem>(`${this.api}/notes/${id}/process`, dto);
  }

  /**
   * Legacy method: use getNotes() instead.
   */
  listNotes(): Observable<NoteItem[]> {
    return this.getNotes();
  }

  /**
   * Legacy method: use getProcessed() instead.
   */
  getProcessedNotes(): Observable<NoteItem[]> {
    return this.getProcessed();
  }

  /**
   * Legacy method: use getNoteById() instead.
   */
  getNote(id: string): Observable<NoteItem> {
    return this.getNoteById(id);
  }
}

function toNoteArray(response: NotesResponse): NoteItem[] {
  if (response == null) {
    return [];
  }

  if (Array.isArray(response)) {
    return response;
  }

  if (isNoteItemLike(response)) {
    return [response];
  }

  if ('items' in response && Array.isArray(response.items)) {
    return response.items;
  }

  if ('notes' in response && Array.isArray(response.notes)) {
    return response.notes;
  }

  if ('data' in response && Array.isArray(response.data)) {
    return response.data;
  }

  return [];
}

function isNoteItemLike(value: unknown): value is NoteItem {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate['id'] === 'string' ||
    typeof candidate['text'] === 'string' ||
    typeof candidate['status'] === 'string' ||
    typeof candidate['summary'] === 'string' ||
    typeof candidate['processedText'] === 'string'
  );
}

function isProcessedNote(note: NoteItem): boolean {
  const status = typeof note.status === 'string' ? note.status.toLowerCase() : '';
  const hasProcessedStatus = ['processed', 'done', 'completed'].includes(status);

  return hasProcessedStatus || typeof note.summary === 'string' || typeof note.processedText === 'string';
}

function cacheBust(url: string): string {
  const separator = url.includes('?') ? '&' : '?';
  return `${url}${separator}_=${Date.now()}`;
}
