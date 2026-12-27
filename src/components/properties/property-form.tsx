"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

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
import {
  formatPostalCode,
  parseCount,
  parseDecimal,
} from "@/lib/properties/format";
import {
  BRAZILIAN_STATES,
  LISTING_TYPES,
  PROPERTY_STATUSES,
  PROPERTY_TYPES,
  type ListingType,
  type PropertyStatus,
  type PropertyType,
} from "@/lib/properties/options";
import { PropertyPhotos } from "@/components/properties/property-photos";
import { normalizeCep, type CepAddress } from "@/lib/properties/cep";
import { PHOTO_BUCKET } from "@/lib/properties/photos";
import { createClient } from "@/lib/supabase/client";
import { memberName, TEAM_COLUMNS } from "@/lib/team";
import type { Contact, Profile, Property } from "@/types";

type OwnerOption = Pick<Contact, "id" | "name" | "phone">;

interface PropertyFormProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Imóvel em edição; ausente no cadastro novo. */
  property?: Property | null;
  /** Falso para quem só pode ler: os campos ficam travados. */
  canEdit: boolean;
  onSaved: () => void;
  /** Foto enviada, apagada ou capa trocada: isso grava na hora, sem salvar. */
  onPhotosChanged?: () => void;
}

// Campos de texto livre do formulário. Os números ficam como texto até a
// gravação, para a pessoa digitar "450.000,00" sem o campo brigar com ela.
interface TextFields {
  code: string;
  title: string;
  salePrice: string;
  rentPrice: string;
  condoFee: string;
  propertyTax: string;
  bedrooms: string;
  suites: string;
  bathrooms: string;
  parkingSpaces: string;
  area: string;
  postalCode: string;
  street: string;
  streetNumber: string;
  complement: string;
  neighborhood: string;
  city: string;
  description: string;
}

const EMPTY_FIELDS: TextFields = {
  code: "",
  title: "",
  salePrice: "",
  rentPrice: "",
  condoFee: "",
  propertyTax: "",
  bedrooms: "",
  suites: "",
  bathrooms: "",
  parkingSpaces: "",
  area: "",
  postalCode: "",
  street: "",
  streetNumber: "",
  complement: "",
  neighborhood: "",
  city: "",
  description: "",
};

const SELECT_CLASS = "field field-select w-full";
const LABEL_CLASS = "text-xs text-muted-foreground";

/** Número do banco de volta para o campo, com vírgula decimal. */
function numberToField(value: number | null | undefined): string {
  if (value == null) return "";
  return String(Number(value)).replace(".", ",");
}

function fieldsFromProperty(p: Property): TextFields {
  return {
    code: p.code,
    title: p.title ?? "",
    salePrice: numberToField(p.sale_price),
    rentPrice: numberToField(p.rent_price),
    condoFee: numberToField(p.condo_fee),
    propertyTax: numberToField(p.property_tax),
    bedrooms: p.bedrooms?.toString() ?? "",
    suites: p.suites?.toString() ?? "",
    bathrooms: p.bathrooms?.toString() ?? "",
    parkingSpaces: p.parking_spaces?.toString() ?? "",
    area: numberToField(p.area_m2),
    postalCode: p.postal_code ?? "",
    street: p.street ?? "",
    streetNumber: p.street_number ?? "",
    complement: p.complement ?? "",
    neighborhood: p.neighborhood ?? "",
    city: p.city ?? "",
    description: p.description ?? "",
  };
}

/** Tira o que quebraria o filtro `or(...)` do PostgREST. */
function sanitizeSearch(term: string): string {
  return term.replace(/[,()%*\\]/g, " ").trim();
}

/** Um assunto do cadastro, separado do seguinte por uma linha fina. */
function Block({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="grid gap-4 border-t border-hairline py-5">
      <div>
        <h3 className="text-[1.0625rem] font-semibold tracking-[-0.012em] text-foreground">
          {title}
        </h3>
        {hint ? <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p> : null}
      </div>
      {children}
    </section>
  );
}

export function PropertyForm({
  open,
  onOpenChange,
  property,
  canEdit,
  onSaved,
  onPhotosChanged,
}: PropertyFormProps) {
  const t = useTranslations("Properties.form");
  const tOptions = useTranslations("Properties");
  const supabase = createClient();
  const { accountId, user, accountRole } = useAuth();
  const isEdit = !!property;
  const isManager = accountRole === "owner" || accountRole === "admin";
  // Apagar leva as fotos junto e não tem volta: gestor, ou quem cadastrou ou capta o imóvel.
  const canDelete =
    canEdit &&
    (isManager || (!!user && (property?.created_by === user.id || property?.listing_agent_id === user.id)));

  const [fields, setFields] = useState<TextFields>(EMPTY_FIELDS);
  const [listingType, setListingType] = useState<ListingType>("sale");
  const [propertyType, setPropertyType] = useState<PropertyType>("apartment");
  const [status, setStatus] = useState<PropertyStatus>("available");
  const [state, setState] = useState("");
  const [listingAgentId, setListingAgentId] = useState("");

  const [owner, setOwner] = useState<OwnerOption | null>(null);
  const [ownerChanged, setOwnerChanged] = useState(false);
  const [ownerSearch, setOwnerSearch] = useState("");
  const [ownerResults, setOwnerResults] = useState<OwnerOption[]>([]);
  const [ownerSearching, setOwnerSearching] = useState(false);
  const ownerSearchSeq = useRef(0);

  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Preenche o formulário toda vez que ele abre.
  useEffect(() => {
    if (!open) return;
    setConfirmDelete(false);
    setOwnerChanged(false);
    lastCepLookup.current = "";
    setOwnerSearch("");
    setOwnerResults([]);
    if (property) {
      setFields(fieldsFromProperty(property));
      setListingType(property.listing_type);
      setPropertyType(property.property_type);
      setStatus(property.status);
      setState(property.state ?? "");
      setListingAgentId(property.listing_agent_id ?? "");
      setOwner(property.owner ?? null);
    } else {
      setFields(EMPTY_FIELDS);
      setListingType("sale");
      setPropertyType("apartment");
      setStatus("available");
      setState("");
      setListingAgentId(accountRole === "agent" ? (user?.id ?? "") : "");
      setOwner(null);
    }
    // Só ao abrir: o papel já é conhecido quando o formulário aparece.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, property]);

  // Equipe da conta, para escolher o captador.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      const { data } = await supabase
        .from("profiles")
        .select(TEAM_COLUMNS)
        .order("full_name");
      if (!cancelled) setProfiles((data ?? []) as Profile[]);
    })();
    return () => {
      cancelled = true;
    };
    // O cliente do Supabase é estável durante a vida do componente.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Busca de contato para o proprietário, com atraso para não consultar a
  // cada tecla. `ownerSearchSeq` descarta a resposta de uma busca antiga.
  useEffect(() => {
    const term = sanitizeSearch(ownerSearch);
    if (!open || term.length < 2) return;
    const seq = ++ownerSearchSeq.current;
    const timer = setTimeout(async () => {
      setOwnerSearching(true);
      const { data } = await supabase
        .from("contacts")
        .select("id, name, phone")
        .or(`name.ilike.%${term}%,phone.ilike.%${term}%`)
        .order("name")
        .limit(8);
      if (seq !== ownerSearchSeq.current) return;
      setOwnerResults((data ?? []) as OwnerOption[]);
      setOwnerSearching(false);
    }, 250);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownerSearch, open]);

  // Endereço pelo CEP: quando o CEP fica completo, o servidor consulta o
  // endereço e preenche só os campos que estão vazios.
  const [cepLoading, setCepLoading] = useState(false);
  const lastCepLookup = useRef("");
  const cepDigits = normalizeCep(fields.postalCode);

  useEffect(() => {
    if (!open || !canEdit || !cepDigits) return;
    // Ao abrir um imóvel já cadastrado o CEP está completo e não deve
    // disparar consulta nem mexer no endereço gravado.
    if (cepDigits === normalizeCep(property?.postal_code) || cepDigits === lastCepLookup.current) {
      return;
    }
    lastCepLookup.current = cepDigits;
    let cancelled = false;
    (async () => {
      setCepLoading(true);
      const response = await fetch(`/api/cep/${cepDigits}`).catch(() => null);
      const address = response?.ok ? ((await response.json()) as CepAddress) : null;
      if (cancelled) return;
      setCepLoading(false);
      if (!address) return;
      setFields((prev) => ({
        ...prev,
        street: prev.street || address.street || "",
        neighborhood: prev.neighborhood || address.neighborhood || "",
        city: prev.city || address.city || "",
      }));
      if (address.state) setState((prev) => prev || address.state || "");
    })();
    return () => {
      cancelled = true;
    };
  }, [open, canEdit, cepDigits, property?.postal_code]);

  const ownerTerm = sanitizeSearch(ownerSearch);
  const showOwnerResults = !owner && ownerTerm.length >= 2;

  function setField<K extends keyof TextFields>(key: K, value: string) {
    setFields((prev) => ({ ...prev, [key]: value }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canEdit) return;

    const code = fields.code.trim();
    if (!code) {
      toast.error(t("toastCodeRequired"));
      return;
    }

    // Campo numérico preenchido com algo que não é número interrompe a
    // gravação: gravar vazio em silêncio esconderia o erro de digitação.
    const numeric: Array<[string, string, (v: string) => number | null, string]> = [
      ["sale_price", fields.salePrice, parseDecimal, t("salePrice")],
      ["rent_price", fields.rentPrice, parseDecimal, t("rentPrice")],
      ["condo_fee", fields.condoFee, parseDecimal, t("condoFee")],
      ["property_tax", fields.propertyTax, parseDecimal, t("propertyTax")],
      ["area_m2", fields.area, parseDecimal, t("area")],
      ["bedrooms", fields.bedrooms, parseCount, t("bedrooms")],
      ["suites", fields.suites, parseCount, t("suites")],
      ["bathrooms", fields.bathrooms, parseCount, t("bathrooms")],
      ["parking_spaces", fields.parkingSpaces, parseCount, t("parkingSpaces")],
    ];
    const numbers: Record<string, number | null> = {};
    for (const [column, raw, parse, label] of numeric) {
      const parsed = parse(raw);
      if (raw.trim() && parsed == null) {
        toast.error(t("toastInvalidNumber", { field: label }));
        return;
      }
      numbers[column] = parsed;
    }

    const text = (value: string) => value.trim() || null;
    const payload = {
      code,
      title: text(fields.title),
      listing_type: listingType,
      property_type: propertyType,
      status,
      ...numbers,
      postal_code: text(formatPostalCode(fields.postalCode)),
      street: text(fields.street),
      street_number: text(fields.streetNumber),
      complement: text(fields.complement),
      neighborhood: text(fields.neighborhood),
      city: text(fields.city),
      state: state || null,
      description: text(fields.description),
      // O corretor que não vê o proprietário abre o imóvel com este campo vazio. Só vai
      // no pedido o que ele mexeu, senão salvar apagaria o proprietário.
      ...(ownerChanged || !property ? { owner_contact_id: owner?.id ?? null } : {}),
      listing_agent_id: listingAgentId || null,
    };

    setSaving(true);
    let error: { code?: string } | null = null;
    if (property) {
      ({ error } = await supabase
        .from("properties")
        .update(payload)
        .eq("id", property.id));
    } else {
      if (!accountId) {
        toast.error(t("toastNotLinked"));
        setSaving(false);
        return;
      }
      ({ error } = await supabase
        .from("properties")
        .insert({ ...payload, account_id: accountId, created_by: user?.id ?? null }));
    }
    setSaving(false);

    if (error) {
      // 23505: o índice único de código por conta recusou.
      toast.error(
        error.code === "23505"
          ? t("toastDuplicateCode")
          : error.code === "42501"
            ? t("toastNotAllowed")
            : t("toastFailedSave"),
      );
      return;
    }
    toast.success(property ? t("toastSaved") : t("toastCreated"));
    onOpenChange(false);
    onSaved();
  }

  async function handleDelete() {
    if (!property || !canEdit) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setDeleting(true);
    // Os arquivos das fotos saem antes: apagar o imóvel leva as linhas de
    // `property_photos`, e sem elas os arquivos ficariam órfãos.
    const { data: photoRows } = await supabase
      .from("property_photos")
      .select("storage_path")
      .eq("property_id", property.id);
    const paths = (photoRows ?? []).map((row) => row.storage_path as string);
    const { data: allowed } = await supabase.rpc("crm_property_is_mine", { p_property: property.id });
    if (paths.length > 0 && (isManager || allowed === true)) {
      await supabase.storage.from(PHOTO_BUCKET).remove(paths);
    }
    const { data: deleted, error } = await supabase
      .from("properties")
      .delete()
      .eq("id", property.id)
      .select("id");
    setDeleting(false);
    // Sem permissão o banco não dá erro: só não apaga nada.
    if (error || !deleted || deleted.length === 0) {
      toast.error(t("toastFailedDelete"));
      return;
    }
    toast.success(t("toastDeleted"));
    onOpenChange(false);
    onSaved();
  }

  const textInput = (
    key: keyof TextFields,
    label: string,
    options: { placeholder?: string; inputMode?: "decimal" | "numeric"; maxLength?: number } = {},
  ) => (
    <div className="grid min-w-0 content-start gap-2">
      <Label htmlFor={`property-${key}`} className={LABEL_CLASS}>
        {label}
      </Label>
      <Input
        id={`property-${key}`}
        value={fields[key]}
        onChange={(e) =>
          setField(
            key,
            key === "postalCode" ? formatPostalCode(e.target.value) : e.target.value,
          )
        }
        placeholder={options.placeholder}
        inputMode={options.inputMode}
        maxLength={options.maxLength}
        disabled={!canEdit}
      />
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[92dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl">
        <DialogHeader className="shrink-0 px-5 pb-4 pr-14 pt-5 sm:px-6 sm:pr-14 sm:pt-6">
          <DialogTitle>{isEdit ? t("titleEdit") : t("titleNew")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>

        {/* Só o miolo rola: salvar fica sempre à vista no rodapé. */}
        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 sm:px-6">
            <Block title={t("sectionIdentification")}>
              <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
                {textInput("code", t("code"), {
                  placeholder: t("codePlaceholder"),
                  maxLength: 40,
                })}
                {textInput("title", t("title"), {
                  placeholder: t("titlePlaceholder"),
                  maxLength: 160,
                })}
              </div>
              <div className="grid gap-4 sm:grid-cols-3">
                <div className="grid gap-2">
                  <Label htmlFor="property-propertyType" className={LABEL_CLASS}>
                    {t("propertyType")}
                  </Label>
                  <select
                    id="property-propertyType"
                    value={propertyType}
                    onChange={(e) => setPropertyType(e.target.value as PropertyType)}
                    disabled={!canEdit}
                    className={SELECT_CLASS}
                  >
                    {PROPERTY_TYPES.map((value) => (
                      <option key={value} value={value}>
                        {tOptions(`types.${value}`)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="property-listingType" className={LABEL_CLASS}>
                    {t("listingType")}
                  </Label>
                  <select
                    id="property-listingType"
                    value={listingType}
                    onChange={(e) => setListingType(e.target.value as ListingType)}
                    disabled={!canEdit}
                    className={SELECT_CLASS}
                  >
                    {LISTING_TYPES.map((value) => (
                      <option key={value} value={value}>
                        {tOptions(`listingTypes.${value}`)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="property-status" className={LABEL_CLASS}>
                    {t("status")}
                  </Label>
                  <select
                    id="property-status"
                    value={status}
                    onChange={(e) => setStatus(e.target.value as PropertyStatus)}
                    disabled={!canEdit}
                    className={SELECT_CLASS}
                  >
                    {PROPERTY_STATUSES.map((value) => (
                      <option key={value} value={value}>
                        {tOptions(`statuses.${value}`)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
                {textInput("bedrooms", t("bedrooms"), { inputMode: "numeric", maxLength: 2 })}
                {textInput("suites", t("suites"), { inputMode: "numeric", maxLength: 2 })}
                {textInput("bathrooms", t("bathrooms"), { inputMode: "numeric", maxLength: 2 })}
                {textInput("parkingSpaces", t("parkingSpaces"), {
                  inputMode: "numeric",
                  maxLength: 2,
                })}
                {textInput("area", t("area"), { inputMode: "decimal" })}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="property-description" className={LABEL_CLASS}>
                  {t("descriptionLabel")}
                </Label>
                <Textarea
                  id="property-description"
                  value={fields.description}
                  onChange={(e) => setField("description", e.target.value)}
                  placeholder={t("descriptionPlaceholder")}
                  disabled={!canEdit}
                />
              </div>
            </Block>

            <Block
              title={t("sectionAddress")}
              hint={
                <span aria-live="polite">{cepLoading ? t("cepLoading") : t("cepHint")}</span>
              }
            >
              <div className="grid grid-cols-[minmax(0,1fr)_6rem] gap-4 sm:grid-cols-[9rem_minmax(0,1fr)_7rem]">
                <div className="max-sm:col-span-2">
                  {textInput("postalCode", t("postalCode"), {
                    placeholder: "00000-000",
                    inputMode: "numeric",
                    maxLength: 9,
                  })}
                </div>
                {textInput("street", t("street"))}
                {textInput("streetNumber", t("streetNumber"))}
              </div>
              <div className="grid grid-cols-[minmax(0,1fr)_6rem] gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_6rem]">
                <div className="max-sm:col-span-2">{textInput("complement", t("complement"))}</div>
                <div className="max-sm:col-span-2">
                  {textInput("neighborhood", t("neighborhood"))}
                </div>
                {textInput("city", t("city"))}
                <div className="grid content-start gap-2">
                  <Label htmlFor="property-state" className={LABEL_CLASS}>
                    {t("state")}
                  </Label>
                  <select
                    id="property-state"
                    value={state}
                    onChange={(e) => setState(e.target.value)}
                    disabled={!canEdit}
                    className={SELECT_CLASS}
                  >
                    <option value="">{t("stateNone")}</option>
                    {BRAZILIAN_STATES.map((uf) => (
                      <option key={uf} value={uf}>
                        {uf}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </Block>

            <Block title={t("sectionValues")}>
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                {textInput("salePrice", t("salePrice"), {
                  placeholder: t("moneyPlaceholder"),
                  inputMode: "decimal",
                })}
                {textInput("rentPrice", t("rentPrice"), {
                  placeholder: t("moneyPlaceholder"),
                  inputMode: "decimal",
                })}
                {textInput("condoFee", t("condoFee"), {
                  placeholder: t("moneyPlaceholder"),
                  inputMode: "decimal",
                })}
                {textInput("propertyTax", t("propertyTax"), {
                  placeholder: t("moneyPlaceholder"),
                  inputMode: "decimal",
                })}
              </div>
            </Block>

            <Block title={t("sectionPeople")}>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="grid min-w-0 content-start gap-2">
                  <Label className={LABEL_CLASS}>{t("owner")}</Label>
                  {owner ? (
                    <div className="field flex items-center justify-between gap-2 pr-1">
                      <span className="truncate">
                        {owner.name || owner.phone}
                        {owner.name && owner.phone ? (
                          <span className="text-muted-foreground"> · {owner.phone}</span>
                        ) : null}
                      </span>
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => {
                            setOwner(null);
                            setOwnerChanged(true);
                          }}
                          aria-label={t("ownerRemove")}
                          title={t("ownerRemove")}
                          className="flex h-full w-10 shrink-0 items-center justify-center text-muted-foreground transition-colors duration-200 hover:text-foreground"
                        >
                          <X className="size-4" strokeWidth={1.8} />
                        </button>
                      )}
                    </div>
                  ) : (
                    <>
                      <Input
                        aria-label={t("owner")}
                        value={ownerSearch}
                        onChange={(e) => setOwnerSearch(e.target.value)}
                        placeholder={t("ownerSearchPlaceholder")}
                        disabled={!canEdit}
                      />
                      {showOwnerResults ? (
                        <div className="overflow-hidden rounded-2xl bg-muted">
                          {ownerSearching && ownerResults.length === 0 ? (
                            <div className="p-3" aria-hidden>
                              <div className="h-5 animate-pulse rounded-lg bg-muted" />
                            </div>
                          ) : ownerResults.length === 0 ? (
                            <p className="px-3 py-3 text-xs text-muted-foreground">
                              {t("ownerNone")}
                            </p>
                          ) : (
                            <ul className="divide-y divide-hairline">
                              {ownerResults.map((c) => (
                                <li key={c.id}>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setOwner(c);
                                      setOwnerChanged(true);
                                      setOwnerSearch("");
                                    }}
                                    className="flex min-h-11 w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm transition-colors duration-200 hover:bg-muted"
                                  >
                                    <span className="truncate text-foreground">
                                      {c.name || c.phone}
                                    </span>
                                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                                      {c.name ? c.phone : ""}
                                    </span>
                                  </button>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      ) : (
                        <p className="text-xs text-muted-foreground">{t("ownerHint")}</p>
                      )}
                    </>
                  )}
                </div>

                <div className="grid content-start gap-2">
                  <Label htmlFor="property-listingAgent" className={LABEL_CLASS}>
                    {t("listingAgent")}
                  </Label>
                  <select
                    id="property-listingAgent"
                    value={listingAgentId}
                    onChange={(e) => setListingAgentId(e.target.value)}
                    disabled={!canEdit}
                    className={SELECT_CLASS}
                  >
                    <option value="">{t("listingAgentNone")}</option>
                    {profiles.map((p) => (
                      <option key={p.user_id} value={p.user_id}>
                        {memberName(p)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </Block>

            <Block title={tOptions("photos.section")}>
              {property ? (
                <PropertyPhotos
                  propertyId={property.id}
                  canEdit={canEdit}
                  canDeleteAny={canDelete}
                  onChanged={onPhotosChanged}
                />
              ) : (
                <p className="text-sm text-muted-foreground">{tOptions("photos.saveFirst")}</p>
              )}
            </Block>
          </div>

          <DialogFooter className="shrink-0 flex-row flex-wrap items-center justify-end border-t border-hairline px-5 py-4 sm:px-6">
            {isEdit && canDelete && (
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
