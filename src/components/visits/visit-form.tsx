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
import {
  DEFAULT_VISIT_DURATION,
  VISIT_DURATIONS,
  VISIT_STATUSES,
  type VisitStatus,
} from "@/lib/visits/options";
import {
  addMinutes,
  combineLocalDateTime,
  durationMinutes,
  toDateInput,
  toTimeInput,
  visitConflictFromError,
  type VisitConflict,
} from "@/lib/visits/time";
import type { Profile, Property, Visit } from "@/types";

type PropertyOption = Pick<Property, "id" | "code" | "title">;

/** Dados que chegam prontos quando a visita nasce de um negócio. */
export interface VisitPreset {
  propertyId?: string;
  dealId?: string;
  contact?: PickedContact | null;
}

interface VisitFormProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  visit?: Visit | null;
  preset?: VisitPreset | null;
  canEdit: boolean;
  onSaved: () => void;
}

const SELECT_CLASS = "field field-select w-full";
const LABEL_CLASS = "text-xs text-muted-foreground";

export function VisitForm({
  open,
  onOpenChange,
  visit,
  preset,
  canEdit,
  onSaved,
}: VisitFormProps) {
  const t = useTranslations("Visits.form");
  const tStatus = useTranslations("Visits.statuses");
  const supabase = createClient();
  const { accountId, user } = useAuth();
  const isEdit = !!visit;

  const [propertyId, setPropertyId] = useState("");
  const [contact, setContact] = useState<PickedContact | null>(null);
  const [agentId, setAgentId] = useState("");
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [duration, setDuration] = useState<number>(DEFAULT_VISIT_DURATION);
  const [status, setStatus] = useState<VisitStatus>("scheduled");
  const [notes, setNotes] = useState("");
  const [feedback, setFeedback] = useState("");

  const [properties, setProperties] = useState<PropertyOption[]>([]);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  // Horário recusado pelo banco: o aviso fica na tela até a pessoa mudar algo.
  const [conflict, setConflict] = useState<VisitConflict | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Preenche o formulário toda vez que ele abre.
  useEffect(() => {
    if (!open) return;
    setConfirmDelete(false);
    setConflict(null);
    if (visit) {
      const start = new Date(visit.scheduled_at);
      setPropertyId(visit.property_id ?? "");
      setContact(visit.contact ?? null);
      setAgentId(visit.agent_id ?? "");
      setDate(toDateInput(start));
      setTime(toTimeInput(start));
      setDuration(durationMinutes(visit.scheduled_at, visit.ends_at));
      setStatus(visit.status);
      setNotes(visit.notes ?? "");
      setFeedback(visit.feedback ?? "");
    } else {
      setPropertyId(preset?.propertyId ?? "");
      setContact(preset?.contact ?? null);
      // Quem agenda costuma ser quem acompanha.
      setAgentId(user?.id ?? "");
      setDate("");
      setTime("");
      setDuration(DEFAULT_VISIT_DURATION);
      setStatus("scheduled");
      setNotes("");
      setFeedback("");
    }
  }, [open, visit, preset, user?.id]);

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

  // Durações fora da lista (visita antiga ou criada por outro caminho)
  // continuam aparecendo no seletor.
  const durationOptions = (VISIT_DURATIONS as readonly number[]).includes(duration)
    ? [...VISIT_DURATIONS]
    : [...VISIT_DURATIONS, duration].sort((a, b) => a - b);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canEdit) return;

    if (!propertyId) {
      toast.error(t("toastPropertyRequired"));
      return;
    }
    const start = combineLocalDateTime(date, time);
    if (!start) {
      toast.error(t("toastDateRequired"));
      return;
    }

    const payload = {
      property_id: propertyId,
      contact_id: contact?.id ?? null,
      agent_id: agentId || null,
      scheduled_at: start.toISOString(),
      ends_at: addMinutes(start, duration).toISOString(),
      status,
      notes: notes.trim() || null,
      feedback: feedback.trim() || null,
    };

    setConflict(null);
    setSaving(true);
    let error: { code?: string; message?: string } | null = null;
    if (visit) {
      ({ error } = await supabase.from("visits").update(payload).eq("id", visit.id));
    } else {
      if (!accountId) {
        toast.error(t("toastNotLinked"));
        setSaving(false);
        return;
      }
      ({ error } = await supabase.from("visits").insert({
        ...payload,
        account_id: accountId,
        deal_id: preset?.dealId ?? null,
        created_by: user?.id ?? null,
      }));
    }
    setSaving(false);

    if (error) {
      const refused = visitConflictFromError(error);
      setConflict(refused);
      if (!refused) toast.error(t("toastFailedSave"));
      return;
    }
    toast.success(visit ? t("toastSaved") : t("toastCreated"));
    onOpenChange(false);
    onSaved();
  }

  async function handleDelete() {
    if (!visit || !canEdit) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setDeleting(true);
    const { error } = await supabase.from("visits").delete().eq("id", visit.id);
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
              <Label htmlFor="visit-property" className={LABEL_CLASS}>
                {t("property")}
              </Label>
              <select
                id="visit-property"
                value={propertyId}
                onChange={(e) => {
                  setPropertyId(e.target.value);
                  setConflict(null);
                }}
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

            <div className="grid gap-2">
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

            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
              <div className="grid gap-2">
                <Label htmlFor="visit-date" className={LABEL_CLASS}>
                  {t("date")}
                </Label>
                <Input
                  id="visit-date"
                  type="date"
                  value={date}
                  onChange={(e) => {
                    setDate(e.target.value);
                    setConflict(null);
                  }}
                  disabled={!canEdit}
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="visit-time" className={LABEL_CLASS}>
                  {t("time")}
                </Label>
                <Input
                  id="visit-time"
                  type="time"
                  aria-invalid={conflict ? true : undefined}
                  value={time}
                  onChange={(e) => {
                    setTime(e.target.value);
                    setConflict(null);
                  }}
                  disabled={!canEdit}
                />
              </div>
              <div className="grid gap-2 max-sm:col-span-2">
                <Label htmlFor="visit-duration" className={LABEL_CLASS}>
                  {t("duration")}
                </Label>
                <select
                  id="visit-duration"
                  value={duration}
                  onChange={(e) => {
                    setDuration(Number(e.target.value));
                    setConflict(null);
                  }}
                  disabled={!canEdit}
                  className={SELECT_CLASS}
                >
                  {durationOptions.map((minutes) => (
                    <option key={minutes} value={minutes}>
                      {t("durationOption", { minutes })}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="grid gap-2">
                <Label htmlFor="visit-agent" className={LABEL_CLASS}>
                  {t("agent")}
                </Label>
                <select
                  id="visit-agent"
                  value={agentId}
                  onChange={(e) => {
                    setAgentId(e.target.value);
                    setConflict(null);
                  }}
                  disabled={!canEdit}
                  className={SELECT_CLASS}
                >
                  <option value="">{t("agentNone")}</option>
                  {profiles.map((p) => (
                    <option key={p.user_id} value={p.user_id}>
                      {memberName(p)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="visit-status" className={LABEL_CLASS}>
                  {t("status")}
                </Label>
                <select
                  id="visit-status"
                  value={status}
                  onChange={(e) => {
                    setStatus(e.target.value as VisitStatus);
                    setConflict(null);
                  }}
                  disabled={!canEdit}
                  className={SELECT_CLASS}
                >
                  {VISIT_STATUSES.map((value) => (
                    <option key={value} value={value}>
                      {tStatus(value)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid gap-2">
              <Label htmlFor="visit-notes" className={LABEL_CLASS}>
                {t("notes")}
              </Label>
              <Textarea
                id="visit-notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={t("notesPlaceholder")}
                disabled={!canEdit}
              />
            </div>

            {isEdit && (
              <div className="grid gap-2">
                <Label htmlFor="visit-feedback" className={LABEL_CLASS}>
                  {t("feedback")}
                </Label>
                <Textarea
                  id="visit-feedback"
                  value={feedback}
                  onChange={(e) => setFeedback(e.target.value)}
                  placeholder={t("feedbackPlaceholder")}
                  disabled={!canEdit}
                />
              </div>
            )}
          </div>

          {conflict ? (
            <div
              role="alert"
              className="mx-5 mb-4 shrink-0 rounded-2xl bg-destructive/10 px-4 py-3 sm:mx-6"
            >
              <p className="text-sm font-semibold text-destructive">{t("conflictTitle")}</p>
              <p className="mt-0.5 text-sm text-foreground">
                {conflict === "agent" ? t("toastConflictAgent") : t("toastConflictProperty")}
              </p>
            </div>
          ) : null}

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
