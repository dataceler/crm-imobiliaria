import type { Property } from "@/types";

/**
 * Lê um número digitado à brasileira ou à americana.
 *
 * "450.000,50" e "450000.50" viram 450000.5; "1.200" vira 1200, porque num
 * cadastro de imóvel ponto seguido de três dígitos é separador de milhar.
 * Vazio vira `null` (campo não informado); texto que não é número também,
 * para o formulário poder avisar em vez de gravar zero.
 */
export function parseDecimal(input: string): number | null {
  const raw = input.replace(/\s|R\$/g, "");
  if (!raw) return null;
  let normalized = raw;
  if (raw.includes(",")) {
    normalized = raw.replace(/\./g, "").replace(",", ".");
  } else if (/^\d{1,3}(\.\d{3})+$/.test(raw)) {
    normalized = raw.replace(/\./g, "");
  }
  if (!/^\d+(\.\d+)?$/.test(normalized)) return null;
  const value = Number(normalized);
  return Number.isFinite(value) ? value : null;
}

/** Inteiro não negativo de um campo de contagem (quartos, vagas). */
export function parseCount(input: string): number | null {
  const raw = input.trim();
  if (!raw) return null;
  if (!/^\d{1,2}$/.test(raw)) return null;
  return Number(raw);
}

/** CEP só com dígitos, no formato 00000-000 quando completo. */
export function formatPostalCode(input: string): string {
  const digits = input.replace(/\D/g, "").slice(0, 8);
  return digits.length > 5 ? `${digits.slice(0, 5)}-${digits.slice(5)}` : digits;
}

/** "Asa Norte, Brasília/DF", com o que estiver preenchido. */
export function propertyLocation(
  p: Pick<Property, "neighborhood" | "city" | "state">,
): string {
  const cityState = [p.city, p.state].filter(Boolean).join("/");
  return [p.neighborhood, cityState].filter(Boolean).join(", ");
}

/**
 * O valor que identifica o imóvel numa lista: o de venda quando há venda,
 * senão o de aluguel. Devolve também qual dos dois foi usado.
 */
export function propertyHeadlinePrice(
  p: Pick<Property, "listing_type" | "sale_price" | "rent_price">,
): { value: number; kind: "sale" | "rent" } | null {
  if (p.listing_type !== "rent" && p.sale_price != null) {
    return { value: Number(p.sale_price), kind: "sale" };
  }
  if (p.rent_price != null) return { value: Number(p.rent_price), kind: "rent" };
  if (p.sale_price != null) return { value: Number(p.sale_price), kind: "sale" };
  return null;
}
