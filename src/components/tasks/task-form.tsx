"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { ContactPicker, type PickedContact } from "@/components/shared/contact-picker";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/use-auth";
import { createClient } from "@/lib/supabase/client";
import { memberName, TEAM_COLUMNS } from "@/lib/team";
import { combineLocalDateTime, toDateInput, toTimeInput } from "@/lib/visits/time";
import type { Profile, Property, Task } from "@/types";

type PropertyOption = Pick<Property, "id" | "code" | "title">;

interface TaskFormProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  task?: Task | null;
  canEdit: boolean;
  onSaved: () => void;
}

const SELECT_CLASS = "field field-select w-full";
const LABEL_CLASS = "text-xs text-muted-foreground";

// Tarefa com dia e sem hora vence no fim do expediente, não à meia-noite.
const DEFAULT_DUE_TIME = "18:00";

export function TaskForm({ open, onOpenChange, task, canEdit, onSaved }: TaskFormProps) {
  const t = useTranslations("Tasks.form");
  const supabase = createClient();
  const { accountId, user } = useAuth();
  const isEdit = !!task;

  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [assignedTo, setAssignedTo] = useState("");
  const [contact, setContact] = useState<PickedContact | null>(null);
  const [propertyId, setPropertyId] = useState("");

  const [properties, setProperties] = useState<PropertyOption[]>([]);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!open) return;
    setConfirmDelete(false);
    if (task) {
      const due = task.due_at ? new Date(task.due_at) : null;
      setTitle(task.title);
      setNotes(task.notes ?? "");
      setDate(due ? toDateInput(due) : "");
      setTime(due ? toTimeInput(due) : "");
      setAssignedTo(task.assigned_to ?? "");
      setContact(task.contact ?? null);
      setPropertyId(task.property_id ?? "");
    } else {
      setTitle("");
      setNotes("");
      setDate("");
      setTime("");
      setAssignedTo(user?.id ?? "");
      setContact(null);
      setPropertyId("");
    }
  }, [open, task, user?.id]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      const [props, team] = await Promise.all([
        supabase.from("properties").select("id, code, title").order("code").limit(1000),
        supabase.from("profiles").select(TEAM_COLUMNS).order("full_name"),
      ]);
      if (cancelled) return;
      setProperties((props.data ?? []) as PropertyOption[]);
      setProfiles((team.data ?? []) as Profile[]);
    })();
    return () => {
      cancelled = true;
    };
    // O cliente do Supabase é estável durante a vida do componente.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canEdit) return;
    if (!title.trim()) {
      toast.error(t("toastTitleRequired"));
      return;
    }

    let dueAt: string | null = null;
    if (date) {
      const due = combineLocalDateTime(date, time || DEFAULT_DUE_TIME);
      if (!due) {
        toast.error(t("toastInvalidDue"));
        return;
      }
      dueAt = due.toISOString();
    } else if (time) {
      toast.error(t("toastInvalidDue"));
      return;
    }

    const payload = {
      title: title.trim(),
      notes: notes.trim() || null,
      due_at: dueAt,
      assigned_to: assignedTo || null,
      contact_id: contact?.id ?? null,
      property_id: propertyId || null,
    };

    setSaving(true);
    let error: { code?: string } | null = null;
    if (task) {
      ({ error } = await supabase.from("tasks").update(payload).eq("id", task.id));
    } else {
      if (!accountId) {
        toast.error(t("toastNotLinked"));
        setSaving(false);
        return;
      }
      ({ error } = await supabase
        .from("tasks")
        .insert({ ...payload, account_id: accountId, created_by: user?.id ?? null }));
    }
    setSaving(false);

    if (error) {
      toast.error(t("toastFailedSave"));
      return;
    }
    toast.success(task ? t("toastSaved") : t("toastCreated"));
    onOpenChange(false);
    onSaved();
  }

  async function handleDelete() {
    if (!task || !canEdit) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setDeleting(true);
    const { error } = await supabase.from("tasks").delete().eq("id", task.id);
    setDeleting(false);
    if (error) {
      toast.error(t("toastFailedDelete"));
      return;
    }
    toast.success(t("toastDeleted"));
    onOpenChange(false);
    onSaved();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[92dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl">
        <DialogHeader className="shrink-0 px-5 pb-4 pr-14 pt-5 sm:px-6 sm:pr-14 sm:pt-6">
          <DialogTitle>{isEdit ? t("titleEdit") : t("titleNew")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>

        {/* Só o miolo rola: salvar fica sempre à vista no rodapé. */}
        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="grid min-h-0 flex-1 content-start gap-4 overflow-y-auto overscroll-contain px-5 pb-5 pt-1 sm:px-6">
            <div className="grid gap-2">
              <Label htmlFor="task-title" className={LABEL_CLASS}>
                {t("title")}
              </Label>
              <Input
                id="task-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={t("titlePlaceholder")}
                maxLength={200}
                disabled={!canEdit}
              />
            </div>

            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
              <div className="grid gap-2">
                <Label htmlFor="task-date" className={LABEL_CLASS}>
                  {t("dueDate")}
                </Label>
                <Input
                  id="task-date"
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  disabled={!canEdit}
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="task-time" className={LABEL_CLASS}>
                  {t("dueTime")}
                </Label>
                <Input
                  id="task-time"
                  type="time"
                  value={time}
                  onChange={(e) => setTime(e.target.value)}
                  disabled={!canEdit}
                />
              </div>
              <div className="grid gap-2 max-sm:col-span-2">
                <Label htmlFor="task-assignee" className={LABEL_CLASS}>
                  {t("assignee")}
                </Label>
                <select
                  id="task-assignee"
                  value={assignedTo}
                  onChange={(e) => setAssignedTo(e.target.value)}
                  disabled={!canEdit}
                  className={SELECT_CLASS}
                >
                  <option value="">{t("assigneeNone")}</option>
                  {profiles.map((p) => (
                    <option key={p.user_id} value={p.user_id}>
                      {memberName(p)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="grid content-start gap-2">
                <Label className={LABEL_CLASS}>{t("contact")}</Label>
                <ContactPicker
                  value={contact}
                  onChange={setContact}
                  disabled={!canEdit}
                  ariaLabel={t("contact")}
                  placeholder={t("contactSearchPlaceholder")}
                  emptyText={t("contactNone")}
                  removeLabel={t("contactRemove")}
                />
              </div>
              <div className="grid content-start gap-2">
                <Label htmlFor="task-property" className={LABEL_CLASS}>
                  {t("property")}
                </Label>
                <select
                  id="task-property"
                  value={propertyId}
                  onChange={(e) => setPropertyId(e.target.value)}
                  disabled={!canEdit}
                  className={SELECT_CLASS}
                >
                  <option value="">{t("propertyNone")}</option>
                  {properties.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title ? `${p.code} · ${p.title}` : p.code}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid gap-2">
              <Label htmlFor="task-notes" className={LABEL_CLASS}>
                {t("notes")}
              </Label>
              <Textarea
                id="task-notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                disabled={!canEdit}
              />
            </div>
          </div>

          <DialogFooter className="shrink-0 flex-row flex-wrap items-center justify-end border-t border-hairline px-5 py-4 sm:px-6">
            {isEdit && canEdit && (
              <Button
                type="button"
                variant="destructive"
                onClick={handleDelete}
                disabled={deleting || saving}
                className="mr-auto"
              >
                {deleting ? t("deleting") : confirmDelete ? t("confirmDelete") : t("delete")}
              </Button>
            )}
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              {t("cancel")}
            </Button>
            {canEdit && (
              <Button type="submit" disabled={saving || deleting}>
                {saving ? t("saving") : isEdit ? t("save") : t("create")}
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
