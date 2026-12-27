// Contas de data e hora da visita. Tudo aqui é função pura, para o
// formulário e a lista falarem a mesma língua e os testes cobrirem.

/** Junta "2030-01-10" e "14:30" (hora local do navegador) num instante. */
export function combineLocalDateTime(date: string, time: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return null;
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  if (hour > 23 || minute > 59) return null;
  const result = new Date(year, month - 1, day, hour, minute, 0, 0);
  // `new Date` aceita "31 de fevereiro" e devolve março; aqui isso é erro.
  if (
    result.getFullYear() !== year ||
    result.getMonth() !== month - 1 ||
    result.getDate() !== day
  ) {
    return null;
  }
  return result;
}

export function addMinutes(start: Date, minutes: number): Date {
  return new Date(start.getTime() + minutes * 60_000);
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/** Instante → valor de `<input type="date">`, na hora local. */
export function toDateInput(value: Date): string {
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
}

/** Instante → valor de `<input type="time">`, na hora local. */
export function toTimeInput(value: Date): string {
  return `${pad(value.getHours())}:${pad(value.getMinutes())}`;
}

/** Duração em minutos entre início e fim gravados. */
export function durationMinutes(startIso: string, endIso: string): number {
  return Math.round((new Date(endIso).getTime() - new Date(startIso).getTime()) / 60_000);
}

export type DayBucket = "past" | "today" | "tomorrow" | "later";

/** Em que parte da agenda o instante cai, comparado com `now`. */
export function dayBucket(iso: string, now: Date = new Date()): DayBucket {
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startOfTomorrow = new Date(startOfToday.getTime() + 86_400_000);
  const startOfAfter = new Date(startOfTomorrow.getTime() + 86_400_000);
  const at = new Date(iso).getTime();
  if (at < startOfToday.getTime()) return "past";
  if (at < startOfTomorrow.getTime()) return "today";
  if (at < startOfAfter.getTime()) return "tomorrow";
  return "later";
}

export type VisitConflict = "property" | "agent";

/**
 * Lê o erro do banco e diz qual agenda recusou a visita. `23P01` é a
 * violação de EXCLUDE; o nome da restrição diz se foi o imóvel ou o corretor.
 */
export function visitConflictFromError(
  error: { code?: string; message?: string } | null | undefined,
): VisitConflict | null {
  if (!error || error.code !== "23P01") return null;
  if (error.message?.includes("visits_no_agent_overlap")) return "agent";
  return "property";
}
