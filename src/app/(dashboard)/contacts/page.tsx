'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { createClient } from '@/lib/supabase/client';
import { toast } from 'sonner';
import type { Contact, Tag, ContactTag } from '@/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import {
  Search,
  Plus,
  MoreHorizontal,
  Pencil,
  Trash2,
  Loader2,
  User,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  X,
} from 'lucide-react';
import { formatBrazilianPhone } from '@/lib/leads/phone-br';
import { PageHeader } from '@/components/layout/page-header';
import { EmptyState } from '@/components/shared/empty-state';
import { TagPill } from '@/components/contacts/tag-pill';
import { ContactForm } from '@/components/contacts/contact-form';
import { ContactDetailView } from '@/components/contacts/contact-detail-view';
import { ImportModal } from '@/components/contacts/import-modal';
import { CustomFieldsManager } from '@/components/contacts/custom-fields-manager';
import { PhoneCountrySelect } from '@/components/contacts/phone-country-select';
import { phoneCountryLikePattern } from '@/lib/contacts/phone-country';
import { contactHandle } from '@/lib/whatsapp/wa-identity';
import { cn } from '@/lib/utils';
import { useCan } from '@/hooks/use-can';
import { GatedButton } from '@/components/ui/gated-button';
import { useLocale, useTranslations } from 'next-intl';
import {
  contactSearchFilter,
  contactSearchPattern,
} from '@/lib/contacts/search-filter';
import { pageAfterRangeError, pageAfterShrink } from '@/lib/contacts/page-bounds';

const PAGE_SIZE = 25;

interface ContactWithTags extends Contact {
  tags?: Tag[];
}

export default function ContactsPage() {
  const t = useTranslations('Contacts.page');
  const locale = useLocale();
  const tGate = useTranslations('GatedButton');
  const supabase = createClient();
  const canEdit = useCan('send-messages');
  const canEditSettings = useCan('edit-settings');

  const [contacts, setContacts] = useState<ContactWithTags[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [totalCount, setTotalCount] = useState(0);
  // Tag filter — contacts shown must have ANY of these tags (OR).
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>([]);
  const [countryCode, setCountryCode] = useState<string | null>(null);

  // Modals
  const [formOpen, setFormOpen] = useState(false);
  const [editContact, setEditContact] = useState<Contact | null>(null);
  const [editContactTags, setEditContactTags] = useState<ContactTag[]>([]);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailContactId, setDetailContactId] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [customFieldsOpen, setCustomFieldsOpen] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Contact | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Bulk selection (page-scoped — only the loaded rows are selectable)
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);

  // All tags for display
  const [tagsMap, setTagsMap] = useState<Record<string, Tag>>({});

  // Guards against out-of-order fetch responses: each fetchContacts run
  // claims a sequence number and only the latest is allowed to commit its
  // results. Without this, rapidly toggling tag filters could let a slower
  // earlier request resolve last and render stale rows.
  const fetchSeq = useRef(0);

  const fetchTags = useCallback(async () => {
    const { data } = await supabase.from('tags').select('*');
    if (data) {
      const map: Record<string, Tag> = {};
      data.forEach((t) => (map[t.id] = t));
      setTagsMap(map);
      // Drop any filter selections whose tag no longer exists (e.g. a tag
      // deleted elsewhere) so it can't linger invisibly in the query.
      setSelectedTagIds((prev) => {
        const pruned = prev.filter((id) => map[id]);
        return pruned.length === prev.length ? prev : pruned;
      });
    }
  }, [supabase]);

  const fetchContacts = useCallback(async () => {
    const seq = ++fetchSeq.current;
    setLoading(true);
    // The visible rows are about to change — drop any selection that
    // referred to the old page/search results so the bulk bar can't
    // act on rows the user can no longer see.
    setSelected(new Set());

    const from = page * PAGE_SIZE;
    const to = from + PAGE_SIZE - 1;
    const term = search.trim();
    const phonePattern = phoneCountryLikePattern(countryCode);

    let contactRows: Contact[];
    let count: number;
    let countIsExact = true;

    if (selectedTagIds.length > 0) {
      // Tag filter active — resolve it server-side (join + distinct +
      // windowed total count + pagination) so a tag covering many
      // contacts can't silently truncate the result or overflow an IN
      // clause. See migration 025_filter_contacts_by_tags.
      const { data, error } = await supabase.rpc('filter_contacts_by_tags', {
        p_tag_ids: selectedTagIds,
        p_search: contactSearchPattern(term),
        p_phone_pattern: phonePattern,
        p_limit: PAGE_SIZE,
        p_offset: from,
      });
      if (seq !== fetchSeq.current) return; // superseded by a newer fetch
      if (error) {
        toast.error(t('toastFailedLoad'));
        setLoading(false);
        return;
      }
      const rows = (data ?? []) as { contact: Contact; total_count: number }[];
      contactRows = rows.map((r) => r.contact);
      count = rows.length > 0 ? Number(rows[0].total_count) : 0;
      countIsExact = rows.length > 0;
    } else {
      let query = supabase
        .from('contacts')
        .select('*', { count: 'exact' })
        .order('created_at', { ascending: false })
        .range(from, to);

      const searchFilter = contactSearchFilter(term, { includeEmail: true });
      if (searchFilter) query = query.or(searchFilter);
      if (phonePattern) query = query.like('phone_normalized', phonePattern);

      const { data, count: exactCount, error } = await query;
      if (seq !== fetchSeq.current) return; // superseded by a newer fetch
      const pageInRange = error
        ? pageAfterRangeError(page, PAGE_SIZE, error)
        : null;
      if (pageInRange !== null && pageInRange !== page) {
        setPage(pageInRange);
        return;
      }
      if (error) {
        toast.error(t('toastFailedLoad'));
        setLoading(false);
        return;
      }
      contactRows = data ?? [];
      count = exactCount ?? 0;
    }

    setTotalCount(count);

    const boundedPage = pageAfterShrink(page, count, PAGE_SIZE, countIsExact);
    if (contactRows.length === 0 && boundedPage !== page) {
      setPage(boundedPage);
      return;
    }

    if (contactRows.length === 0) {
      setContacts([]);
      setLoading(false);
      return;
    }

    // Fetch tags for these contacts
    const contactIds = contactRows.map((c) => c.id);
    const { data: contactTags } = await supabase
      .from('contact_tags')
      .select('contact_id, tag_id')
      .in('contact_id', contactIds);
    if (seq !== fetchSeq.current) return; // superseded by a newer fetch

    const tagsByContact: Record<string, string[]> = {};
    contactTags?.forEach((ct) => {
      if (!tagsByContact[ct.contact_id]) tagsByContact[ct.contact_id] = [];
      tagsByContact[ct.contact_id].push(ct.tag_id);
    });

    const enriched: ContactWithTags[] = contactRows.map((c) => ({
      ...c,
      tags: (tagsByContact[c.id] ?? [])
        .map((tid) => tagsMap[tid])
        .filter(Boolean),
    }));

    setContacts(enriched);
    setLoading(false);
  }, [supabase, page, search, selectedTagIds, countryCode, tagsMap, t]);

  // Load-once-on-mount-ish data fetches. Each setter inside runs
  // inside an async promise completion (Supabase await), not
  // synchronously in the effect body, so the cascade the lint rule
  // warns about doesn't apply here.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchTags();
  }, [fetchTags]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchContacts();
  }, [fetchContacts]);

  function openAddForm() {
    setEditContact(null);
    setEditContactTags([]);
    setFormOpen(true);
  }

  async function openEditForm(contact: Contact) {
    const { data } = await supabase
      .from('contact_tags')
      .select('*')
      .eq('contact_id', contact.id);
    setEditContact(contact);
    setEditContactTags(data ?? []);
    setFormOpen(true);
  }

  function openDetail(contactId: string) {
    setDetailContactId(contactId);
    setDetailOpen(true);
  }

  function confirmDelete(contact: Contact) {
    setDeleteTarget(contact);
    setDeleteConfirmOpen(true);
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setDeleting(true);

    const { error } = await supabase
      .from('contacts')
      .delete()
      .eq('id', deleteTarget.id);

    if (error) {
      toast.error(t('toastFailedDelete'));
    } else {
      toast.success(t('toastDeleted'));
      fetchContacts();
    }

    setDeleting(false);
    setDeleteConfirmOpen(false);
    setDeleteTarget(null);
  }

  const allOnPageSelected =
    contacts.length > 0 && contacts.every((c) => selected.has(c.id));
  const someOnPageSelected = contacts.some((c) => selected.has(c.id));

  function toggleSelectAll() {
    setSelected((prev) => {
      const next = new Set(prev);
      if (allOnPageSelected) {
        contacts.forEach((c) => next.delete(c.id));
      } else {
        contacts.forEach((c) => next.add(c.id));
      }
      return next;
    });
  }

  function toggleSelect(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function handleBulkDelete() {
    const ids = [...selected];
    if (ids.length === 0) return;
    setDeleting(true);

    const { error } = await supabase.from('contacts').delete().in('id', ids);

    if (error) {
      toast.error(t('toastBulkFailedDelete'));
    } else {
      toast.success(t('toastBulkDeleted', { count: ids.length }));
      setSelected(new Set());
      fetchContacts();
    }

    setDeleting(false);
    setBulkDeleteOpen(false);
  }

  const totalPages = Math.ceil(totalCount / PAGE_SIZE);
  const hasNext = page < totalPages - 1;
  const hasPrev = page > 0;

  // Tag filter helpers. Every change resets to page 0 — the result set
  // shrinks/grows so page N may no longer be valid (mirrors the search box).
  const allTags = Object.values(tagsMap).sort((a, b) =>
    a.name.localeCompare(b.name)
  );
  const hasActiveFilters =
    search.trim().length > 0 || selectedTagIds.length > 0 || countryCode !== null;

  function toggleTagFilter(tagId: string) {
    setSelectedTagIds((prev) =>
      prev.includes(tagId)
        ? prev.filter((id) => id !== tagId)
        : [...prev, tagId]
    );
    setPage(0);
  }

  function clearTagFilters() {
    setSelectedTagIds([]);
    setPage(0);
  }

  const listState =
    contacts.length > 0 ? 'rows' : loading ? 'skeleton' : 'empty';

  function clearAllFilters() {
    setSearch('');
    setSelectedTagIds([]);
    setCountryCode(null);
    setPage(0);
  }

  function contactLabel(contact: Contact) {
    return contact.name || contactHandle(contact);
  }

  function rowMenu(contact: Contact) {
    return (
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t('rowActions', { name: contactLabel(contact) })}
              className="text-muted-foreground hover:text-foreground"
              onClick={(e) => e.stopPropagation()}
            />
          }
        >
          <MoreHorizontal className="size-[18px]" strokeWidth={1.8} />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          <DropdownMenuItem
            onClick={(e) => {
              e.stopPropagation();
              openEditForm(contact);
            }}
          >
            <Pencil strokeWidth={1.8} />
            {t('editAction')}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            onClick={(e) => {
              e.stopPropagation();
              confirmDelete(contact);
            }}
          >
            <Trash2 strokeWidth={1.8} />
            {t('deleteAction')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  return (
    <div>
      <PageHeader
        title={t('title')}
        description={t('subtitleZero')}
        actions={
          <>
            {canEditSettings && (
              <Button variant="ghost" onClick={() => setCustomFieldsOpen(true)}>
                {t('customFieldsBtn')}
              </Button>
            )}
            <GatedButton
              variant="ghost"
              canAct={canEdit}
              gateReason={tGate('reasons.addOrImportContacts')}
              onClick={() => setImportOpen(true)}
              className="max-sm:w-full"
            >
              {t('importBtn')}
            </GatedButton>
            {/* No celular a ação principal vem primeiro e ocupa a linha. */}
            <div className="max-sm:order-first max-sm:min-w-full [&>span]:w-full">
              <GatedButton
                canAct={canEdit}
                gateReason={tGate('reasons.addOrImportContacts')}
                onClick={openAddForm}
                className="w-full"
              >
                <Plus strokeWidth={1.8} />
                {t('addContactBtn')}
              </GatedButton>
            </div>
          </>
        }
      />

      <div className="space-y-4">
        {selected.size > 0 ? (
          /* Barra de ações: toma o lugar dos filtros enquanto há seleção. */
          <div className="flex min-h-10 flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl bg-azul-soft px-4 py-2">
            <label className="flex min-h-9 min-w-0 flex-1 cursor-pointer items-center gap-3 text-sm font-semibold text-foreground">
              <Checkbox
                checked={allOnPageSelected}
                indeterminate={!allOnPageSelected && someOnPageSelected}
                onCheckedChange={toggleSelectAll}
                aria-label={t('selectAllOnPage')}
              />
              <span aria-live="polite" className="tabular-nums">
                {t('selectedCount', { count: selected.size })}
              </span>
            </label>
            <div className="flex items-center gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setSelected(new Set())}
              >
                {t('clearSelection')}
              </Button>
              <GatedButton
                variant="destructive"
                size="sm"
                canAct={canEdit}
                gateReason={tGate('reasons.deleteContacts')}
                onClick={() => setBulkDeleteOpen(true)}
              >
                <Trash2 strokeWidth={1.8} />
                {t('deleteSelected')}
              </GatedButton>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="relative min-w-0 flex-1 sm:max-w-md">
              <Search
                aria-hidden
                strokeWidth={1.8}
                className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                type="search"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  // Reset pagination when the query changes — the result
                  // set shrinks/grows, page N may no longer be valid.
                  setPage(0);
                }}
                placeholder={t('searchPlaceholder')}
                aria-label={t('searchPlaceholder')}
                className="pl-9"
              />
            </div>

            <div className="grid grid-cols-2 gap-2 sm:flex sm:shrink-0">
              <Popover>
                <PopoverTrigger render={<Button variant="secondary" />}>
                  {t('filterByTags')}
                  {selectedTagIds.length > 0 && (
                    <span className="rounded-full bg-primary px-1.5 text-[12px] font-semibold leading-5 tabular-nums text-primary-foreground">
                      {selectedTagIds.length}
                    </span>
                  )}
                  <ChevronDown
                    aria-hidden
                    strokeWidth={1.8}
                    className="text-muted-foreground"
                  />
                </PopoverTrigger>
                <PopoverContent align="start" className="w-64 gap-0 p-1.5">
                  {allTags.length === 0 ? (
                    <p className="px-2.5 py-3 text-sm text-muted-foreground">
                      {t('noTagsYet')}
                    </p>
                  ) : (
                    <div className="max-h-64 overflow-y-auto">
                      {allTags.map((tag) => (
                        <label
                          key={tag.id}
                          className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-[10px] px-2.5 transition-colors duration-200 hover:bg-muted [@media(pointer:coarse)]:min-h-11"
                        >
                          <Checkbox
                            checked={selectedTagIds.includes(tag.id)}
                            onCheckedChange={() => toggleTagFilter(tag.id)}
                            aria-label={t('filterByTag', { name: tag.name })}
                          />
                          <span
                            aria-hidden
                            className="size-2 shrink-0 rounded-full"
                            style={{ backgroundColor: tag.color }}
                          />
                          <span className="truncate text-sm text-foreground">
                            {tag.name}
                          </span>
                        </label>
                      ))}
                    </div>
                  )}
                </PopoverContent>
              </Popover>

              <PhoneCountrySelect
                value={countryCode}
                onChange={(next) => {
                  setCountryCode(next);
                  setPage(0);
                }}
                className="w-full min-w-0 sm:w-auto"
              />
            </div>
          </div>
        )}

        {/* Etiquetas que estão filtrando a lista agora */}
        {selectedTagIds.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            {selectedTagIds.map((id) => {
              const tag = tagsMap[id];
              if (!tag) return null;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => toggleTagFilter(id)}
                  aria-label={t('removeTagFilter', { name: tag.name })}
                  className="inline-flex min-h-8 max-w-full items-center rounded-full bg-muted text-muted-foreground transition-colors duration-200 hover:text-foreground [@media(pointer:coarse)]:min-h-11"
                >
                  <TagPill
                    name={tag.name}
                    color={tag.color}
                    className="bg-transparent px-3"
                  >
                    <X aria-hidden strokeWidth={1.8} className="size-3.5 shrink-0" />
                  </TagPill>
                </button>
              );
            })}
            <Button variant="ghost" size="sm" onClick={clearTagFilters}>
              {t('clearAll')}
            </Button>
          </div>
        )}

        <section
          aria-label={t('title')}
          aria-busy={loading}
          className="glass overflow-hidden rounded-3xl"
        >
          {listState === 'skeleton' ? (
            <div className="space-y-2 p-5">
              <span className="sr-only">{t('loading')}</span>
              {Array.from({ length: 6 }).map((_, i) => (
                <div
                  key={i}
                  aria-hidden
                  className="h-12 animate-pulse rounded-2xl bg-muted"
                />
              ))}
            </div>
          ) : listState === 'empty' ? (
            hasActiveFilters ? (
              <EmptyState
                title={t('noContactsMatch')}
                description={t('noContactsMatchHint')}
                action={
                  <Button variant="secondary" onClick={clearAllFilters}>
                    {t('clearFilters')}
                  </Button>
                }
              />
            ) : (
              <EmptyState
                title={t('noContactsYet')}
                description={t('noContactsYetHint')}
                action={
                  <>
                    <GatedButton
                      canAct={canEdit}
                      gateReason={tGate('reasons.addOrImportContacts')}
                      onClick={openAddForm}
                    >
                      {t('addFirstContact')}
                    </GatedButton>
                    <GatedButton
                      variant="secondary"
                      canAct={canEdit}
                      gateReason={tGate('reasons.addOrImportContacts')}
                      onClick={() => setImportOpen(true)}
                    >
                      {t('importBtn')}
                    </GatedButton>
                  </>
                }
              />
            )
          ) : (
            /* Enquanto a próxima busca não chega, a lista atual fica visível,
               apagada e sem aceitar toque: nada pode ser marcado numa linha
               que está para sumir. */
            <div
              inert={loading}
              className={cn(
                'transition-opacity duration-200',
                loading && 'opacity-60',
              )}
            >
              {/* Celular: lista empilhada */}
              <ul className="divide-y divide-hairline md:hidden">
                {contacts.map((contact) => (
                  <li
                    key={contact.id}
                    className={cn(
                      'flex items-center pr-2 transition-colors duration-200',
                      selected.has(contact.id) && 'bg-azul-soft',
                    )}
                  >
                    <label className="flex min-h-14 cursor-pointer items-center self-stretch pl-5 pr-3">
                      <Checkbox
                        checked={selected.has(contact.id)}
                        onCheckedChange={() => toggleSelect(contact.id)}
                        aria-label={t('selectContact', {
                          name: contactLabel(contact),
                        })}
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => openDetail(contact.id)}
                      className="flex min-h-14 min-w-0 flex-1 items-center gap-3 py-3 text-left"
                    >
                      <ContactAvatar name={contact.name} />
                      <span className="min-w-0 flex-1">
                        <span
                          className={cn(
                            'block truncate text-sm font-semibold',
                            contact.name
                              ? 'text-foreground'
                              : 'text-muted-foreground',
                          )}
                        >
                          {contact.name || t('unnamed')}
                        </span>
                        <span className="block truncate text-xs tabular-nums text-muted-foreground">
                          {formatBrazilianPhone(contactHandle(contact))}
                        </span>
                        <ContactTags tags={contact.tags} className="mt-1.5" />
                      </span>
                    </button>
                    {rowMenu(contact)}
                  </li>
                ))}
              </ul>

              {/* Computador: tabela */}
              <div className="hidden md:block">
                <Table>
                  <TableHeader>
                    <TableRow className="border-hairline hover:bg-transparent">
                      <TableHead className="w-12 pl-5">
                        <Checkbox
                          checked={allOnPageSelected}
                          indeterminate={!allOnPageSelected && someOnPageSelected}
                          onCheckedChange={toggleSelectAll}
                          aria-label={t('selectAllOnPage')}
                        />
                      </TableHead>
                      <TableHead>{t('tableColumns.name')}</TableHead>
                      <TableHead>{t('tableColumns.phone')}</TableHead>
                      <TableHead className="hidden lg:table-cell">
                        {t('tableColumns.email')}
                      </TableHead>
                      <TableHead>{t('tableColumns.tags')}</TableHead>
                      <TableHead className="hidden xl:table-cell">
                        {t('tableColumns.createdAt')}
                      </TableHead>
                      <TableHead className="w-14 pr-4" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {contacts.map((contact) => (
                      <TableRow
                        key={contact.id}
                        data-state={
                          selected.has(contact.id) ? 'selected' : undefined
                        }
                        className="cursor-pointer border-hairline"
                        onClick={() => openDetail(contact.id)}
                      >
                        <TableCell
                          className="pl-5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <Checkbox
                            checked={selected.has(contact.id)}
                            onCheckedChange={() => toggleSelect(contact.id)}
                            aria-label={t('selectContact', {
                              name: contactLabel(contact),
                            })}
                          />
                        </TableCell>
                        <TableCell className="w-[32%] max-w-0">
                          <div className="flex items-center gap-3">
                            <ContactAvatar name={contact.name} />
                            <div className="min-w-0">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openDetail(contact.id);
                                }}
                                className={cn(
                                  'block max-w-full truncate rounded-md text-left text-sm font-semibold',
                                  contact.name
                                    ? 'text-foreground'
                                    : 'text-muted-foreground',
                                )}
                              >
                                {contact.name || t('unnamed')}
                              </button>
                              {contact.company ? (
                                <span className="block truncate text-xs text-muted-foreground">
                                  {contact.company}
                                </span>
                              ) : null}
                            </div>
                          </div>
                        </TableCell>
                        <TableCell className="tabular-nums text-foreground">
                          {formatBrazilianPhone(contactHandle(contact))}
                        </TableCell>
                        <TableCell className="hidden max-w-60 truncate text-muted-foreground lg:table-cell">
                          {contact.email}
                        </TableCell>
                        <TableCell className="whitespace-normal">
                          <ContactTags tags={contact.tags} />
                        </TableCell>
                        <TableCell className="hidden tabular-nums text-muted-foreground xl:table-cell">
                          {new Date(contact.created_at).toLocaleDateString(
                            locale,
                            {
                              month: 'short',
                              day: 'numeric',
                              year: 'numeric',
                            },
                          )}
                        </TableCell>
                        <TableCell className="pr-4 text-right">
                          {rowMenu(contact)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </div>
          )}
        </section>

        {listState === 'rows' && (
          <div className="flex min-h-9 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-1">
            <p className="text-xs tabular-nums text-muted-foreground">
              {totalPages > 1
                ? t('showingPagination', {
                    start: page * PAGE_SIZE + 1,
                    end: Math.min((page + 1) * PAGE_SIZE, totalCount),
                    total: totalCount,
                  })
                : t('listTotal', { count: totalCount })}
            </p>
            {totalPages > 1 && (
              <div className="flex items-center gap-1">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  disabled={!hasPrev}
                  aria-label={t('previousPage')}
                  onClick={() => setPage((p) => p - 1)}
                >
                  <ChevronLeft strokeWidth={1.8} />
                </Button>
                <span className="px-1 text-xs tabular-nums text-muted-foreground">
                  {t('pageCount', { page: page + 1, total: totalPages })}
                </span>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  disabled={!hasNext}
                  aria-label={t('nextPage')}
                  onClick={() => setPage((p) => p + 1)}
                >
                  <ChevronRight strokeWidth={1.8} />
                </Button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Contact Form Dialog */}
      <ContactForm
        open={formOpen}
        onOpenChange={setFormOpen}
        contact={editContact}
        contactTags={editContactTags}
        onSaved={() => {
          fetchContacts();
          fetchTags();
        }}
        onViewExisting={(id) => {
          setFormOpen(false);
          openDetail(id);
        }}
      />

      {/* Contact Detail Sheet */}
      <ContactDetailView
        open={detailOpen}
        onOpenChange={setDetailOpen}
        contactId={detailContactId}
        onUpdated={fetchContacts}
      />

      {/* Import Modal */}
      <ImportModal
        open={importOpen}
        onOpenChange={setImportOpen}
        onImported={fetchContacts}
      />

      {/* Custom Fields Manager (admin+) */}
      {canEditSettings && (
        <CustomFieldsManager
          open={customFieldsOpen}
          onOpenChange={setCustomFieldsOpen}
        />
      )}

      {/* Delete Confirmation */}
      <Dialog open={deleteConfirmOpen} onOpenChange={setDeleteConfirmOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t('deleteContactTitle')}</DialogTitle>
            <DialogDescription>
              {t('deleteContactDesc', {
                name: deleteTarget ? contactLabel(deleteTarget) : '',
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="secondary"
              onClick={() => setDeleteConfirmOpen(false)}
            >
              {t('cancel')}
            </Button>
            <Button
              variant="destructive"
              onClick={handleDelete}
              disabled={deleting}
            >
              {deleting && <Loader2 className="animate-spin" />}
              {t('deleteBtn')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Bulk Delete Confirmation */}
      <Dialog open={bulkDeleteOpen} onOpenChange={setBulkDeleteOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t('deleteBulkTitle')}</DialogTitle>
            <DialogDescription>
              {t('deleteBulkDesc', { count: selected.size })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setBulkDeleteOpen(false)}>
              {t('cancel')}
            </Button>
            <Button
              variant="destructive"
              onClick={handleBulkDelete}
              disabled={deleting}
            >
              {deleting && <Loader2 className="animate-spin" />}
              {t('deleteBtn')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** Inicial do contato num círculo neutro; sem nome, uma silhueta. */
function ContactAvatar({ name }: { name?: string | null }) {
  const initials = contactInitials(name);
  return (
    <span
      aria-hidden
      className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold text-foreground"
    >
      {initials || (
        <User strokeWidth={1.8} className="size-4 text-muted-foreground" />
      )}
    </span>
  );
}

function contactInitials(name?: string | null): string {
  return (name ?? '')
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0].toUpperCase())
    .join('');
}

/** Até três etiquetas; o resto vira "+2". */
function ContactTags({
  tags,
  className,
}: {
  tags?: Tag[];
  className?: string;
}) {
  if (!tags || tags.length === 0) return null;
  return (
    <span className={cn('flex flex-wrap items-center gap-1.5', className)}>
      {tags.slice(0, 3).map((tag) => (
        <TagPill
          key={tag.id}
          name={tag.name}
          color={tag.color}
          className="max-w-40"
        />
      ))}
      {tags.length > 3 ? (
        <span className="text-xs tabular-nums text-muted-foreground">
          +{tags.length - 3}
        </span>
      ) : null}
    </span>
  );
}
