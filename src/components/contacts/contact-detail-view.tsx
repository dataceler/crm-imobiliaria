'use client';

import { useState, useEffect, useCallback, type ReactNode } from 'react';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import { addContactTag, deleteContactTag } from '@/lib/contacts/tag-api';
import { useAuth } from '@/hooks/use-auth';
import { formatCurrency } from '@/lib/currency';
import { toast } from 'sonner';
import type { Contact, Tag, ContactNote, CustomField, Deal, MessageTemplate } from '@/types';
import {
  TemplatePicker,
  type TemplateSendValues,
} from '@/components/inbox/template-picker';
import { sendContactTemplate } from '@/lib/inbox/contact-template-send';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { StatusChip } from '@/components/ui/status-chip';
import { Textarea } from '@/components/ui/textarea';
import { TagToggle } from '@/components/contacts/tag-pill';
import { cn } from '@/lib/utils';
import { Check, ChevronRight, Copy, Loader2, Trash2, User } from 'lucide-react';
import { formatBrazilianPhone } from '@/lib/leads/phone-br';
import { useLocale, useTranslations } from 'next-intl';
import { planCustomValueWrites } from '@/lib/contacts/custom-value-writes';
import { contactHandle } from '@/lib/whatsapp/wa-identity';
import { resolveTypedPhone } from '@/lib/leads/phone-br';
import { ContactReferralSourceLine } from '@/components/contacts/contact-referral-source';

interface ContactDetailViewProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  contactId: string | null;
  onUpdated: () => void;
}

export function ContactDetailView({
  open,
  onOpenChange,
  contactId,
  onUpdated,
}: ContactDetailViewProps) {
  const t = useTranslations('Contacts.detailView');
  const locale = useLocale();
  const supabase = createClient();
  const { accountId, defaultCurrency } = useAuth();

  const [contact, setContact] = useState<Contact | null>(null);
  const [loading, setLoading] = useState(false);
  const [copiedPhone, setCopiedPhone] = useState(false);

  // Send template — lets the business initiate (or re-open) a conversation
  // with this contact by sending an approved template. The send route
  // find-or-creates the conversation, so no inbound message is required.
  const [templatePickerOpen, setTemplatePickerOpen] = useState(false);
  const [sendingTemplate, setSendingTemplate] = useState(false);

  // Details tab
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editCompany, setEditCompany] = useState('');
  const [savingDetails, setSavingDetails] = useState(false);

  // Tags tab
  const [allTags, setAllTags] = useState<Tag[]>([]);
  const [contactTagIds, setContactTagIds] = useState<string[]>([]);
  const [savingTags, setSavingTags] = useState(false);

  // Notes tab
  const [notes, setNotes] = useState<ContactNote[]>([]);
  const [newNote, setNewNote] = useState('');
  const [savingNote, setSavingNote] = useState(false);
  const [loadingNotes, setLoadingNotes] = useState(false);

  // Custom fields tab
  const [customFields, setCustomFields] = useState<CustomField[]>([]);
  const [customValues, setCustomValues] = useState<Record<string, string>>({});
  const [savingCustom, setSavingCustom] = useState(false);
  const [loadingCustom, setLoadingCustom] = useState(false);

  // Deals tab
  const [deals, setDeals] = useState<Deal[]>([]);
  const [loadingDeals, setLoadingDeals] = useState(false);

  const fetchContact = useCallback(async () => {
    if (!contactId) return;
    setLoading(true);

    const { data } = await supabase
      .from('contacts')
      .select('*')
      .eq('id', contactId)
      .single();

    if (data) {
      setContact(data);
      setEditName(data.name ?? '');
      setEditPhone(data.phone);
      setEditEmail(data.email ?? '');
      setEditCompany(data.company ?? '');
    }
    setLoading(false);
  }, [contactId, supabase]);

  const fetchTags = useCallback(async () => {
    if (!contactId) return;

    const [tagsRes, contactTagsRes] = await Promise.all([
      supabase.from('tags').select('*').order('name'),
      supabase.from('contact_tags').select('tag_id').eq('contact_id', contactId),
    ]);

    if (tagsRes.data) setAllTags(tagsRes.data);
    if (contactTagsRes.data) {
      setContactTagIds(contactTagsRes.data.map((ct) => ct.tag_id));
    }
  }, [contactId, supabase]);

  const fetchNotes = useCallback(async () => {
    if (!contactId) return;
    setLoadingNotes(true);

    const { data } = await supabase
      .from('contact_notes')
      .select('*')
      .eq('contact_id', contactId)
      .order('created_at', { ascending: false });

    if (data) setNotes(data);
    setLoadingNotes(false);
  }, [contactId, supabase]);

  const fetchCustomFields = useCallback(async () => {
    if (!contactId) return;
    setLoadingCustom(true);

    const [fieldsRes, valuesRes] = await Promise.all([
      supabase.from('custom_fields').select('*').order('field_name'),
      supabase
        .from('contact_custom_values')
        .select('*')
        .eq('contact_id', contactId),
    ]);

    if (fieldsRes.data) setCustomFields(fieldsRes.data);
    if (valuesRes.data) {
      const map: Record<string, string> = {};
      valuesRes.data.forEach((v) => {
        map[v.custom_field_id] = v.value ?? '';
      });
      setCustomValues(map);
    }
    setLoadingCustom(false);
  }, [contactId, supabase]);

  const fetchDeals = useCallback(async () => {
    if (!contactId) return;
    setLoadingDeals(true);
    const { data } = await supabase
      .from('deals')
      .select('*, stage:pipeline_stages(*)')
      .eq('contact_id', contactId)
      .order('created_at', { ascending: false });
    setDeals((data ?? []) as Deal[]);
    setLoadingDeals(false);
  }, [contactId, supabase]);

  useEffect(() => {
    if (open && contactId) {
      fetchContact();
      fetchTags();
      fetchNotes();
      fetchCustomFields();
      fetchDeals();
    }
  }, [open, contactId, fetchContact, fetchTags, fetchNotes, fetchCustomFields, fetchDeals]);

  async function copyPhone() {
    if (!contact) return;
    await navigator.clipboard.writeText(contactHandle(contact));
    setCopiedPhone(true);
    setTimeout(() => setCopiedPhone(false), 2000);
  }

  async function saveDetails() {
    if (!contactId || !editPhone.trim()) {
      toast.error(t('toastPhoneRequired'));
      return;
    }

    // Same rule as the create form: a changed number must start with `+`
    // and a country code (issue #586). Unchanged numbers — including the
    // digits-only form the inbound webhook stores — are left alone so a
    // name/email edit is never blocked by the phone field.
    const phoneChanged = editPhone.trim() !== (contact?.phone ?? '');
    // CRM Imob: número brasileiro pode vir sem o +55.
    const typedPhone = resolveTypedPhone(editPhone);
    if (phoneChanged && !typedPhone) {
      toast.error(t('toastPhoneNeedsCountryCode'));
      return;
    }
    const phoneToSave = phoneChanged && typedPhone ? typedPhone : editPhone.trim();

    setSavingDetails(true);
    const { error } = await supabase
      .from('contacts')
      .update({
        name: editName.trim() || null,
        phone: phoneToSave,
        email: editEmail.trim() || null,
        company: editCompany.trim() || null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', contactId);

    if (error) {
      toast.error(t('toastUpdateFailed'));
    } else {
      toast.success(t('toastUpdated'));
      fetchContact();
      onUpdated();
    }
    setSavingDetails(false);
  }

  async function toggleTag(tagId: string) {
    if (!contactId) return;
    setSavingTags(true);

    const isSelected = contactTagIds.includes(tagId);

    try {
      if (isSelected) {
        await deleteContactTag(contactId, tagId);
        setContactTagIds((prev) => prev.filter((id) => id !== tagId));
      } else {
        await addContactTag(contactId, tagId);
        setContactTagIds((prev) => [...prev, tagId]);
      }
      onUpdated();
    } catch {
      toast.error(t('toastUpdateFailed'));
    }
    setSavingTags(false);
  }

  async function addNote() {
    if (!contactId || !newNote.trim()) return;
    setSavingNote(true);

    const {
      data: { session },
    } = await supabase.auth.getSession();
    const user = session?.user;
    if (!user || !accountId) {
      toast.error(t('toastNotAuthenticated'));
      setSavingNote(false);
      return;
    }

    const { error } = await supabase.from('contact_notes').insert({
      contact_id: contactId,
      account_id: accountId,
      user_id: user.id,
      note_text: newNote.trim(),
    });

    if (error) {
      toast.error(t('toastNoteAddFailed'));
    } else {
      setNewNote('');
      fetchNotes();
      toast.success(t('toastNoteAdded'));
    }
    setSavingNote(false);
  }

  async function deleteNote(noteId: string) {
    const { error } = await supabase
      .from('contact_notes')
      .delete()
      .eq('id', noteId);

    if (error) {
      toast.error(t('toastNoteDeleteFailed'));
    } else {
      setNotes((prev) => prev.filter((n) => n.id !== noteId));
      toast.success(t('toastNoteDeleted'));
    }
  }

  async function saveCustomFields() {
    if (!contactId) return;
    setSavingCustom(true);

    try {
      const { upserts, clearedFieldIds } = planCustomValueWrites(
        contactId,
        customValues
      );

      if (upserts.length > 0) {
        const { error } = await supabase
          .from('contact_custom_values')
          .upsert(upserts, { onConflict: 'contact_id,custom_field_id' });
        if (error) throw error;
      }

      if (clearedFieldIds.length > 0) {
        const { error } = await supabase
          .from('contact_custom_values')
          .delete()
          .eq('contact_id', contactId)
          .in('custom_field_id', clearedFieldIds);
        if (error) throw error;
      }

      toast.success(t('toastCustomFieldsSaved'));
    } catch {
      toast.error(t('toastCustomFieldsFailed'));
    }
    setSavingCustom(false);
  }

  async function handleSendTemplate(
    template: MessageTemplate,
    values: TemplateSendValues,
  ) {
    if (!contactId) return;
    setSendingTemplate(true);
    try {
      const result = await sendContactTemplate(contactId, template, values);
      if (!result.ok) {
        toast.error(t('toastTemplateFailed', { reason: result.reason }));
        return;
      }

      toast.success(t('toastTemplateSent', { name: template.name }));
    } catch (err) {
      const reason = err instanceof Error ? err.message : t('networkError');
      toast.error(t('toastTemplateFailed', { reason }));
    } finally {
      setSendingTemplate(false);
    }
  }

  function getInitials(name?: string | null) {
    return (name ?? '')
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0].toUpperCase())
      .join('');
  }

  // Ao trocar de contato, os dados do anterior nunca aparecem na ficha do novo.
  const ready = !loading && contact !== null && contact.id === contactId;

  return (
    <>
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-lg"
      >
        {!ready ? (
          <>
            <SheetHeader>
              <SheetTitle className="sr-only">
                {t('contactDetailsDesc')}
              </SheetTitle>
              <div aria-hidden className="flex items-center gap-4 pr-10">
                <div className="size-12 shrink-0 animate-pulse rounded-full bg-muted" />
                <div className="h-11 w-48 animate-pulse rounded-2xl bg-muted" />
              </div>
            </SheetHeader>
            <div aria-hidden className="space-y-4 px-5">
              <div className="h-40 animate-pulse rounded-2xl bg-muted" />
              <div className="h-20 animate-pulse rounded-2xl bg-muted" />
              <div className="h-32 animate-pulse rounded-2xl bg-muted" />
            </div>
          </>
        ) : (
          <>
            <SheetHeader className="shrink-0 gap-4 border-b border-hairline">
              <div className="flex items-center gap-4 pr-10">
                <span
                  aria-hidden
                  className="flex size-12 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-semibold text-foreground"
                >
                  {getInitials(contact.name) || (
                    <User
                      strokeWidth={1.8}
                      className="size-5 text-muted-foreground"
                    />
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <SheetTitle className="truncate text-[1.1875rem] font-semibold tracking-[-0.014em]">
                    {contact.name || t('unnamed')}
                  </SheetTitle>
                  <SheetDescription className="sr-only">
                    {t('contactDetailsDesc')}
                  </SheetDescription>
                  <button
                    type="button"
                    onClick={copyPhone}
                    aria-label={t('copyPhone', { phone: contactHandle(contact) })}
                    className="-ml-2 inline-flex min-h-8 max-w-full cursor-pointer items-center gap-1.5 rounded-full px-2 text-sm tabular-nums text-muted-foreground transition-colors duration-200 hover:bg-muted hover:text-foreground [@media(pointer:coarse)]:min-h-11"
                  >
                    <span className="truncate">{formatBrazilianPhone(contactHandle(contact))}</span>
                    {copiedPhone ? (
                      <Check
                        aria-hidden
                        strokeWidth={1.8}
                        className="size-4 shrink-0 text-status-good"
                      />
                    ) : (
                      <Copy
                        aria-hidden
                        strokeWidth={1.8}
                        className="size-4 shrink-0"
                      />
                    )}
                  </button>
                  <span role="status" className="sr-only">
                    {copiedPhone ? t('phoneCopied') : ''}
                  </span>
                  <ContactReferralSourceLine
                    referralSource={contact.referral_source}
                    receivedAt={contact.referral_received_at}
                  />
                </div>
              </div>
              <Button
                onClick={() => setTemplatePickerOpen(true)}
                disabled={sendingTemplate}
                className="w-full sm:w-fit"
              >
                {sendingTemplate && <Loader2 className="animate-spin" />}
                {t('sendTemplateBtn')}
              </Button>
            </SheetHeader>

            <div className="min-h-0 flex-1 divide-y divide-hairline overflow-y-auto overscroll-contain px-5">
              {/* Quem é e como falar: um só botão grava os dois blocos */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  saveDetails();
                }}
                className="grid gap-6 py-5"
              >
                <Section title={t('sectionWho')}>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field id="cd-name" label={t('name')}>
                      <Input
                        id="cd-name"
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                      />
                    </Field>
                    <Field id="cd-company" label={t('company')}>
                      <Input
                        id="cd-company"
                        value={editCompany}
                        onChange={(e) => setEditCompany(e.target.value)}
                      />
                    </Field>
                  </div>
                </Section>
                <Section title={t('sectionContact')}>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field id="cd-phone" label={t('phone')} required>
                      <Input
                        id="cd-phone"
                        type="tel"
                        aria-required
                        value={editPhone}
                        onChange={(e) => setEditPhone(e.target.value)}
                      />
                    </Field>
                    <Field id="cd-email" label={t('email')}>
                      <Input
                        id="cd-email"
                        inputMode="email"
                        value={editEmail}
                        onChange={(e) => setEditEmail(e.target.value)}
                      />
                    </Field>
                  </div>
                </Section>
                <Button
                  type="submit"
                  variant="secondary"
                  disabled={savingDetails}
                  className="w-full sm:w-fit"
                >
                  {savingDetails && <Loader2 className="animate-spin" />}
                  {t('saveChangesBtn')}
                </Button>
              </form>

              <Section title={t('tabs.tags')} className="py-5">
                {allTags.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    {t('tagsTab.noTagsAvailable')}
                  </p>
                ) : (
                  <>
                    <p className="text-xs text-muted-foreground">
                      {t('tagsTab.clickTagDesc')}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {allTags.map((tag) => (
                        <TagToggle
                          key={tag.id}
                          name={tag.name}
                          color={tag.color}
                          selected={contactTagIds.includes(tag.id)}
                          disabled={savingTags}
                          onToggle={() => toggleTag(tag.id)}
                        />
                      ))}
                    </div>
                  </>
                )}
              </Section>

              <Section title={t('tabs.notes')} count={notes.length} className="py-5">
                <div className="grid gap-2">
                  <Textarea
                    value={newNote}
                    onChange={(e) => setNewNote(e.target.value)}
                    placeholder={t('notesTab.placeholder')}
                    aria-label={t('notesTab.title')}
                    className="min-h-20 resize-none"
                  />
                  <Button
                    variant="secondary"
                    onClick={addNote}
                    disabled={!newNote.trim() || savingNote}
                    className="w-full sm:w-fit"
                  >
                    {savingNote && <Loader2 className="animate-spin" />}
                    {t('notesTab.save')}
                  </Button>
                </div>

                {loadingNotes ? (
                  <RowsSkeleton />
                ) : notes.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    {t('notesTab.noNotes')}
                  </p>
                ) : (
                  <ul className="grid gap-2">
                    {notes.map((note) => (
                      <li
                        key={note.id}
                        className="flex items-start gap-2 rounded-2xl bg-card-2 py-2 pl-4 pr-2"
                      >
                        <div className="min-w-0 flex-1 py-1.5">
                          <p className="whitespace-pre-wrap text-sm text-foreground [overflow-wrap:anywhere]">
                            {note.note_text}
                          </p>
                          <p className="mt-1 text-xs tabular-nums text-muted-foreground">
                            {new Date(note.created_at).toLocaleDateString(locale, {
                              month: 'short',
                              day: 'numeric',
                              year: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </p>
                        </div>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          onClick={() => deleteNote(note.id)}
                          aria-label={t('notesTab.deleteAria')}
                          title={t('notesTab.deleteAria')}
                          className="text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 strokeWidth={1.8} />
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>

              <Section title={t('tabs.deals')} count={deals.length} className="py-5">
                {loadingDeals ? (
                  <RowsSkeleton />
                ) : deals.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    {t('dealsTab.noDeals')}
                  </p>
                ) : (
                  <ul className="grid gap-2">
                    {deals.map((deal) => (
                      <li key={deal.id}>
                        <Link
                          href={`/pipelines?deal=${deal.id}`}
                          className="flex min-h-14 items-center gap-3 rounded-2xl bg-card-2 px-4 py-3 transition-colors duration-200 hover:bg-muted"
                        >
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-semibold text-foreground">
                              {deal.title}
                            </span>
                            <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                              <span className="tabular-nums">
                                {formatCurrency(
                                  deal.value ?? 0,
                                  deal.currency || defaultCurrency,
                                )}
                              </span>
                              {deal.stage && (
                                <span className="inline-flex min-w-0 items-center gap-1.5">
                                  <span
                                    aria-hidden
                                    className="size-2 shrink-0 rounded-full"
                                    style={{ backgroundColor: deal.stage.color }}
                                  />
                                  <span className="truncate">
                                    {deal.stage.name}
                                  </span>
                                </span>
                              )}
                              {deal.status === 'won' && (
                                <StatusChip tone="ok">
                                  {t('dealsTab.won')}
                                </StatusChip>
                              )}
                              {deal.status === 'lost' && (
                                <StatusChip tone="error">
                                  {t('dealsTab.lost')}
                                </StatusChip>
                              )}
                            </span>
                          </span>
                          <ChevronRight
                            aria-hidden
                            strokeWidth={1.8}
                            className="size-4 shrink-0 text-muted-foreground"
                          />
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>

              <Section title={t('tabs.custom')} className="py-5">
                {loadingCustom ? (
                  <RowsSkeleton />
                ) : customFields.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    {t('noCustomFields')}
                  </p>
                ) : (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      saveCustomFields();
                    }}
                    className="grid gap-4"
                  >
                    <div className="grid gap-4 sm:grid-cols-2">
                      {customFields.map((field) => (
                        <Field
                          key={field.id}
                          id={`cd-custom-${field.id}`}
                          label={field.field_name}
                        >
                          <Input
                            id={`cd-custom-${field.id}`}
                            value={customValues[field.id] ?? ''}
                            onChange={(e) =>
                              setCustomValues((prev) => ({
                                ...prev,
                                [field.id]: e.target.value,
                              }))
                            }
                          />
                        </Field>
                      ))}
                    </div>
                    <Button
                      type="submit"
                      variant="secondary"
                      disabled={savingCustom}
                      className="w-full sm:w-fit"
                    >
                      {savingCustom && <Loader2 className="animate-spin" />}
                      {t('saveCustomFieldsBtn')}
                    </Button>
                  </form>
                )}
              </Section>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
    <TemplatePicker
      open={templatePickerOpen}
      onOpenChange={setTemplatePickerOpen}
      onSelect={handleSendTemplate}
    />
    </>
  );
}

/** Seção da ficha: título, contagem opcional e o conteúdo. */
function Section({
  title,
  count,
  className,
  children,
}: {
  title: string;
  count?: number;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={cn('grid gap-3', className)}>
      <h3 className="text-[1.0625rem] font-semibold tracking-[-0.012em] text-foreground">
        {title}
        {count ? (
          <span className="ml-2 font-normal tabular-nums text-muted-foreground">
            {count}
          </span>
        ) : null}
      </h3>
      {children}
    </section>
  );
}

function Field({
  id,
  label,
  required,
  children,
}: {
  id: string;
  label: string;
  required?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="grid min-w-0 content-start gap-2">
      <Label htmlFor={id} className="text-xs text-muted-foreground">
        {label}
        {required ? (
          <span aria-hidden className="-ml-1 text-destructive">
            *
          </span>
        ) : null}
      </Label>
      {children}
    </div>
  );
}

function RowsSkeleton() {
  return (
    <div aria-hidden className="grid gap-2">
      <div className="h-14 animate-pulse rounded-2xl bg-muted" />
      <div className="h-14 animate-pulse rounded-2xl bg-muted" />
    </div>
  );
}
