import { describe, expect, it } from "vitest";

import {
  addMinutes,
  combineLocalDateTime,
  dayBucket,
  durationMinutes,
  toDateInput,
  toTimeInput,
  visitConflictFromError,
} from "./time";

describe("combineLocalDateTime", () => {
  it("junta data e hora locais", () => {
    const result = combineLocalDateTime("2030-01-10", "14:30");
    expect(result).not.toBeNull();
    expect(toDateInput(result!)).toBe("2030-01-10");
    expect(toTimeInput(result!)).toBe("14:30");
  });

  it("recusa data que não existe", () => {
    expect(combineLocalDateTime("2030-02-31", "10:00")).toBeNull();
  });

  it("recusa formato quebrado", () => {
    expect(combineLocalDateTime("10/01/2030", "10:00")).toBeNull();
    expect(combineLocalDateTime("2030-01-10", "25:00")).toBeNull();
    expect(combineLocalDateTime("2030-01-10", "")).toBeNull();
  });
});

describe("duração", () => {
  it("soma minutos e mede de volta", () => {
    const start = combineLocalDateTime("2030-01-10", "23:30")!;
    const end = addMinutes(start, 90);
    expect(toDateInput(end)).toBe("2030-01-11");
    expect(toTimeInput(end)).toBe("01:00");
    expect(durationMinutes(start.toISOString(), end.toISOString())).toBe(90);
  });
});

describe("dayBucket", () => {
  const now = new Date(2030, 0, 10, 15, 0);
  const at = (day: number, hour: number) => new Date(2030, 0, day, hour, 0).toISOString();

  it("separa passado, hoje, amanhã e depois", () => {
    expect(dayBucket(at(9, 23), now)).toBe("past");
    expect(dayBucket(at(10, 0), now)).toBe("today");
    // Visita de hoje que já passou da hora continua em "hoje".
    expect(dayBucket(at(10, 9), now)).toBe("today");
    expect(dayBucket(at(11, 8), now)).toBe("tomorrow");
    expect(dayBucket(at(12, 0), now)).toBe("later");
  });
});

describe("visitConflictFromError", () => {
  it("reconhece conflito do corretor e do imóvel", () => {
    expect(
      visitConflictFromError({
        code: "23P01",
        message: 'conflicting key value violates exclusion constraint "visits_no_agent_overlap"',
      }),
    ).toBe("agent");
    expect(
      visitConflictFromError({
        code: "23P01",
        message: 'conflicting key value violates exclusion constraint "visits_no_property_overlap"',
      }),
    ).toBe("property");
  });

  it("ignora outros erros", () => {
    expect(visitConflictFromError({ code: "23505", message: "duplicate" })).toBeNull();
    expect(visitConflictFromError(null)).toBeNull();
  });
});
