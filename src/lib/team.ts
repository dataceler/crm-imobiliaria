import type { Profile } from "@/types";

/**
 * O que as telas pedem da ficha dos colegas. O e-mail fica de fora: o banco só o entrega aos
 * gestores, pela rota /api/account/members (migração 911).
 */
export const TEAM_COLUMNS = "id, user_id, full_name, avatar_url, created_at, account_id, account_role";

/** Nome de exibição de um membro da equipe. */
export function memberName(profile: Pick<Profile, "full_name" | "user_id"> | undefined | null): string {
  return profile?.full_name || profile?.user_id.slice(0, 8) || "";
}

/** Índice da equipe por `user_id`, para resolver nomes nas listas. */
export function indexByUserId<T extends { user_id: string }>(profiles: readonly T[]): Map<string, T> {
  return new Map(profiles.map((p) => [p.user_id, p]));
}
