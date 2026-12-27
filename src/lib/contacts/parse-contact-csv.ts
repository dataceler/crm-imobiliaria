/**
 * CSV parsing for the contacts import modal. Shared + unit-tested so
 * tag-column handling stays aligned with phone/name/email/company.
 */

import { resolveTypedPhone } from '@/lib/leads/phone-br';

/**
 * Nomes de coluna aceitos em cada campo, já sem acento e em minúsculas. A
 * planilha da imobiliária vem em português; a da base e a de outros sistemas,
 * em inglês.
 */
const HEADER_ALIASES = {
  phone: ['phone', 'telefone', 'celular', 'whatsapp', 'fone', 'tel', 'numero', 'telefone celular', 'telefone 1', 'mobile', 'telefono'],
  name: ['name', 'nome', 'nome completo', 'cliente', 'contato', 'nome do cliente', 'full name', 'nombre'],
  email: ['email', 'e-mail', 'e mail', 'correio eletronico', 'correo'],
  company: ['company', 'empresa', 'companhia'],
  tags: ['tags', 'tag', 'etiquetas', 'etiqueta', 'marcadores'],
} as const;

function normalizeHeader(header: string): string {
  return header
    .replace(/["']/g, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** Coluna do campo: vale o primeiro apelido da lista que existir na planilha. */
function findColumn(headers: string[], field: keyof typeof HEADER_ALIASES): number {
  for (const alias of HEADER_ALIASES[field]) {
    const index = headers.indexOf(alias);
    if (index >= 0) return index;
  }
  return -1;
}

/**
 * Texto do arquivo. O Excel em português salva "CSV" em Windows-1252, não em
 * UTF-8, e os acentos viriam quebrados.
 */
export function decodeCsv(bytes: ArrayBuffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

export interface ParsedContactRow {
  phone: string;
  name?: string;
  email?: string;
  company?: string;
  /** Tag names from the optional `tags` column (comma/semicolon separated). */
  tagNames: string[];
}

/** Split a CSV cell into unique tag names (case-insensitive de-dupe). */
export function parseTagCell(value: string | undefined): string[] {
  if (!value?.trim()) return [];

  const seen = new Set<string>();
  const names: string[] = [];

  for (const part of value.split(/[,;]/)) {
    const name = part.trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(name);
  }

  return names;
}

export interface ParseContactCsvResult {
  rows: ParsedContactRow[];
  /**
   * True when the CSV header includes the required `phone` column.
   * `rows` is empty both when the column is missing and when the file
   * simply has no usable data rows; callers that need to tell those
   * apart (to pick the right error message) read this flag.
   */
  hasPhoneColumn: boolean;
  /** True when the CSV header includes a `tags` column. */
  hasTagsColumn: boolean;
  /** True when the CSV header includes a `company` column. */
  hasCompanyColumn: boolean;
}

export function parseContactCsv(
  text: string,
  /** `brazilianPhones`: "(61) 99999-8888" ganha o +55. Só a importação de contatos liga. */
  { brazilianPhones = false }: { brazilianPhones?: boolean } = {}
): ParseContactCsvResult {
  // Excel's "CSV UTF-8" starts with a byte-order mark, which would make the
  // first header "\ufeffphone" and hide the phone column.
  const lines = text.replace(/^\uFEFF/, '').trim().split(/\r?\n/);
  if (lines.length < 2) {
    return {
      rows: [],
      hasPhoneColumn: false,
      hasTagsColumn: false,
      hasCompanyColumn: false,
    };
  }

  const delimiter = detectDelimiter(lines[0]);
  const headers = parseCsvLine(lines[0], delimiter).map(normalizeHeader);

  const phoneIdx = findColumn(headers, 'phone');
  if (phoneIdx === -1) {
    return {
      rows: [],
      hasPhoneColumn: false,
      hasTagsColumn: false,
      hasCompanyColumn: false,
    };
  }

  const nameIdx = findColumn(headers, 'name');
  const emailIdx = findColumn(headers, 'email');
  const companyIdx = findColumn(headers, 'company');
  const tagsIdx = findColumn(headers, 'tags');

  const rows: ParsedContactRow[] = [];

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    const values = parseCsvLine(line, delimiter);
    // A row with no usable phone is pushed through rather than dropped
    // here — dedupeByPhone (shared with the webhook/manual-form paths)
    // already treats an empty normalized key as invalid, and counting
    // it there means the import result can tell the user "N contacts
    // had no phone" instead of the row just vanishing with the total
    // row count silently short of what's actually in the file.
    const typed = values[phoneIdx]?.replace(/["']/g, '').trim() ?? '';
    // "(61) 99999-8888" ganha o +55; o que não é telefone brasileiro segue
    // como veio, e a importação avisa se não servir.
    const phone = brazilianPhones ? (resolveTypedPhone(typed) ?? typed) : typed;

    rows.push({
      phone,
      name:
        nameIdx >= 0
          ? values[nameIdx]?.replace(/["']/g, '').trim() || undefined
          : undefined,
      email:
        emailIdx >= 0
          ? values[emailIdx]?.replace(/["']/g, '').trim() || undefined
          : undefined,
      company:
        companyIdx >= 0
          ? values[companyIdx]?.replace(/["']/g, '').trim() || undefined
          : undefined,
      tagNames:
        tagsIdx >= 0 ? parseTagCell(values[tagsIdx]?.replace(/["']/g, '')) : [],
    });
  }

  return {
    rows,
    hasPhoneColumn: true,
    hasTagsColumn: tagsIdx >= 0,
    hasCompanyColumn: companyIdx >= 0,
  };
}

/**
 * Excel writes ";" instead of "," where the decimal separator is a comma
 * (pt-BR, es, most of Europe), and some exports use tabs. Pick the one the
 * header line uses most, outside quotes; "," when there is none.
 */
function detectDelimiter(header: string): string {
  const counts: Record<string, number> = { ',': 0, ';': 0, '\t': 0 };
  let inQuotes = false;
  for (const char of header) {
    if (char === '"') inQuotes = !inQuotes;
    else if (!inQuotes && char in counts) counts[char]++;
  }
  let best = ',';
  for (const d of [';', '\t']) if (counts[d] > counts[best]) best = d;
  return best;
}

/** Simple CSV line parse (handles quoted fields). */
function parseCsvLine(line: string, delimiter = ','): string[] {
  const values: string[] = [];
  let current = '';
  let inQuotes = false;

  for (const char of line) {
    if (char === '"') {
      inQuotes = !inQuotes;
    } else if (char === delimiter && !inQuotes) {
      values.push(current.trim());
      current = '';
    } else {
      current += char;
    }
  }
  values.push(current.trim());
  return values;
}
