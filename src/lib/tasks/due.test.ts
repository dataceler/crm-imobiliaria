import { describe, expect, it } from "vitest";

import { compareTasks, taskDueState } from "./due";

describe("taskDueState", () => {
  const now = new Date(2030, 0, 10, 15, 0);

  it("classifica pelo prazo", () => {
    expect(taskDueState(null, now)).toBe("none");
    expect(taskDueState(new Date(2030, 0, 10, 14, 59).toISOString(), now)).toBe("overdue");
    expect(taskDueState(new Date(2030, 0, 10, 18, 0).toISOString(), now)).toBe("today");
    expect(taskDueState(new Date(2030, 0, 11, 0, 0).toISOString(), now)).toBe("upcoming");
  });
});

describe("compareTasks", () => {
  const task = (over: Partial<Parameters<typeof compareTasks>[0]>) => ({
    status: "open" as const,
    due_at: null,
    created_at: "2030-01-01T00:00:00Z",
    completed_at: null,
    ...over,
  });

  it("ordena abertas por prazo e deixa concluídas no fim", () => {
    const semPrazo = task({ created_at: "2030-01-05T00:00:00Z" });
    const amanha = task({ due_at: "2030-01-11T10:00:00Z" });
    const hoje = task({ due_at: "2030-01-10T10:00:00Z" });
    const feita = task({ status: "done", completed_at: "2030-01-09T10:00:00Z" });
    const feitaDepois = task({ status: "done", completed_at: "2030-01-10T10:00:00Z" });

    const sorted = [feita, semPrazo, amanha, feitaDepois, hoje].sort(compareTasks);
    expect(sorted).toEqual([hoje, amanha, semPrazo, feitaDepois, feita]);
  });
});
