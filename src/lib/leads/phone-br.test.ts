import { describe, expect, it } from "vitest";

import {
  brazilianPhoneVariants,
  formatBrazilianPhone,
  parseBrazilianPhone,
} from "./phone-br";

describe("parseBrazilianPhone", () => {
  it.each([
    ["(61) 99999-8888", "+5561999998888"],
    ["61 99999 8888", "+5561999998888"],
    ["61999998888", "+5561999998888"],
    ["+55 61 99999-8888", "+5561999998888"],
    ["5561999998888", "+5561999998888"],
    ["061 99999-8888", "+5561999998888"],
    ["(11) 3333-4444", "+551133334444"],
    ["+55 (11) 3333-4444", "+551133334444"],
  ])("lê %s", (raw, expected) => {
    expect(parseBrazilianPhone(raw)?.e164).toBe(expected);
  });

  it("acrescenta o nono dígito ao celular antigo", () => {
    const parsed = parseBrazilianPhone("(61) 8888-7777");
    expect(parsed?.e164).toBe("+5561988887777");
    expect(parsed?.kind).toBe("mobile");
  });

  it("não confunde o DDD 55 com o código do país", () => {
    expect(parseBrazilianPhone("(55) 99123-4567")?.e164).toBe("+5555991234567");
    expect(parseBrazilianPhone("5532234567")?.e164).toBe("+555532234567");
  });

  it("separa fixo de celular", () => {
    expect(parseBrazilianPhone("1133334444")?.kind).toBe("landline");
    expect(parseBrazilianPhone("11999998888")?.kind).toBe("mobile");
  });

  it.each([
    "",
    "abc",
    "99999-8888", // sem DDD
    "(00) 99999-8888", // DDD que não existe
    "(20) 99999-8888", // DDD que não existe
    "(61) 19999-8888", // nove dígitos sem começar por 9
    "(61) 1234-5678", // fixo não começa por 1
    "+1 415 555 1212", // outro país
    "619999988881234", // dígitos demais
  ])("recusa %s", (raw) => {
    expect(parseBrazilianPhone(raw)).toBeNull();
  });
});

describe("brazilianPhoneVariants", () => {
  it("dá o celular com e sem o nono dígito", () => {
    const parsed = parseBrazilianPhone("61999998888")!;
    expect(brazilianPhoneVariants(parsed)).toEqual(["5561999998888", "556199998888"]);
  });

  it("não inventa variante para fixo", () => {
    const parsed = parseBrazilianPhone("1133334444")!;
    expect(brazilianPhoneVariants(parsed)).toEqual(["551133334444"]);
  });
});

describe("formatBrazilianPhone", () => {
  it("formata celular e fixo", () => {
    expect(formatBrazilianPhone("+5561999998888")).toBe("(61) 99999-8888");
    expect(formatBrazilianPhone("+551133334444")).toBe("(11) 3333-4444");
  });

  it("devolve o texto quando não é número brasileiro", () => {
    expect(formatBrazilianPhone("+14155551212")).toBe("+14155551212");
    expect(formatBrazilianPhone(null)).toBe("");
  });
});

describe("resolveTypedPhone", () => {
  it("mantém o número internacional como foi digitado", async () => {
    const { resolveTypedPhone } = await import("./phone-br");
    expect(resolveTypedPhone("+1 (415) 555-1212")).toBe("+1 (415) 555-1212");
    expect(resolveTypedPhone("+55 61 99999-8888")).toBe("+55 61 99999-8888");
  });

  it("põe o +55 no número brasileiro e recusa o resto", async () => {
    const { resolveTypedPhone } = await import("./phone-br");
    expect(resolveTypedPhone("(61) 99999-8888")).toBe("+5561999998888");
    // Sem "+", dez dígitos com DDD válido são lidos como número brasileiro:
    // este é o fixo (41) 5555-1212, não um número dos Estados Unidos.
    expect(resolveTypedPhone("4155551212")).toBe("+554155551212");
    expect(resolveTypedPhone("12345")).toBeNull();
    expect(resolveTypedPhone("")).toBeNull();
  });
});
