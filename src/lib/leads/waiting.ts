// Quanto tempo o lead espera e quanto falta para passar adiante.

export interface WaitingState {
  /** O relógio ainda não começou (fora do horário de atendimento). */
  notStarted: boolean;
  /** Minutos de espera já contados. */
  waitedMinutes: number;
  /** Minutos até o lead passar adiante. Null: não passa sozinho. */
  minutesLeft: number | null;
}

export function waitingState(
  assignment: { assigned_at: string; counting_from: string | null; deadline_at: string | null },
  now: Date = new Date(),
): WaitingState {
  const start = new Date(assignment.counting_from ?? assignment.assigned_at).getTime();
  const notStarted = start > now.getTime();
  const waitedMinutes = notStarted ? 0 : Math.floor((now.getTime() - start) / 60_000);
  const minutesLeft = assignment.deadline_at
    ? Math.max(0, Math.ceil((new Date(assignment.deadline_at).getTime() - now.getTime()) / 60_000))
    : null;
  return { notStarted, waitedMinutes, minutesLeft };
}

/** 95 → "1 h 35 min"; 40 → "40 min". */
export function formatMinutes(total: number): string {
  if (total < 60) return `${total} min`;
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  if (hours >= 48) return `${Math.floor(hours / 24)} d`;
  return minutes ? `${hours} h ${minutes} min` : `${hours} h`;
}
