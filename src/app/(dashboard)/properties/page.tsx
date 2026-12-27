"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Plus, Search } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { PageHeader } from "@/components/layout/page-header";
import { PropertyForm } from "@/components/properties/property-form";
import { PropertyFunnel } from "@/components/properties/property-funnel";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { GatedButton } from "@/components/ui/gated-button";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { StatusChip, type StatusTone } from "@/components/ui/status-chip";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAuth } from "@/hooks/use-auth";
import { useCan } from "@/hooks/use-can";
import { formatCurrency } from "@/lib/currency";
import {
  propertyHeadlinePrice,
  propertyLocation,
} from "@/lib/properties/format";
import {
  LISTING_TYPES,
  PROPERTY_STATUSES,
  type PropertyStatus,
} from "@/lib/properties/options";
import { PHOTO_BUCKET, PHOTO_URL_TTL_SECONDS } from "@/lib/properties/photos";
import { createClient } from "@/lib/supabase/client";
import type { Property } from "@/types";

const STATUS_TONE: Record<PropertyStatus, StatusTone> = {
  available: "ok",
  reserved: "warn",
  sold: "info",
  rented: "info",
  inactive: "neutral",
};

type Layout = "grid" | "list";
const LAYOUT_KEY = "crm-imob.properties.layout";
// Quantos imóveis entram na tela por vez: a carteira inteira de uma vez pesa
// no celular.
const PAGE_SIZE = 48;

const GRID_CLASS = "grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4";

/** O imóvel com a foto de capa (a primeira da ordem) junto. */
type PropertyRow = Property & { photos?: { storage_path: string }[] };

// Carteira carregada de uma vez e filtrada no navegador. Serve à imobiliária
// do recorte (algumas centenas de imóveis); acima do teto a busca passa a
// ser feita no banco.
const LOAD_LIMIT = 1000;

export default function PropertiesPage() {
  const t = useTranslations("Properties");
  const tGate = useTranslations("GatedButton");
  const supabase = useMemo(() => createClient(), []);
  const { defaultCurrency } = useAuth();
  const canEdit = useCan("send-messages");

  const [properties, setProperties] = useState<PropertyRow[]>([]);
  const [covers, setCovers] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [listingFilter, setListingFilter] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Property | null>(null);
  // "Carteira" é o cadastro; "Funil" mostra lead e visita por imóvel.
  const [view, setView] = useState<"list" | "funnel">("list");
  const [layout, setLayout] = useState<Layout>("grid");
  const [shown, setShown] = useState(PAGE_SIZE);

  useEffect(() => {
    // A escolha guardada só existe no navegador: ler depois da montagem evita
    // diferença entre o que o servidor e o navegador desenham.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (localStorage.getItem(LAYOUT_KEY) === "list") setLayout("list");
  }, []);

  function changeLayout(next: Layout) {
    setLayout(next);
    localStorage.setItem(LAYOUT_KEY, next);
  }

  const fetchProperties = useCallback(async () => {
    const { data, error } = await supabase
      .from("properties")
      .select("*, owner:contacts(id, name, phone), photos:property_photos(storage_path)")
      .order("updated_at", { ascending: false })
      .order("position", { referencedTable: "photos" })
      .order("created_at", { referencedTable: "photos" })
      .limit(1, { referencedTable: "photos" })
      .limit(LOAD_LIMIT);
    if (error) {
      toast.error(t("page.loadFailed"));
    } else {
      setProperties((data ?? []) as PropertyRow[]);
    }
    setLoading(false);
  }, [supabase, t]);

  useEffect(() => {
    // Carga inicial da lista: o estado só muda depois da resposta do banco.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchProperties();
  }, [fetchProperties]);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return properties.filter((p) => {
      if (statusFilter && p.status !== statusFilter) return false;
      if (listingFilter) {
        // "Venda" também mostra o imóvel que está para venda e locação.
        if (p.listing_type !== listingFilter && p.listing_type !== "both") return false;
      }
      if (!term) return true;
      return [p.code, p.title, p.neighborhood, p.city, p.street]
        .filter(Boolean)
        .some((value) => (value as string).toLowerCase().includes(term));
    });
  }, [properties, search, statusFilter, listingFilter]);

  const visible = useMemo(() => filtered.slice(0, shown), [filtered, shown]);

  // Endereço assinado da capa, só do que está na tela e ainda não foi assinado.
  const missingCovers = useMemo(
    () =>
      visible
        .map((p) => p.photos?.[0]?.storage_path)
        .filter((path): path is string => !!path && !covers[path]),
    [visible, covers],
  );
  const missingKey = missingCovers.join("|");

  useEffect(() => {
    if (!missingKey) return;
    let cancelled = false;
    supabase.storage
      .from(PHOTO_BUCKET)
      .createSignedUrls(missingKey.split("|"), PHOTO_URL_TTL_SECONDS)
      .then(({ data }) => {
        if (cancelled) return;
        const next: Record<string, string> = {};
        for (const item of data ?? []) {
          if (item.path && item.signedUrl) next[item.path] = item.signedUrl;
        }
        if (Object.keys(next).length > 0) setCovers((prev) => ({ ...prev, ...next }));
      });
    return () => {
      cancelled = true;
    };
  }, [supabase, missingKey]);

  function openNew() {
    setEditing(null);
    setFormOpen(true);
  }

  function openEdit(property: Property) {
    setEditing(property);
    setFormOpen(true);
  }

  function features(p: Property): string {
    const parts: string[] = [];
    if (p.bedrooms != null) parts.push(t("summary.bedrooms", { count: p.bedrooms }));
    if (p.parking_spaces != null) {
      parts.push(t("summary.parking", { count: p.parking_spaces }));
    }
    if (p.area_m2 != null) {
      parts.push(t("summary.area", { area: String(Number(p.area_m2)).replace(".", ",") }));
    }
    return parts.join(" · ");
  }

  function priceLabel(p: Property) {
    const price = propertyHeadlinePrice(p);
    if (!price) {
      return (
        <span className="text-sm font-normal tracking-normal text-muted-foreground">
          {t("page.noPrice")}
        </span>
      );
    }
    return (
      <>
        {formatCurrency(price.value, defaultCurrency)}
        {price.kind === "rent" ? (
          <span className="text-xs font-normal tracking-normal text-muted-foreground">
            {t("page.perMonth")}
          </span>
        ) : null}
      </>
    );
  }

  const hasFilters = !!search.trim() || !!statusFilter || !!listingFilter;

  function clearFilters() {
    setSearch("");
    setStatusFilter("");
    setListingFilter("");
  }

  const isEmpty = !loading && properties.length === 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("page.title")}
        description={t("page.subtitle")}
        actions={
          <GatedButton
            canAct={canEdit}
            gateReason={tGate("reasons.manageProperties")}
            onClick={openNew}
          >
            <Plus className="size-4" strokeWidth={1.8} />
            {t("page.addBtn")}
          </GatedButton>
        }
      />

      {isEmpty ? (
        <section className="glass rounded-3xl">
          <EmptyState
            title={t("page.empty")}
            description={t("page.emptyHint")}
            action={
              canEdit ? (
                <Button variant="secondary" onClick={openNew}>
                  {t("page.addFirst")}
                </Button>
              ) : undefined
            }
          />
        </section>
      ) : (
        <Segmented
          aria-label={t("page.viewLabel")}
          options={[
            { value: "list", label: t("page.view.list") },
            { value: "funnel", label: t("page.view.funnel") },
          ]}
          value={view}
          onChange={setView}
        />
      )}

      {view === "funnel" && !loading && !isEmpty && (
        <PropertyFunnel properties={properties} onOpen={openEdit} />
      )}

      {view === "list" && !isEmpty && (
        <div className="space-y-4">
          <div className="flex flex-col gap-2 md:flex-row">
            <div className="relative min-w-0 flex-1">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                strokeWidth={1.8}
              />
              <Input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t("page.searchPlaceholder")}
                aria-label={t("page.searchPlaceholder")}
                className="pl-9"
              />
            </div>
            <select
              value={listingFilter}
              onChange={(e) => setListingFilter(e.target.value)}
              aria-label={t("columns.listingType")}
              className="field field-select"
            >
              <option value="">{t("page.allListingTypes")}</option>
              {LISTING_TYPES.filter((v) => v !== "both").map((value) => (
                <option key={value} value={value}>
                  {t(`listingTypes.${value}`)}
                </option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              aria-label={t("columns.status")}
              className="field field-select"
            >
              <option value="">{t("page.allStatuses")}</option>
              {PROPERTY_STATUSES.map((value) => (
                <option key={value} value={value}>
                  {t(`statuses.${value}`)}
                </option>
              ))}
            </select>
          </div>

          <div className="flex min-h-11 items-center justify-between gap-3">
            <p className="text-xs tabular-nums text-muted-foreground" aria-live="polite">
              {loading ? "" : t("page.countLabel", { count: filtered.length })}
            </p>
            <Segmented
              aria-label={t("page.layoutLabel")}
              options={[
                { value: "grid", label: t("page.layout.grid") },
                { value: "list", label: t("page.layout.list") },
              ]}
              value={layout}
              onChange={changeLayout}
            />
          </div>

          {loading ? (
            <div className={GRID_CLASS} aria-hidden>
              {Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="aspect-[4/5] animate-pulse rounded-3xl bg-muted" />
              ))}
            </div>
          ) : filtered.length === 0 ? (
            <section className="glass rounded-3xl">
              <EmptyState
                title={t("page.emptyFiltered")}
                description={t("page.emptyFilteredHint")}
                action={
                  hasFilters ? (
                    <Button variant="secondary" onClick={clearFilters}>
                      {t("page.clearFilters")}
                    </Button>
                  ) : undefined
                }
              />
            </section>
          ) : layout === "grid" ? (
            <ul className={GRID_CLASS}>
              {visible.map((p) => {
                const cover = covers[p.photos?.[0]?.storage_path ?? ""];
                const typeName = t(`types.${p.property_type}`);
                return (
                  <li key={p.id} className="min-w-0">
                    <button
                      type="button"
                      onClick={() => openEdit(p)}
                      className="glass flex h-full w-full flex-col overflow-hidden rounded-3xl text-left transition-colors duration-200 hover:bg-card-2"
                    >
                      <span className="relative flex aspect-[4/3] w-full shrink-0 items-center justify-center bg-muted px-4 text-center text-sm text-muted-foreground">
                        {cover ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={cover}
                            alt=""
                            loading="lazy"
                            decoding="async"
                            className="absolute inset-0 size-full object-cover"
                          />
                        ) : p.photos?.length ? null : (
                          typeName
                        )}
                      </span>
                      <span className="flex w-full flex-1 flex-col gap-1 p-4">
                        <span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                          <span className="text-[1.1875rem] font-semibold tabular-nums tracking-[-0.01em] text-foreground">
                            {priceLabel(p)}
                          </span>
                          <StatusChip tone={STATUS_TONE[p.status]}>
                            {t(`statuses.${p.status}`)}
                          </StatusChip>
                        </span>
                        <span className="truncate text-sm font-medium text-foreground">
                          {p.title || typeName}
                        </span>
                        <span className="truncate text-xs text-muted-foreground">
                          {[p.code, propertyLocation(p)].filter(Boolean).join(" · ")}
                        </span>
                        <span className="truncate text-xs text-muted-foreground">
                          {features(p) || t(`listingTypes.${p.listing_type}`)}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <section className="glass overflow-hidden rounded-3xl">
              <Table>
                <TableHeader className="max-md:hidden">
                  <TableRow className="border-hairline hover:bg-transparent">
                    <TableHead className="pl-5">{t("columns.property")}</TableHead>
                    <TableHead className="hidden md:table-cell">{t("columns.location")}</TableHead>
                    <TableHead className="hidden xl:table-cell">
                      {t("columns.listingType")}
                    </TableHead>
                    <TableHead className="hidden text-right md:table-cell">
                      {t("columns.price")}
                    </TableHead>
                    <TableHead className="hidden pr-5 md:table-cell">
                      {t("columns.status")}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {visible.map((p) => {
                    const typeName = t(`types.${p.property_type}`);
                    return (
                      <TableRow
                        key={p.id}
                        onClick={() => openEdit(p)}
                        className="cursor-pointer border-hairline"
                      >
                        {/* `w-full max-w-0` deixa a célula ocupar a sobra e cortar o texto. */}
                        <TableCell className="w-full max-w-0 pl-5 max-md:pr-5">
                          {/* O clique sobe para a linha; o botão existe para o teclado. */}
                          <button type="button" className="block w-full text-left">
                            <span className="block truncate font-medium text-foreground">
                              {p.title || typeName}
                            </span>
                            <span className="block truncate text-xs text-muted-foreground">
                              {[p.code, typeName, features(p)].filter(Boolean).join(" · ")}
                            </span>
                          </button>
                          <span className="mt-1.5 flex items-center justify-between gap-3 md:hidden">
                            <span className="font-semibold tabular-nums text-foreground">
                              {priceLabel(p)}
                            </span>
                            <StatusChip tone={STATUS_TONE[p.status]}>
                              {t(`statuses.${p.status}`)}
                            </StatusChip>
                          </span>
                        </TableCell>
                        <TableCell className="hidden max-w-[16rem] truncate text-muted-foreground md:table-cell">
                          {propertyLocation(p)}
                        </TableCell>
                        <TableCell className="hidden text-muted-foreground xl:table-cell">
                          {t(`listingTypes.${p.listing_type}`)}
                        </TableCell>
                        <TableCell className="hidden text-right font-semibold tabular-nums text-foreground md:table-cell">
                          {priceLabel(p)}
                        </TableCell>
                        <TableCell className="hidden pr-5 md:table-cell">
                          <StatusChip tone={STATUS_TONE[p.status]}>
                            {t(`statuses.${p.status}`)}
                          </StatusChip>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </section>
          )}

          {!loading && filtered.length > visible.length ? (
            <div className="flex justify-center">
              <Button variant="secondary" onClick={() => setShown((n) => n + PAGE_SIZE)}>
                {t("page.showMore")}
              </Button>
            </div>
          ) : null}
        </div>
      )}

      <PropertyForm
        open={formOpen}
        onOpenChange={setFormOpen}
        property={editing}
        canEdit={canEdit}
        onSaved={fetchProperties}
        onPhotosChanged={fetchProperties}
      />
    </div>
  );
}
