// Leitura do funil por imóvel: o que os números do imóvel querem dizer.
// Função pura; os números vêm de `crm_property_funnel` (migração 907).

export interface PropertyFunnelRow {
  property_id: string;
  /** Leads que chegaram no período. */
  leads: number;
  open_leads: number;
  /** Visitas marcadas daqui para a frente. */
  visits_upcoming: number;
  /** Visitas realizadas no período. */
  visits_done: number;
  visits_no_show: number;
  won: number;
  last_lead_at: string | null;
  last_visit_at: string | null;
}

export type FunnelDiagnosis =
  /** Recebe lead e ninguém visita: o problema está no atendimento ou no anúncio. */
  | "leads_no_visit"
  /** Disponível e sem lead: o problema está na divulgação ou no preço. */
  | "no_leads"
  /** Recebe visita e não fecha. */
  | "visits_no_deal"
  | "healthy"
  /** Fora do mercado: não se espera lead. */
  | "off_market";

/** Quantas visitas realizadas sem negócio fechado acendem o alerta. */
const VISITS_WITHOUT_DEAL = 3;

export function diagnoseProperty(
  row: Pick<PropertyFunnelRow, "leads" | "visits_upcoming" | "visits_done" | "won">,
  status: string,
): FunnelDiagnosis {
  if (status !== "available") return "off_market";
  const visits = row.visits_upcoming + row.visits_done;
  if (row.leads > 0 && visits === 0) return "leads_no_visit";
  if (row.leads === 0 && visits === 0) return "no_leads";
  if (row.visits_done >= VISITS_WITHOUT_DEAL && row.won === 0) return "visits_no_deal";
  return "healthy";
}

/** Ordem da lista: o que pede ação primeiro. */
const SEVERITY: Record<FunnelDiagnosis, number> = {
  leads_no_visit: 0,
  visits_no_deal: 1,
  no_leads: 2,
  healthy: 3,
  off_market: 4,
};

export function compareDiagnosis(a: FunnelDiagnosis, b: FunnelDiagnosis): number {
  return SEVERITY[a] - SEVERITY[b];
}
