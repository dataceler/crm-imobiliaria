import { getT } from "@/lib/i18n/translate";

const t = getT("Api");

/**
 * O que a pessoa vê quando o banco recusa. A mensagem original traz nome de
 * tabela, coluna e regra: fica no registro do servidor, não na resposta.
 */
export function publicDbError(error: unknown): string {
  const detail =
    error && typeof error === "object" && "message" in error
      ? (error as { message?: unknown }).message
      : error;
  console.error("[db]", detail);
  return t("common.unknownError");
}
