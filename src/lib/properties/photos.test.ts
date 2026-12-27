import { describe, expect, it } from "vitest";

import { fitWithin, photoPath } from "./photos";

describe("fitWithin", () => {
  it("reduz mantendo a proporção", () => {
    expect(fitWithin(4000, 3000, 1920)).toEqual({ width: 1920, height: 1440 });
    expect(fitWithin(3000, 4000, 1920)).toEqual({ width: 1440, height: 1920 });
  });

  it("não amplia foto pequena", () => {
    expect(fitWithin(800, 600, 1920)).toEqual({ width: 800, height: 600 });
  });
});

describe("photoPath", () => {
  it("põe a conta e o imóvel no caminho", () => {
    expect(photoPath("conta", "imovel", "arquivo")).toBe("conta/imovel/arquivo.jpg");
  });
});
