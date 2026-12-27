"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Field, LeadPanel, PanelSkeleton, SwitchRow } from "@/components/leads/lead-ui";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StatusChip } from "@/components/ui/status-chip";
import { useAuth } from "@/hooks/use-auth";
import { useCan } from "@/hooks/use-can";
import { createClient } from "@/lib/supabase/client";
import { memberName } from "@/lib/team";
import type { LeadQueue, LeadQueueMember, Profile } from "@/types";

interface QueuesPanelProps {
  profiles: Profile[];
}

export function QueuesPanel({ profiles }: QueuesPanelProps) {
  const t = useTranslations("Leads.queues");
  const supabase = useMemo(() => createClient(), []);
  const { accountId } = useAuth();
  const canEdit = useCan("edit-settings");

  const [queues, setQueues] = useState<LeadQueue[]>([]);
  const [loading, setLoading] = useState(true);
  const [newName, setNewName] = useState("");
  const [addMember, setAddMember] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    const { data, error } = await supabase
      .from("lead_queues")
      .select("*, members:lead_queue_members(*)")
      .order("position")
      .order("created_at");
    if (error) toast.error(t("loadFailed"));
    setQueues((data ?? []) as LeadQueue[]);
    setLoading(false);
  }, [supabase, t]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  // Quem pode receber lead: todo mundo menos quem só consulta.
  const eligible = profiles.filter((p) => p.account_role !== "viewer");

  async function mutate(action: PromiseLike<{ error: unknown }>) {
    const { error } = await action;
    if (error) toast.error(t("saveFailed"));
    await load();
  }

  async function createQueue() {
    const name = newName.trim();
    if (!name || !accountId) return;
    setNewName("");
    await mutate(
      supabase.from("lead_queues").insert({
        account_id: accountId,
        name,
        position: queues.length ? Math.max(...queues.map((q) => q.position)) + 1 : 0,
      }),
    );
  }

  function updateQueue(queue: LeadQueue, patch: Partial<LeadQueue>) {
    return mutate(supabase.from("lead_queues").update(patch).eq("id", queue.id));
  }

  async function moveMember(queue: LeadQueue, members: LeadQueueMember[], index: number, delta: number) {
    const target = index + delta;
    if (target < 0 || target >= members.length) return;
    const reordered = [...members];
    [reordered[index], reordered[target]] = [reordered[target], reordered[index]];
    // Regrava a posição de todos: a ordem da tela é a ordem do rodízio.
    await Promise.all(
      reordered.map((member, position) =>
        supabase
          .from("lead_queue_members")
          .update({ position })
          .eq("queue_id", queue.id)
          .eq("user_id", member.user_id),
      ),
    );
    await load();
  }

  async function moveQueueUp(queue: LeadQueue, queueIndex: number) {
    const prev = queues[queueIndex - 1];
    await Promise.all([
      supabase.from("lead_queues").update({ position: prev.position }).eq("id", queue.id),
      supabase.from("lead_queues").update({ position: queue.position }).eq("id", prev.id),
    ]);
    // Posições iguais (filas antigas) não trocariam de lugar.
    if (prev.position === queue.position) {
      await supabase
        .from("lead_queues")
        .update({ position: queue.position + 1 })
        .eq("id", prev.id);
    }
    load();
  }

  async function addToQueue(queue: LeadQueue, members: LeadQueueMember[]) {
    const userId = addMember[queue.id];
    if (!userId || !accountId) return;
    setAddMember((prev) => ({ ...prev, [queue.id]: "" }));
    await mutate(
      supabase.from("lead_queue_members").insert({
        queue_id: queue.id,
        account_id: accountId,
        user_id: userId,
        position: members.length ? Math.max(...members.map((m) => m.position)) + 1 : 0,
      }),
    );
  }

  if (loading) return <PanelSkeleton panels={2} />;

  return (
    <div className="max-w-3xl space-y-6">
      <p className="text-sm text-muted-foreground">{t("intro")}</p>

      {queues.length === 0 && (
        <section className="glass rounded-3xl">
          <EmptyState title={t("empty")} description={t("emptyHint")} />
        </section>
      )}

      {queues.map((queue, queueIndex) => {
        const members = [...(queue.members ?? [])].sort((a, b) => a.position - b.position);
        const memberIds = new Set(members.map((m) => m.user_id));
        const candidates = eligible.filter((p) => !memberIds.has(p.user_id));
        const isDefault = queue.is_active && queues.filter((q) => q.is_active)[0]?.id === queue.id;
        return (
          <section key={queue.id} className="glass overflow-hidden rounded-3xl">
            <header className="flex flex-col gap-3 px-5 pb-4 pt-5 sm:flex-row sm:items-center">
              <Input
                defaultValue={queue.name}
                disabled={!canEdit}
                aria-label={t("name")}
                onBlur={(e) => {
                  const name = e.target.value.trim();
                  if (name && name !== queue.name) updateQueue(queue, { name });
                }}
                className="font-semibold sm:max-w-64"
              />
              {isDefault ? <StatusChip tone="info">{t("defaultBadge")}</StatusChip> : null}
              {!queue.is_active ? <StatusChip>{t("inactiveBadge")}</StatusChip> : null}
              {canEdit && (
                <div className="-ml-3 flex items-center gap-1 sm:-mr-2 sm:ml-auto">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => updateQueue(queue, { is_active: !queue.is_active })}
                    className="text-muted-foreground"
                  >
                    {queue.is_active ? t("deactivate") : t("activate")}
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    disabled={queueIndex === 0}
                    aria-label={t("moveUp")}
                    title={t("moveUp")}
                    onClick={() => moveQueueUp(queue, queueIndex)}
                    className="text-muted-foreground"
                  >
                    <ArrowUp strokeWidth={1.8} />
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={t("delete")}
                    title={t("delete")}
                    onClick={() => {
                      if (window.confirm(t("deleteConfirm", { name: queue.name }))) {
                        mutate(supabase.from("lead_queues").delete().eq("id", queue.id));
                      }
                    }}
                    className="text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 strokeWidth={1.8} />
                  </Button>
                </div>
              )}
            </header>

            <div className="border-t border-hairline">
              {members.length === 0 ? (
                <p className="px-5 py-4 text-sm text-muted-foreground">{t("noMembers")}</p>
              ) : (
                <ol className="divide-y divide-hairline">
                  {members.map((member, index) => {
                    const profile = profiles.find((p) => p.user_id === member.user_id);
                    const isNext =
                      members.length > 1 &&
                      members[
                        (members.findIndex((m) => m.user_id === queue.last_assigned_user) + 1) %
                          members.length
                      ]?.user_id === member.user_id;
                    return (
                      <li
                        key={member.user_id}
                        className="flex min-h-14 flex-col gap-1 px-5 py-2.5 sm:flex-row sm:items-center sm:gap-4"
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-3">
                          <span className="w-4 shrink-0 text-xs tabular-nums text-muted-foreground">
                            {index + 1}
                          </span>
                          <span className="min-w-0 truncate text-sm font-medium text-foreground">
                            {profile ? memberName(profile) : t("memberGone")}
                          </span>
                          {isNext && !member.is_paused ? (
                            <StatusChip tone="info">{t("nextBadge")}</StatusChip>
                          ) : null}
                          {member.is_paused ? (
                            <StatusChip tone="warn">{t("pausedBadge")}</StatusChip>
                          ) : null}
                        </div>
                        {canEdit && (
                          <div className="flex items-center gap-1 max-sm:ml-4 sm:-mr-2">
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() =>
                                mutate(
                                  supabase
                                    .from("lead_queue_members")
                                    .update({ is_paused: !member.is_paused })
                                    .eq("queue_id", queue.id)
                                    .eq("user_id", member.user_id),
                                )
                              }
                              className="text-muted-foreground"
                            >
                              {member.is_paused ? t("resume") : t("pause")}
                            </Button>
                            <Button
                              size="icon-sm"
                              variant="ghost"
                              disabled={index === 0}
                              aria-label={t("moveUp")}
                              title={t("moveUp")}
                              onClick={() => moveMember(queue, members, index, -1)}
                              className="text-muted-foreground"
                            >
                              <ArrowUp strokeWidth={1.8} />
                            </Button>
                            <Button
                              size="icon-sm"
                              variant="ghost"
                              disabled={index === members.length - 1}
                              aria-label={t("moveDown")}
                              title={t("moveDown")}
                              onClick={() => moveMember(queue, members, index, 1)}
                              className="text-muted-foreground"
                            >
                              <ArrowDown strokeWidth={1.8} />
                            </Button>
                            <Button
                              size="icon-sm"
                              variant="ghost"
                              aria-label={t("removeMember")}
                              title={t("removeMember")}
                              onClick={() =>
                                mutate(
                                  supabase
                                    .from("lead_queue_members")
                                    .delete()
                                    .eq("queue_id", queue.id)
                                    .eq("user_id", member.user_id),
                                )
                              }
                              className="text-muted-foreground hover:text-destructive"
                            >
                              <Trash2 strokeWidth={1.8} />
                            </Button>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ol>
              )}

              {canEdit && candidates.length > 0 && (
                <div className="flex gap-2 border-t border-hairline px-5 py-3.5">
                  <select
                    value={addMember[queue.id] ?? ""}
                    onChange={(e) =>
                      setAddMember((prev) => ({ ...prev, [queue.id]: e.target.value }))
                    }
                    aria-label={t("addMemberPlaceholder")}
                    className="field field-select flex-1 sm:max-w-64"
                  >
                    <option value="">{t("addMemberPlaceholder")}</option>
                    {candidates.map((p) => (
                      <option key={p.user_id} value={p.user_id}>
                        {memberName(p)}
                      </option>
                    ))}
                  </select>
                  <Button
                    variant="secondary"
                    disabled={!addMember[queue.id]}
                    onClick={() => addToQueue(queue, members)}
                  >
                    {t("addMember")}
                  </Button>
                </div>
              )}
            </div>

            <SwitchRow
              className="border-t border-hairline"
              label={t("onlyOnDuty")}
              hint={t("onlyOnDutyHint")}
              checked={queue.only_on_duty}
              disabled={!canEdit}
              onCheckedChange={(checked) => updateQueue(queue, { only_on_duty: checked })}
            />
            <label className="flex flex-col gap-2 border-t border-hairline px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
              <span className="min-w-0">
                <span className="block text-sm font-medium text-foreground">{t("maxWaiting")}</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  {t("maxWaitingHint")}
                </span>
              </span>
              <select
                value={queue.max_waiting_leads ?? ""}
                disabled={!canEdit}
                aria-label={t("maxWaiting")}
                onChange={(e) =>
                  updateQueue(queue, {
                    max_waiting_leads: e.target.value ? Number(e.target.value) : null,
                  })
                }
                className="field field-select shrink-0 sm:w-36"
              >
                <option value="">{t("maxWaitingNone")}</option>
                {[1, 2, 3, 5, 10].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
          </section>
        );
      })}

      {canEdit && (
        <LeadPanel title={t("newTitle")}>
          <div className="flex flex-col gap-3 px-5 pb-5 sm:flex-row sm:items-end">
            <Field label={t("name")} htmlFor="queue-new-name" className="flex-1">
              <Input
                id="queue-new-name"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") createQueue();
                }}
                placeholder={t("newPlaceholder")}
                maxLength={80}
              />
            </Field>
            <Button onClick={createQueue} disabled={!newName.trim()}>
              {t("newBtn")}
            </Button>
          </div>
        </LeadPanel>
      )}
    </div>
  );
}
