import { describe, expect, it } from "vitest";

import { normalizeLeadSource } from "./sources";

describe("normalizeLeadSource", () => {
  it.each([
    ["ZAP Imóveis", "zap"],
    ["Viva Real", "vivareal"],
    ["VivaReal", "vivareal"],
    ["Chaves na Mão", "chavesnamao"],
    ["Site", "site"],
    ["Facebook Lead Ads", "facebook"],
    ["  Indicação ", "indicacao"],
    ["Portal Novo 2", "portalnovo2"],
  ])("%s vira %s", (raw, expected) => {
    expect(normalizeLeadSource(raw)).toBe(expected);
  });

  it("vazio vira null", () => {
    expect(normalizeLeadSource("")).toBeNull();
    expect(normalizeLeadSource("  ---  ")).toBeNull();
    expect(normalizeLeadSource(null)).toBeNull();
  });
});
