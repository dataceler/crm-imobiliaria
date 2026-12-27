// Telefone brasileiro como as pessoas e os portais escrevem.
//
// O projeto de origem exige o número já com "+" e código do país. Lead
// de portal, formulário de site e planilha chegam como "(61) 99999-8888",
// "061 9999-8888" ou "5561999998888". Aqui esse texto vira o formato
// internacional, e número que não é brasileiro válido é recusado em vez
// de ser gravado errado.

/** DDDs em uso no Brasil. */
const VALID_AREA_CODES = new Set([
  11, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 24, 27, 28, 31, 32, 33, 34, 35, 37, 38,
  41, 42, 43, 44, 45, 46, 47, 48, 49, 51, 53, 54, 55, 61, 62, 63, 64, 65, 66, 67, 68,
  69, 71, 73, 74, 75, 77, 79, 81, 82, 83, 84, 85, 86, 87, 88, 89, 91, 92, 93, 94, 95,
  96, 97, 98, 99,
]);

export interface BrazilianPhone {
  /** Só dígitos, com o 55 na frente: o formato que o WhatsApp usa. */
  digits: string;
  /** Com "+": o formato gravado no contato. */
  e164: string;
  areaCode: string;
  kind: "mobile" | "landline";
}

/**
 * Interpreta um telefone escrito à moda brasileira. Devolve null quando o
 * texto não forma um número brasileiro válido.
 *
 * Aceita: com ou sem +55, com ou sem zero de discagem na frente do DDD, e
 * celular antigo de 8 dígitos (ganha o nono dígito).
 */
export function parseBrazilianPhone(raw: string | null | undefined): BrazilianPhone | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  // Outro país declarado com "+" não é telefone brasileiro.
  if (trimmed.startsWith("+") && !trimmed.replace(/[\s().-]/g, "").startsWith("+55")) {
    return null;
  }

  let digits = trimmed.replace(/\D/g, "");
  if (!digits) return null;

  // Código do país. Só é tirado quando o que sobra tem tamanho de
  // DDD + número: "5591234567" é o DDD 55 (RS), não o país.
  if (digits.startsWith("55") && (digits.length === 12 || digits.length === 13)) {
    digits = digits.slice(2);
  }
  // Zero de discagem interurbana: "061 99999-8888".
  if (digits.startsWith("0") && (digits.length === 11 || digits.length === 12)) {
    digits = digits.slice(1);
  }
  if (digits.length !== 10 && digits.length !== 11) return null;

  const areaCode = digits.slice(0, 2);
  if (!VALID_AREA_CODES.has(Number(areaCode))) return null;

  let subscriber = digits.slice(2);
  let kind: BrazilianPhone["kind"];
  if (subscriber.length === 9) {
    if (subscriber[0] !== "9") return null;
    kind = "mobile";
  } else if ("2345".includes(subscriber[0])) {
    kind = "landline";
  } else if ("6789".includes(subscriber[0])) {
    // Celular escrito sem o nono dígito.
    subscriber = `9${subscriber}`;
    kind = "mobile";
  } else {
    return null;
  }

  const full = `55${areaCode}${subscriber}`;
  return { digits: full, e164: `+${full}`, areaCode, kind };
}

/**
 * O mesmo celular com e sem o nono dígito, para achar o contato já
 * cadastrado: o WhatsApp ainda entrega alguns números na forma antiga.
 */
export function brazilianPhoneVariants(phone: BrazilianPhone): string[] {
  if (phone.kind !== "mobile") return [phone.digits];
  return [phone.digits, `55${phone.areaCode}${phone.digits.slice(5)}`];
}

/** "+5561999998888" → "(61) 99999-8888". Outros formatos voltam como vieram. */
export function formatBrazilianPhone(raw: string | null | undefined): string {
  const parsed = parseBrazilianPhone(raw);
  if (!parsed) return raw ?? "";
  const subscriber = parsed.digits.slice(4);
  const split = subscriber.length - 4;
  return `(${parsed.areaCode}) ${subscriber.slice(0, split)}-${subscriber.slice(split)}`;
}

/**
 * Telefone digitado num formulário → o texto a gravar, ou null se não
 * serve. Número com "+" e código do país fica como a pessoa escreveu;
 * número brasileiro sem código do país ganha o +55.
 */
export function resolveTypedPhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const compact = trimmed.replace(/[\s().-]/g, "");
  if (/^\+[1-9]\d{7,14}$/.test(compact)) return trimmed;
  return parseBrazilianPhone(trimmed)?.e164 ?? null;
}
