import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Sai deste navegador, haja conexão ou não. O `signOut` comum avisa o servidor primeiro e, se a
 * rede falha, deixa a sessão gravada: a pessoa clica em Sair e a próxima a usar o computador entra
 * na conta dela.
 */
export async function signOutHere(supabase: SupabaseClient): Promise<void> {
  const { error } = await supabase.auth.signOut().catch((error: unknown) => ({ error }));
  if (error) await supabase.auth.signOut({ scope: "local" }).catch(() => {});
}
