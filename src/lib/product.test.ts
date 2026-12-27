import { describe, expect, it } from "vitest";
import { DISABLED_MODULES, isDisabledModule } from "./product";

describe("isDisabledModule", () => {
  it("desliga o módulo e tudo que está abaixo dele", () => {
    for (const m of DISABLED_MODULES) {
      expect(isDisabledModule(m)).toBe(true);
      expect(isDisabledModule(`${m}/new`)).toBe(true);
    }
  });

  it("não desliga rota que só começa com o mesmo texto", () => {
    expect(isDisabledModule("/flowsheet")).toBe(false);
    expect(isDisabledModule("/agents-of-change")).toBe(false);
  });

  it("mantém o que faz parte do recorte", () => {
    for (const p of ["/dashboard", "/inbox", "/contacts", "/pipelines", "/automations", "/settings"]) {
      expect(isDisabledModule(p)).toBe(false);
    }
  });
});
