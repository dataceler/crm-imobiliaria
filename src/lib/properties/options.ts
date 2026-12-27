// Listas fechadas do cadastro de imóvel. Os valores são os mesmos das
// restrições da tabela `properties` (migração 901): mudar aqui pede migração.

export const LISTING_TYPES = ["sale", "rent", "both"] as const;
export type ListingType = (typeof LISTING_TYPES)[number];

export const PROPERTY_TYPES = [
  "apartment",
  "house",
  "gated_house",
  "penthouse",
  "studio",
  "land",
  "office",
  "store",
  "warehouse",
  "farm",
  "other",
] as const;
export type PropertyType = (typeof PROPERTY_TYPES)[number];

export const PROPERTY_STATUSES = [
  "available",
  "reserved",
  "sold",
  "rented",
  "inactive",
] as const;
export type PropertyStatus = (typeof PROPERTY_STATUSES)[number];

/** Unidades da federação, na ordem alfabética da sigla. */
export const BRAZILIAN_STATES = [
  "AC", "AL", "AM", "AP", "BA", "CE", "DF", "ES", "GO", "MA", "MG", "MS", "MT",
  "PA", "PB", "PE", "PI", "PR", "RJ", "RN", "RO", "RR", "RS", "SC", "SE", "SP",
  "TO",
] as const;
