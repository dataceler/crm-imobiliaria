// Endereço pelo CEP. O servidor consulta um serviço público de CEP e
// devolve rua, bairro, cidade e estado para o cadastro do imóvel. Só o
// CEP sai da instalação; nenhum dado de cliente vai junto.

export interface CepAddress {
  postalCode: string;
  street: string | null;
  neighborhood: string | null;
  city: string | null;
  state: string | null;
}

/** "70.000-000" → "70000000"; qualquer coisa que não tenha 8 dígitos → null. */
export function normalizeCep(raw: string | null | undefined): string | null {
  const digits = (raw ?? "").replace(/\D/g, "");
  return digits.length === 8 ? digits : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function state(value: unknown): string | null {
  const uf = text(value)?.toUpperCase() ?? null;
  return uf && /^[A-Z]{2}$/.test(uf) ? uf : null;
}

/** Resposta do ViaCEP: { cep, logradouro, bairro, localidade, uf } ou { erro: true }. */
export function fromViaCep(json: unknown, cep: string): CepAddress | null {
  if (!json || typeof json !== "object") return null;
  const data = json as Record<string, unknown>;
  if (data.erro === true || data.erro === "true") return null;
  const city = text(data.localidade);
  if (!city) return null;
  return {
    postalCode: cep,
    street: text(data.logradouro),
    neighborhood: text(data.bairro),
    city,
    state: state(data.uf),
  };
}

/** Resposta da BrasilAPI: { cep, state, city, neighborhood, street }. */
export function fromBrasilApi(json: unknown, cep: string): CepAddress | null {
  if (!json || typeof json !== "object") return null;
  const data = json as Record<string, unknown>;
  const city = text(data.city);
  if (!city) return null;
  return {
    postalCode: cep,
    street: text(data.street),
    neighborhood: text(data.neighborhood),
    city,
    state: state(data.state),
  };
}
