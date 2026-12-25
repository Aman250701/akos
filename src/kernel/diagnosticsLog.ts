export interface DiagnosticEvent {
  ts: number;
  scope: string;
  message: string;
}

const MAX_EVENTS = 40;
const events: DiagnosticEvent[] = [];

export function logDiagnostic(scope: string, error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  events.unshift({ ts: Date.now(), scope, message });
  if (events.length > MAX_EVENTS) {
    events.length = MAX_EVENTS;
  }
}

export function getDiagnosticEvents(): DiagnosticEvent[] {
  return [...events];
}

export function clearDiagnosticEvents(): void {
  events.length = 0;
}
