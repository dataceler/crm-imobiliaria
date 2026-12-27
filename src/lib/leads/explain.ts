// "Por que este lead caiu comigo": a decisão gravada em
// `lead_assignments` vira frases que qualquer corretor entende.
//
// Função pura: recebe a linha do histórico e devolve chaves de texto com
// os valores, para a tela traduzir. Os nomes de fila e regra vêm do
// `detail`, gravado na hora da decisão, e não do cadastro atual.

export type AssignmentKind =
  | "memory"
  | "rule_user"
  | "listing_agent"
  | "queue"
  | "manual"
  | "claimed"
  | "pool";

export type SkipReason =
  | "paused"
  | "unavailable"
  | "off_duty"
  | "at_capacity"
  | "already_had"
  | "not_member"
  | "viewer";

export interface AssignmentDetail {
  queue_name?: string;
  rule_name?: string;
  memory_from?: "conversation" | "deal";
  skipped?: Array<{ user_id: string; reason: SkipReason; step?: string }>;
  previous_user_id?: string;
  actor_user_id?: string;
  pass?: number;
}

export interface AssignmentForExplain {
  kind: AssignmentKind;
  detail: AssignmentDetail | null;
  /** Quem ficou com o lead. Serve para dizer quando foi a própria pessoa. */
  assigned_user_id?: string | null;
}

export interface ExplanationLine {
  key: string;
  values?: Record<string, string>;
}

type NameOf = (userId: string) => string | null;

/** A frase principal: o motivo da decisão. */
export function explainReason(assignment: AssignmentForExplain, nameOf: NameOf): ExplanationLine {
  const detail = assignment.detail ?? {};
  switch (assignment.kind) {
    case "memory":
      return {
        key: detail.memory_from === "deal" ? "reasonMemoryDeal" : "reasonMemoryConversation",
      };
    case "rule_user":
      return { key: "reasonRuleUser", values: { rule: detail.rule_name ?? "" } };
    case "listing_agent":
      return { key: "reasonListingAgent", values: { rule: detail.rule_name ?? "" } };
    case "queue":
      return detail.rule_name
        ? {
            key: "reasonQueueByRule",
            values: { queue: detail.queue_name ?? "", rule: detail.rule_name },
          }
        : { key: "reasonQueue", values: { queue: detail.queue_name ?? "" } };
    case "manual": {
      // O corretor cadastrou o lead para si ou puxou para si um negócio sem dono.
      if (detail.actor_user_id && detail.actor_user_id === assignment.assigned_user_id) {
        return { key: "reasonManualSelf" };
      }
      const actor = detail.actor_user_id ? nameOf(detail.actor_user_id) : null;
      return actor
        ? { key: "reasonManualBy", values: { actor } }
        : { key: "reasonManual" };
    }
    case "claimed":
      return { key: "reasonClaimed" };
    case "pool":
      return { key: "reasonPool" };
  }
}

/**
 * As frases de apoio: de quem o lead veio por falta de atendimento e
 * quem foi pulado, com o motivo de cada um.
 */
export function explainContext(
  assignment: AssignmentForExplain,
  nameOf: NameOf,
): ExplanationLine[] {
  const detail = assignment.detail ?? {};
  const lines: ExplanationLine[] = [];

  if (detail.previous_user_id) {
    const previous = nameOf(detail.previous_user_id);
    // Com `actor_user_id` foi um gestor que pediu a redistribuição; sem
    // ele, o lead passou adiante sozinho por falta de atendimento.
    const actor =
      assignment.kind !== "manual" && detail.actor_user_id
        ? nameOf(detail.actor_user_id)
        : null;
    if (assignment.kind !== "manual" && detail.actor_user_id) {
      lines.push(
        previous && actor
          ? { key: "contextRedistributedFrom", values: { name: previous, actor } }
          : { key: "contextRedistributed" },
      );
    } else {
      lines.push(
        previous
          ? { key: "contextPassedFrom", values: { name: previous } }
          : { key: "contextPassed" },
      );
    }
  }

  const seen = new Set<string>();
  for (const skip of detail.skipped ?? []) {
    // Quem saiu da conta não tem nome para mostrar e não explica nada.
    if (skip.reason === "not_member") continue;
    const id = `${skip.user_id}:${skip.reason}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const name = nameOf(skip.user_id);
    if (!name) continue;
    lines.push({ key: `skipped.${skip.reason}`, values: { name } });
  }
  return lines;
}
