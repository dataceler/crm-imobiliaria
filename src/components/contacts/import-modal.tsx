'use client';

import { useMemo, useRef, useState, type ReactNode } from 'react';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import {
  dedupeByPhone,
  isUniqueViolation,
  normalizeKey,
} from '@/lib/contacts/dedupe';
import {
  decodeCsv,
  parseContactCsv,
  type ParsedContactRow,
} from '@/lib/contacts/parse-contact-csv';
import {
  assignImportedContactTags,
  resolveImportTagIds,
  type ContactTagAssignment,
} from '@/lib/contacts/resolve-import-tags';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { StatusChip } from '@/components/ui/status-chip';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { TagPill } from '@/components/contacts/tag-pill';
import { AlertTriangle, Loader2, Upload } from 'lucide-react';
import { useTranslations } from 'next-intl';

const DEFAULT_TAG_COLOR = '#3b82f6';
const PREVIEW_LIMIT = 5;

function truncateFilename(name: string, max = 48): string {
  if (name.length <= max) return name;
  const ext = name.includes('.') ? name.slice(name.lastIndexOf('.')) : '';
  const base = name.slice(0, name.length - ext.length);
  const keep = max - ext.length - 1;
  return `${base.slice(0, Math.max(keep, 12))}…${ext}`;
}

function ImportPreviewTags({
  tagNames,
  tagColorByKey,
}: {
  tagNames: string[];
  tagColorByKey: Map<string, string>;
}) {
  const t = useTranslations('Contacts.importModal');

  if (tagNames.length === 0) return null;

  return (
    <span className="flex flex-wrap gap-1.5">
      {tagNames.map((name) => {
        const color = tagColorByKey.get(name.trim().toLowerCase());
        return (
          <TagPill
            key={name}
            name={name}
            color={color ?? DEFAULT_TAG_COLOR}
            title={color ? name : t('willBeCreated', { name })}
            className="max-w-40"
          />
        );
      })}
    </span>
  );
}

interface ImportModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImported: () => void;
}

export function ImportModal({
  open,
  onOpenChange,
  onImported,
}: ImportModalProps) {
  const t = useTranslations('Contacts.importModal');
  const supabase = createClient();
  const { accountId, canEditSettings } = useAuth();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [file, setFile] = useState<File | null>(null);
  const [parsedRows, setParsedRows] = useState<ParsedContactRow[]>([]);
  const [hasTagsColumn, setHasTagsColumn] = useState(false);
  const [hasCompanyColumn, setHasCompanyColumn] = useState(false);
  const [tagColorByKey, setTagColorByKey] = useState<Map<string, string>>(
    new Map()
  );
  const [importing, setImporting] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [unreadable, setUnreadable] = useState(false);
  const [result, setResult] = useState<{
    imported: number;
    skipped: number;
    invalidPhone: number;
    failed: number;
    failedDetails: { phone: string; name?: string; reason: string }[];
    tagsAssigned: number;
  } | null>(null);

  function reset() {
    setFile(null);
    setParsedRows([]);
    setHasTagsColumn(false);
    setHasCompanyColumn(false);
    setTagColorByKey(new Map());
    setResult(null);
    setUnreadable(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  function handleOpenChange(next: boolean) {
    if (!next) reset();
    onOpenChange(next);
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const selected = e.target.files?.[0];
    if (selected) void loadFile(selected);
  }

  function handleDrop(e: React.DragEvent<HTMLButtonElement>) {
    e.preventDefault();
    setDragging(false);
    const dropped = e.dataTransfer.files?.[0];
    if (dropped) void loadFile(dropped);
  }

  function openFilePicker() {
    if (!fileInputRef.current) return;
    // Limpa o campo para o mesmo arquivo, já corrigido, poder ser escolhido de novo.
    fileInputRef.current.value = '';
    fileInputRef.current.click();
  }

  async function loadFile(selected: File) {
    setFile(selected);
    setResult(null);
    setUnreadable(false);

    const text = decodeCsv(await selected.arrayBuffer());
    const {
      rows,
      hasTagsColumn: csvHasTags,
      hasCompanyColumn: csvHasCompany,
    } = parseContactCsv(text, { brazilianPhones: true });

    if (rows.length === 0) {
      toast.error(t('toastNoValidRows'));
      setUnreadable(true);
      setParsedRows([]);
      setHasTagsColumn(false);
      setHasCompanyColumn(false);
      setTagColorByKey(new Map());
      return;
    }

    setParsedRows(rows);
    setHasTagsColumn(csvHasTags);
    setHasCompanyColumn(csvHasCompany);

    if (csvHasTags && accountId) {
      const { data: tags } = await supabase
        .from('tags')
        .select('name, color')
        .eq('account_id', accountId);

      const colors = new Map<string, string>();
      for (const tag of tags ?? []) {
        const key = tag.name.trim().toLowerCase();
        if (!colors.has(key)) colors.set(key, tag.color);
      }
      setTagColorByKey(colors);
    } else {
      setTagColorByKey(new Map());
    }
  }

  async function handleImport() {
    if (parsedRows.length === 0) return;
    setImporting(true);

    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const user = session?.user;
      if (!user) throw new Error(t('notAuthenticated'));
      if (!accountId)
        throw new Error(t('notLinkedToAccount'));

      let imported = 0;
      let skipped = 0;
      let failed = 0;
      const failedDetails: { phone: string; name?: string; reason: string }[] =
        [];

      // 1) De-dupe within the file by normalized phone (keep first).
      //    Rows with no usable phone at all are counted separately —
      //    they never duplicated anything, so lumping them into
      //    `skipped` would misreport them as dupes (see dedupeByPhone).
      const {
        unique,
        duplicates: inFileDupes,
        invalid: invalidPhone,
      } = dedupeByPhone(parsedRows);
      skipped += inFileDupes;

      // 2) Skip numbers already in this account. One read of the
      //    generated `phone_normalized` column (migration 022) → Set.
      const { data: existingRows } = await supabase
        .from('contacts')
        .select('phone_normalized')
        .eq('account_id', accountId);
      const existing = new Set(
        (existingRows ?? [])
          .map(
            (r) => (r as { phone_normalized: string | null }).phone_normalized
          )
          .filter((p): p is string => !!p)
      );

      const toInsert = unique.filter((row) => {
        if (existing.has(normalizeKey(row.phone))) {
          skipped++;
          return false;
        }
        return true;
      });

      // 3) Resolve tag names → ids (admin+ may auto-create missing tags).
      //    Skip the round-trip when the import carries no tag names.
      const allTagNames = toInsert.flatMap((row) => row.tagNames);
      let tagIdByKey = new Map<string, string>();
      let skippedNames: string[] = [];
      if (allTagNames.length > 0) {
        ({ tagIdByKey, skippedNames } = await resolveImportTagIds(supabase, {
          accountId,
          userId: user.id,
          tagNames: allTagNames,
          canCreateTags: canEditSettings,
        }));
      }

      const tagAssignments: ContactTagAssignment[] = [];

      // 4) Batch insert the genuinely-new rows in chunks of 50. The DB
      //    unique index is the backstop: a 23505 (race, or a format
      //    that normalizes equal) counts as skipped, not failed.
      const chunkSize = 50;

      for (let i = 0; i < toInsert.length; i += chunkSize) {
        const chunk = toInsert.slice(i, i + chunkSize);
        const rows = chunk.map((row) => ({
          user_id: user.id,
          account_id: accountId,
          phone: row.phone,
          name: row.name || null,
          email: row.email || null,
          company: row.company || null,
        }));

        const { data, error } = await supabase
          .from('contacts')
          .insert(rows)
          .select('id');

        if (error) {
          // Retry individually so one bad/duplicate row doesn't sink
          // the whole chunk.
          for (let j = 0; j < rows.length; j++) {
            const row = rows[j];
            const source = chunk[j];
            const { data: singleData, error: singleErr } = await supabase
              .from('contacts')
              .insert(row)
              .select('id')
              .single();

            if (!singleErr && singleData) {
              imported++;
              if (source.tagNames.length > 0) {
                tagAssignments.push({
                  contactId: singleData.id,
                  tagNames: source.tagNames,
                });
              }
            } else if (isUniqueViolation(singleErr)) {
              skipped++;
            } else {
              failed++;
              // Keep the actual DB error instead of discarding it —
              // "N contacts failed" with no reason attached left no
              // way to tell an RLS/constraint failure from a fluke,
              // let alone which contact it was.
              // The row itself stays out of the console: it is a client's data.
              console.error(
                '[contacts import] insert failed:',
                (singleErr as { code?: string } | null)?.code
              );
              failedDetails.push({
                phone: row.phone,
                name: row.name ?? undefined,
                reason:
                  (singleErr as { message?: string } | null)?.message ||
                  t('unknownReason'),
              });
            }
          }
        } else {
          const inserted = data ?? [];
          imported += inserted.length;
          // inserted[j] ↔ chunk[j] only holds because a single INSERT
          // preserves RETURNING order. If this path is ever split into
          // parallel inserts, zip by phone or returned id instead.
          for (let j = 0; j < inserted.length; j++) {
            const source = chunk[j];
            if (!source || source.tagNames.length === 0) continue;
            tagAssignments.push({
              contactId: inserted[j].id,
              tagNames: source.tagNames,
            });
          }
        }
      }

      // 5) Wire tags onto the contacts we just created. Failure here must
      //    not mask a successful contact import.
      let tagsAssigned = 0;
      try {
        tagsAssigned = await assignImportedContactTags(
          supabase,
          tagAssignments,
          tagIdByKey
        );
      } catch {
        toast.warning(t('toastTagsWarning'));
      }

      setResult({
        imported,
        skipped,
        invalidPhone,
        failed,
        failedDetails,
        tagsAssigned,
      });
      if (imported > 0) {
        toast.success(t('toastImported', { count: imported }));
        onImported();
      }
      if (tagsAssigned > 0) {
        toast.success(t('toastTagsAssigned', { count: tagsAssigned }));
      }
      if (skippedNames.length > 0) {
        const sample = skippedNames.slice(0, 3).join(', ');
        const more =
          skippedNames.length > 3 ? t('toastTagsSkippedMore', { count: skippedNames.length - 3 }) : '';
        toast.info(t('toastTagsSkipped', { sample, more }));
      }
      if (skipped > 0) {
        toast.info(t('toastSkipped', { count: skipped }));
      }
      if (invalidPhone > 0) {
        toast.warning(t('toastInvalidPhone', { count: invalidPhone }));
      }
      if (failed > 0) {
        toast.error(t('toastFailed', { count: failed }));
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : t('toastError');
      toast.error(message);
    } finally {
      setImporting(false);
    }
  }

  const preview = parsedRows.slice(0, PREVIEW_LIMIT);
  // Tags: OR — show when the CSV declares a column or preview rows carry
  // values, so an all-empty tags column still renders for validation.
  const previewHasTags =
    hasTagsColumn || preview.some((row) => row.tagNames.length > 0);
  // Company: AND — hide unless the CSV declares it and preview has data,
  // avoiding an all-dash column that wastes horizontal space.
  const previewHasCompany =
    hasCompanyColumn && preview.some((row) => row.company?.trim());

  const tagStats = useMemo(() => {
    const names = new Set<string>();
    let rowsWithTags = 0;
    for (const row of parsedRows) {
      if (row.tagNames.length === 0) continue;
      rowsWithTags++;
      for (const name of row.tagNames) names.add(name.trim().toLowerCase());
    }
    return { unique: names.size, rowsWithTags };
  }, [parsedRows]);

  const step = result ? 'done' : parsedRows.length > 0 ? 'review' : 'choose';
  const code = (chunks: ReactNode) => (
    <code className="font-mono text-[0.9em] font-semibold text-foreground">
      {chunks}
    </code>
  );
  const skippedTotal = result ? result.skipped + result.invalidPhone : 0;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="flex max-h-[min(calc(100dvh-2rem),720px)] flex-col sm:max-w-2xl">
        <DialogHeader className="shrink-0 pr-8">
          <DialogTitle>{t('title')}</DialogTitle>
          <DialogDescription aria-live="polite">
            {t(`steps.${step}`)}
          </DialogDescription>
        </DialogHeader>

        <input
          ref={fileInputRef}
          type="file"
          accept=".csv,text/csv"
          onChange={handleFileChange}
          className="hidden"
        />

        <div className="-mx-6 min-h-0 flex-1 overflow-y-auto px-6">
          {step === 'choose' && (
            <div className="grid gap-4">
              <button
                type="button"
                onClick={openFilePicker}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={handleDrop}
                className={cn(
                  'flex min-h-40 w-full cursor-pointer flex-col items-center justify-center gap-1.5 rounded-2xl px-6 py-8 text-center transition-colors duration-200 *:pointer-events-none',
                  dragging ? 'bg-azul-soft' : 'bg-muted hover:bg-accent',
                )}
              >
                <Upload
                  aria-hidden
                  strokeWidth={1.8}
                  className="mb-1 size-5 text-muted-foreground"
                />
                <span className="text-sm font-semibold text-foreground">
                  {t('uploadDropzone')}
                </span>
                <span className="text-xs text-muted-foreground">
                  {t('uploadHint')}
                </span>
              </button>

              {file && unreadable && (
                <div role="alert" className="flex items-start gap-2.5 text-sm">
                  <AlertTriangle
                    aria-hidden
                    strokeWidth={1.8}
                    className="mt-0.5 size-4 shrink-0 text-status-critical"
                  />
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-foreground">
                      {truncateFilename(file.name)}
                    </p>
                    <p className="text-muted-foreground">
                      {t('toastNoValidRows')}
                    </p>
                  </div>
                </div>
              )}

              <div className="grid gap-2 text-sm text-muted-foreground">
                <p>
                  {t.rich('desc', {
                    phoneCode: code,
                    nameCode: code,
                    emailCode: code,
                    companyCode: code,
                    tagsCode: code,
                  })}
                </p>
                <p>{t('invalidPhoneHint')}</p>
              </div>
            </div>
          )}

          {step === 'review' && (
            <div className="grid gap-4">
              <div className="flex items-center gap-3 rounded-2xl bg-muted py-2 pl-4 pr-2">
                <div className="min-w-0 flex-1 py-1">
                  <p
                    className="truncate text-sm font-semibold text-foreground"
                    title={file?.name}
                  >
                    {file ? truncateFilename(file.name) : null}
                  </p>
                  <p className="text-xs tabular-nums text-muted-foreground">
                    {t('rowsReady', { count: parsedRows.length })}
                    {tagStats.rowsWithTags > 0 ? (
                      <>
                        {' · '}
                        {t('previewTags', {
                          tags: tagStats.unique,
                          contacts: tagStats.rowsWithTags,
                        })}
                      </>
                    ) : null}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={openFilePicker}
                  disabled={importing}
                >
                  {t('changeFile')}
                </Button>
              </div>

              <div className="grid gap-1">
                <h3 className="text-[1.0625rem] font-semibold tracking-[-0.012em] text-foreground">
                  {t('preview', { count: preview.length })}
                </h3>
                <p className="text-sm text-muted-foreground">
                  {t('previewHint')}
                </p>
              </div>

              {/* Celular: um contato por bloco, sem rolar de lado */}
              <ul className="divide-y divide-hairline overflow-hidden rounded-2xl bg-card-2 sm:hidden">
                {preview.map((row, i) => (
                  <li key={i} className="grid gap-0.5 px-4 py-3">
                    <span className="truncate text-sm font-semibold text-foreground">
                      {row.name || row.phone}
                    </span>
                    {[row.name ? row.phone : null, row.email, row.company]
                      .filter(Boolean)
                      .map((value, j) => (
                        <span
                          key={j}
                          className="truncate text-xs tabular-nums text-muted-foreground"
                        >
                          {value}
                        </span>
                      ))}
                    {row.tagNames.length > 0 && (
                      <span className="mt-1">
                        <ImportPreviewTags
                          tagNames={row.tagNames}
                          tagColorByKey={tagColorByKey}
                        />
                      </span>
                    )}
                  </li>
                ))}
              </ul>

              <div className="hidden overflow-hidden rounded-2xl bg-card-2 sm:block">
                <Table>
                  <TableHeader>
                    <TableRow className="border-hairline hover:bg-transparent">
                      <TableHead className="pl-4">{t('columns.phone')}</TableHead>
                      <TableHead>{t('columns.name')}</TableHead>
                      <TableHead>{t('columns.email')}</TableHead>
                      {previewHasCompany && (
                        <TableHead>{t('columns.company')}</TableHead>
                      )}
                      {previewHasTags && (
                        <TableHead>{t('columns.tags')}</TableHead>
                      )}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {preview.map((row, i) => (
                      <TableRow
                        key={i}
                        className="border-hairline hover:bg-transparent"
                      >
                        <TableCell
                          className="max-w-40 truncate pl-4 tabular-nums text-foreground"
                          title={row.phone}
                        >
                          {row.phone}
                        </TableCell>
                        <TableCell
                          className="max-w-40 truncate font-semibold text-foreground"
                          title={row.name}
                        >
                          {row.name}
                        </TableCell>
                        <TableCell
                          className="max-w-44 truncate text-muted-foreground"
                          title={row.email}
                        >
                          {row.email}
                        </TableCell>
                        {previewHasCompany && (
                          <TableCell
                            className="max-w-32 truncate text-muted-foreground"
                            title={row.company}
                          >
                            {row.company}
                          </TableCell>
                        )}
                        {previewHasTags && (
                          <TableCell className="whitespace-normal">
                            <ImportPreviewTags
                              tagNames={row.tagNames}
                              tagColorByKey={tagColorByKey}
                            />
                          </TableCell>
                        )}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>

              {parsedRows.length > PREVIEW_LIMIT && (
                <p className="text-xs text-muted-foreground">
                  {t('moreRows', { count: parsedRows.length - PREVIEW_LIMIT })}
                </p>
              )}
            </div>
          )}

          {result && (
            <div className="grid gap-5">
              <div className="grid gap-1">
                <p className="text-[1.1875rem] font-semibold tabular-nums tracking-[-0.01em] text-foreground">
                  {t('resultImported', { count: result.imported })}
                </p>
                {result.tagsAssigned > 0 && (
                  <p className="text-sm text-muted-foreground">
                    {t('resultTags', { count: result.tagsAssigned })}
                  </p>
                )}
              </div>

              {skippedTotal > 0 && (
                <div className="grid gap-1.5 rounded-2xl bg-muted px-4 py-3">
                  <p className="text-sm font-semibold text-foreground">
                    {t('resultSkippedTotal', { count: skippedTotal })}
                  </p>
                  <ul className="grid gap-1 text-sm text-muted-foreground">
                    {result.skipped > 0 && (
                      <li>{t('resultSkipped', { count: result.skipped })}</li>
                    )}
                    {result.invalidPhone > 0 && (
                      <li>
                        {t('resultInvalidPhone', { count: result.invalidPhone })}{' '}
                        {t('invalidPhoneHint')}
                      </li>
                    )}
                  </ul>
                </div>
              )}

              {result.failed > 0 && (
                <div className="grid gap-1.5 rounded-2xl bg-muted px-4 py-3">
                  <StatusChip tone="error" className="whitespace-normal text-sm">
                    {t('resultFailed', { count: result.failed })}
                  </StatusChip>
                  {result.failedDetails.length > 0 && (
                    <>
                      <p className="text-xs text-muted-foreground">
                        {t('failedRowsHeading')}
                      </p>
                      <ul className="grid max-h-40 gap-2 overflow-y-auto text-sm">
                        {result.failedDetails.map((row, i) => (
                          <li key={i} className="min-w-0">
                            <span className="block font-medium tabular-nums text-foreground [overflow-wrap:anywhere]">
                              {row.name ? `${row.name} (${row.phone})` : row.phone}
                            </span>
                            <span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">
                              {row.reason}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        <DialogFooter className="shrink-0">
          {result ? (
            <>
              <Button type="button" variant="secondary" onClick={openFilePicker}>
                {t('importAnother')}
              </Button>
              <Button type="button" onClick={() => handleOpenChange(false)}>
                {t('close')}
              </Button>
            </>
          ) : (
            <>
              <Button
                type="button"
                variant="secondary"
                onClick={() => handleOpenChange(false)}
              >
                {t('cancel')}
              </Button>
              {step === 'review' && (
                <Button
                  type="button"
                  disabled={importing}
                  onClick={handleImport}
                >
                  {importing && <Loader2 className="animate-spin" />}
                  {t('importBtn', { count: parsedRows.length })}
                </Button>
              )}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
