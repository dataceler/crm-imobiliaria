-- ============================================================
-- 903_crm_imob_visitas_e_tarefas
--
-- CRM Imob: visita por imóvel e tarefas.
--
-- Visita
--   Uma visita liga um imóvel, um cliente e um corretor a um horário.
--   O mesmo cliente pode ter quantas visitas precisar (uma por imóvel
--   que for conhecer); o que o banco recusa é o conflito de horário:
--     * dois agendamentos ativos no mesmo imóvel na mesma hora;
--     * o mesmo corretor em dois lugares na mesma hora.
--   Visita cancelada, realizada ou com falta do cliente não bloqueia
--   horário. O conflito é uma restrição do banco (EXCLUDE), não uma
--   conferência da tela: vale para qualquer caminho de gravação.
--
-- Tarefa
--   O que alguém da equipe precisa fazer, com prazo opcional, ligada
--   ou não a um contato, a um negócio ou a um imóvel.
--
-- Isolamento
--   Mesmo padrão de `properties` (901): membro lê; corretor (agent) ou
--   acima grava. Vínculos com contato, negócio e imóvel usam a chave
--   composta (id, account_id), para o banco recusar ligação entre
--   contas. A visibilidade "corretor só vê os seus" entra na 905.
--
-- Idempotente: pode rodar mais de uma vez.
-- ============================================================

CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;

-- Alvo da chave composta que aponta para o negócio.
CREATE UNIQUE INDEX IF NOT EXISTS idx_deals_id_account
  ON deals (id, account_id);

-- ------------------------------------------------------------
-- Quem recebe a visita ou a tarefa precisa ser da mesma conta.
-- TG_ARGV[0] é o nome da coluna que guarda o usuário.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION crm_enforce_same_account_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid;
BEGIN
  v_user := (to_jsonb(NEW) ->> TG_ARGV[0])::uuid;
  IF v_user IS NULL THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM profiles
    WHERE user_id = v_user AND account_id = NEW.account_id
  ) THEN
    RAISE EXCEPTION 'User % is not a member of this account', v_user
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

ALTER FUNCTION crm_enforce_same_account_user() OWNER TO postgres;
REVOKE ALL ON FUNCTION crm_enforce_same_account_user() FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------
-- Visitas
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS visits (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,

  property_id   uuid,
  contact_id    uuid,
  deal_id       uuid,
  -- Corretor que acompanha a visita.
  agent_id      uuid REFERENCES auth.users(id) ON DELETE SET NULL,

  scheduled_at  timestamptz NOT NULL,
  -- Fim guardado em coluna própria: a restrição de conflito precisa de
  -- uma expressão imutável, e "início + duração" não é.
  ends_at       timestamptz NOT NULL,

  status        text NOT NULL DEFAULT 'scheduled'
                  CHECK (status IN (
                    'scheduled', 'confirmed', 'done', 'no_show', 'canceled'
                  )),
  notes         text,
  -- Como foi a visita: o que o cliente achou, o que travou.
  feedback      text,

  created_by    uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT visits_time_order CHECK (ends_at > scheduled_at),
  CONSTRAINT visits_max_length CHECK (ends_at <= scheduled_at + interval '12 hours')
);

-- Quem criou fica gravado pelo banco, mesmo quando quem grava não informa
-- (integração, API). O modo "corretor só vê os seus" depende disso.
ALTER TABLE visits ALTER COLUMN created_by SET DEFAULT auth.uid();

ALTER TABLE visits DROP CONSTRAINT IF EXISTS visits_property_fkey;
ALTER TABLE visits
  ADD CONSTRAINT visits_property_fkey
  FOREIGN KEY (property_id, account_id)
  REFERENCES properties(id, account_id) ON DELETE SET NULL (property_id);

ALTER TABLE visits DROP CONSTRAINT IF EXISTS visits_contact_fkey;
ALTER TABLE visits
  ADD CONSTRAINT visits_contact_fkey
  FOREIGN KEY (contact_id, account_id)
  REFERENCES contacts(id, account_id) ON DELETE SET NULL (contact_id);

ALTER TABLE visits DROP CONSTRAINT IF EXISTS visits_deal_fkey;
ALTER TABLE visits
  ADD CONSTRAINT visits_deal_fkey
  FOREIGN KEY (deal_id, account_id)
  REFERENCES deals(id, account_id) ON DELETE SET NULL (deal_id);

-- Conflito de horário. Só agendamento ativo ocupa a agenda.
ALTER TABLE visits DROP CONSTRAINT IF EXISTS visits_no_property_overlap;
ALTER TABLE visits
  ADD CONSTRAINT visits_no_property_overlap
  EXCLUDE USING gist (
    property_id extensions.gist_uuid_ops WITH =,
    tstzrange(scheduled_at, ends_at) WITH &&
  )
  WHERE (status IN ('scheduled', 'confirmed') AND property_id IS NOT NULL);

ALTER TABLE visits DROP CONSTRAINT IF EXISTS visits_no_agent_overlap;
ALTER TABLE visits
  ADD CONSTRAINT visits_no_agent_overlap
  EXCLUDE USING gist (
    agent_id extensions.gist_uuid_ops WITH =,
    tstzrange(scheduled_at, ends_at) WITH &&
  )
  WHERE (status IN ('scheduled', 'confirmed') AND agent_id IS NOT NULL);

CREATE INDEX IF NOT EXISTS idx_visits_account_scheduled
  ON visits (account_id, scheduled_at);
CREATE INDEX IF NOT EXISTS idx_visits_property ON visits (property_id);
CREATE INDEX IF NOT EXISTS idx_visits_contact ON visits (contact_id);
CREATE INDEX IF NOT EXISTS idx_visits_deal ON visits (deal_id);
CREATE INDEX IF NOT EXISTS idx_visits_agent ON visits (agent_id);

DROP TRIGGER IF EXISTS set_updated_at ON visits;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON visits
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

DROP TRIGGER IF EXISTS visits_agent_same_account ON visits;
CREATE TRIGGER visits_agent_same_account
  BEFORE INSERT OR UPDATE OF agent_id, account_id ON visits
  FOR EACH ROW EXECUTE FUNCTION crm_enforce_same_account_user('agent_id');

ALTER TABLE visits ENABLE ROW LEVEL SECURITY;

-- Criada só se ainda não existe: a migração 905 troca esta política por
-- uma mais restrita, e rodar esta de novo não pode desfazer isso.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'visits'
      AND policyname = 'visits_select'
  ) THEN
    CREATE POLICY visits_select ON visits FOR SELECT
      USING (is_account_member(account_id));
  END IF;
END
$$;

DROP POLICY IF EXISTS visits_insert ON visits;
CREATE POLICY visits_insert ON visits FOR INSERT
  WITH CHECK (is_account_member(account_id, 'agent'));

DROP POLICY IF EXISTS visits_update ON visits;
CREATE POLICY visits_update ON visits FOR UPDATE
  USING (is_account_member(account_id, 'agent'))
  WITH CHECK (is_account_member(account_id, 'agent'));

DROP POLICY IF EXISTS visits_delete ON visits;
CREATE POLICY visits_delete ON visits FOR DELETE
  USING (is_account_member(account_id, 'agent'));

-- ------------------------------------------------------------
-- Tarefas
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tasks (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,

  title         text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  notes         text,
  due_at        timestamptz,

  status        text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done')),
  completed_at  timestamptz,

  assigned_to   uuid REFERENCES auth.users(id) ON DELETE SET NULL,

  contact_id    uuid,
  deal_id       uuid,
  property_id   uuid,

  created_by    uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

-- Quem criou fica gravado pelo banco, mesmo quando quem grava não informa
-- (integração, API). O modo "corretor só vê os seus" depende disso.
ALTER TABLE tasks ALTER COLUMN created_by SET DEFAULT auth.uid();

ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_contact_fkey;
ALTER TABLE tasks
  ADD CONSTRAINT tasks_contact_fkey
  FOREIGN KEY (contact_id, account_id)
  REFERENCES contacts(id, account_id) ON DELETE SET NULL (contact_id);

ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_deal_fkey;
ALTER TABLE tasks
  ADD CONSTRAINT tasks_deal_fkey
  FOREIGN KEY (deal_id, account_id)
  REFERENCES deals(id, account_id) ON DELETE SET NULL (deal_id);

ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_property_fkey;
ALTER TABLE tasks
  ADD CONSTRAINT tasks_property_fkey
  FOREIGN KEY (property_id, account_id)
  REFERENCES properties(id, account_id) ON DELETE SET NULL (property_id);

CREATE INDEX IF NOT EXISTS idx_tasks_account_status_due
  ON tasks (account_id, status, due_at);
CREATE INDEX IF NOT EXISTS idx_tasks_assigned ON tasks (assigned_to);
CREATE INDEX IF NOT EXISTS idx_tasks_contact ON tasks (contact_id);
CREATE INDEX IF NOT EXISTS idx_tasks_deal ON tasks (deal_id);
CREATE INDEX IF NOT EXISTS idx_tasks_property ON tasks (property_id);

-- Carimba a hora em que a tarefa foi concluída e apaga ao reabrir.
CREATE OR REPLACE FUNCTION crm_stamp_task_completed_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.status = 'done' THEN
    IF TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'done' THEN
      NEW.completed_at := COALESCE(NEW.completed_at, now());
    END IF;
  ELSE
    NEW.completed_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tasks_stamp_completed_at ON tasks;
CREATE TRIGGER tasks_stamp_completed_at
  BEFORE INSERT OR UPDATE OF status ON tasks
  FOR EACH ROW EXECUTE FUNCTION crm_stamp_task_completed_at();

DROP TRIGGER IF EXISTS set_updated_at ON tasks;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON tasks
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

DROP TRIGGER IF EXISTS tasks_assignee_same_account ON tasks;
CREATE TRIGGER tasks_assignee_same_account
  BEFORE INSERT OR UPDATE OF assigned_to, account_id ON tasks
  FOR EACH ROW EXECUTE FUNCTION crm_enforce_same_account_user('assigned_to');

ALTER TABLE tasks ENABLE ROW LEVEL SECURITY;

-- Criada só se ainda não existe: a migração 905 troca esta política por
-- uma mais restrita, e rodar esta de novo não pode desfazer isso.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'tasks'
      AND policyname = 'tasks_select'
  ) THEN
    CREATE POLICY tasks_select ON tasks FOR SELECT
      USING (is_account_member(account_id));
  END IF;
END
$$;

DROP POLICY IF EXISTS tasks_insert ON tasks;
CREATE POLICY tasks_insert ON tasks FOR INSERT
  WITH CHECK (is_account_member(account_id, 'agent'));

DROP POLICY IF EXISTS tasks_update ON tasks;
CREATE POLICY tasks_update ON tasks FOR UPDATE
  USING (is_account_member(account_id, 'agent'))
  WITH CHECK (is_account_member(account_id, 'agent'));

DROP POLICY IF EXISTS tasks_delete ON tasks;
CREATE POLICY tasks_delete ON tasks FOR DELETE
  USING (is_account_member(account_id, 'agent'));
