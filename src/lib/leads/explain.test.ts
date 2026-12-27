import { describe, expect, it } from "vitest";

import { explainContext, explainReason } from "./explain";

const names: Record<string, string> = { u1: "Ana", u2: "Bruno", u3: "Carla" };
const nameOf = (id: string) => names[id] ?? null;

describe("explainReason", () => {
  it("fila padrão", () => {
    expect(
      explainReason({ kind: "queue", detail: { queue_name: "Vendas" } }, nameOf),
    ).toEqual({ key: "reasonQueue", values: { queue: "Vendas" } });
  });

  it("fila escolhida por uma regra", () => {
    expect(
      explainReason(
        { kind: "queue", detail: { queue_name: "Locação", rule_name: "Aluguel" } },
        nameOf,
      ),
    ).toEqual({ key: "reasonQueueByRule", values: { queue: "Locação", rule: "Aluguel" } });
  });

  it("memória distingue conversa de negócio", () => {
    expect(explainReason({ kind: "memory", detail: { memory_from: "deal" } }, nameOf).key).toBe(
      "reasonMemoryDeal",
    );
    expect(explainReason({ kind: "memory", detail: {} }, nameOf).key).toBe(
      "reasonMemoryConversation",
    );
  });

  it("troca manual diz quem fez quando sabe", () => {
    expect(explainReason({ kind: "manual", detail: { actor_user_id: "u1" } }, nameOf)).toEqual({
      key: "reasonManualBy",
      values: { actor: "Ana" },
    });
    expect(explainReason({ kind: "manual", detail: null }, nameOf)).toEqual({
      key: "reasonManual",
    });
  });

  it("quando o próprio corretor ficou com o lead, diz isso em vez de 'passou para'", () => {
    expect(
      explainReason(
        { kind: "manual", detail: { actor_user_id: "u1" }, assigned_user_id: "u1" },
        nameOf,
      ),
    ).toEqual({ key: "reasonManualSelf" });
    expect(
      explainReason(
        { kind: "manual", detail: { actor_user_id: "u1" }, assigned_user_id: "u2" },
        nameOf,
      ).key,
    ).toBe("reasonManualBy");
  });
});

describe("explainContext", () => {
  it("lista quem foi pulado, sem repetir e sem quem saiu da conta", () => {
    const lines = explainContext(
      {
        kind: "queue",
        detail: {
          previous_user_id: "u3",
          skipped: [
            { user_id: "u1", reason: "paused" },
            { user_id: "u1", reason: "paused" },
            { user_id: "u2", reason: "off_duty" },
            { user_id: "fora", reason: "not_member" },
            { user_id: "desconhecido", reason: "unavailable" },
          ],
        },
      },
      nameOf,
    );
    expect(lines).toEqual([
      { key: "contextPassedFrom", values: { name: "Carla" } },
      { key: "skipped.paused", values: { name: "Ana" } },
      { key: "skipped.off_duty", values: { name: "Bruno" } },
    ]);
  });

  it("redistribuição pedida por gestor não é contada como falta de atendimento", () => {
    expect(
      explainContext(
        { kind: "queue", detail: { previous_user_id: "u3", actor_user_id: "u1" } },
        nameOf,
      ),
    ).toEqual([{ key: "contextRedistributedFrom", values: { name: "Carla", actor: "Ana" } }]);
  });

  it("sem contexto devolve lista vazia", () => {
    expect(explainContext({ kind: "claimed", detail: null }, nameOf)).toEqual([]);
  });
});
