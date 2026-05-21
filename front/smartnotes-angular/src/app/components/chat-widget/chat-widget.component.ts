import { Component, OnInit, ViewChild, ElementRef, AfterViewChecked, OnDestroy, ChangeDetectionStrategy, ChangeDetectorRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';

interface Message {
    sender: 'user' | 'bot' | 'system';
    text: string;
}

@Component({
    selector: 'app-chat-widget',
    standalone: true,
    imports: [CommonModule, FormsModule],
    templateUrl: './chat-widget.component.html',
    styleUrls: ['./chat-widget.component.css'],
    changeDetection: ChangeDetectionStrategy.Default
})
export class ChatWidgetComponent implements OnInit, AfterViewChecked, OnDestroy {
    open = false;
    messages: Message[] = [];
    input = '';
    loading = false;
    private logsPollingInterval?: any;
    private lastLogCount = 0;

    @ViewChild('messagesContainer') private messagesContainer?: ElementRef;

    constructor(private http: HttpClient, private cdr: ChangeDetectorRef) { }

    ngOnInit(): void {
        this.messages = [
            {
                sender: 'bot',
                text: 'Hola, soy tu asistente SmartNotes. ¿Qué quieres consultar hoy?'
            }
        ];
    }

    ngOnDestroy(): void {
        this.stopLogsPolling();
    }

    ngAfterViewChecked(): void {
        this.scrollToBottom();
    }

    toggleWidget(): void {
        this.open = !this.open;
        if (this.open) {
            // this.startLogsPolling(); // Desactivado: no mostrar logs de notas en chat
        } else {
            this.stopLogsPolling();
        }
    }

    closeWidget(): void {
        this.open = false;
        this.stopLogsPolling();
    }

    sendMessage(): void {
        if (!this.input.trim() || this.loading) {
            return;
        }

        const userMessage = this.input.trim();
        this.messages = [...this.messages, { sender: 'user', text: userMessage }];
        this.cdr.detectChanges();

        this.input = '';
        this.loading = true;
        this.cdr.detectChanges();

        console.log('🔵 Estado loading:', true);
        console.log('Enviando mensaje:', userMessage);
        console.log('URL destino:', 'http://localhost:5002/api/chat');

        this.http.post<{ reply: string }>('http://localhost:5002/api/chat', {
            message: userMessage
        }).subscribe({
            next: (response) => {
                console.log('✅ Respuesta recibida del backend:', response);
                console.log('📝 Contenido reply:', response.reply);
                this.messages = [...this.messages, { sender: 'bot', text: response.reply || 'Sin respuesta' }];
                this.loading = false;
                console.log('🟢 Estado loading:', false);
                this.cdr.detectChanges();
            },
            error: (error) => {
                console.error('❌ Error calling chat endpoint:', error);
                console.error('Status:', error.status);
                console.error('StatusText:', error.statusText);
                console.error('Message:', error.message);
                if (error.error) {
                    console.error('Response body:', error.error);
                }
                this.messages = [...this.messages, { sender: 'bot', text: 'Hubo un error procesando tu mensaje. Ver consola para detalles.' }];
                this.loading = false;
                console.log('🟢 Estado loading (error):', false);
                this.cdr.detectChanges();
            },
            complete: () => {
                console.log('✅ Request completado');
            }
        });
    }

    onKeyPress(event: KeyboardEvent): void {
        if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            this.sendMessage();
        }
    }

    private startLogsPolling(): void {
        this.logsPollingInterval = setInterval(() => {
            this.fetchAgentLogs();
        }, 3000);
    }

    private stopLogsPolling(): void {
        if (this.logsPollingInterval) {
            clearInterval(this.logsPollingInterval);
        }
    }

    private fetchAgentLogs(): void {
        this.http.get<{ logs: any[] }>('http://localhost:5002/api/chat/logs?limit=100').subscribe({
            next: (response) => {
                const logs = response.logs || [];

                if (logs.length > this.lastLogCount) {
                    const newLogs = logs.slice(this.lastLogCount);
                    newLogs.forEach(log => {
                        if (log.message && !log.message.includes('Buscando nota pendiente')) {
                            this.messages = [...this.messages, {
                                sender: 'system',
                                text: `[${log.level}] ${log.message}`
                            }];
                        }
                    });
                    this.cdr.detectChanges();
                    this.lastLogCount = logs.length;
                }
            },
            error: (error) => {
                // Silenciar errores de logs para no saturar la consola
            }
        });
    }

    private scrollToBottom(): void {
        if (this.messagesContainer) {
            try {
                this.messagesContainer.nativeElement.scrollTop =
                    this.messagesContainer.nativeElement.scrollHeight;
            } catch (err) {
                console.error('Scroll error:', err);
            }
        }
    }
}
