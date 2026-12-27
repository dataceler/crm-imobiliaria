"use client";

import { useState, useEffect, useCallback, useMemo, useRef, type ReactNode } from "react";
import { createClient } from "@/lib/supabase/client";
import {
  CONVERSATION_SELECT,
  matchesContactFilters,
  normalizeConversations,
} from "@/lib/inbox/conversations";
import { applyInboxFilter, type InboxFilter } from "@/lib/inbox/inbox-filters";
import { cn } from "@/lib/utils";
import type { Conversation, Tag } from "@/types";
import { Check, Search, ChevronDown, X, SquarePen } from "lucide-react";
import { isToday, isYesterday } from "date-fns";
import { useLocale, useTranslations } from "next-intl";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ScrollArea } from "@/components/ui/scroll-area";
import { GatedButton } from "@/components/ui/gated-button";
import { StatusChip } from "@/components/ui/status-chip";
import { useCan } from "@/hooks/use-can";

interface ConversationListProps {
  activeConversationId: string | null;
  onSelect: (conversation: Conversation) => void;
  conversations: Conversation[];
  onConversationsLoaded: (conversations: Conversation[]) => void;
  /**
   * Increment to force the fetch effect below to refire. The parent
   * bumps this on realtime reconnect / tab visibility → visible so the
   * list catches up on any events sent while the WS was disconnected
   * or the tab was throttled. Optional so existing callers keep working.
   */
  resyncToken?: number;
  initialFilter?: InboxFilter;
  onNewConversation?: () => void;
  /** Substitui o vazio padrão enquanto a conta ainda não tem conversa. No
   *  computador ele já aparece na coluna do meio, então aqui fica só no celular. */
  emptyState?: ReactNode;
}

const FILTER_PILL =
  "inline-flex h-9 max-w-44 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors duration-200 pointer-coarse:h-11";
const FILTER_PILL_OFF = "bg-muted text-muted-foreground hover:text-foreground";
const FILTER_PILL_ON = "bg-azul-soft text-foreground";

export function ConversationList({
  activeConversationId,
  onSelect,
  conversations,
  onConversationsLoaded,
  resyncToken = 0,
  initialFilter = "all",
  onNewConversation,
  emptyState,
}: ConversationListProps) {
  const t = useTranslations("Inbox.conversationList");
  const tGate = useTranslations("GatedButton");
  const canSend = useCan("send-messages");
  
  const FILTER_OPTIONS: { label: string; value: InboxFilter }[] = useMemo(() => [
    { label: t("filterAll"), value: "all" },
    { label: t("filterUnread"), value: "unread" },
    { label: t("filterWaiting"), value: "waiting" },
    { label: t("filterUnassigned"), value: "unassigned" },
    { label: t("filterExpiring"), value: "expiring" },
    { label: t("filterOpen"), value: "open" },
    { label: t("filterPending"), value: "pending" },
    { label: t("filterClosed"), value: "closed" },
  ], [t]);

  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<InboxFilter>(initialFilter);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  const [loading, setLoading] = useState(true);
  // Contact-based filters (issue #272). Tags use OR logic (a conversation
  // matches if its contact carries any selected tag), consistent with
  // Broadcast audience filtering. Company is an exact match on the field.
  const [tags, setTags] = useState<Tag[]>([]);
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>([]);
  const [selectedCompany, setSelectedCompany] = useState<string | null>(null);

  // Keep the latest callback in a ref so the fetch effect below can
  // have a stable, empty-dep identity. Previously the fetch useCallback
  // depended on `onConversationsLoaded`, which depends on the parent's
  // `deepLinkConvId` — so every URL change (including one the parent
  // triggered via router.replace after a click) caused a fresh
  // conversations fetch. That extra refetch was the trigger for the
  // deep-link auto-select running a second time and wiping the active
  // thread's messages.
  // Mutation lives in an effect (not render) per React 19's refs rule;
  // the fetch runs once on mount so it's fine to read the slightly
  // older value — the very next render updates the ref for any
  // subsequent async completion.
  const onConversationsLoadedRef = useRef(onConversationsLoaded);
  useEffect(() => {
    onConversationsLoadedRef.current = onConversationsLoaded;
  });

  useEffect(() => {
    const supabase = createClient();
    let cancelled = false;

    (async () => {
      const { data, error } = await supabase
        .from("conversations")
        .select(CONVERSATION_SELECT)
        .order("last_message_at", { ascending: false });

      if (cancelled) return;

      if (error) {
        // Supabase errors have non-enumerable properties — log fields explicitly
        console.error("Failed to fetch conversations:", {
          message: error.message,
          details: error.details,
          hint: error.hint,
          code: error.code,
        });
        setLoading(false);
        return;
      }

      onConversationsLoadedRef.current(normalizeConversations(data ?? []));
      setLoading(false);
    })();

    return () => {
      cancelled = true;
    };
    // `resyncToken` is included so the parent can force a refetch when
    // the realtime channel reconnects or the tab regains focus — catches
    // up on any events sent while the WS was disconnected or throttled.
  }, [resyncToken]);

  // Tag definitions for the filter picker — loaded once so labels/colours
  // stay stable regardless of which conversations happen to be loaded.
  useEffect(() => {
    const supabase = createClient();
    let cancelled = false;
    (async () => {
      const { data } = await supabase.from("tags").select("*").order("name");
      if (!cancelled && data) setTags(data as Tag[]);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Company options are derived from the loaded conversations — there's no
  // separate companies table, and only companies with a live conversation
  // are worth offering as an inbox filter.
  const companies = useMemo(() => {
    const set = new Set<string>();
    for (const c of conversations) {
      const co = c.contact?.company?.trim();
      if (co) set.add(co);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [conversations]);

  const tagsById = useMemo(() => {
    const m = new Map<string, Tag>();
    for (const t of tags) m.set(t.id, t);
    return m;
  }, [tags]);

  const filtered = useMemo(() => {
    let result = applyInboxFilter(conversations, filter, now);

    // Contact-based filters (tags via OR logic, exact company match).
    if (selectedTagIds.length > 0 || selectedCompany !== null) {
      result = result.filter((c) =>
        matchesContactFilters(c, {
          tagIds: selectedTagIds,
          company: selectedCompany,
        })
      );
    }

    if (search.trim()) {
      const q = search.toLowerCase();
      result = result.filter((c) => {
        const name = c.contact?.name?.toLowerCase() ?? "";
        const phone = c.contact?.phone?.toLowerCase() ?? "";
        const lastMsg = c.last_message_text?.toLowerCase() ?? "";
        return name.includes(q) || phone.includes(q) || lastMsg.includes(q);
      });
    }

    return result;
  }, [conversations, filter, now, search, selectedTagIds, selectedCompany]);

  const toggleTag = useCallback((id: string) => {
    setSelectedTagIds((prev) =>
      prev.includes(id) ? prev.filter((t) => t !== id) : [...prev, id]
    );
  }, []);

  const clearContactFilters = useCallback(() => {
    setSelectedTagIds([]);
    setSelectedCompany(null);
  }, []);

  const hasContactFilters = selectedTagIds.length > 0 || selectedCompany !== null;

  const isNarrowed =
    hasContactFilters || filter !== "all" || search.trim() !== "";

  const clearEverything = useCallback(() => {
    setSearch("");
    setFilter("all");
    clearContactFilters();
  }, [clearContactFilters]);

  const handleSearchChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      setSearch(e.target.value);
    },
    []
  );

  const handleSelect = useCallback(
    (conv: Conversation) => {
      onSelect(conv);
    },
    [onSelect]
  );

  const activeFilter = FILTER_OPTIONS.find((o) => o.value === filter);

  return (
    // w-full on mobile so the list occupies the whole viewport when it's
    // the single pane showing; fixed width on desktop where it shares the
    // row with the thread + contact sidebar.
    <div className="flex h-full w-full min-w-0 flex-col border-hairline lg:w-80 lg:border-r">
      {/* Title + search + filters */}
      <div className="space-y-3 px-4 pb-3 pt-4">
        <div className="flex min-h-10 items-center justify-between gap-2">
          <h1 className="section-title">{t("title")}</h1>
          {onNewConversation && (
            <GatedButton
              variant="ghost"
              size="icon"
              canAct={canSend}
              gateReason={tGate("reasons.sendMessages")}
              title={t("newMessage")}
              aria-label={t("newMessage")}
              onClick={onNewConversation}
              className="shrink-0"
            >
              <SquarePen className="size-[18px]" strokeWidth={1.8} />
            </GatedButton>
          )}
        </div>

        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 z-1 size-4 -translate-y-1/2 text-muted-foreground"
            strokeWidth={1.8}
          />
          <Input
            type="search"
            value={search}
            onChange={handleSearchChange}
            placeholder={t("searchPlaceholder")}
            aria-label={t("searchPlaceholder")}
            className="pl-9"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <DropdownMenu>
            <DropdownMenuTrigger
              className={cn(
                FILTER_PILL,
                filter === "all" ? FILTER_PILL_OFF : FILTER_PILL_ON,
              )}
            >
              <span className="truncate">{activeFilter?.label ?? t("filterAll")}</span>
              <ChevronDown className="size-3.5 shrink-0" strokeWidth={1.8} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-56">
              {FILTER_OPTIONS.map((opt) => (
                <DropdownMenuItem
                  key={opt.value}
                  onClick={() => setFilter(opt.value)}
                  className={cn(filter === opt.value && "font-semibold")}
                >
                  <span className="flex-1">{opt.label}</span>
                  {filter === opt.value && <Check strokeWidth={1.8} />}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>

          {tags.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger
                className={cn(
                  FILTER_PILL,
                  selectedTagIds.length > 0 ? FILTER_PILL_ON : FILTER_PILL_OFF,
                )}
              >
                {t("tags")}
                {selectedTagIds.length > 0 && (
                  <span className="font-semibold tabular-nums">
                    {selectedTagIds.length}
                  </span>
                )}
                <ChevronDown className="size-3.5 shrink-0" strokeWidth={1.8} />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="max-h-64 w-56">
                {tags.map((t) => (
                  <DropdownMenuCheckboxItem
                    key={t.id}
                    checked={selectedTagIds.includes(t.id)}
                    onCheckedChange={() => toggleTag(t.id)}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        className="size-2 shrink-0 rounded-full"
                        style={{ backgroundColor: t.color }}
                      />
                      <span className="truncate">{t.name}</span>
                    </span>
                  </DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}

          {companies.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger
                className={cn(
                  FILTER_PILL,
                  selectedCompany ? FILTER_PILL_ON : FILTER_PILL_OFF,
                )}
              >
                <span className="truncate">{selectedCompany ?? t("company")}</span>
                <ChevronDown className="size-3.5 shrink-0" strokeWidth={1.8} />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="max-h-64 w-56">
                <DropdownMenuItem
                  onClick={() => setSelectedCompany(null)}
                  className={cn(selectedCompany === null && "font-semibold")}
                >
                  <span className="flex-1">{t("allCompanies")}</span>
                  {selectedCompany === null && <Check strokeWidth={1.8} />}
                </DropdownMenuItem>
                {companies.map((co) => (
                  <DropdownMenuItem
                    key={co}
                    onClick={() => setSelectedCompany(co)}
                    className={cn(selectedCompany === co && "font-semibold")}
                  >
                    <span className="min-w-0 flex-1 truncate">{co}</span>
                    {selectedCompany === co && <Check strokeWidth={1.8} />}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>

        {hasContactFilters && (
          <div className="flex flex-wrap items-center gap-1.5">
            {selectedTagIds.map((id) => {
              const tag = tagsById.get(id);
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => toggleTag(id)}
                  className="inline-flex min-h-8 items-center gap-1.5 rounded-full bg-card-2 px-2.5 text-xs text-foreground transition-colors duration-200 hover:bg-muted pointer-coarse:min-h-11"
                >
                  <span
                    className="size-2 shrink-0 rounded-full"
                    style={{ backgroundColor: tag?.color ?? "var(--muted-foreground)" }}
                  />
                  <span className="max-w-24 truncate">{tag?.name ?? t("tags")}</span>
                  <X className="size-3.5" strokeWidth={1.8} />
                </button>
              );
            })}
            {selectedCompany && (
              <button
                type="button"
                onClick={() => setSelectedCompany(null)}
                className="inline-flex min-h-8 items-center gap-1.5 rounded-full bg-card-2 px-2.5 text-xs text-foreground transition-colors duration-200 hover:bg-muted pointer-coarse:min-h-11"
              >
                <span className="max-w-24 truncate">{selectedCompany}</span>
                <X className="size-3.5" strokeWidth={1.8} />
              </button>
            )}
            <button
              type="button"
              onClick={clearContactFilters}
              className="min-h-8 rounded-full px-2 text-xs font-medium text-muted-foreground transition-colors duration-200 hover:text-foreground pointer-coarse:min-h-11"
            >
              {t("clearAll")}
            </button>
          </div>
        )}
      </div>

      {/* Conversation Items.
          `min-h-0` is load-bearing: a flex child defaults to
          min-height:auto, so without it this ScrollArea grows to fit
          every conversation instead of shrinking to the remaining
          space — the list then overflows and gets clipped by the
          parent's overflow-hidden with no scrollbar (issue #229). */}
      <ScrollArea className="min-h-0 flex-1">
        {loading ? (
          <div className="space-y-2 px-2 pb-2" aria-hidden>
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="h-16 animate-pulse rounded-2xl bg-muted" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          isNarrowed && conversations.length > 0 ? (
            <EmptyState
              className="px-4"
              title={t("noConversations")}
              description={t("noConversationsHint")}
              action={
                <Button size="sm" variant="secondary" onClick={clearEverything}>
                  {t("showAll")}
                </Button>
              }
            />
          ) : emptyState ? (
            <>
              <div className="lg:hidden">{emptyState}</div>
              <p className="hidden px-4 py-2 text-sm text-muted-foreground lg:block">
                {t("emptyTitle")}
              </p>
            </>
          ) : (
            <EmptyState
              className="px-4"
              title={t("emptyTitle")}
              description={t("emptyHint")}
            />
          )
        ) : (
          <div className="flex flex-col gap-0.5 px-2 pb-2">
            {filtered.map((conv) => (
              <ConversationItem
                key={conv.id}
                conversation={conv}
                isActive={conv.id === activeConversationId}
                onSelect={handleSelect}
                t={t}
              />
            ))}
          </div>
        )}
      </ScrollArea>
    </div>
  );
}

interface ConversationItemProps {
  conversation: Conversation;
  isActive: boolean;
  onSelect: (conversation: Conversation) => void;
  t: ReturnType<typeof useTranslations>;
}

function ConversationItem({
  conversation,
  isActive,
  onSelect,
  t,
}: ConversationItemProps) {
  const locale = useLocale();
  const tThread = useTranslations("Inbox.messageThread");
  const contact = conversation.contact;
  const displayName = contact?.name || contact?.phone || t("unknown");
  const initials = displayName.charAt(0).toUpperCase();

  const handleClick = useCallback(() => {
    onSelect(conversation);
  }, [onSelect, conversation]);

  // Hora para hoje, "Ontem", e a data para o que é mais antigo.
  const lastAt = conversation.last_message_at
    ? new Date(conversation.last_message_at)
    : null;
  const when = !lastAt
    ? ""
    : isToday(lastAt)
      ? new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(lastAt)
      : isYesterday(lastAt)
        ? tThread("yesterday")
        : new Intl.DateTimeFormat(locale, { day: "2-digit", month: "2-digit" }).format(lastAt);
  const unread = conversation.unread_count > 0;

  return (
    <button
      type="button"
      onClick={handleClick}
      aria-current={isActive ? "true" : undefined}
      className={cn(
        "flex min-h-16 w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition-colors duration-200",
        isActive ? "bg-azul-soft" : "hover:bg-muted/50",
      )}
    >
      {/* Avatar */}
      <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-semibold text-foreground">
        {contact?.avatar_url ? (
          <img
            src={contact.avatar_url}
            alt={displayName}
            className="size-10 rounded-full object-cover"
          />
        ) : (
          initials
        )}
      </div>

      {/* Content */}
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <span className="truncate text-sm font-semibold text-foreground">
            {displayName}
          </span>
          <span className="shrink-0 text-[12px] tabular-nums text-muted-foreground">
            {when}
          </span>
        </div>
        <div className="mt-0.5 flex items-center justify-between gap-2">
          <p
            className={cn(
              "truncate text-xs",
              unread ? "font-medium text-foreground" : "text-muted-foreground",
            )}
          >
            {conversation.last_message_text || t("noMessagesYet")}
          </p>
          <div className="flex shrink-0 items-center gap-2">
            {/* Aberta é o normal e não ganha etiqueta. */}
            {conversation.status === "pending" && (
              <StatusChip tone="warn" className="text-[12px]">
                {tThread("statusPending")}
              </StatusChip>
            )}
            {conversation.status === "closed" && (
              <StatusChip className="text-[12px]">{tThread("statusClosed")}</StatusChip>
            )}
            {unread && (
              <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-azul px-1.5 text-[12px] font-semibold tabular-nums text-white">
                {conversation.unread_count}
                <span className="sr-only"> {t("unreadLabel")}</span>
              </span>
            )}
          </div>
        </div>
      </div>
    </button>
  );
}
