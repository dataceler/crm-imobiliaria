// Identidade e recorte do CRM Imob.
//
// Ponto único para o que nos separa do projeto de origem (wacrm), para que
// trazer correções de lá continue simples: o resto do código pergunta aqui em
// vez de espalhar condições.

export const PRODUCT_NAME = "CRM Imob";

/** Descrição curta usada no manifesto do aplicativo instalável. */
export const PRODUCT_DESCRIPTION =
  "CRM para imobiliárias: leads, conversas e imóveis no mesmo lugar.";

/**
 * Módulos que existem no código de origem e ficam fora do recorte do CRM
 * Imob. Somem do menu e as rotas voltam ao painel. O código continua no
 * repositório: religar é tirar o caminho desta lista.
 */
export const DISABLED_MODULES: readonly string[] = [
  "/broadcasts",
  "/flows",
  "/agents",
];

export function isDisabledModule(pathname: string): boolean {
  return DISABLED_MODULES.some(
    (m) => pathname === m || pathname.startsWith(`${m}/`),
  );
}
