-- ============================================================
-- 901_crm_imob_imoveis
--
-- CRM Imob: o imóvel passa a existir como registro próprio.
--
-- No projeto de origem o negócio do funil só tem título e valor. Para
-- imobiliária, quase toda regra que vem depois depende do imóvel:
-- distribuir o lead pelo bairro ou pelo código do anúncio, marcar
-- visita, saber qual imóvel recebe lead e não recebe visita.
--
-- O que entra:
--   1. `properties`: o imóvel, com código (a referência do anúncio),
--      finalidade, tipo, situação, valores, características, endereço,
--      proprietário (um contato da mesma conta) e captador (um usuário).
--   2. `deals.property_id`: o imóvel de interesse do negócio.
--
-- Isolamento
--   Mesmo padrão de `deals`: qualquer membro da conta lê; corretor
--   (agent) ou acima cria, altera e apaga. Os vínculos com contato e
--   com negócio usam chave composta (id, account_id), como na 072,
--   para o banco recusar ligação entre contas diferentes.
--
-- Idempotente: pode rodar mais de uma vez.
-- ============================================================

CREATE TABLE IF NOT EXISTS properties (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id       uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,

  -- Referência do imóvel: o código que vai no anúncio e que os portais
  -- devolvem junto com o lead. Único dentro da conta.
  code             text NOT NULL CHECK (length(btrim(code)) BETWEEN 1 AND 40),
  title            text,

  listing_type     text NOT NULL DEFAULT 'sale'
                     CHECK (listing_type IN ('sale', 'rent', 'both')),
  property_type    text NOT NULL DEFAULT 'apartment'
                     CHECK (property_type IN (
                       'apartment', 'house', 'gated_house', 'penthouse',
                       'studio', 'land', 'office', 'store', 'warehouse',
                       'farm', 'other'
                     )),
  status           text NOT NULL DEFAULT 'available'
                     CHECK (status IN (
                       'available', 'reserved', 'sold', 'rented', 'inactive'
                     )),

  -- Valores na moeda padrão da conta (accounts.default_currency).
  sale_price       numeric(14,2) CHECK (sale_price IS NULL OR sale_price >= 0),
  rent_price       numeric(14,2) CHECK (rent_price IS NULL OR rent_price >= 0),
  condo_fee        numeric(12,2) CHECK (condo_fee IS NULL OR condo_fee >= 0),
  property_tax     numeric(12,2) CHECK (property_tax IS NULL OR property_tax >= 0),

  bedrooms         smallint CHECK (bedrooms IS NULL OR bedrooms BETWEEN 0 AND 99),
  suites           smallint CHECK (suites IS NULL OR suites BETWEEN 0 AND 99),
  bathrooms        smallint CHECK (bathrooms IS NULL OR bathrooms BETWEEN 0 AND 99),
  parking_spaces   smallint CHECK (parking_spaces IS NULL OR parking_spaces BETWEEN 0 AND 99),
  area_m2          numeric(10,2) CHECK (area_m2 IS NULL OR area_m2 >= 0),

  postal_code      text,
  street           text,
  street_number    text,
  complement       text,
  neighborhood     text,
  city             text,
  state            text CHECK (state IS NULL OR state ~ '^[A-Z]{2}$'),

  description      text,

  -- Proprietário: um contato da mesma conta (a chave composta está abaixo).
  owner_contact_id uuid,
  -- Captador: o usuário que trouxe o imóvel para a carteira.
  listing_agent_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_by       uuid REFERENCES auth.users(id) ON DELETE SET NULL,

  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

-- Quem criou fica gravado pelo banco, mesmo quando quem grava não informa
-- (integração, API). O modo "corretor só vê os seus" depende disso.
ALTER TABLE properties ALTER COLUMN created_by SET DEFAULT auth.uid();

-- Código único por conta, sem diferenciar maiúscula de minúscula:
-- "AP-0123" e "ap-0123" são o mesmo imóvel.
CREATE UNIQUE INDEX IF NOT EXISTS properties_account_code_key
  ON properties (account_id, lower(btrim(code)));

-- Alvo das chaves compostas que apontam para o imóvel.
CREATE UNIQUE INDEX IF NOT EXISTS idx_properties_id_account
  ON properties (id, account_id);

CREATE INDEX IF NOT EXISTS idx_properties_account_status
  ON properties (account_id, status);
CREATE INDEX IF NOT EXISTS idx_properties_owner
  ON properties (owner_contact_id);
CREATE INDEX IF NOT EXISTS idx_properties_listing_agent
  ON properties (listing_agent_id);

-- Proprietário da mesma conta. Apagar o contato solta o vínculo e
-- mantém o imóvel.
ALTER TABLE properties
  DROP CONSTRAINT IF EXISTS properties_owner_contact_fkey;
ALTER TABLE properties
  ADD CONSTRAINT properties_owner_contact_fkey
  FOREIGN KEY (owner_contact_id, account_id)
  REFERENCES contacts(id, account_id) ON DELETE SET NULL (owner_contact_id);

DROP TRIGGER IF EXISTS set_updated_at ON properties;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON properties
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE properties ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS properties_select ON properties;
CREATE POLICY properties_select ON properties FOR SELECT
  USING (is_account_member(account_id));

DROP POLICY IF EXISTS properties_insert ON properties;
CREATE POLICY properties_insert ON properties FOR INSERT
  WITH CHECK (is_account_member(account_id, 'agent'));

DROP POLICY IF EXISTS properties_update ON properties;
CREATE POLICY properties_update ON properties FOR UPDATE
  USING (is_account_member(account_id, 'agent'))
  WITH CHECK (is_account_member(account_id, 'agent'));

DROP POLICY IF EXISTS properties_delete ON properties;
CREATE POLICY properties_delete ON properties FOR DELETE
  USING (is_account_member(account_id, 'agent'));

-- ------------------------------------------------------------
-- Negócio do funil ligado ao imóvel de interesse.
-- Apagar o imóvel solta o vínculo e mantém o negócio.
-- ------------------------------------------------------------
ALTER TABLE deals
  ADD COLUMN IF NOT EXISTS property_id uuid;

ALTER TABLE deals
  DROP CONSTRAINT IF EXISTS deals_property_fkey;
ALTER TABLE deals
  ADD CONSTRAINT deals_property_fkey
  FOREIGN KEY (property_id, account_id)
  REFERENCES properties(id, account_id) ON DELETE SET NULL (property_id);

CREATE INDEX IF NOT EXISTS idx_deals_property
  ON deals (property_id);
