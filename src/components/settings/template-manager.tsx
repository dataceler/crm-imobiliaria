'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import {
  uploadAccountMedia,
  MEDIA_MAX_BYTES_BY_KIND,
} from '@/lib/storage/upload-media';
import {
  MEDIA_HEADER_SPECS,
  isMediaHeaderKind,
  type MediaHeaderKind,
} from '@/lib/whatsapp/media-header-types';
import { useAuth } from '@/hooks/use-auth';
import { fetchAccountTemplates } from '@/lib/settings/account-catalog';
import { canEditTemplateCategory } from '@/lib/whatsapp/template-category-edit';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { StatusChip, type StatusTone } from '@/components/ui/status-chip';
import { EmptyState } from '@/components/shared/empty-state';
import { useTranslations } from 'next-intl';
import { SettingsPanelHead } from './settings-panel-head';
import {
  Field,
  FIELD_HINT,
  FIELD_LABEL,
  Notice,
  PanelSkeleton,
  SettingsPanel,
} from './settings-ui';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type {
  MessageTemplate,
  TemplateButton,
  TemplateSampleValues,
} from '@/types';
import { templateStatusConfig } from '@/lib/template-status';
import {
  extractVariableIndices,
  TEMPLATE_LIMITS,
} from '@/lib/whatsapp/template-validators';

const CATEGORIES = ['Marketing', 'Utility', 'Authentication'] as const;
type HeaderFormat = 'none' | 'text' | 'image' | 'video' | 'document';
const HEADER_FORMATS: HeaderFormat[] = ['none', 'text', 'image', 'video', 'document'];

// O nome da situação vem de templateStatusConfig; aqui só a cor do ponto.
const STATUS_TONE: Record<keyof typeof templateStatusConfig, StatusTone> = {
  DRAFT: 'neutral',
  PENDING: 'warn',
  APPROVED: 'ok',
  REJECTED: 'error',
  PAUSED: 'warn',
  DISABLED: 'error',
  IN_APPEAL: 'warn',
  PENDING_DELETION: 'neutral',
};

interface TemplateFormData {
  name: string;
  category: MessageTemplate['category'];
  language: string;
  header_format: HeaderFormat;
  header_content: string;
  header_media_url: string;
  header_sample: string;
  body_text: string;
  body_samples: string[];
  footer_text: string;
  buttons: TemplateButton[];
}

const emptyForm: TemplateFormData = {
  name: '',
  category: 'Marketing',
  language: 'en_US',
  header_format: 'none',
  header_content: '',
  header_media_url: '',
  header_sample: '',
  body_text: '',
  body_samples: [],
  footer_text: '',
  buttons: [],
};

const COMMON_LANGUAGE_CODES = [
  'en_US',
  'en_GB',
  'en',
  'es',
  'es_ES',
  'es_MX',
  'fr',
  'fr_FR',
  'de',
  'it',
  'pt_BR',
  'pt_PT',
  'nl',
  'pl',
  'ru',
  'tr',
  'lt',
];

function emptyButton(type: TemplateButton['type']): TemplateButton {
  switch (type) {
    case 'QUICK_REPLY':
      return { type: 'QUICK_REPLY', text: '' };
    case 'URL':
      return { type: 'URL', text: '', url: '' };
    case 'PHONE_NUMBER':
      return { type: 'PHONE_NUMBER', text: '', phone_number: '' };
    case 'COPY_CODE':
      return { type: 'COPY_CODE', text: '', example: '' };
  }
}

export function TemplateManager() {
  const t = useTranslations('Settings.templates');
  // Meta's category ids (stored as-is) → display label in the UI language.
  const categoryLabel = (category: string) =>
    t.has(`categoryLabels.${category}`) ? t(`categoryLabels.${category}`) : category;
  const supabase = createClient();
  const { user, accountId, loading: authLoading } = useAuth();

  const [loading, setLoading] = useState(true);
  const [templates, setTemplates] = useState<MessageTemplate[]>([]);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [form, setForm] = useState<TemplateFormData>(emptyForm);
  // Non-null when the dialog is editing an existing row — switches the
  // submit handler from POST /submit to PATCH /[id] and changes the
  // dialog title + CTA. Set to the template id to pre-fill from a row.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const editingTemplate = templates.find((template) => template.id === editingId);
  const categoryLocked =
    editingTemplate !== undefined && !canEditTemplateCategory(editingTemplate.status);
  // Template selected for the confirm-delete dialog. The destructive
  // action goes through this two-step so a slip on the trash icon
  // doesn't take the template off Meta as well as locally.
  const [templateToDelete, setTemplateToDelete] =
    useState<MessageTemplate | null>(null);
  // Header-media upload (image #230; video/document #562). Uploads to the
  // account-scoped chat-media bucket and stores the URL in
  // header_media_url; the submit route turns that into a Meta
  // Resumable-Upload handle.
  const [uploadingHeader, setUploadingHeader] = useState(false);
  const headerFileRef = useRef<HTMLInputElement>(null);

  // Body variable indices — `[1, 2, 3]` for "{{1}} {{2}} {{3}}". We
  // re-run the extractor on every render to keep the sample-value rows
  // in sync with what the user typed.
  const bodyVarCount = useMemo(
    () => extractVariableIndices(form.body_text).length,
    [form.body_text],
  );
  const headerVarCount = useMemo(
    () =>
      form.header_format === 'text'
        ? extractVariableIndices(form.header_content).length
        : 0,
    [form.header_format, form.header_content],
  );

  // Resize body_samples so it always has exactly bodyVarCount entries.
  // (We mutate via setForm in an effect so React owns the state.)
  useEffect(() => {
    setForm((prev) => {
      if (prev.body_samples.length === bodyVarCount) return prev;
      const next = prev.body_samples.slice(0, bodyVarCount);
      while (next.length < bodyVarCount) next.push('');
      return { ...prev, body_samples: next };
    });
  }, [bodyVarCount]);

  useEffect(() => {
    if (authLoading) return;
    if (!user || !accountId) {
      setLoading(false);
      return;
    }
    fetchTemplates(accountId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, user?.id, accountId]);

  async function fetchTemplates(acctId: string) {
    try {
      setLoading(true);
      setTemplates(await fetchAccountTemplates(supabase, acctId));
    } catch (err) {
      console.error('Failed to fetch templates:', err);
      toast.error(t('toastLoadFailed'));
    } finally {
      setLoading(false);
    }
  }

  function buildSubmitPayload() {
    const sample_values: TemplateSampleValues = {};
    if (form.body_samples.some((v) => v.trim())) {
      sample_values.body = form.body_samples.map((v) => v.trim());
    }
    if (form.header_format === 'text' && form.header_sample.trim()) {
      sample_values.header = [form.header_sample.trim()];
    }

    return {
      name: form.name.trim(),
      category: form.category,
      language: form.language.trim() || 'en_US',
      header_type: form.header_format === 'none' ? undefined : form.header_format,
      header_content:
        form.header_format === 'text' ? form.header_content.trim() : undefined,
      header_media_url:
        form.header_format !== 'none' && form.header_format !== 'text'
          ? form.header_media_url.trim() || undefined
          : undefined,
      body_text: form.body_text.trim(),
      footer_text: form.footer_text.trim() || undefined,
      buttons: form.buttons.length > 0 ? form.buttons : undefined,
      sample_values:
        Object.keys(sample_values).length > 0 ? sample_values : undefined,
    };
  }

  function openEdit(template: MessageTemplate) {
    setEditingId(template.id);
    setForm({
      name: template.name,
      category: template.category,
      language: template.language || 'en_US',
      header_format: (template.header_type ?? 'none') as HeaderFormat,
      header_content: template.header_content ?? '',
      header_media_url: template.header_media_url ?? '',
      header_sample: template.sample_values?.header?.[0] ?? '',
      body_text: template.body_text,
      body_samples: template.sample_values?.body ?? [],
      footer_text: template.footer_text ?? '',
      buttons: template.buttons ?? [],
    });
    setDialogOpen(true);
  }

  function openCreate() {
    setEditingId(null);
    setForm(emptyForm);
    setDialogOpen(true);
  }

  async function handleSubmit() {
    // AUTHENTICATION is blocked by the persistent banner + disabled
    // submit button; this is a defensive second line of defense.
    if (form.category === 'Authentication') return;
    try {
      setSubmitting(true);
      const isEdit = editingId !== null;
      const url = isEdit
        ? `/api/whatsapp/templates/${editingId}`
        : '/api/whatsapp/templates/submit';
      const res = await fetch(url, {
        method: isEdit ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildSubmitPayload()),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(
          data?.error || t(isEdit ? 'editFailedHttp' : 'submitFailedHttp', { status: res.status }),
        );
      }
      // Refresh first, then close — re-opening the dialog
      // immediately should not show a stale list.
      if (accountId) await fetchTemplates(accountId);
      toast.success(
        data.dry_run
          ? isEdit
            ? t('toastSaveEditDry')
            : t('toastSaveNewDry')
          : isEdit
            ? t('toastSubmitEditSuccess')
            : t('toastSubmitNewSuccess'),
      );
      setDialogOpen(false);
      setForm(emptyForm);
      setEditingId(null);
    } catch (err) {
      console.error('Submit error:', err);
      toast.error(err instanceof Error ? err.message : t('toastSubmitFailed'));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSyncFromMeta() {
    if (!user) return;
    setSyncing(true);
    try {
      const res = await fetch('/api/whatsapp/templates/sync', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || t('syncFailedHttp', { status: res.status }));
      }
      toast.success(
        t('toastSyncCount', { total: data.total }) +
          (data.inserted || data.updated
            ? t('toastSyncDetails', { inserted: data.inserted, updated: data.updated })
            : ''),
      );
      if (Array.isArray(data.errors) && data.errors.length > 0) {
        const preview = data.errors.slice(0, 3).map(
          (e: { name: string; language: string; message: string }) =>
            `${e.name} (${e.language})`,
        );
        const suffix =
          data.errors.length > 3 ? t('syncMoreSuffix', { count: data.errors.length - 3 }) : '';
        toast.error(t('toastSyncFailed', { preview: preview.join(', ') + suffix }));
      }
      if (data.truncated) {
        // Use error (not warning) so the message survives long
        // enough to read — sonner's `warning` auto-dismisses on
        // the same short timer as `success`.
        toast.error(
          t('toastSyncTruncated'),
          { duration: 10000 },
        );
      }
      if (accountId) await fetchTemplates(accountId);
    } catch (err) {
      console.error('Template sync error:', err);
      toast.error(err instanceof Error ? err.message : t('toastSyncError'));
    } finally {
      setSyncing(false);
    }
  }

  async function confirmDelete() {
    const target = templateToDelete;
    if (!target || deletingId) return;
    setDeletingId(target.id);
    try {
      // Route handler scopes the Meta delete via hsm_id (so sibling
      // language variants survive) and falls through to remove the
      // local row. Local-only rows skip the Meta call.
      const res = await fetch(`/api/whatsapp/templates/${target.id}`, {
        method: 'DELETE',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || t('deleteFailedHttp', { status: res.status }));
      }
      toast.success(t('toastDeleteSuccess'));
      setTemplates((prev) => prev.filter((t) => t.id !== target.id));
      setTemplateToDelete(null);
    } catch (err) {
      console.error('Delete error:', err);
      toast.error(err instanceof Error ? err.message : t('toastDeleteError'));
    } finally {
      setDeletingId(null);
    }
  }

  // The patch type unions every field across button variants. The
  // conditional rendering below ensures only fields valid for the
  // current button's `type` reach this function, so the runtime
  // assertion + per-type spread preserves discriminated-union
  // invariants without forcing every call site to thread the type
  // through generics (which TS can't infer from a partial literal).
  type ButtonPatch = {
    text?: string;
    url?: string;
    phone_number?: string;
    example?: string;
  };
  function updateButton(index: number, patch: ButtonPatch) {
    setForm((prev) => {
      const current = prev.buttons[index];
      if (!current) return prev;
      const next = [...prev.buttons];
      // Per-variant spread keeps the discriminant pinned. Switch
      // exhaustiveness is enforced by TypeScript.
      switch (current.type) {
        case 'QUICK_REPLY':
          next[index] = {
            ...current,
            ...(patch.text !== undefined && { text: patch.text }),
          };
          break;
        case 'URL':
          next[index] = {
            ...current,
            ...(patch.text !== undefined && { text: patch.text }),
            ...(patch.url !== undefined && { url: patch.url }),
            ...(patch.example !== undefined && { example: patch.example }),
          };
          break;
        case 'PHONE_NUMBER':
          next[index] = {
            ...current,
            ...(patch.text !== undefined && { text: patch.text }),
            ...(patch.phone_number !== undefined && {
              phone_number: patch.phone_number,
            }),
          };
          break;
        case 'COPY_CODE':
          next[index] = {
            ...current,
            ...(patch.text !== undefined && { text: patch.text }),
            ...(patch.example !== undefined && { example: patch.example }),
          };
          break;
      }
      return { ...prev, buttons: next };
    });
  }

  function changeButtonType(index: number, type: TemplateButton['type']) {
    setForm((prev) => {
      const next = [...prev.buttons];
      next[index] = emptyButton(type);
      return { ...prev, buttons: next };
    });
  }

  function removeButton(index: number) {
    setForm((prev) => ({
      ...prev,
      buttons: prev.buttons.filter((_, i) => i !== index),
    }));
  }

  function addButton() {
    if (form.buttons.length >= TEMPLATE_LIMITS.maxButtonsTotal) return;
    setForm((prev) => ({
      ...prev,
      buttons: [...prev.buttons, emptyButton('QUICK_REPLY')],
    }));
  }

  if (loading) {
    return (
      <section className="max-w-3xl">
        <SettingsPanelHead title={t('title')} description={t('description')} />
        <PanelSkeleton rows={4} />
      </section>
    );
  }

  const headerNeedsMedia =
    form.header_format !== 'none' && form.header_format !== 'text';
  const headerMediaKind: MediaHeaderKind | null = isMediaHeaderKind(
    form.header_format,
  )
    ? form.header_format
    : null;

  // Per-kind copy for the file picker. Kept as explicit key maps (not
  // `t(\`upload${kind}\`)`) so the catalogue scanner can see every key.
  const uploadLabelKey = {
    image: 'uploadImage',
    video: 'uploadVideo',
    document: 'uploadDocument',
  } as const;
  const uploadHintKey = {
    image: 'uploadHint',
    video: 'uploadHintVideo',
    document: 'uploadHintDocument',
  } as const;
  const invalidTypeKey = {
    image: 'toastInvalidImage',
    video: 'toastInvalidVideo',
    document: 'toastInvalidDocument',
  } as const;

  async function handleHeaderMediaFile(file: File, kind: MediaHeaderKind) {
    if (!MEDIA_HEADER_SPECS[kind].mimeTypes.includes(file.type)) {
      toast.error(t(invalidTypeKey[kind]));
      return;
    }
    // The upload lands in the chat-media bucket, whose 16 MB ceiling is
    // below Meta's 100 MB document cap — so this is the bucket-side
    // limit, not Meta's. A larger document can still be pasted as a link.
    const maxBytes = MEDIA_MAX_BYTES_BY_KIND[kind];
    if (file.size > maxBytes) {
      toast.error(
        t('toastMediaTooLarge', {
          size: (file.size / 1024 / 1024).toFixed(1),
          max: Math.round(maxBytes / 1024 / 1024),
        }),
      );
      return;
    }
    setUploadingHeader(true);
    try {
      const { mediaUrl } = await uploadAccountMedia('chat-media', file);
      setForm((f) => ({ ...f, header_media_url: mediaUrl }));
      toast.success(t('toastUploadSuccess'));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('toastUploadFailed'));
    } finally {
      setUploadingHeader(false);
    }
  }

  return (
    <section className="max-w-3xl">
      <SettingsPanelHead
        title={t('title')}
        description={t('description')}
        action={
          <>
            <Button
              variant="secondary"
              onClick={handleSyncFromMeta}
              disabled={syncing}
              title={t('syncTitle')}
            >
              <RefreshCw
                className={`size-4 ${syncing ? 'animate-spin' : ''}`}
                strokeWidth={1.8}
              />
              {syncing ? t('syncing') : t('syncFromMeta')}
            </Button>
            <Button onClick={openCreate}>
              <Plus className="size-4" strokeWidth={1.8} />
              {t('newTemplate')}
            </Button>
          </>
        }
      />

      {templates.length === 0 ? (
        <SettingsPanel flush>
          <EmptyState
            title={t('noTemplates')}
            description={t('createFirst')}
            action={
              <Button variant="secondary" onClick={openCreate}>
                {t('newTemplate')}
              </Button>
            }
          />
        </SettingsPanel>
      ) : (
        <ul className="glass divide-y divide-hairline overflow-hidden rounded-3xl">
          {templates.map((template) => {
            const statusKey = template.status || 'DRAFT';
            const status = templateStatusConfig[statusKey];
            const reason = template.rejection_reason || template.submission_error;
            const canResubmit = statusKey === 'REJECTED' || statusKey === 'PAUSED';
            const quality = template.quality_score;
            const meta = [
              categoryLabel(template.category),
              template.language,
              quality
                ? t('quality', {
                    level: t.has(`qualityLevels.${quality}`)
                      ? t(`qualityLevels.${quality}`)
                      : quality,
                  })
                : null,
            ].filter(Boolean);
            return (
              <li key={template.id} className="px-5 py-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <h3 className="min-w-0 text-sm font-semibold break-words text-foreground">
                        {template.name}
                      </h3>
                      <StatusChip tone={STATUS_TONE[statusKey]}>{status.label}</StatusChip>
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {meta.join(' · ')}
                    </p>
                  </div>
                  <div className="-mr-2 flex shrink-0 items-center gap-1">
                    {statusKey === 'APPROVED' && (
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => openEdit(template)}
                        title={t('editTitle')}
                        aria-label={t('editLabel')}
                        className="text-muted-foreground hover:text-foreground"
                      >
                        <Pencil className="size-[18px]" strokeWidth={1.8} />
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => setTemplateToDelete(template)}
                      disabled={deletingId === template.id}
                      aria-label={
                        template.meta_template_id
                          ? t('deleteMetaLocallyAria')
                          : t('deleteLocallyAria')
                      }
                      title={
                        template.meta_template_id
                          ? t('deleteMetaLocallyTitle')
                          : t('deleteLocallyTitle')
                      }
                      className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                    >
                      {deletingId === template.id ? (
                        <Loader2 className="size-4 animate-spin" />
                      ) : (
                        <Trash2 className="size-[18px]" strokeWidth={1.8} />
                      )}
                    </Button>
                  </div>
                </div>

                <p className="mt-2 line-clamp-2 text-sm text-foreground">
                  {template.body_text}
                </p>
                {template.footer_text && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {template.footer_text}
                  </p>
                )}

                {/* Recusado ou pausado: o motivo e a saída, juntos. */}
                {(reason || canResubmit) && (
                  <Notice
                    tone={statusKey === 'PAUSED' ? 'warn' : 'error'}
                    title={
                      statusKey === 'PAUSED'
                        ? t('pausedTitle')
                        : statusKey === 'REJECTED'
                          ? t('rejectedTitle')
                          : t('problemTitle')
                    }
                    className="mt-3"
                  >
                    {reason && <p className="mt-0.5 break-words">{reason}</p>}
                    {canResubmit && (
                      <>
                        <p className="mt-0.5">{t('rejectedHint')}</p>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => openEdit(template)}
                          title={t('resubmitTitle')}
                          aria-label={t('resubmitLabel')}
                          className="mt-3"
                        >
                          <RotateCcw className="size-4" strokeWidth={1.8} />
                          {t('resubmit')}
                        </Button>
                      </>
                    )}
                  </Notice>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <Dialog
        open={dialogOpen}
        onOpenChange={(open) => {
          setDialogOpen(open);
          if (!open) {
            setEditingId(null);
            setForm(emptyForm);
          }
        }}
      >
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              {editingId ? t('dialogEditTitle') : t('dialogNewTitle')}
            </DialogTitle>
            <DialogDescription>
              {editingId
                ? t('dialogEditDesc')
                : t('dialogNewDesc')}
            </DialogDescription>
          </DialogHeader>

          {form.category === 'Authentication' && (
            <Notice tone="warn">
              <p>
                {t.rich('authWarning', {
                  bold: (chunks) => (
                    <strong className="font-semibold text-foreground">{chunks}</strong>
                  ),
                })}
              </p>
            </Notice>
          )}

          <div className="grid gap-4">
            <Field
              label={t('templateName')}
              htmlFor="template-name"
              hint={editingId ? t('nameFixed') : t('nameHint')}
            >
              <Input
                id="template-name"
                placeholder={t('namePlaceholder')}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                disabled={editingId !== null}
              />
            </Field>

            <div className="grid items-start gap-4 sm:grid-cols-2">
              <Field
                label={t('category')}
                htmlFor="template-category"
                hint={categoryLocked ? t('categoryFixed') : undefined}
              >
                <Select
                  value={form.category}
                  onValueChange={(val) =>
                    setForm({
                      ...form,
                      category: val as MessageTemplate['category'],
                    })
                  }
                  disabled={categoryLocked}
                >
                  <SelectTrigger id="template-category" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CATEGORIES.map((cat) => (
                      <SelectItem key={cat} value={cat}>
                        {categoryLabel(cat)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>

              <Field
                label={t('language')}
                htmlFor="template-language"
                hint={
                  editingId
                    ? t('langFixed')
                    : t.rich('langHint', { code: (chunks) => <code>{chunks}</code> })
                }
              >
                <Input
                  id="template-language"
                  list="template-language-codes"
                  placeholder="en_US"
                  value={form.language}
                  onChange={(e) =>
                    setForm({ ...form, language: e.target.value })
                  }
                  disabled={editingId !== null}
                />
                <datalist id="template-language-codes">
                  {COMMON_LANGUAGE_CODES.map((code) => (
                    <option key={code} value={code} />
                  ))}
                </datalist>
              </Field>
            </div>

            <Field label={t('header')} htmlFor="template-header">
              <Select
                value={form.header_format}
                onValueChange={(val) =>
                  // Preserve header_content, header_media_url, and
                  // header_sample across format switches. The submit
                  // payload builder only reads the field that matches
                  // the active format, so an orphan value on a hidden
                  // field is harmless — and keeping it lets the user
                  // switch formats to compare without losing typing.
                  setForm({
                    ...form,
                    header_format: (val || 'none') as HeaderFormat,
                  })
                }
              >
                <SelectTrigger id="template-header" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {HEADER_FORMATS.map((type) => (
                    <SelectItem key={type} value={type}>
                      {type === 'none'
                        ? t('headerNone')
                        : type === 'text'
                          ? t('headerText')
                          : type === 'image'
                            ? t('headerImage')
                            : type === 'video'
                              ? t('headerVideo')
                              : t('headerDocument')}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              {form.header_format === 'text' && (
                <div className="mt-1 grid gap-2">
                  <Input
                    id="template-header-text"
                    aria-label={t('headerTextLabel')}
                    placeholder={t.raw('headerTextPlaceholder')}
                    value={form.header_content}
                    onChange={(e) =>
                      setForm({ ...form, header_content: e.target.value })
                    }
                    maxLength={TEMPLATE_LIMITS.headerTextMaxLength}
                  />
                  {headerVarCount > 0 && (
                    <Input
                      id="template-header-sample"
                      aria-label={t('headerSampleAria')}
                      placeholder={t.raw('headerSamplePlaceholder')}
                      value={form.header_sample}
                      onChange={(e) =>
                        setForm({ ...form, header_sample: e.target.value })
                      }
                    />
                  )}
                </div>
              )}

              {headerNeedsMedia && (
                <div className="mt-1 grid gap-2">
                  {headerMediaKind && (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <input
                        ref={headerFileRef}
                        type="file"
                        accept={MEDIA_HEADER_SPECS[headerMediaKind].mimeTypes.join(',')}
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void handleHeaderMediaFile(f, headerMediaKind);
                          e.target.value = '';
                        }}
                      />
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={uploadingHeader}
                        onClick={() => headerFileRef.current?.click()}
                      >
                        {uploadingHeader ? (
                          <Loader2 className="size-4 animate-spin" />
                        ) : (
                          <Upload className="size-4" strokeWidth={1.8} />
                        )}
                        {t(uploadLabelKey[headerMediaKind])}
                      </Button>
                      <span className={FIELD_HINT}>
                        {t(uploadHintKey[headerMediaKind])}
                      </span>
                    </div>
                  )}
                  <Input
                    aria-label={t('mediaUrlLabel')}
                    placeholder={t('mediaUrlPlaceholder', { format: form.header_format })}
                    value={form.header_media_url}
                    onChange={(e) =>
                      setForm({ ...form, header_media_url: e.target.value })
                    }
                  />
                  {form.header_format === 'image' && form.header_media_url && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={form.header_media_url}
                      alt={t('headerSampleAlt')}
                      className="max-h-28 rounded-2xl object-contain"
                    />
                  )}
                  <p className={FIELD_HINT}>
                    {form.header_format === 'image'
                      ? t('imageHint')
                      : t('mediaHint')}
                    {form.header_format === 'video' &&
                      t('videoHint')}
                    {form.header_format === 'document' &&
                      t('documentHint')}
                  </p>
                </div>
              )}
            </Field>

            <Field
              label={t('bodyText')}
              htmlFor="template-body"
              hint={t.raw('bodyHint')}
            >
              <Textarea
                id="template-body"
                placeholder={t.raw('bodyPlaceholder')}
                value={form.body_text}
                onChange={(e) =>
                  setForm({ ...form, body_text: e.target.value })
                }
                rows={4}
                maxLength={TEMPLATE_LIMITS.bodyMaxLength}
                className="resize-none"
              />
            </Field>

            {bodyVarCount > 0 && (
              <div className="grid gap-2">
                <p className={FIELD_LABEL}>{t('sampleValues')}</p>
                {form.body_samples.map((val, i) => {
                  const inputId = `template-body-sample-${i}`;
                  return (
                    <Input
                      key={i}
                      id={inputId}
                      aria-label={t('sampleAria', { var: `{{${i + 1}}}` })}
                      placeholder={t('samplePlaceholder', { var: `{{${i + 1}}}` })}
                      value={val}
                      onChange={(e) => {
                        const next = [...form.body_samples];
                        next[i] = e.target.value;
                        setForm({ ...form, body_samples: next });
                      }}
                    />
                  );
                })}
              </div>
            )}

            <Field label={t('footer')} htmlFor="template-footer">
              <Input
                id="template-footer"
                placeholder={t('footerPlaceholder')}
                value={form.footer_text}
                onChange={(e) =>
                  setForm({ ...form, footer_text: e.target.value })
                }
                maxLength={TEMPLATE_LIMITS.footerMaxLength}
              />
            </Field>

            <div className="grid gap-2">
              <p className={FIELD_LABEL}>{t('buttons')}</p>
              {form.buttons.map((btn, i) => (
                <div key={i} className="grid gap-2 rounded-2xl bg-card-2 p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Select
                      value={btn.type}
                      onValueChange={(val) => {
                        // Same null guard as the Header Select
                        // (per PR 148): @base-ui Select fires
                        // onValueChange(null) on deselect.
                        if (!val) return;
                        changeButtonType(i, val as TemplateButton['type']);
                      }}
                    >
                      <SelectTrigger
                        className="w-44 max-sm:flex-1"
                        aria-label={t('btnTypeLabel')}
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="QUICK_REPLY">{t('btnQuickReply')}</SelectItem>
                        <SelectItem value="URL">{t('btnUrl')}</SelectItem>
                        <SelectItem value="PHONE_NUMBER">{t('btnPhone')}</SelectItem>
                        <SelectItem value="COPY_CODE">{t('btnCopyCode')}</SelectItem>
                      </SelectContent>
                    </Select>
                    <Input
                      aria-label={t('btnLabelPlaceholder')}
                      placeholder={t('btnLabelPlaceholder')}
                      value={btn.text}
                      maxLength={TEMPLATE_LIMITS.buttonTextMaxLength}
                      onChange={(e) => updateButton(i, { text: e.target.value })}
                      className="min-w-0 flex-1 max-sm:order-last max-sm:basis-full"
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => removeButton(i)}
                      aria-label={t('removeButton')}
                      className="shrink-0 text-muted-foreground hover:text-destructive"
                    >
                      <X className="size-[18px]" strokeWidth={1.8} />
                    </Button>
                  </div>
                  {btn.type === 'URL' && (
                    <>
                      <Input
                        aria-label={t('btnUrl')}
                        placeholder={t.raw('urlPlaceholder')}
                        value={btn.url}
                        onChange={(e) => updateButton(i, { url: e.target.value })}
                      />
                      {extractVariableIndices(btn.url).length > 0 && (
                        <Input
                          aria-label={t.raw('urlSamplePlaceholder')}
                          placeholder={t.raw('urlSamplePlaceholder')}
                          value={btn.example ?? ''}
                          onChange={(e) =>
                            updateButton(i, { example: e.target.value })
                          }
                        />
                      )}
                    </>
                  )}
                  {btn.type === 'PHONE_NUMBER' && (
                    <Input
                      aria-label={t('btnPhone')}
                      placeholder={t('phonePlaceholder')}
                      value={btn.phone_number}
                      onChange={(e) =>
                        updateButton(i, { phone_number: e.target.value })
                      }
                    />
                  )}
                  {btn.type === 'COPY_CODE' && (
                    <Input
                      aria-label={t('btnCopyCode')}
                      placeholder={t('codePlaceholder')}
                      value={btn.example}
                      onChange={(e) => updateButton(i, { example: e.target.value })}
                    />
                  )}
                </div>
              ))}
              <p className={FIELD_HINT}>
                {t('buttonsLimit', { max: TEMPLATE_LIMITS.maxButtonsTotal })}
              </p>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={addButton}
                disabled={form.buttons.length >= TEMPLATE_LIMITS.maxButtonsTotal}
                className="justify-self-start"
              >
                <Plus className="size-4" strokeWidth={1.8} />
                {t('addButton')}
              </Button>
            </div>
          </div>

          <DialogFooter>
            <Button variant="secondary" onClick={() => setDialogOpen(false)}>
              {t('cancel')}
            </Button>
            <Button
              onClick={handleSubmit}
              disabled={submitting || form.category === 'Authentication'}
            >
              {submitting ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  {editingId ? t('saving') : t('submitting')}
                </>
              ) : editingId ? (
                t('saveResubmit')
              ) : (
                t('submitApproval')
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirm-delete dialog. Surfacing the meta_template_id case
          separately so users understand a real Meta delete is happening,
          not just a local cleanup. */}
      <Dialog
        open={templateToDelete !== null}
        onOpenChange={(open) => {
          if (!open) setTemplateToDelete(null);
        }}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t('deleteDialogTitle')}</DialogTitle>
            <DialogDescription>
              {templateToDelete?.meta_template_id
                ? t('deleteMetaDesc', { name: templateToDelete.name })
                : t('deleteLocalDesc', { name: templateToDelete?.name || '' })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="secondary"
              onClick={() => setTemplateToDelete(null)}
              disabled={deletingId !== null}
            >
              {t('cancel')}
            </Button>
            <Button
              variant="destructive"
              onClick={confirmDelete}
              disabled={deletingId !== null}
            >
              {deletingId !== null ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  {t('deleting')}
                </>
              ) : (
                t('delete')
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
