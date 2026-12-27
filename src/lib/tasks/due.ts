// Classificação da tarefa pelo prazo. Função pura, usada pela lista.

export type TaskDueState = "none" | "overdue" | "today" | "upcoming";

/** Onde o prazo cai em relação a `now`. Tarefa sem prazo é "none". */
export function taskDueState(dueAt: string | null, now: Date = new Date()): TaskDueState {
  if (!dueAt) return "none";
  const due = new Date(dueAt).getTime();
  if (due < now.getTime()) return "overdue";
  const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
  return due < endOfToday ? "today" : "upcoming";
}

interface SortableTask {
  status: "open" | "done";
  due_at: string | null;
  created_at: string;
  completed_at: string | null;
}

/**
 * Ordem da lista: abertas antes das concluídas; entre as abertas, a de
 * prazo mais próximo primeiro e as sem prazo por último; entre as
 * concluídas, a concluída mais recentemente primeiro.
 */
export function compareTasks(a: SortableTask, b: SortableTask): number {
  if (a.status !== b.status) return a.status === "open" ? -1 : 1;
  if (a.status === "done") {
    return (b.completed_at ?? "").localeCompare(a.completed_at ?? "");
  }
  if (a.due_at && b.due_at) return a.due_at.localeCompare(b.due_at);
  if (a.due_at) return -1;
  if (b.due_at) return 1;
  return b.created_at.localeCompare(a.created_at);
}
