// Opções fixas da visita. Os valores espelham os CHECK da migração 903.

export const VISIT_STATUSES = [
  "scheduled",
  "confirmed",
  "done",
  "no_show",
  "canceled",
] as const;
export type VisitStatus = (typeof VISIT_STATUSES)[number];

/** Situações que ocupam a agenda do imóvel e do corretor. */
export const ACTIVE_VISIT_STATUSES: readonly VisitStatus[] = ["scheduled", "confirmed"];

/** Durações oferecidas no formulário, em minutos. */
export const VISIT_DURATIONS = [30, 45, 60, 90, 120] as const;
export const DEFAULT_VISIT_DURATION = 60;
