// Origem do lead. O valor gravado é um identificador curto, sem acento,
// para as regras de distribuição compararem sem surpresa.

export const KNOWN_LEAD_SOURCES = [
  "site",
  "whatsapp",
  "zap",
  "vivareal",
  "olx",
  "imovelweb",
  "chavesnamao",
  "facebook",
  "instagram",
  "google",
  "indicacao",
  "telefone",
  "plantao",
  "manual",
] as const;

const ALIASES: Record<string, string> = {
  "zap imoveis": "zap",
  zapimoveis: "zap",
  "grupo zap": "zap",
  "viva real": "vivareal",
  "chaves na mao": "chavesnamao",
  "imovel web": "imovelweb",
  meta: "facebook",
  "facebook ads": "facebook",
  "facebook lead ads": "facebook",
  "google ads": "google",
  wpp: "whatsapp",
  zapzap: "whatsapp",
};

/** "Viva Real" → "vivareal"; "ZAP Imóveis" → "zap"; vazio → null. */
export function normalizeLeadSource(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const plain = raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!plain) return null;
  if (ALIASES[plain]) return ALIASES[plain];
  return plain.replace(/ /g, "").slice(0, 40);
}
