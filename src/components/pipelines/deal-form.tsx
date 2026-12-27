"use client";

import { useState, useEffect, useId, useRef, type ReactNode } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { CURRENCIES } from "@/lib/currency";
import { contactSearchFilter } from "@/lib/contacts/search-filter";
import {
  CONTACT_PICKER_LIMIT,
  withSelectedContact,
} from "@/lib/contacts/contact-picker";
import { memberName, TEAM_COLUMNS } from "@/lib/team";
import type { Contact, Conversation, Deal, DealStatus, PipelineStage, Profile, Property } from "@/types";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Check,
  X,
  Trash2,
  MessageSquare,
  CalendarClock,
  Loader2,
} from "lucide-react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { StatusChip } from "@/components/ui/status-chip";
import { DealLeadPanel } from "@/components/leads/deal-lead-panel";

interface DealFormProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  deal?: Deal | null;
  pipelineId: string;
  stages: PipelineStage[];
  defaultStageId?: string;
  onSaved: () => void;
}

export function DealForm({
  open,
  onOpenChange,
  deal,
  pipelineId,
  stages,
  defaultStageId,
  onSaved,
}: DealFormProps) {
  const t = useTranslations("Pipelines.form");
  const uid = useId();
  const supabase = createClient();
  const { accountId, defaultCurrency } = useAuth();

  const [title, setTitle] = useState("");
  const [value, setValue] = useState("");
  const [currency, setCurrency] = useState(defaultCurrency);
  const [contactId, setContactId] = useState("");
  const [stageId, setStageId] = useState("");
  const [assignedTo, setAssignedTo] = useState("");
  // CRM Imob: imóvel de interesse do negócio.
  const [propertyId, setPropertyId] = useState("");
  const [propertyOptions, setPropertyOptions] = useState<
    Array<Pick<Property, "id" | "code" | "title">>
  >([]);
  const [expectedCloseDate, setExpectedCloseDate] = useState("");
  const [notes, setNotes] = useState("");

  const [contacts, setContacts] = useState<Contact[]>([]);
  const [contactSearch, setContactSearch] = useState("");
  const [pickedContact, setPickedContact] = useState<Contact | null>(null);
  const contactSearchSeq = useRef(0);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [linkedConversation, setLinkedConversation] =
    useState<Conversation | null>(null);

  const [saving, setSaving] = useState(false);
  const [statusAction, setStatusAction] = useState<DealStatus | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Reset the form fields every time the sheet opens or its input
  // props change. This is a legitimate prop-driven sync; the rule is
  // over-cautious here, hence the block-level disable.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!open) return;
    setConfirmDelete(false);
    setContactSearch("");
    setPickedContact(deal?.contact ?? null);
    if (deal) {
      setTitle(deal.title);
      setValue(String(deal.value ?? ""));
      setCurrency(deal.currency || defaultCurrency);
      // contact_id is nullable when the contact has been deleted
      // (migration 004: ON DELETE SET NULL). "" means "no selection".
      setContactId(deal.contact_id ?? "");
      setStageId(deal.stage_id);
      setAssignedTo(deal.assigned_to ?? "");
      setPropertyId(deal.property_id ?? "");
      setExpectedCloseDate(deal.expected_close_date ?? "");
      setNotes(deal.notes ?? "");
    } else {
      setTitle("");
      setValue("");
      setCurrency(defaultCurrency);
      setContactId("");
      setStageId(defaultStageId || stages[0]?.id || "");
      setAssignedTo("");
      setPropertyId("");
      setExpectedCloseDate("");
      setNotes("");
    }
  }, [open, deal, defaultStageId, stages, defaultCurrency]);
  /* eslint-enable react-hooks/set-state-in-effect */

  // Load supporting data once the sheet is open
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      const [p, props] = await Promise.all([
        supabase.from("profiles").select(TEAM_COLUMNS).order("full_name"),
        supabase
          .from("properties")
          .select("id, code, title")
          .order("code")
          .limit(1000),
      ]);
      if (cancelled) return;
      setProfiles((p.data ?? []) as Profile[]);
      setPropertyOptions(
        (props.data ?? []) as Array<Pick<Property, "id" | "code" | "title">>,
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [open, supabase]);

  useEffect(() => {
    if (!open || !accountId) return;
    const seq = ++contactSearchSeq.current;
    const timer = setTimeout(async () => {
      let query = supabase
        .from("contacts")
        .select("*")
        .eq("account_id", accountId)
        .order("name")
        .limit(CONTACT_PICKER_LIMIT);
      const filter = contactSearchFilter(contactSearch);
      if (filter) query = query.or(filter);
      const { data, error } = await query;
      if (seq !== contactSearchSeq.current || error) return;
      setContacts((data ?? []) as Contact[]);
    }, contactSearch ? 250 : 0);
    return () => clearTimeout(timer);
  }, [open, accountId, contactSearch, supabase]);

  const contactOptions = withSelectedContact(
    contacts,
    contacts.find((c) => c.id === contactId) ??
      (pickedContact?.id === contactId ? pickedContact : null),
  );

  // Fetch linked conversation for the selected contact (newest open one).
  // Clearing on no-selection is sync with prop state; the populated
  // case runs setLinkedConversation inside the async fetch callback.
  useEffect(() => {
    if (!open || !contactId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setLinkedConversation(null);
      return;
    }
    let cancelled = false;
    (async () => {
      const { data } = await supabase
        .from("conversations")
        .select("*")
        .eq("contact_id", contactId)
        .order("last_message_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (cancelled) return;
      setLinkedConversation((data as Conversation | null) ?? null);
    })();
    return () => {
      cancelled = true;
    };
  }, [open, contactId, supabase]);

  async function handleSave() {
    if (!title.trim() || !contactId || !stageId) {
      toast.error(t("toastRequired"));
      return;
    }
    setSaving(true);

    const payload = {
      title: title.trim(),
      value: parseFloat(value) || 0,
      currency,
      contact_id: contactId,
      pipeline_id: pipelineId,
      stage_id: stageId,
      assigned_to: assignedTo || null,
      property_id: propertyId || null,
      notes: notes.trim() || null,
      expected_close_date: expectedCloseDate || null,
    };

    if (deal) {
      const { error } = await supabase
        .from("deals")
        .update(payload)
        .eq("id", deal.id);
      if (error) {
        toast.error(t("toastFailedSave"));
        setSaving(false);
        return;
      }
    } else {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const user = session?.user;
      if (!user) {
        toast.error(t("toastNotSignedIn"));
        setSaving(false);
        return;
      }
      if (!accountId) {
        toast.error(t("toastNotLinked"));
        setSaving(false);
        return;
      }
      const { error } = await supabase
        .from("deals")
        .insert({ ...payload, user_id: user.id, account_id: accountId, status: "open" });
      if (error) {
        toast.error(t("toastFailedCreate"));
        setSaving(false);
        return;
      }
    }

    setSaving(false);
    toast.success(deal ? t("toastUpdated") : t("toastCreated"));
    onOpenChange(false);
    onSaved();
  }

  async function handleStatusChange(status: DealStatus) {
    if (!deal) return;
    setStatusAction(status);
    const { error } = await supabase
      .from("deals")
      .update({ status })
      .eq("id", deal.id);
    setStatusAction(null);
    if (error) {
      toast.error(t("toastFailedStatus"));
      return;
    }
    toast.success(
      status === "won" ? t("toastMarkedWon") : status === "lost" ? t("toastMarkedLost") : t("toastReopened"),
    );
    onOpenChange(false);
    onSaved();
  }

  async function handleDelete() {
    if (!deal) return;
    setDeleting(true);
    const { error } = await supabase.from("deals").delete().eq("id", deal.id);
    setDeleting(false);
    if (error) {
      toast.error(t("toastFailedDelete"));
      return;
    }
    toast.success(t("toastDeleted"));
    setConfirmDelete(false);
    onOpenChange(false);
    onSaved();
  }

  const stageField = (
    <Field id={`${uid}-stage`} label={t("stage")} hint={deal ? t("stageHint") : undefined}>
      <select
        id={`${uid}-stage`}
        value={stageId}
        onChange={(e) => setStageId(e.target.value)}
        className="field field-select w-full"
      >
        {stages.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
    </Field>
  );

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-lg"
      >
        <div className="flex h-full min-h-0 flex-col">
          <SheetHeader className="border-b border-hairline py-4 pr-14">
            <SheetTitle className="text-[1.1875rem] font-semibold tracking-[-0.014em]">
              {deal ? t("editDeal") : t("newDeal")}
            </SheetTitle>
          </SheetHeader>

          <div className="flex-1 space-y-6 overflow-y-auto p-5">
            {/* Mudar de etapa sem arrastar: é o primeiro campo do negócio aberto. */}
            {deal && stageField}

            {/* CRM Imob: origem do lead e por que está com este corretor. */}
            {deal && <DealLeadPanel deal={deal} profiles={profiles} onChanged={onSaved} />}

            <FormSection title={t("sectionDeal")}>
              <Field id={`${uid}-title`} label={t("title")}>
                <Input
                  id={`${uid}-title`}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={t("titlePlaceholder")}
                />
              </Field>

              {!deal && stageField}

              <div className="grid grid-cols-[1fr_110px] gap-3">
                <Field id={`${uid}-value`} label={t("value")}>
                  <Input
                    id={`${uid}-value`}
                    type="number"
                    inputMode="decimal"
                    value={value}
                    onChange={(e) => setValue(e.target.value)}
                    placeholder="0"
                    className="tabular-nums"
                  />
                </Field>
                <Field id={`${uid}-currency`} label={t("currency")}>
                  <select
                    id={`${uid}-currency`}
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value)}
                    className="field field-select w-full"
                  >
                    {CURRENCIES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.code}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>

              <Field id={`${uid}-close`} label={t("expectedCloseDate")}>
                <Input
                  id={`${uid}-close`}
                  type="date"
                  value={expectedCloseDate}
                  onChange={(e) => setExpectedCloseDate(e.target.value)}
                />
              </Field>
            </FormSection>

            <FormSection title={t("sectionPeople")}>
              <Field id={`${uid}-contact`} label={t("contact")}>
                <Input
                  type="search"
                  aria-label={t("searchContacts")}
                  value={contactSearch}
                  onChange={(e) => setContactSearch(e.target.value)}
                  placeholder={t("searchContacts")}
                />
                <select
                  id={`${uid}-contact`}
                  value={contactId}
                  onChange={(e) => {
                    setContactId(e.target.value);
                    setPickedContact(
                      contactOptions.find((c) => c.id === e.target.value) ?? null,
                    );
                  }}
                  className="field field-select w-full"
                >
                  <option value="">{t("selectContact")}</option>
                  {contactOptions.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name || c.phone}
                    </option>
                  ))}
                </select>
                {linkedConversation && (
                  <Link href="/inbox" className={secondaryLink}>
                    <MessageSquare strokeWidth={1.8} />
                    {t("linkToConversation")}
                  </Link>
                )}
              </Field>

              <Field id={`${uid}-property`} label={t("property")}>
                <select
                  id={`${uid}-property`}
                  value={propertyId}
                  onChange={(e) => {
                    const next = e.target.value;
                    setPropertyId(next);
                    // Negócio ainda sem título herda a identificação do imóvel.
                    const picked = propertyOptions.find((o) => o.id === next);
                    if (picked && !title.trim()) {
                      setTitle([picked.code, picked.title].filter(Boolean).join(" · "));
                    }
                  }}
                  className="field field-select w-full"
                >
                  <option value="">{t("noProperty")}</option>
                  {propertyOptions.map((o) => (
                    <option key={o.id} value={o.id}>
                      {[o.code, o.title].filter(Boolean).join(" · ")}
                    </option>
                  ))}
                </select>
                {deal && propertyId && (
                  <Link
                    href={`/visits?new=1&deal=${deal.id}&property=${propertyId}${
                      contactId ? `&contact=${contactId}` : ""
                    }`}
                    className={secondaryLink}
                  >
                    <CalendarClock strokeWidth={1.8} />
                    {t("scheduleVisit")}
                  </Link>
                )}
              </Field>
            </FormSection>

            <FormSection title={t("sectionService")}>
              <Field id={`${uid}-assignee`} label={t("assignedTo")}>
                <select
                  id={`${uid}-assignee`}
                  value={assignedTo}
                  onChange={(e) => setAssignedTo(e.target.value)}
                  className="field field-select w-full"
                >
                  <option value="">{t("unassigned")}</option>
                  {profiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {memberName(p)}
                    </option>
                  ))}
                </select>
              </Field>

              <Field id={`${uid}-notes`} label={t("notes")}>
                <Textarea
                  id={`${uid}-notes`}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={t("notesPlaceholder")}
                  className="min-h-24"
                />
              </Field>
            </FormSection>

            {deal && (
              <FormSection
                title={t("status")}
                aside={
                  deal.status === "won" ? (
                    <StatusChip tone="ok">{t("statusWon")}</StatusChip>
                  ) : deal.status === "lost" ? (
                    <StatusChip tone="error">{t("statusLost")}</StatusChip>
                  ) : null
                }
              >
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => handleStatusChange("won")}
                    disabled={!!statusAction || deal.status === "won"}
                  >
                    {statusAction === "won" ? (
                      <Loader2 className="animate-spin" />
                    ) : (
                      <Check strokeWidth={1.8} />
                    )}
                    {t("markAsWon")}
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    onClick={() => handleStatusChange("lost")}
                    disabled={!!statusAction || deal.status === "lost"}
                  >
                    {statusAction === "lost" ? (
                      <Loader2 className="animate-spin" />
                    ) : (
                      <X strokeWidth={1.8} />
                    )}
                    {t("markAsLost")}
                  </Button>
                  {deal.status && deal.status !== "open" && (
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => handleStatusChange("open")}
                      disabled={!!statusAction}
                      className="sm:col-span-2"
                    >
                      {t("reopenDeal")}
                    </Button>
                  )}
                </div>
              </FormSection>
            )}
          </div>

          <div className="border-t border-hairline px-5 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
            {deal && confirmDelete ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm font-medium text-foreground">{t("deletePrompt")}</p>
                <div className="ml-auto flex gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => setConfirmDelete(false)}
                    disabled={deleting}
                  >
                    {t("cancel")}
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    onClick={handleDelete}
                    disabled={deleting}
                  >
                    {deleting ? t("deleting") : t("confirm")}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                {deal && (
                  <Button
                    type="button"
                    variant="destructive"
                    size="icon"
                    aria-label={t("deleteDeal")}
                    title={t("deleteDeal")}
                    onClick={() => setConfirmDelete(true)}
                  >
                    <Trash2 strokeWidth={1.8} />
                  </Button>
                )}
                <Button
                  variant="secondary"
                  onClick={() => onOpenChange(false)}
                  className="ml-auto"
                >
                  {t("cancel")}
                </Button>
                <Button
                  onClick={handleSave}
                  disabled={saving || !title.trim() || !contactId || !stageId}
                >
                  {saving ? t("saving") : deal ? t("saveChanges") : t("createDeal")}
                </Button>
              </div>
            )}
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}

const secondaryLink = cn(
  buttonVariants({ variant: "secondary", size: "sm" }),
  "justify-self-start pointer-coarse:min-h-11",
);

function FormSection({
  title,
  aside,
  children,
}: {
  title: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="space-y-4 border-t border-hairline pt-5 first:border-t-0 first:pt-0">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-[1.0625rem] font-semibold tracking-[-0.012em] text-foreground">
          {title}
        </h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

function Field({
  id,
  label,
  hint,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="grid min-w-0 gap-2">
      <Label htmlFor={id} className="text-xs text-muted-foreground">
        {label}
      </Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}
