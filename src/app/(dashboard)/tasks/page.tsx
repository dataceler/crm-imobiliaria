"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, Plus } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";

import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { TaskForm } from "@/components/tasks/task-form";
import { Button } from "@/components/ui/button";
import { GatedButton } from "@/components/ui/gated-button";
import { Segmented } from "@/components/ui/segmented";
import { StatusChip } from "@/components/ui/status-chip";
import { useAuth } from "@/hooks/use-auth";
import { useCan } from "@/hooks/use-can";
import { createClient } from "@/lib/supabase/client";
import { compareTasks, taskDueState, type TaskDueState } from "@/lib/tasks/due";
import { indexByUserId, memberName, TEAM_COLUMNS } from "@/lib/team";
import { cn } from "@/lib/utils";
import type { Profile, Task } from "@/types";

// Ordem dos grupos na tela: o que já venceu vem primeiro.
type TaskGroup = TaskDueState | "done";
const GROUP_ORDER: TaskGroup[] = ["overdue", "today", "upcoming", "none", "done"];

const LOAD_LIMIT = 500;
const TASK_SELECT =
  "*, contact:contacts(id, name, phone), property:properties(id, code, title), deal:deals(id, title)";

export default function TasksPage() {
  const t = useTranslations("Tasks");
  const locale = useLocale();
  const tGate = useTranslations("GatedButton");
  const supabase = useMemo(() => createClient(), []);
  const { user } = useAuth();
  const canEdit = useCan("send-messages");

  const [tasks, setTasks] = useState<Task[]>([]);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<"open" | "done" | "all">("open");
  const [ownerFilter, setOwnerFilter] = useState("mine");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Task | null>(null);

  const fetchTasks = useCallback(async () => {
    const [tasksRes, teamRes] = await Promise.all([
      supabase
        .from("tasks")
        .select(TASK_SELECT)
        .order("created_at", { ascending: false })
        .limit(LOAD_LIMIT),
      supabase.from("profiles").select(TEAM_COLUMNS).order("full_name"),
    ]);
    if (tasksRes.error) {
      toast.error(t("page.loadFailed"));
    } else {
      setTasks((tasksRes.data ?? []) as Task[]);
    }
    setProfiles((teamRes.data ?? []) as Profile[]);
    setLoading(false);
  }, [supabase, t]);

  useEffect(() => {
    // Carga inicial: o estado só muda depois da resposta do banco.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchTasks();
  }, [fetchTasks]);

  const team = useMemo(() => indexByUserId(profiles), [profiles]);

  const visible = useMemo(() => {
    return tasks
      .filter((task) => {
        if (statusFilter !== "all" && task.status !== statusFilter) return false;
        if (ownerFilter === "mine") return task.assigned_to === user?.id;
        if (ownerFilter === "unassigned") return task.assigned_to == null;
        if (ownerFilter) return task.assigned_to === ownerFilter;
        return true;
      })
      .sort(compareTasks);
  }, [tasks, statusFilter, ownerFilter, user?.id]);

  const groups = useMemo(() => {
    const now = new Date();
    const byGroup = new Map<TaskGroup, Task[]>();
    for (const task of visible) {
      const key: TaskGroup = task.status === "done" ? "done" : taskDueState(task.due_at, now);
      byGroup.set(key, [...(byGroup.get(key) ?? []), task]);
    }
    return GROUP_ORDER.flatMap((key) => {
      const items = byGroup.get(key);
      return items ? [{ key, items }] : [];
    });
  }, [visible]);

  function openNew() {
    setEditing(null);
    setFormOpen(true);
  }

  async function toggleDone(task: Task) {
    const status = task.status === "done" ? "open" : "done";
    const { data, error } = await supabase
      .from("tasks")
      .update({ status })
      .eq("id", task.id)
      .select("status, completed_at")
      .single();
    if (error || !data) {
      toast.error(t("page.toggleFailed"));
      return;
    }
    setTasks((prev) =>
      prev.map((item) =>
        item.id === task.id
          ? { ...item, status: data.status, completed_at: data.completed_at }
          : item,
      ),
    );
    // A tarefa concluída some da lista de abertas: o aviso confirma e desfaz.
    if (status === "done") {
      toast.success(t("page.completedToast"), {
        action: { label: t("page.undo"), onClick: () => toggleDone({ ...task, status }) },
      });
    }
  }

  const dueFormat = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      }),
    [locale],
  );
  const timeFormat = useMemo(
    () => new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }),
    [locale],
  );

  function dueLabel(task: Task, group: TaskGroup) {
    if (!task.due_at) return group === "done" ? null : t("page.noDue");
    const due = new Date(task.due_at);
    if (group === "overdue") {
      return (
        <StatusChip tone="error">
          {t("page.overdueSince", { date: dueFormat.format(due) })}
        </StatusChip>
      );
    }
    if (group === "today") return t("page.todayAt", { time: timeFormat.format(due) });
    return dueFormat.format(due);
  }

  const addAction = canEdit ? (
    <Button variant="secondary" onClick={openNew}>
      {tasks.length === 0 ? t("page.addFirst") : t("page.addBtn")}
    </Button>
  ) : undefined;
  const nothingForMe = ownerFilter === "mine" && statusFilter === "open";

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("page.title")}
        description={t("page.subtitle")}
        actions={
          <GatedButton canAct={canEdit} gateReason={tGate("reasons.manageTasks")} onClick={openNew}>
            <Plus className="size-4" strokeWidth={1.8} />
            {t("page.addBtn")}
          </GatedButton>
        }
      />

      {loading || tasks.length > 0 ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <Segmented
            aria-label={t("page.filterStatus")}
            options={[
              { value: "open", label: t("page.open") },
              { value: "done", label: t("page.done") },
              { value: "all", label: t("page.all") },
            ]}
            value={statusFilter}
            onChange={setStatusFilter}
          />
          <select
            value={ownerFilter}
            onChange={(e) => setOwnerFilter(e.target.value)}
            aria-label={t("page.filterOwner")}
            className="field field-select sm:ml-auto"
          >
            <option value="mine">{t("page.mine")}</option>
            <option value="">{t("page.everyone")}</option>
            <option value="unassigned">{t("page.unassigned")}</option>
            {profiles
              .filter((p) => p.user_id !== user?.id)
              .map((p) => (
                <option key={p.user_id} value={p.user_id}>
                  {memberName(p)}
                </option>
              ))}
          </select>
        </div>
      ) : null}

      {loading ? (
        <div className="space-y-2" aria-hidden>
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-14 animate-pulse rounded-2xl bg-muted" />
          ))}
        </div>
      ) : visible.length === 0 ? (
        <section className="glass rounded-3xl">
          {tasks.length === 0 ? (
            <EmptyState
              title={t("page.empty")}
              description={t("page.emptyHint")}
              action={addAction}
            />
          ) : nothingForMe ? (
            <EmptyState
              title={t("page.emptyMine")}
              description={t("page.emptyMineHint")}
              action={addAction}
            />
          ) : (
            <EmptyState title={t("page.emptyFiltered")} description={t("page.emptyFilteredHint")} />
          )}
        </section>
      ) : (
        groups.map(({ key, items }) => (
          <section key={key} className="space-y-3">
            <h2 className="section-title">
              {t(`page.groups.${key}`)}
              <span className="ml-2 font-normal tabular-nums text-muted-foreground">
                {items.length}
              </span>
            </h2>
            <ul className="glass divide-y divide-hairline overflow-hidden rounded-3xl">
              {items.map((task) => {
                const done = task.status === "done";
                const assignee = task.assigned_to ? team.get(task.assigned_to) : null;
                const about = [
                  task.contact ? task.contact.name || task.contact.phone : null,
                  task.property ? task.property.code : null,
                  // O título do negócio costuma já trazer o nome do cliente.
                  task.deal && task.deal.title !== task.contact?.name ? task.deal.title : null,
                ]
                  .filter(Boolean)
                  .join(" · ");
                return (
                  <li
                    key={task.id}
                    className="flex items-start pl-2 transition-colors duration-200 hover:bg-muted/50 sm:items-center"
                  >
                    <button
                      type="button"
                      onClick={() => toggleDone(task)}
                      disabled={!canEdit}
                      aria-pressed={done}
                      aria-label={`${done ? t("page.reopen") : t("page.complete")}: ${task.title}`}
                      title={done ? t("page.reopen") : t("page.complete")}
                      className="group mt-1 flex size-11 shrink-0 items-center justify-center rounded-full disabled:opacity-50 sm:mt-0"
                    >
                      <span
                        className={cn(
                          "flex size-[22px] items-center justify-center rounded-full border transition-colors duration-200",
                          done
                            ? "border-status-good bg-status-good text-white"
                            : "border-input bg-card-2 text-transparent group-hover:border-status-good group-hover:text-status-good",
                        )}
                      >
                        <Check className="size-3.5" strokeWidth={3} />
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditing(task);
                        setFormOpen(true);
                      }}
                      className="flex min-h-14 min-w-0 flex-1 flex-col justify-center gap-1 py-3.5 pl-1 pr-5 text-left sm:flex-row sm:items-center sm:justify-start sm:gap-4"
                    >
                      <span className="block min-w-0 max-w-full sm:flex-1">
                        <span
                          className={cn(
                            "line-clamp-2 text-sm font-medium",
                            done ? "text-muted-foreground line-through" : "text-foreground",
                          )}
                        >
                          {task.title}
                        </span>
                        {about ? (
                          <span className="block truncate text-xs text-muted-foreground">
                            {about}
                          </span>
                        ) : null}
                      </span>
                      <span className="flex min-w-0 max-w-full flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground sm:shrink-0 sm:flex-nowrap sm:gap-x-4">
                        <span className="truncate sm:w-36">
                          {assignee ? memberName(assignee) : t("page.noAssignee")}
                        </span>
                        <span className="tabular-nums sm:w-44 sm:text-right">
                          {dueLabel(task, key)}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))
      )}

      <TaskForm
        open={formOpen}
        onOpenChange={setFormOpen}
        task={editing}
        canEdit={canEdit}
        onSaved={fetchTasks}
      />
    </div>
  );
}
