import { describe, expect, it } from "vitest";
import {
  formatPostalCode,
  parseCount,
  parseDecimal,
  propertyHeadlinePrice,
  propertyLocation,
} from "./format";

describe("parseDecimal", () => {
  it("lê número digitado à brasileira", () => {
    expect(parseDecimal("450.000,50")).toBe(450000.5);
    expect(parseDecimal("1.200")).toBe(1200);
    expect(parseDecimal("R$ 2.350.000")).toBe(2350000);
    expect(parseDecimal("85,5")).toBe(85.5);
  });

  it("lê número sem separador de milhar", () => {
    expect(parseDecimal("450000")).toBe(450000);
    expect(parseDecimal("450000.50")).toBe(450000.5);
    expect(parseDecimal("85.5")).toBe(85.5);
  });

  it("devolve null para vazio e para texto que não é número", () => {
    expect(parseDecimal("")).toBeNull();
    expect(parseDecimal("   ")).toBeNull();
    expect(parseDecimal("a combinar")).toBeNull();
    expect(parseDecimal("-10")).toBeNull();
    expect(parseDecimal("1,2,3")).toBeNull();
  });
});

describe("parseCount", () => {
  it("aceita inteiro de até dois dígitos", () => {
    expect(parseCount("3")).toBe(3);
    expect(parseCount(" 12 ")).toBe(12);
    expect(parseCount("0")).toBe(0);
  });

  it("recusa o resto", () => {
    expect(parseCount("")).toBeNull();
    expect(parseCount("2,5")).toBeNull();
    expect(parseCount("120")).toBeNull();
    expect(parseCount("três")).toBeNull();
  });
});

describe("formatPostalCode", () => {
  it("põe o hífen quando passa de cinco dígitos", () => {
    expect(formatPostalCode("70000000")).toBe("70000-000");
    expect(formatPostalCode("70.000-000")).toBe("70000-000");
    expect(formatPostalCode("700")).toBe("700");
    expect(formatPostalCode("700000001234")).toBe("70000-000");
  });
});

describe("propertyLocation", () => {
  it("monta com o que estiver preenchido", () => {
    expect(propertyLocation({ neighborhood: "Asa Norte", city: "Brasília", state: "DF" })).toBe(
      "Asa Norte, Brasília/DF",
    );
    expect(propertyLocation({ neighborhood: null, city: "Brasília", state: null })).toBe("Brasília");
    expect(propertyLocation({ neighborhood: null, city: null, state: null })).toBe("");
  });
});

describe("propertyHeadlinePrice", () => {
  it("prefere a venda quando o imóvel está à venda", () => {
    expect(
      propertyHeadlinePrice({ listing_type: "both", sale_price: 500000, rent_price: 2500 }),
    ).toEqual({ value: 500000, kind: "sale" });
  });

  it("usa o aluguel quando é só locação", () => {
    expect(
      propertyHeadlinePrice({ listing_type: "rent", sale_price: 500000, rent_price: 2500 }),
    ).toEqual({ value: 2500, kind: "rent" });
  });

  it("devolve null sem valor nenhum", () => {
    expect(
      propertyHeadlinePrice({ listing_type: "sale", sale_price: null, rent_price: null }),
    ).toBeNull();
  });
});
