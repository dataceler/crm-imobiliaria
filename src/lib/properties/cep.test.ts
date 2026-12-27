import { describe, expect, it } from "vitest";

import { fromBrasilApi, fromViaCep, normalizeCep } from "./cep";

describe("normalizeCep", () => {
  it("aceita com e sem máscara", () => {
    expect(normalizeCep("70000-000")).toBe("70000000");
    expect(normalizeCep("70.000-000")).toBe("70000000");
    expect(normalizeCep("70000000")).toBe("70000000");
  });

  it("recusa tamanho errado", () => {
    expect(normalizeCep("7000-000")).toBeNull();
    expect(normalizeCep("")).toBeNull();
    expect(normalizeCep(null)).toBeNull();
  });
});

describe("fromViaCep", () => {
  it("lê o endereço", () => {
    expect(
      fromViaCep(
        { cep: "01001-000", logradouro: "Praça da Sé", bairro: "Sé", localidade: "São Paulo", uf: "SP" },
        "01001000",
      ),
    ).toEqual({
      postalCode: "01001000",
      street: "Praça da Sé",
      neighborhood: "Sé",
      city: "São Paulo",
      state: "SP",
    });
  });

  it("CEP de cidade inteira vem sem rua e sem bairro", () => {
    expect(
      fromViaCep({ cep: "76870-000", logradouro: "", bairro: "", localidade: "Ariquemes", uf: "RO" }, "76870000"),
    ).toMatchObject({ street: null, neighborhood: null, city: "Ariquemes", state: "RO" });
  });

  it("CEP que não existe devolve null", () => {
    expect(fromViaCep({ erro: true }, "99999999")).toBeNull();
    expect(fromViaCep({ erro: "true" }, "99999999")).toBeNull();
    expect(fromViaCep(null, "99999999")).toBeNull();
  });
});

describe("fromBrasilApi", () => {
  it("lê o endereço", () => {
    expect(
      fromBrasilApi(
        { cep: "01001000", state: "sp", city: "São Paulo", neighborhood: "Sé", street: "Praça da Sé" },
        "01001000",
      ),
    ).toEqual({
      postalCode: "01001000",
      street: "Praça da Sé",
      neighborhood: "Sé",
      city: "São Paulo",
      state: "SP",
    });
  });

  it("resposta de erro devolve null", () => {
    expect(fromBrasilApi({ message: "CEP não encontrado", type: "service_error" }, "99999999")).toBeNull();
  });
});
