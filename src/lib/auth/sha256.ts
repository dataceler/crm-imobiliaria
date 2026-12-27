/**
 * SHA-256 em hexadecimal, no navegador.
 *
 * `crypto.subtle` só existe em página segura (https ou localhost). Quem abre o
 * CRM por outro caminho recebe `null` e o servidor recusa o cadastro com a
 * mensagem de convite, em vez de a tela quebrar.
 */
export async function sha256Hex(text: string): Promise<string | null> {
  if (!globalThis.crypto?.subtle) return null;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
