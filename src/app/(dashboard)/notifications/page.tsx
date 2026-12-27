"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { notificationsAccountFilter } from "@/lib/notifications/unread-count";
import type { Notification } from "@/types";
import { CheckCheck } from "lucide-react";
import { formatDistanceToNow, isToday, isYesterday, startOfDay } from "date-fns";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { useLocale, useTranslations } from "next-intl";
import { getDateLocale } from "@/i18n/date-locale";
import { notificationText } from "@/lib/notifications/notification-text";

interface DayGroup {
  key: number;
  day: Date;
  items: Notification[];
}

/** A lista já vem da mais nova para a mais antiga: basta cortar por dia. */
function groupByDay(notifications: Notification[]): DayGroup[] {
  const groups: DayGroup[] = [];
  for (const n of notifications) {
    const day = startOfDay(new Date(n.created_at));
    const last = groups[groups.length - 1];
    if (last?.key === day.getTime()) last.items.push(n);
    else groups.push({ key: day.getTime(), day, items: [n] });
  }
  return groups;
}

export default function NotificationsPage() {
  const t = useTranslations("Notifications");
  const locale = useLocale();
  const dateLocale = getDateLocale(locale);
  const router = useRouter();
  const { accountId } = useAuth();
  const [notifications, setNotifications] = useState<Notification[] | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [actorNames, setActorNames] = useState<Record<string, string>>({});
  const [contactNames, setContactNames] = useState<Record<string, string>>({});
  const [markingAll, setMarkingAll] = useState(false);

  const load = useCallback(async () => {
    if (!accountId) return;
    const supabase = createClient();
    const { data, error: fetchErr } = await supabase
      .from("notifications")
      .select("*")
      .eq("account_id", accountId)
      .order("created_at", { ascending: false })
      .limit(100);
    if (fetchErr) {
      setError(t("loadFailed"));
      return;
    }
    const rows = (data ?? []) as Notification[];
    const actorIds = [...new Set(rows.flatMap((row) => row.actor_user_id ? [row.actor_user_id] : []))];
    const contactIds = [...new Set(rows.flatMap((row) => row.contact_id ? [row.contact_id] : []))];
    // The database stores English notification copy. Resolve the structured
    // references so the UI can translate it while preserving people's names.
    const [actors, contacts] = await Promise.all([
      actorIds.length
        ? supabase.from("profiles").select("user_id, full_name").eq("account_id", accountId).in("user_id", actorIds)
        : Promise.resolve({ data: [] }),
      contactIds.length
        ? supabase.from("contacts").select("id, name, phone").eq("account_id", accountId).in("id", contactIds)
        : Promise.resolve({ data: [] }),
    ]);
    setActorNames(Object.fromEntries((actors.data ?? []).map((row) => [row.user_id, row.full_name?.trim() || ""])));
    setContactNames(Object.fromEntries((contacts.data ?? []).map((row) => [row.id, row.name?.trim() || row.phone || ""])));
    setError(null);
    setNotifications(rows);
  }, [accountId, t]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  // Realtime — new assignments appear without a refresh, and a
  // "mark all read" fired from another tab/device stays in sync here.
  useEffect(() => {
    if (!accountId) return;
    const supabase = createClient();
    const channel = supabase
      .channel(`notifications-page:${accountId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "notifications",
          filter: notificationsAccountFilter(accountId),
        },
        (payload) => {
          if (payload.eventType === "INSERT") {
            const row = payload.new as Notification;
            setNotifications((prev) => {
              if (!prev) return [row];
              if (prev.some((n) => n.id === row.id)) return prev;
              return [row, ...prev];
            });
            void load();
          } else if (payload.eventType === "UPDATE") {
            const row = payload.new as Notification;
            setNotifications((prev) =>
              prev?.map((n) => (n.id === row.id ? { ...n, ...row } : n)) ??
              prev,
            );
          } else if (payload.eventType === "DELETE") {
            const oldRow = payload.old as Partial<Notification>;
            setNotifications(
              (prev) => prev?.filter((n) => n.id !== oldRow.id) ?? prev,
            );
          }
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [accountId, load]);

  const markRead = useCallback(
    async (id: string) => {
      // Optimistic — the row is already visually "read" by the time the
      // request lands, so the UI doesn't wait on the round-trip.
      setNotifications(
        (prev) =>
          prev?.map((n) =>
            n.id === id && !n.read_at
              ? { ...n, read_at: new Date().toISOString() }
              : n,
          ) ?? prev,
      );
      const supabase = createClient();
      const { error: updateErr } = await supabase
        .from("notifications")
        .update({ read_at: new Date().toISOString() })
        .eq("id", id)
        .is("read_at", null);
      if (updateErr) {
        toast.error(t("markReadFailed"));
        load();
      }
    },
    [load, t],
  );

  const handleClick = useCallback(
    (n: Notification) => {
      if (!n.read_at) markRead(n.id);
      if (n.conversation_id) {
        router.push(`/inbox?c=${n.conversation_id}`);
      } else if (n.deal_id) {
        // CRM Imob: aviso de lead abre o negócio no funil; lead do
        // bolsão abre a tela de onde ele é assumido.
        router.push(n.type === "lead_pool" ? "/leads" : `/pipelines?deal=${n.deal_id}`);
      }
    },
    [markRead, router],
  );

  const unreadIds = notifications?.filter((n) => !n.read_at).map((n) => n.id) ?? [];

  const markAllRead = useCallback(async () => {
    if (unreadIds.length === 0 || !accountId) return;
    setMarkingAll(true);
    const now = new Date().toISOString();
    setNotifications(
      (prev) => prev?.map((n) => (n.read_at ? n : { ...n, read_at: now })) ?? prev,
    );
    const supabase = createClient();
    const { error: updateErr } = await supabase
      .from("notifications")
      .update({ read_at: now })
      .eq("account_id", accountId)
      .is("read_at", null);
    setMarkingAll(false);
    if (updateErr) {
      toast.error(t("markAllFailed"));
      load();
    }
  }, [unreadIds.length, accountId, load, t]);

  const groups = useMemo(() => groupByDay(notifications ?? []), [notifications]);

  function relativeTime(createdAt: string) {
    return formatDistanceToNow(new Date(createdAt), {
      locale: dateLocale,
      addSuffix: true,
    });
  }

  function dayLabel(day: Date) {
    if (isToday(day)) return t("today");
    if (isYesterday(day)) return t("yesterday");
    return new Intl.DateTimeFormat(locale, {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: day.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
    }).format(day);
  }

  return (
    <>
      <PageHeader
        title={t("title")}
        description={t("description")}
        actions={
          notifications?.length ? (
            <Button
              variant="secondary"
              disabled={unreadIds.length === 0 || markingAll}
              onClick={markAllRead}
            >
              <CheckCheck strokeWidth={1.8} />
              {t("markAllRead")}
            </Button>
          ) : null
        }
      />

      <section className="glass overflow-hidden rounded-3xl">
        {error ? (
          <EmptyState
            title={t("loadFailedTitle")}
            description={t("loadFailedHint")}
            action={
              <Button variant="secondary" onClick={() => window.location.reload()}>
                {t("retry")}
              </Button>
            }
          />
        ) : notifications === null ? (
          <div className="space-y-2 p-5" aria-hidden>
            {[1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="h-14 animate-pulse rounded-2xl bg-muted" />
            ))}
          </div>
        ) : notifications.length === 0 ? (
          <EmptyState title={t("emptyTitle")} description={t("emptyDesc")} />
        ) : (
          groups.map((group) => (
            <div key={group.key} className="border-t border-hairline first:border-t-0">
              <h2 className="px-5 pb-1 pt-4 text-xs font-medium text-muted-foreground first-letter:capitalize">
                {dayLabel(group.day)}
              </h2>
              <ul className="divide-y divide-hairline">
                {group.items.map((n) => {
                  const isUnread = !n.read_at;
                  const copy = notificationText(n, {
                    actor: n.actor_user_id ? actorNames[n.actor_user_id] : undefined,
                    contact: n.contact_id ? contactNames[n.contact_id] : undefined,
                  }, t);
                  return (
                    <li key={n.id}>
                      <button
                        type="button"
                        onClick={() => handleClick(n)}
                        className="flex min-h-14 w-full items-start gap-3 px-5 py-3.5 text-left -outline-offset-2 transition-colors duration-200 hover:bg-muted/50"
                      >
                        <span className="flex h-[1.36rem] w-2 shrink-0 items-center">
                          {isUnread && (
                            <span
                              role="img"
                              aria-label={t("unread")}
                              className="size-2 rounded-full bg-azul"
                            />
                          )}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span
                            className={cn(
                              "block text-sm break-words text-foreground",
                              isUnread && "font-semibold",
                            )}
                          >
                            {copy.title}
                          </span>
                          {copy.body && (
                            <span className="mt-0.5 line-clamp-2 text-xs break-words text-muted-foreground">
                              {copy.body}
                            </span>
                          )}
                          <span className="mt-1 block text-xs text-muted-foreground sm:hidden">
                            {relativeTime(n.created_at)}
                          </span>
                        </span>
                        <span className="hidden shrink-0 pt-0.5 text-xs text-muted-foreground sm:block">
                          {relativeTime(n.created_at)}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))
        )}
      </section>
    </>
  );
}
