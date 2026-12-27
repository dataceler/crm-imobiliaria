'use client';

// ============================================================
// MembersTab — Settings → Members
//
// Two stacked sections:
//   1. Roster   — every member of the account. Admin+ can change a
//                 teammate's role inline and remove them. Owner row
//                 is non-editable everywhere (transfer is its own
//                 separate flow, deferred to a later PR).
//   2. Pending  — outstanding invite links. Admin+ can revoke. The
//                 plaintext URL is gone after the create dialog
//                 closes, so we surface a "revoke + new link" hint
//                 rather than pretending we can resurface it.
//
// Role-gating
//   The tab itself is reachable by any member, but mutation buttons
//   are wrapped in `<RequireRole min="admin">` / `useCan` so an
//   agent or viewer sees the roster read-only. The server-side
//   RPCs (set_member_role, remove_account_member) double-check
//   the role anyway.
// ============================================================

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Loader2, Plus, Trash2 } from 'lucide-react';

import {
  Avatar,
  AvatarBadge,
  AvatarFallback,
  AvatarImage,
} from '@/components/ui/avatar';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { Button } from '@/components/ui/button';
import { StatusChip } from '@/components/ui/status-chip';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useTranslations } from 'next-intl';
import { RequireRole } from '@/components/auth/require-role';
import { useAuth } from '@/hooks/use-auth';
import { usePresence } from '@/hooks/use-presence';
import type { AccountRole } from '@/lib/auth/roles';
import { cn } from '@/lib/utils';
import { presenceLabel, summarize } from '@/lib/presence';
import { PRESENCE_DOT_CLASS } from '@/components/presence/presence-dot';
import { InviteMemberDialog } from './invite-member-dialog';
import { LeaveAccountCard } from './leave-account-card';
import { SettingsPanelHead } from './settings-panel-head';
import { LIST_ROW, PanelSkeleton, SettingsPanel } from './settings-ui';

interface Member {
  user_id: string;
  full_name: string;
  email: string | null;
  avatar_url: string | null;
  role: AccountRole;
  joined_at: string;
}

interface Invitation {
  id: string;
  role: 'admin' | 'agent' | 'viewer';
  label: string | null;
  created_at: string;
  expires_at: string;
}

// These roles are translated via `useTranslations("Settings.roles")` where they are used.
const EDITABLE_ROLES: { value: AccountRole }[] = [
  { value: 'admin' },
  { value: 'agent' },
  { value: 'viewer' },
];

function fmtDate(iso: string): string {
  // Match the rest of the dashboard's locale-light formatting.
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function fmtExpiresIn(iso: string, t: (key: string, values?: Record<string, string | number>) => string): string {
  const ms = new Date(iso).getTime() - Date.now();
  if (ms <= 0) return t('expired');
  const days = Math.floor(ms / (24 * 60 * 60 * 1000));
  if (days >= 1) return t('expiresInDays', { days });
  const hours = Math.max(1, Math.floor(ms / (60 * 60 * 1000)));
  return t('expiresInHours', { hours });
}

export function MembersTab() {
  const t = useTranslations('Settings.members');
  const tRoles = useTranslations('Settings.roles');
  const { user, canManageMembers } = useAuth();
  const { getPresence, getRow, now } = usePresence();

  const [members, setMembers] = useState<Member[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [loading, setLoading] = useState(true);

  const [inviteOpen, setInviteOpen] = useState(false);
  const [removingMember, setRemovingMember] = useState<Member | null>(null);
  const [pendingMemberAction, setPendingMemberAction] = useState<string | null>(
    null,
  );

  const loadEverything = useCallback(async () => {
    try {
      const [mres, ires] = await Promise.all([
        fetch('/api/account/members', { cache: 'no-store' }),
        canManageMembers
          ? fetch('/api/account/invitations', { cache: 'no-store' })
          : Promise.resolve(null),
      ]);

      if (!mres.ok) {
        const payload = await mres.json().catch(() => ({}));
        toast.error(payload.error || t('loadFailed'));
        return;
      }
      const mdata = (await mres.json()) as { members: Member[] };
      setMembers(mdata.members);

      if (ires) {
        if (!ires.ok) {
          const payload = await ires.json().catch(() => ({}));
          toast.error(payload.error || t('loadInvitationsFailed'));
          return;
        }
        const idata = (await ires.json()) as { invitations: Invitation[] };
        setInvitations(idata.invitations);
      } else {
        setInvitations([]);
      }
    } catch (err) {
      console.error('[MembersTab] load error:', err);
      toast.error(t('networkError'));
    } finally {
      setLoading(false);
    }
  }, [canManageMembers, t]);

  useEffect(() => {
    void loadEverything();
  }, [loadEverything]);

  async function handleRoleChange(member: Member, nextRole: AccountRole) {
    if (member.role === nextRole) return;
    // Optimistic update — flip the dropdown immediately so the UI
    // feels snappy. If the server PATCH fails we revert below so
    // the dropdown doesn't lie about the persisted state.
    const previousRole = member.role;
    setPendingMemberAction(member.user_id);
    setMembers((prev) =>
      prev.map((m) =>
        m.user_id === member.user_id ? { ...m, role: nextRole } : m,
      ),
    );
    try {
      const res = await fetch(`/api/account/members/${member.user_id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: nextRole }),
      });
      if (!res.ok) {
        // Revert the optimistic flip. The toast on its own wasn't
        // enough — the dropdown was left showing the new role
        // forever, so the next interaction operated on a wrong
        // baseline (re-trying the same change would no-op via the
        // `member.role === nextRole` guard at the top).
        setMembers((prev) =>
          prev.map((m) =>
            m.user_id === member.user_id ? { ...m, role: previousRole } : m,
          ),
        );
        const payload = await res.json().catch(() => ({}));
        toast.error(payload.error || t('updateRoleFailed'));
        return;
      }
      toast.success(t('updatedToast', { name: member.full_name || t('unnamed'), role: tRoles(nextRole) }));
    } catch (err) {
      // Same revert on network failure.
      setMembers((prev) =>
        prev.map((m) =>
          m.user_id === member.user_id ? { ...m, role: previousRole } : m,
        ),
      );
      console.error('[MembersTab] role change error:', err);
      toast.error(t('networkError'));
    } finally {
      setPendingMemberAction(null);
    }
  }

  async function handleRemove() {
    if (!removingMember) return;
    setPendingMemberAction(removingMember.user_id);
    try {
      const res = await fetch(
        `/api/account/members/${removingMember.user_id}`,
        { method: 'DELETE' },
      );
      if (!res.ok) {
        const payload = await res.json().catch(() => ({}));
        toast.error(payload.error || t('removeFailed'));
        return;
      }
      toast.success(t('removedToast', { name: removingMember.full_name || t('unnamed') }));
      setMembers((prev) =>
        prev.filter((m) => m.user_id !== removingMember.user_id),
      );
      setRemovingMember(null);
    } catch (err) {
      console.error('[MembersTab] remove error:', err);
      toast.error(t('networkError'));
    } finally {
      setPendingMemberAction(null);
    }
  }

  async function handleRevoke(invite: Invitation) {
    try {
      const res = await fetch(`/api/account/invitations/${invite.id}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const payload = await res.json().catch(() => ({}));
        toast.error(payload.error || t('revokeFailed'));
        return;
      }
      toast.success(t('revokedToast'));
      setInvitations((prev) => prev.filter((i) => i.id !== invite.id));
    } catch (err) {
      console.error('[MembersTab] revoke error:', err);
      toast.error(t('networkError'));
    }
  }

  const head = (
    <SettingsPanelHead
      title={t('title')}
      description={t('description')}
      action={
        <RequireRole min="admin">
          <Button onClick={() => setInviteOpen(true)}>
            <Plus className="size-4" strokeWidth={1.8} />
            {t('inviteMember')}
          </Button>
        </RequireRole>
      }
    />
  );

  if (loading) {
    return (
      <section className="max-w-3xl">
        {head}
        <PanelSkeleton rows={3} />
      </section>
    );
  }

  // Presença ao vivo: anda sozinha com os sinais de cada pessoa.
  const presence = summarize(members.map((m) => getPresence(m.user_id)));

  return (
    <section className="max-w-3xl">
      {head}

      <div className="space-y-6">
        <SettingsPanel
          flush
          title={t('memberCount', { count: members.length })}
          aside={
            <span className="text-xs text-muted-foreground tabular-nums">
              {presence.online} {t('online')}
            </span>
          }
        >
          <ul className="divide-y divide-hairline">
            {members.map((member) => {
              const isSelf = member.user_id === user?.id;
              const isOwnerRow = member.role === 'owner';
              const isBusy = pendingMemberAction === member.user_id;
              const status = getPresence(member.user_id);
              const statusText = presenceLabel(
                status,
                getRow(member.user_id)?.last_seen_at ?? null,
                now,
              );
              const name = member.full_name || t('unnamed');
              const editable = canManageMembers && !isOwnerRow && !isSelf;

              return (
                <li
                  key={member.user_id}
                  // Quando o seletor de papel não cabe ao lado do nome (celular),
                  // ele desce para a linha de baixo e o nome fica inteiro.
                  className={cn(LIST_ROW, 'flex-wrap gap-y-3')}
                >
                  <div className="flex min-w-0 flex-1 basis-48 items-center gap-3.5">
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <Avatar className="size-10 shrink-0">
                            {member.avatar_url ? (
                              <AvatarImage
                                src={member.avatar_url}
                                alt={member.full_name || t('memberAlt')}
                              />
                            ) : null}
                            <AvatarFallback
                              className={cn(
                                'font-semibold',
                                isSelf
                                  ? 'bg-primary text-primary-foreground'
                                  : 'bg-muted text-foreground',
                              )}
                            >
                              {(member.full_name || member.email || 'U')
                                .charAt(0)
                                .toUpperCase()}
                            </AvatarFallback>
                            {/* O leitor de tela precisa da presença aqui: a
                                dica só aparece com o mouse. */}
                            <AvatarBadge
                              role="img"
                              aria-label={statusText}
                              className={PRESENCE_DOT_CLASS[status]}
                            />
                          </Avatar>
                        }
                      />
                      <TooltipContent>{statusText}</TooltipContent>
                    </Tooltip>

                    <div className="min-w-0 flex-1">
                      <p className="flex items-baseline gap-1.5 text-sm font-medium text-foreground">
                        <span className="truncate">{name}</span>
                        {isSelf ? (
                          <span className="shrink-0 text-xs font-normal text-muted-foreground">
                            ({t('you')})
                          </span>
                        ) : null}
                      </p>
                      {member.email ? (
                        <p className="truncate text-xs text-muted-foreground">
                          {member.email}
                        </p>
                      ) : null}
                    </div>
                  </div>

                  <span className="hidden shrink-0 text-xs text-muted-foreground xl:block">
                    {t('joined', { date: fmtDate(member.joined_at) })}
                  </span>

                  {/* O dono não muda de papel aqui, e ninguém muda o próprio. */}
                  {editable ? (
                    <div className="flex shrink-0 items-center gap-2 max-sm:w-full">
                      <Select
                        value={member.role}
                        onValueChange={(v) =>
                          // O Select pode emitir null ao limpar; não há como
                          // limpar aqui, mas o tipo exige a guarda.
                          v && handleRoleChange(member, v as AccountRole)
                        }
                      >
                        <SelectTrigger
                          className="w-36 max-sm:flex-1"
                          disabled={isBusy}
                          aria-label={t('roleOf', { name })}
                        >
                          <SelectValue>{tRoles(member.role)}</SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          {EDITABLE_ROLES.map((r) => (
                            <SelectItem key={r.value} value={r.value}>
                              {tRoles(r.value)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => setRemovingMember(member)}
                        disabled={isBusy}
                        aria-label={t('removeNamed', { name })}
                        title={t('remove')}
                        className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                      >
                        <Trash2 className="size-[18px]" strokeWidth={1.8} />
                      </Button>
                    </div>
                  ) : (
                    <span className="shrink-0 text-sm text-muted-foreground">
                      {tRoles(member.role)}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </SettingsPanel>

        {/* Convites pendentes: só para quem pode convidar. */}
        <RequireRole min="admin">
          {invitations.length === 0 ? (
            <SettingsPanel
              title={t('pendingInvitations')}
              description={t.rich('noPendingDesc', {
                bold: (chunks) => (
                  <strong className="font-medium text-foreground">{chunks}</strong>
                ),
              })}
            />
          ) : (
            // O link não volta a aparecer depois de criado. Dizer isso aqui
            // evita que a falta de um "copiar de novo" pareça defeito.
            <SettingsPanel
              flush
              title={
                <>
                  {t('pendingInvitations')}
                  <span className="ml-2 font-normal text-muted-foreground tabular-nums">
                    {invitations.length}
                  </span>
                </>
              }
              description={t('inviteHint')}
            >
              <ul className="divide-y divide-hairline">
                {invitations.map((inv) => {
                  const expired = new Date(inv.expires_at).getTime() <= now;
                  return (
                    <li key={inv.id} className={cn(LIST_ROW, 'flex-wrap gap-y-2')}>
                      <div className="min-w-0 flex-1 basis-48">
                        <p className="truncate text-sm font-medium text-foreground">
                          {inv.label || t('untitledInvite')}
                        </p>
                        <p className="mt-0.5 flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
                          <span>{tRoles(inv.role)}</span>
                          <span>{t('created', { date: fmtDate(inv.created_at) })}</span>
                          {expired ? (
                            <StatusChip tone="error">{t('expired')}</StatusChip>
                          ) : (
                            <span>{fmtExpiresIn(inv.expires_at, t)}</span>
                          )}
                        </p>
                      </div>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => handleRevoke(inv)}
                        className="shrink-0"
                      >
                        {t('revoke')}
                      </Button>
                    </li>
                  );
                })}
              </ul>
            </SettingsPanel>
          )}
        </RequireRole>

        <LeaveAccountCard memberCount={members.length} />
      </div>

      <InviteMemberDialog
        open={inviteOpen}
        onOpenChange={setInviteOpen}
        onCreated={loadEverything}
      />

      <Dialog
        open={removingMember !== null}
        onOpenChange={(open) => {
          if (!open) setRemovingMember(null);
        }}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t('removeDialogTitle')}</DialogTitle>
            <DialogDescription>
              {t.rich('removeDialogDesc', {
                name: removingMember?.full_name || t('unnamed'),
                bold: (chunks: React.ReactNode) => (
                  <strong className="font-semibold text-foreground">{chunks}</strong>
                ),
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setRemovingMember(null)}>
              {t('cancel')}
            </Button>
            <Button
              variant="destructive"
              onClick={handleRemove}
              disabled={!!pendingMemberAction}
            >
              {pendingMemberAction ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  {t('removing')}
                </>
              ) : (
                t('removeBtn')
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
