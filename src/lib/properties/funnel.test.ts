import { describe, expect, it } from "vitest";

import { compareDiagnosis, diagnoseProperty } from "./funnel";

const row = (over: Partial<Parameters<typeof diagnoseProperty>[0]>) => ({
  leads: 0,
  visits_upcoming: 0,
  visits_done: 0,
  won: 0,
  ...over,
});

describe("diagnoseProperty", () => {
  it("lead sem visita é o primeiro alerta", () => {
    expect(diagnoseProperty(row({ leads: 5 }), "available")).toBe("leads_no_visit");
  });

  it("visita marcada já conta como visita", () => {
    expect(diagnoseProperty(row({ leads: 5, visits_upcoming: 1 }), "available")).toBe("healthy");
  });

  it("disponível sem lead e sem visita", () => {
    expect(diagnoseProperty(row({}), "available")).toBe("no_leads");
  });

  it("muita visita sem fechar", () => {
    expect(diagnoseProperty(row({ leads: 4, visits_done: 3 }), "available")).toBe("visits_no_deal");
    expect(diagnoseProperty(row({ leads: 4, visits_done: 3, won: 1 }), "available")).toBe("healthy");
  });

  it("imóvel fora do mercado não gera alerta", () => {
    expect(diagnoseProperty(row({ leads: 5 }), "sold")).toBe("off_market");
    expect(diagnoseProperty(row({}), "inactive")).toBe("off_market");
  });
});

describe("compareDiagnosis", () => {
  it("põe na frente o que pede ação", () => {
    const sorted = (["healthy", "no_leads", "off_market", "leads_no_visit", "visits_no_deal"] as const)
      .slice()
      .sort(compareDiagnosis);
    expect(sorted).toEqual(["leads_no_visit", "visits_no_deal", "no_leads", "healthy", "off_market"]);
  });
});
