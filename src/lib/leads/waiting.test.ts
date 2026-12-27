import { describe, expect, it } from "vitest";

import { formatMinutes, waitingState } from "./waiting";

describe("waitingState", () => {
  const now = new Date("2030-01-10T15:00:00Z");

  it("conta a espera a partir do início do relógio", () => {
    expect(
      waitingState(
        {
          assigned_at: "2030-01-10T14:00:00Z",
          counting_from: "2030-01-10T14:40:00Z",
          deadline_at: "2030-01-10T15:10:00Z",
        },
        now,
      ),
    ).toEqual({ notStarted: false, waitedMinutes: 20, minutesLeft: 10 });
  });

  it("relógio que ainda não começou não conta espera", () => {
    const state = waitingState(
      {
        assigned_at: "2030-01-10T02:00:00Z",
        counting_from: "2030-01-10T16:00:00Z",
        deadline_at: "2030-01-10T16:30:00Z",
      },
      now,
    );
    expect(state.notStarted).toBe(true);
    expect(state.waitedMinutes).toBe(0);
    expect(state.minutesLeft).toBe(90);
  });

  it("sem prazo não passa adiante", () => {
    expect(
      waitingState(
        { assigned_at: "2030-01-10T14:30:00Z", counting_from: null, deadline_at: null },
        now,
      ),
    ).toEqual({ notStarted: false, waitedMinutes: 30, minutesLeft: null });
  });

  it("prazo vencido não fica negativo", () => {
    expect(
      waitingState(
        {
          assigned_at: "2030-01-10T13:00:00Z",
          counting_from: "2030-01-10T13:00:00Z",
          deadline_at: "2030-01-10T13:30:00Z",
        },
        now,
      ).minutesLeft,
    ).toBe(0);
  });
});

describe("formatMinutes", () => {
  it("escolhe a unidade", () => {
    expect(formatMinutes(40)).toBe("40 min");
    expect(formatMinutes(60)).toBe("1 h");
    expect(formatMinutes(95)).toBe("1 h 35 min");
    expect(formatMinutes(60 * 72)).toBe("3 d");
  });
});
