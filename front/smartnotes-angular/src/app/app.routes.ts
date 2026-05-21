import { Routes } from '@angular/router';

export const routes: Routes = [
    {
        path: '',
        pathMatch: 'full',
        redirectTo: 'create'
    },
    {
        path: 'create',
        loadComponent: () =>
            import('./pages/create-note.page').then((m) => m.CreateNotePage)
    },
    {
        path: 'processed',
        loadComponent: () =>
            import('./pages/processed-notes.page').then((m) => m.ProcessedNotesPage)
    },
    {
        path: 'notes',
        loadComponent: () =>
            import('./pages/notes-list.page').then((m) => m.NotesListPage)
    },
    {
        path: '**',
        redirectTo: 'create'
    }
];
