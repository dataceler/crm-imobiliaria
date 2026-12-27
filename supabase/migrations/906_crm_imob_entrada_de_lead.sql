-- ============================================================
-- 906_crm_imob_entrada_de_lead
--
-- CRM Imob: entradas de lead.
--
-- Uma entrada é um endereço secreto da conta para onde um portal, um
-- formulário de site ou um encaminhador de e-mail manda o lead:
--
--   POST /api/leads/in/<token>
--
-- O token só é mostrado uma vez, na criação; aqui fica o SHA-256 dele,
-- como nas chaves de API (026). Quem lê o banco não consegue montar o
-- endereço.
--
-- `lead_intake_log` guarda o que chegou em cada entrada e o que foi
-- feito, para responder "o portal mandou e não entrou?". O corpo
-- recebido só é guardado quando o lead foi recusado, e cortado.
--
-- Idempotente: pode rodar mais de uma vez.
-- ============================================================

CREATE TABLE IF NOT EXISTS lead_sources (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id       uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name             text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  -- 'webhook': o portal ou o site manda os campos do lead.
  -- 'email': chega o e-mail de lead do portal, e o sistema lê os campos.
  kind             text NOT NULL DEFAULT 'webhook' CHECK (kind IN ('webhook', 'email')),
  -- Origem gravada no lead quando o envio não diz de onde veio.
  default_source   text,
  token_hash       text NOT NULL UNIQUE,
  -- Começo do token, para a pessoa reconhecer o endereço na lista.
  token_prefix     text NOT NULL,
  is_active        boolean NOT NULL DEFAULT true,
  received_count   integer NOT NULL DEFAULT 0,
  last_received_at timestamptz,
  created_by       uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_lead_sources_id_account
  ON lead_sources (id, account_id);
CREATE INDEX IF NOT EXISTS idx_lead_sources_account ON lead_sources (account_id);

DROP TRIGGER IF EXISTS set_updated_at ON lead_sources;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON lead_sources
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TABLE IF NOT EXISTS lead_intake_log (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id   uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  source_id    uuid,
  received_at  timestamptz NOT NULL DEFAULT now(),
  status       text NOT NULL CHECK (status IN ('created', 'duplicate', 'rejected')),
  -- Motivo da recusa: missing_contact, invalid_phone, unreadable, internal.
  reason       text,
  deal_id      uuid REFERENCES deals(id) ON DELETE SET NULL,
  -- Identificador do lead na origem (por exemplo o originLeadId do
  -- portal), para a reentrega do mesmo lead não virar lead novo.
  external_id  text,
  lead_source  text,
  property_code text,
  -- Só para lead recusado: o que chegou, cortado em 4 mil caracteres.
  raw          text CHECK (raw IS NULL OR length(raw) <= 4000),
  CONSTRAINT lead_intake_log_source_fkey
    FOREIGN KEY (source_id, account_id)
    REFERENCES lead_sources(id, account_id) ON DELETE SET NULL (source_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_lead_intake_log_external
  ON lead_intake_log (source_id, external_id)
  WHERE external_id IS NOT NULL AND status <> 'rejected';
CREATE INDEX IF NOT EXISTS idx_lead_intake_log_account_time
  ON lead_intake_log (account_id, received_at DESC);

-- Só gestor vê e mexe nas entradas e no registro do que chegou.
ALTER TABLE lead_sources ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS lead_sources_select ON lead_sources;
CREATE POLICY lead_sources_select ON lead_sources FOR SELECT
  USING (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS lead_sources_update ON lead_sources;
CREATE POLICY lead_sources_update ON lead_sources FOR UPDATE
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS lead_sources_delete ON lead_sources;
CREATE POLICY lead_sources_delete ON lead_sources FOR DELETE
  USING (is_account_member(account_id, 'admin'));

-- A criação passa pelo servidor, que gera o token. A tela pode ligar,
-- desligar, renomear e apagar; o hash e o prefixo não são dela.
REVOKE INSERT ON lead_sources FROM authenticated, anon;
REVOKE UPDATE ON lead_sources FROM authenticated, anon;
GRANT UPDATE (name, is_active, default_source) ON lead_sources TO authenticated;

ALTER TABLE lead_intake_log ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS lead_intake_log_select ON lead_intake_log;
CREATE POLICY lead_intake_log_select ON lead_intake_log FOR SELECT
  USING (is_account_member(account_id, 'admin'));

REVOKE INSERT, UPDATE, DELETE ON lead_intake_log FROM authenticated, anon;
