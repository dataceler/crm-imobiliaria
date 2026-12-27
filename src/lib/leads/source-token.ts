// Token do endereço de entrada de lead. Só o SHA-256 vai para o banco;
// o texto do token aparece uma vez, na criação.

import { createHash, randomBytes } from "node:crypto";

export const LEAD_TOKEN_PREFIX = "crmimob_in_";

export function generateLeadToken(): { token: string; hash: string; prefix: string } {
  const token = `${LEAD_TOKEN_PREFIX}${randomBytes(24).toString("base64url")}`;
  return { token, hash: hashLeadToken(token), prefix: token.slice(0, LEAD_TOKEN_PREFIX.length + 6) };
}

export function hashLeadToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function looksLikeLeadToken(value: string): boolean {
  return value.startsWith(LEAD_TOKEN_PREFIX) && value.length >= LEAD_TOKEN_PREFIX.length + 20;
}
