// Endereço do Supabase e nome do cookie da sessão.
//
// No uso comum (hospedado ou com o pacote Docker) o endereço é fixo e vem de
// NEXT_PUBLIC_SUPABASE_URL, gravado na construção.
//
// No aplicativo de instalar o sistema é construído uma vez e roda em
// computadores e endereços que não se conhecem antes ("endereço único"):
//   - no navegador, o Supabase é a própria origem da página, porque o
//     porteiro do aplicativo atende o sistema e as peças no mesmo endereço;
//   - no servidor, é o endereço interno do porteiro, lido na hora.
// Como os dois lados enxergam endereços diferentes, o nome do cookie da
// sessão é fixo (o padrão seria derivado do endereço e não bateria).

const SAME_ORIGIN = process.env.NEXT_PUBLIC_SUPABASE_SAME_ORIGIN === "1";

export function supabaseUrl(): string {
  if (SAME_ORIGIN) {
    if (typeof window !== "undefined") return window.location.origin;
    // Lida com colchetes para não ser trocada por um valor fixo na construção.
    const internal = process.env["SUPABASE_INTERNAL_URL"];
    if (internal) return internal;
  }
  return process.env.NEXT_PUBLIC_SUPABASE_URL!;
}

/** Opções de cookie para os clientes de sessão (navegador, servidor e middleware). */
export function supabaseCookieOptions(secure: boolean): { name?: string; secure: boolean } {
  return SAME_ORIGIN ? { name: "sb-crm-imob-auth-token", secure } : { secure };
}

/**
 * Sessão aberta por HTTPS só viaja por HTTPS: sem isso, digitar "http://" no mesmo endereço mandaria
 * a sessão aberta pela rede. No próprio computador o pedido não sai para a rede, e o aplicativo usa
 * http://localhost: exigir ali impediria o login.
 */
export function secureSession(protocol: string | null | undefined, host: string | null | undefined): boolean {
  if ((protocol ?? "").split(",")[0].trim().replace(/:$/, "") !== "https") return false;
  return !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host ?? "");
}
