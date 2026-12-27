-- ============================================================
-- 904_crm_imob_distribuicao_de_leads
--
-- CRM Imob: distribuição de lead.
--
-- O lead é o negócio do funil (`deals`) que chegou de fora: portal,
-- site, WhatsApp, cadastro manual. Esta migração decide quem atende,
-- cobra o atendimento e guarda a explicação de cada decisão.
--
-- Ordem da decisão (crm_distribute_deal):
--   1. Memória: o cliente já é atendido por um corretor (conversa ou
--      negócio recente)? Volta para ele.
--   2. Regras diretas, na ordem: origem, finalidade, bairro, cidade,
--      tipo e faixa de preço do imóvel levam a um corretor, ao
--      captador do imóvel ou a uma fila.
--   3. Fila padrão: rodízio entre os corretores da fila, pulando quem
--      está pausado, indisponível, fora do plantão (se a fila exigir)
--      ou com leads demais esperando atendimento.
--   4. Ninguém elegível: bolsão, de onde qualquer corretor assume.
--
-- Cobrança (crm_distribution_tick, a cada minuto):
--   * alertas ao corretor (e, do segundo em diante, aos gestores)
--     enquanto o lead espera;
--   * estourou o tempo de atendimento: o lead passa para o próximo; e,
--     depois do número de repasses configurado, vai para o bolsão.
--   O relógio só corre dentro do horário de atendimento da conta.
--
-- Cada decisão vira uma linha em `lead_assignments`, com o motivo e
-- quem foi pulado e por quê: é o "por que este lead caiu comigo".
--
-- A lógica mora no banco para valer em qualquer caminho de entrada e
-- para o rodízio ser atômico (a fila é travada enquanto escolhe).
--
-- Idempotente: pode rodar mais de uma vez.
-- ============================================================

-- ------------------------------------------------------------
-- Ajustes da conta
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS lead_settings (
  account_id            uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,

  -- Distribuir sozinho quando o lead chega.
  auto_distribute       boolean NOT NULL DEFAULT true,
  -- Conversa nova de WhatsApp vira lead no funil.
  whatsapp_creates_lead boolean NOT NULL DEFAULT true,
  -- Funil que recebe o lead novo. Vazio: o funil mais antigo da conta.
  default_pipeline_id   uuid REFERENCES pipelines(id) ON DELETE SET NULL,

  timezone              text NOT NULL DEFAULT 'America/Sao_Paulo',

  -- Regra de memória: por quantos dias o cliente volta para o mesmo
  -- corretor. Zero desliga.
  memory_days           integer NOT NULL DEFAULT 90
                          CHECK (memory_days BETWEEN 0 AND 3650),

  -- Minutos para o corretor atender antes de o lead passar adiante.
  -- Vazio: o lead não passa adiante sozinho.
  response_minutes      integer DEFAULT 30
                          CHECK (response_minutes IS NULL OR response_minutes BETWEEN 1 AND 10080),
  -- Minutos de espera em que sai um alerta. O primeiro vai só para o
  -- corretor; os seguintes também para os gestores.
  alert_minutes         integer[] NOT NULL DEFAULT '{5,15}',
  -- Quantas vezes o lead troca de corretor por falta de atendimento
  -- antes de ir para o bolsão.
  max_passes            integer NOT NULL DEFAULT 2 CHECK (max_passes BETWEEN 0 AND 20),
  pool_enabled          boolean NOT NULL DEFAULT true,

  -- Horário de atendimento: fora dele o relógio do lead não corre.
  business_hours_enabled boolean NOT NULL DEFAULT true,
  business_start         time NOT NULL DEFAULT '08:00',
  business_end           time NOT NULL DEFAULT '20:00',
  -- 0 = domingo ... 6 = sábado.
  business_weekdays      smallint[] NOT NULL DEFAULT '{1,2,3,4,5,6}',

  -- 'all': o corretor vê tudo da conta. 'own': só o que é dele (905).
  agent_visibility      text NOT NULL DEFAULT 'all'
                          CHECK (agent_visibility IN ('all', 'own')),

  updated_at            timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT lead_settings_business_order CHECK (business_end > business_start),
  CONSTRAINT lead_settings_alerts_size CHECK (cardinality(alert_minutes) <= 6),
  CONSTRAINT lead_settings_weekdays_range
    CHECK (business_weekdays <@ ARRAY[0,1,2,3,4,5,6]::smallint[])
);

-- Fuso horário inválido é recusado na gravação, não na hora de distribuir.
CREATE OR REPLACE FUNCTION crm_validate_lead_settings()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_minute integer;
  v_previous integer := 0;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = NEW.timezone) THEN
    RAISE EXCEPTION 'Unknown time zone: %', NEW.timezone USING ERRCODE = '22023';
  END IF;
  FOREACH v_minute IN ARRAY NEW.alert_minutes LOOP
    IF v_minute IS NULL OR v_minute <= v_previous OR v_minute > 10080 THEN
      RAISE EXCEPTION 'alert_minutes must be increasing positive minutes'
        USING ERRCODE = '22023';
    END IF;
    v_previous := v_minute;
  END LOOP;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS lead_settings_validate ON lead_settings;
CREATE TRIGGER lead_settings_validate
  BEFORE INSERT OR UPDATE ON lead_settings
  FOR EACH ROW EXECUTE FUNCTION crm_validate_lead_settings();

ALTER TABLE lead_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS lead_settings_select ON lead_settings;
CREATE POLICY lead_settings_select ON lead_settings FOR SELECT
  USING (is_account_member(account_id));
DROP POLICY IF EXISTS lead_settings_insert ON lead_settings;
CREATE POLICY lead_settings_insert ON lead_settings FOR INSERT
  WITH CHECK (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS lead_settings_update ON lead_settings;
CREATE POLICY lead_settings_update ON lead_settings FOR UPDATE
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

-- ------------------------------------------------------------
-- Filas e integrantes
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS lead_queues (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id         uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name               text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  is_active          boolean NOT NULL DEFAULT true,
  -- A fila ativa de menor posição é a padrão: recebe o lead que
  -- nenhuma regra levou a outro lugar.
  position           integer NOT NULL DEFAULT 0,
  -- Só entra no rodízio quem está de plantão agora.
  only_on_duty       boolean NOT NULL DEFAULT false,
  -- Teto de leads esperando atendimento por corretor. Vazio: sem teto.
  max_waiting_leads  integer CHECK (max_waiting_leads IS NULL OR max_waiting_leads BETWEEN 1 AND 999),
  -- Marcador do rodízio: quem recebeu o último lead desta fila.
  last_assigned_user uuid,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_lead_queues_id_account
  ON lead_queues (id, account_id);
CREATE INDEX IF NOT EXISTS idx_lead_queues_account
  ON lead_queues (account_id, is_active, position);

DROP TRIGGER IF EXISTS set_updated_at ON lead_queues;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON lead_queues
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TABLE IF NOT EXISTS lead_queue_members (
  queue_id    uuid NOT NULL,
  account_id  uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  position    integer NOT NULL DEFAULT 0,
  -- Pausa nesta fila, decidida pelo gestor.
  is_paused   boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (queue_id, user_id),
  CONSTRAINT lead_queue_members_queue_fkey
    FOREIGN KEY (queue_id, account_id)
    REFERENCES lead_queues(id, account_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_lead_queue_members_user ON lead_queue_members (user_id);
CREATE INDEX IF NOT EXISTS idx_lead_queue_members_account ON lead_queue_members (account_id);

DROP TRIGGER IF EXISTS lead_queue_members_same_account ON lead_queue_members;
CREATE TRIGGER lead_queue_members_same_account
  BEFORE INSERT OR UPDATE OF user_id, account_id ON lead_queue_members
  FOR EACH ROW EXECUTE FUNCTION crm_enforce_same_account_user('user_id');

-- Plantão: em que dias e horas o corretor está de plantão.
CREATE TABLE IF NOT EXISTS agent_shifts (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  -- 0 = domingo ... 6 = sábado.
  weekday     smallint NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  starts_at   time NOT NULL,
  ends_at     time NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT agent_shifts_order CHECK (ends_at > starts_at)
);

CREATE INDEX IF NOT EXISTS idx_agent_shifts_account_user
  ON agent_shifts (account_id, user_id, weekday);

DROP TRIGGER IF EXISTS agent_shifts_same_account ON agent_shifts;
CREATE TRIGGER agent_shifts_same_account
  BEFORE INSERT OR UPDATE OF user_id, account_id ON agent_shifts
  FOR EACH ROW EXECUTE FUNCTION crm_enforce_same_account_user('user_id');

-- Disponibilidade que o próprio corretor liga e desliga.
CREATE TABLE IF NOT EXISTS agent_availability (
  account_id   uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  is_available boolean NOT NULL DEFAULT true,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, user_id)
);

DROP TRIGGER IF EXISTS agent_availability_same_account ON agent_availability;
CREATE TRIGGER agent_availability_same_account
  BEFORE INSERT OR UPDATE OF user_id, account_id ON agent_availability
  FOR EACH ROW EXECUTE FUNCTION crm_enforce_same_account_user('user_id');

DROP TRIGGER IF EXISTS set_updated_at ON agent_availability;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON agent_availability
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ------------------------------------------------------------
-- Regras diretas
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS lead_rules (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id      uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name            text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  position        integer NOT NULL DEFAULT 0,
  is_active       boolean NOT NULL DEFAULT true,

  -- Condições. Vazio quer dizer "qualquer". Todas as preenchidas
  -- precisam bater.
  source          text,
  listing_type    text CHECK (listing_type IS NULL OR listing_type IN ('sale', 'rent')),
  neighborhoods   text[],
  cities          text[],
  property_types  text[],
  min_price       numeric(14,2) CHECK (min_price IS NULL OR min_price >= 0),
  max_price       numeric(14,2) CHECK (max_price IS NULL OR max_price >= 0),

  -- Destino.
  target_type     text NOT NULL CHECK (target_type IN ('queue', 'user', 'listing_agent')),
  target_queue_id uuid,
  target_user_id  uuid REFERENCES auth.users(id) ON DELETE CASCADE,

  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT lead_rules_target_shape CHECK (
    (target_type = 'queue' AND target_queue_id IS NOT NULL AND target_user_id IS NULL)
    OR (target_type = 'user' AND target_user_id IS NOT NULL AND target_queue_id IS NULL)
    OR (target_type = 'listing_agent' AND target_user_id IS NULL AND target_queue_id IS NULL)
  ),
  CONSTRAINT lead_rules_queue_fkey
    FOREIGN KEY (target_queue_id, account_id)
    REFERENCES lead_queues(id, account_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_lead_rules_account
  ON lead_rules (account_id, is_active, position);

DROP TRIGGER IF EXISTS lead_rules_same_account ON lead_rules;
CREATE TRIGGER lead_rules_same_account
  BEFORE INSERT OR UPDATE OF target_user_id, account_id ON lead_rules
  FOR EACH ROW EXECUTE FUNCTION crm_enforce_same_account_user('target_user_id');

DROP TRIGGER IF EXISTS set_updated_at ON lead_rules;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON lead_rules
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- Configuração: membro lê, administrador grava.
DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['lead_queues', 'lead_queue_members', 'agent_shifts', 'lead_rules'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', v_table);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', v_table || '_select', v_table);
    EXECUTE format(
      'CREATE POLICY %I ON %I FOR SELECT USING (is_account_member(account_id))',
      v_table || '_select', v_table);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', v_table || '_insert', v_table);
    EXECUTE format(
      'CREATE POLICY %I ON %I FOR INSERT WITH CHECK (is_account_member(account_id, ''admin''))',
      v_table || '_insert', v_table);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', v_table || '_update', v_table);
    EXECUTE format(
      'CREATE POLICY %I ON %I FOR UPDATE USING (is_account_member(account_id, ''admin'')) WITH CHECK (is_account_member(account_id, ''admin''))',
      v_table || '_update', v_table);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', v_table || '_delete', v_table);
    EXECUTE format(
      'CREATE POLICY %I ON %I FOR DELETE USING (is_account_member(account_id, ''admin''))',
      v_table || '_delete', v_table);
  END LOOP;
END
$$;

-- Disponibilidade: cada um mexe na sua; administrador mexe em todas.
ALTER TABLE agent_availability ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS agent_availability_select ON agent_availability;
CREATE POLICY agent_availability_select ON agent_availability FOR SELECT
  USING (is_account_member(account_id));
DROP POLICY IF EXISTS agent_availability_insert ON agent_availability;
CREATE POLICY agent_availability_insert ON agent_availability FOR INSERT
  WITH CHECK (
    is_account_member(account_id, 'admin')
    OR (user_id = auth.uid() AND is_account_member(account_id, 'agent'))
  );
DROP POLICY IF EXISTS agent_availability_update ON agent_availability;
CREATE POLICY agent_availability_update ON agent_availability FOR UPDATE
  USING (
    is_account_member(account_id, 'admin')
    OR (user_id = auth.uid() AND is_account_member(account_id, 'agent'))
  )
  WITH CHECK (
    is_account_member(account_id, 'admin')
    OR (user_id = auth.uid() AND is_account_member(account_id, 'agent'))
  );

-- ------------------------------------------------------------
-- O lead dentro do negócio
-- ------------------------------------------------------------
ALTER TABLE deals
  ADD COLUMN IF NOT EXISTS lead_source text,
  ADD COLUMN IF NOT EXISTS lead_message text,
  ADD COLUMN IF NOT EXISTS lead_meta jsonb,
  -- Quando o lead chegou, e a última vez que o cliente voltou a pedir contato.
  ADD COLUMN IF NOT EXISTS received_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_lead_at timestamptz,
  -- Quando entrou no bolsão. Vazio: não está no bolsão.
  ADD COLUMN IF NOT EXISTS pool_at timestamptz,
  ADD COLUMN IF NOT EXISTS first_attended_at timestamptz;

ALTER TABLE deals DROP CONSTRAINT IF EXISTS deals_lead_meta_shape;
ALTER TABLE deals
  ADD CONSTRAINT deals_lead_meta_shape CHECK (
    lead_meta IS NULL
    OR (jsonb_typeof(lead_meta) = 'object' AND octet_length(lead_meta::text) <= 16384)
  );

CREATE INDEX IF NOT EXISTS idx_deals_account_pool
  ON deals (account_id, pool_at) WHERE pool_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_deals_account_contact_open
  ON deals (account_id, contact_id) WHERE status = 'open';

-- ------------------------------------------------------------
-- Histórico das decisões
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS lead_assignments (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id       uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  deal_id          uuid NOT NULL REFERENCES deals(id) ON DELETE CASCADE,
  -- Quem recebeu. Vazio quando a decisão foi o bolsão.
  assigned_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  kind             text NOT NULL CHECK (kind IN (
                     'memory', 'rule_user', 'listing_agent', 'queue',
                     'manual', 'claimed', 'pool'
                   )),
  queue_id         uuid REFERENCES lead_queues(id) ON DELETE SET NULL,
  rule_id          uuid REFERENCES lead_rules(id) ON DELETE SET NULL,
  -- Nomes e pulados no momento da decisão, para a explicação não
  -- depender de fila ou regra que mudou depois.
  detail           jsonb NOT NULL DEFAULT '{}'::jsonb,
  status           text NOT NULL DEFAULT 'pending' CHECK (status IN (
                     'pending', 'attended', 'expired', 'replaced', 'pool', 'closed'
                   )),
  assigned_at      timestamptz NOT NULL DEFAULT now(),
  -- De quando o relógio começa a correr (abertura do expediente).
  counting_from    timestamptz,
  deadline_at      timestamptz,
  alert_level      smallint NOT NULL DEFAULT 0,
  attended_at      timestamptz,
  closed_at        timestamptz
);

-- Um lead só espera atendimento de um corretor por vez.
CREATE UNIQUE INDEX IF NOT EXISTS idx_lead_assignments_one_pending
  ON lead_assignments (deal_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_lead_assignments_deal
  ON lead_assignments (deal_id, assigned_at DESC);
CREATE INDEX IF NOT EXISTS idx_lead_assignments_pending
  ON lead_assignments (account_id, assigned_user_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_lead_assignments_account_time
  ON lead_assignments (account_id, assigned_at DESC);

ALTER TABLE lead_assignments ENABLE ROW LEVEL SECURITY;

-- Criada só se ainda não existe: a migração 905 troca esta política por
-- uma mais restrita, e rodar esta de novo não pode desfazer isso.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'lead_assignments'
      AND policyname = 'lead_assignments_select'
  ) THEN
    CREATE POLICY lead_assignments_select ON lead_assignments FOR SELECT
      USING (is_account_member(account_id));
  END IF;
END
$$;

-- Só as funções desta migração escrevem o histórico.
REVOKE INSERT, UPDATE, DELETE ON lead_assignments FROM authenticated, anon;

-- ------------------------------------------------------------
-- Notificações do lead
-- ------------------------------------------------------------
ALTER TABLE notifications
  ADD COLUMN IF NOT EXISTS deal_id uuid REFERENCES deals(id) ON DELETE CASCADE;

ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications
  ADD CONSTRAINT notifications_type_check CHECK (type IN (
    'conversation_assigned',
    'lead_assigned', 'lead_alert', 'lead_expired', 'lead_pool', 'lead_returned'
  ));

-- A distribuição também põe o corretor na conversa do cliente. Sem o
-- desvio abaixo ele receberia dois avisos do mesmo lead. É a função da
-- migração 055 com uma linha a mais: o retorno quando a distribuição
-- pede silêncio.
CREATE OR REPLACE FUNCTION public.notify_conversation_assigned()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_contact_name TEXT;
  v_actor_name TEXT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.assigned_agent_id IS NULL THEN
      RETURN NEW;
    END IF;
  ELSE
    IF NEW.assigned_agent_id IS NULL
       OR NEW.assigned_agent_id IS NOT DISTINCT FROM OLD.assigned_agent_id THEN
      RETURN NEW;
    END IF;
  END IF;

  -- CRM Imob: a distribuição de lead já avisa o corretor.
  IF current_setting('crm_imob.silent_conversation_assign', true) = '1' THEN
    RETURN NEW;
  END IF;

  IF auth.uid() IS NOT NULL AND auth.uid() = NEW.assigned_agent_id THEN
    RETURN NEW;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM profiles
    WHERE user_id = NEW.assigned_agent_id
      AND account_id = NEW.account_id
  ) THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(NULLIF(name, ''), phone) INTO v_contact_name
  FROM contacts WHERE id = NEW.contact_id;

  IF auth.uid() IS NOT NULL THEN
    SELECT full_name INTO v_actor_name
    FROM profiles WHERE user_id = auth.uid();
  END IF;

  INSERT INTO notifications (
    account_id, user_id, type, conversation_id, contact_id,
    actor_user_id, title, body
  ) VALUES (
    NEW.account_id,
    NEW.assigned_agent_id,
    'conversation_assigned',
    NEW.id,
    NEW.contact_id,
    auth.uid(),
    'New conversation assigned',
    COALESCE(v_actor_name, 'Someone') || ' assigned you a conversation with '
      || COALESCE(v_contact_name, 'a contact')
  );

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Failed to create assignment notification for conversation %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$$;

-- Um aviso de lead para um usuário. Falha de aviso nunca derruba a
-- distribuição.
CREATE OR REPLACE FUNCTION crm_notify_lead(
  p_account uuid,
  p_user uuid,
  p_type text,
  p_deal uuid,
  p_contact uuid,
  p_title text,
  p_body text,
  p_actor uuid DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_user IS NULL THEN
    RETURN;
  END IF;
  INSERT INTO notifications (account_id, user_id, type, deal_id, contact_id, actor_user_id, title, body)
  SELECT p_account, p_user, p_type, p_deal, p_contact, p_actor, left(p_title, 200), left(p_body, 500)
  WHERE EXISTS (SELECT 1 FROM profiles WHERE user_id = p_user AND account_id = p_account);
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Failed to create lead notification for deal %: %', p_deal, SQLERRM;
END;
$$;

-- O mesmo aviso para todos os gestores da conta (dono e administradores).
CREATE OR REPLACE FUNCTION crm_notify_managers(
  p_account uuid,
  p_type text,
  p_deal uuid,
  p_contact uuid,
  p_title text,
  p_body text,
  p_except uuid DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid;
BEGIN
  FOR v_user IN
    SELECT user_id FROM profiles
    WHERE account_id = p_account
      AND account_role IN ('owner', 'admin')
      AND user_id IS DISTINCT FROM p_except
  LOOP
    PERFORM crm_notify_lead(p_account, v_user, p_type, p_deal, p_contact, p_title, p_body);
  END LOOP;
END;
$$;

-- ------------------------------------------------------------
-- Ajustes com os padrões garantidos
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION crm_lead_settings(p_account uuid)
RETURNS lead_settings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_set lead_settings;
BEGIN
  SELECT * INTO v_set FROM lead_settings WHERE account_id = p_account;
  IF NOT FOUND THEN
    INSERT INTO lead_settings (account_id) VALUES (p_account)
    ON CONFLICT (account_id) DO NOTHING;
    SELECT * INTO v_set FROM lead_settings WHERE account_id = p_account;
  END IF;
  RETURN v_set;
END;
$$;

-- De quando o relógio do lead começa a correr: agora, se a conta está
-- em horário de atendimento; senão, na próxima abertura.
CREATE OR REPLACE FUNCTION crm_counting_start(p_set lead_settings, p_at timestamptz)
RETURNS timestamptz
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
DECLARE
  v_local timestamp := p_at AT TIME ZONE p_set.timezone;
  v_day date;
  i integer;
BEGIN
  IF NOT p_set.business_hours_enabled OR cardinality(p_set.business_weekdays) = 0 THEN
    RETURN p_at;
  END IF;
  FOR i IN 0..7 LOOP
    v_day := v_local::date + i;
    IF extract(dow FROM v_day)::smallint = ANY (p_set.business_weekdays) THEN
      IF i = 0 THEN
        IF v_local::time < p_set.business_start THEN
          RETURN (v_day + p_set.business_start) AT TIME ZONE p_set.timezone;
        ELSIF v_local::time < p_set.business_end THEN
          RETURN p_at;
        END IF;
      ELSE
        RETURN (v_day + p_set.business_start) AT TIME ZONE p_set.timezone;
      END IF;
    END IF;
  END LOOP;
  RETURN p_at;
END;
$$;

CREATE OR REPLACE FUNCTION crm_user_on_duty(
  p_account uuid,
  p_user uuid,
  p_timezone text,
  p_at timestamptz
) RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM agent_shifts s
    WHERE s.account_id = p_account
      AND s.user_id = p_user
      AND s.weekday = extract(dow FROM (p_at AT TIME ZONE p_timezone))::smallint
      AND (p_at AT TIME ZONE p_timezone)::time >= s.starts_at
      AND (p_at AT TIME ZONE p_timezone)::time < s.ends_at
  );
$$;

-- Por que o usuário não pode receber o lead agora. NULL: pode.
CREATE OR REPLACE FUNCTION crm_ineligible_reason(
  p_account uuid,
  p_user uuid,
  p_exclude uuid[],
  p_require_duty boolean,
  p_max_waiting integer,
  p_timezone text,
  p_at timestamptz
) RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role account_role_enum;
BEGIN
  SELECT account_role INTO v_role
  FROM profiles WHERE user_id = p_user AND account_id = p_account;
  IF NOT FOUND THEN
    RETURN 'not_member';
  END IF;
  IF v_role = 'viewer' THEN
    RETURN 'viewer';
  END IF;
  IF p_user = ANY (COALESCE(p_exclude, '{}'::uuid[])) THEN
    RETURN 'already_had';
  END IF;
  IF EXISTS (
    SELECT 1 FROM agent_availability
    WHERE account_id = p_account AND user_id = p_user AND NOT is_available
  ) THEN
    RETURN 'unavailable';
  END IF;
  IF p_require_duty AND NOT crm_user_on_duty(p_account, p_user, p_timezone, p_at) THEN
    RETURN 'off_duty';
  END IF;
  IF p_max_waiting IS NOT NULL AND (
    SELECT count(*) FROM lead_assignments
    WHERE account_id = p_account AND assigned_user_id = p_user AND status = 'pending'
  ) >= p_max_waiting THEN
    RETURN 'at_capacity';
  END IF;
  RETURN NULL;
END;
$$;

-- Próximo corretor da fila. Trava a fila durante a escolha, para dois
-- leads simultâneos não caírem com a mesma pessoa.
CREATE OR REPLACE FUNCTION crm_pick_from_queue(
  p_queue_id uuid,
  p_exclude uuid[],
  p_timezone text,
  p_at timestamptz,
  OUT o_user uuid,
  OUT o_skipped jsonb
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_queue lead_queues;
  v_members uuid[];
  v_paused boolean[];
  v_count integer;
  v_start integer := 0;
  v_idx integer;
  v_candidate uuid;
  v_reason text;
  i integer;
BEGIN
  o_user := NULL;
  o_skipped := '[]'::jsonb;

  SELECT * INTO v_queue FROM lead_queues WHERE id = p_queue_id FOR UPDATE;
  IF NOT FOUND OR NOT v_queue.is_active THEN
    RETURN;
  END IF;

  SELECT array_agg(m.user_id ORDER BY m.position, m.created_at, m.user_id),
         array_agg(m.is_paused ORDER BY m.position, m.created_at, m.user_id)
  INTO v_members, v_paused
  FROM lead_queue_members m
  WHERE m.queue_id = p_queue_id;

  v_count := COALESCE(cardinality(v_members), 0);
  IF v_count = 0 THEN
    RETURN;
  END IF;

  -- Começa em quem vem depois do último que recebeu.
  IF v_queue.last_assigned_user IS NOT NULL THEN
    v_start := COALESCE(array_position(v_members, v_queue.last_assigned_user), 0);
  END IF;

  FOR i IN 0..v_count - 1 LOOP
    v_idx := ((v_start + i) % v_count) + 1;
    v_candidate := v_members[v_idx];
    IF v_paused[v_idx] THEN
      v_reason := 'paused';
    ELSE
      v_reason := crm_ineligible_reason(
        v_queue.account_id, v_candidate, p_exclude,
        v_queue.only_on_duty, v_queue.max_waiting_leads, p_timezone, p_at
      );
    END IF;
    IF v_reason IS NULL THEN
      o_user := v_candidate;
      UPDATE lead_queues SET last_assigned_user = v_candidate WHERE id = p_queue_id;
      RETURN;
    END IF;
    o_skipped := o_skipped || jsonb_build_object('user_id', v_candidate, 'reason', v_reason);
  END LOOP;
END;
$$;

-- ------------------------------------------------------------
-- A decisão
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION crm_distribute_deal(
  p_deal_id uuid,
  p_exclude uuid[] DEFAULT '{}',
  p_previous_user uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deal deals;
  v_set lead_settings;
  v_now timestamptz := now();
  v_property properties;
  v_price numeric;
  v_user uuid;
  v_kind text;
  v_queue_id uuid;
  v_rule_id uuid;
  v_detail jsonb := '{}'::jsonb;
  v_skipped jsonb := '[]'::jsonb;
  v_reason text;
  v_rule lead_rules;
  v_queue lead_queues;
  v_pick record;
  v_profile_id uuid;
  v_counting timestamptz;
  v_contact_name text;
  v_title text;
  v_passes integer;
BEGIN
  SELECT * INTO v_deal FROM deals WHERE id = p_deal_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Deal not found' USING ERRCODE = '22023';
  END IF;

  -- Chamado pela tela: só gestor redistribui. Chamado pelo servidor
  -- (sem usuário): livre.
  IF auth.uid() IS NOT NULL AND NOT is_account_member(v_deal.account_id, 'admin') THEN
    RAISE EXCEPTION 'Only account admins can distribute leads' USING ERRCODE = '42501';
  END IF;

  IF v_deal.status <> 'open' THEN
    RETURN jsonb_build_object('status', 'closed', 'deal_id', v_deal.id);
  END IF;

  -- Gestor pedindo para redistribuir: quem está com o lead agora fica
  -- de fora da nova escolha. Sem isso a regra de memória devolveria o
  -- lead à mesma pessoa.
  IF auth.uid() IS NOT NULL AND v_deal.assigned_to IS NOT NULL THEN
    SELECT user_id INTO v_user FROM profiles WHERE id = v_deal.assigned_to;
    IF v_user IS NOT NULL THEN
      p_exclude := array_append(COALESCE(p_exclude, '{}'::uuid[]), v_user);
      p_previous_user := COALESCE(p_previous_user, v_user);
      v_user := NULL;
    END IF;
  END IF;

  v_set := crm_lead_settings(v_deal.account_id);

  IF v_deal.property_id IS NOT NULL THEN
    SELECT * INTO v_property FROM properties WHERE id = v_deal.property_id;
  END IF;
  v_price := CASE
    WHEN v_property.id IS NULL THEN NULL
    WHEN v_property.listing_type = 'rent' THEN v_property.rent_price
    ELSE COALESCE(v_property.sale_price, v_property.rent_price)
  END;

  -- 1. Memória.
  IF v_set.memory_days > 0 AND v_deal.contact_id IS NOT NULL THEN
    SELECT c.assigned_agent_id INTO v_user
    FROM conversations c
    WHERE c.account_id = v_deal.account_id
      AND c.contact_id = v_deal.contact_id
      AND c.assigned_agent_id IS NOT NULL
      AND c.updated_at > v_now - make_interval(days => v_set.memory_days)
    ORDER BY c.updated_at DESC
    LIMIT 1;
    IF v_user IS NOT NULL THEN
      v_detail := jsonb_build_object('memory_from', 'conversation');
    ELSE
      SELECT p.user_id INTO v_user
      FROM deals d
      JOIN profiles p ON p.id = d.assigned_to
      WHERE d.account_id = v_deal.account_id
        AND d.contact_id = v_deal.contact_id
        AND d.id <> v_deal.id
        AND d.created_at > v_now - make_interval(days => v_set.memory_days)
      ORDER BY d.created_at DESC
      LIMIT 1;
      IF v_user IS NOT NULL THEN
        v_detail := jsonb_build_object('memory_from', 'deal');
      END IF;
    END IF;

    IF v_user IS NOT NULL THEN
      v_reason := crm_ineligible_reason(
        v_deal.account_id, v_user, p_exclude, false, NULL, v_set.timezone, v_now
      );
      IF v_reason IS NULL THEN
        v_kind := 'memory';
      ELSE
        v_skipped := v_skipped || jsonb_build_object(
          'user_id', v_user, 'reason', v_reason, 'step', 'memory');
        v_user := NULL;
        v_detail := '{}'::jsonb;
      END IF;
    END IF;
  END IF;

  -- 2. Regras diretas.
  IF v_user IS NULL THEN
    FOR v_rule IN
      SELECT * FROM lead_rules
      WHERE account_id = v_deal.account_id AND is_active
      ORDER BY position, created_at
    LOOP
      CONTINUE WHEN v_rule.source IS NOT NULL
        AND lower(btrim(v_rule.source)) IS DISTINCT FROM lower(btrim(v_deal.lead_source));
      CONTINUE WHEN v_rule.listing_type IS NOT NULL AND (
        v_property.id IS NULL
        OR (v_property.listing_type <> v_rule.listing_type AND v_property.listing_type <> 'both')
      );
      CONTINUE WHEN cardinality(v_rule.neighborhoods) > 0 AND NOT EXISTS (
        SELECT 1 FROM unnest(v_rule.neighborhoods) n
        WHERE lower(btrim(n)) = lower(btrim(v_property.neighborhood))
      );
      CONTINUE WHEN cardinality(v_rule.cities) > 0 AND NOT EXISTS (
        SELECT 1 FROM unnest(v_rule.cities) c
        WHERE lower(btrim(c)) = lower(btrim(v_property.city))
      );
      CONTINUE WHEN cardinality(v_rule.property_types) > 0
        AND (v_property.id IS NULL OR NOT v_property.property_type = ANY (v_rule.property_types));
      CONTINUE WHEN v_rule.min_price IS NOT NULL AND (v_price IS NULL OR v_price < v_rule.min_price);
      CONTINUE WHEN v_rule.max_price IS NOT NULL AND (v_price IS NULL OR v_price > v_rule.max_price);

      IF v_rule.target_type = 'queue' THEN
        SELECT * INTO v_queue FROM lead_queues WHERE id = v_rule.target_queue_id;
        SELECT * INTO v_pick FROM crm_pick_from_queue(
          v_rule.target_queue_id, p_exclude, v_set.timezone, v_now);
        v_skipped := v_skipped || COALESCE(v_pick.o_skipped, '[]'::jsonb);
        IF v_pick.o_user IS NOT NULL THEN
          v_user := v_pick.o_user;
          v_kind := 'queue';
          v_queue_id := v_rule.target_queue_id;
          v_rule_id := v_rule.id;
          v_detail := jsonb_build_object('rule_name', v_rule.name, 'queue_name', v_queue.name);
          EXIT;
        END IF;
      ELSE
        v_user := CASE v_rule.target_type
          WHEN 'user' THEN v_rule.target_user_id
          ELSE v_property.listing_agent_id
        END;
        IF v_user IS NOT NULL THEN
          v_reason := crm_ineligible_reason(
            v_deal.account_id, v_user, p_exclude, false, NULL, v_set.timezone, v_now
          );
          IF v_reason IS NULL THEN
            v_kind := CASE v_rule.target_type WHEN 'user' THEN 'rule_user' ELSE 'listing_agent' END;
            v_rule_id := v_rule.id;
            v_detail := jsonb_build_object('rule_name', v_rule.name);
            EXIT;
          END IF;
          v_skipped := v_skipped || jsonb_build_object(
            'user_id', v_user, 'reason', v_reason, 'step', 'rule');
          v_user := NULL;
        END IF;
      END IF;
    END LOOP;
  END IF;

  -- 3. Fila padrão.
  IF v_user IS NULL THEN
    SELECT * INTO v_queue
    FROM lead_queues
    WHERE account_id = v_deal.account_id AND is_active
    ORDER BY position, created_at
    LIMIT 1;
    IF FOUND THEN
      SELECT * INTO v_pick FROM crm_pick_from_queue(
        v_queue.id, p_exclude, v_set.timezone, v_now);
      v_skipped := v_skipped || COALESCE(v_pick.o_skipped, '[]'::jsonb);
      IF v_pick.o_user IS NOT NULL THEN
        v_user := v_pick.o_user;
        v_kind := 'queue';
        v_queue_id := v_queue.id;
        v_detail := jsonb_build_object('queue_name', v_queue.name);
      END IF;
    END IF;
  END IF;

  SELECT count(*) INTO v_passes
  FROM lead_assignments WHERE deal_id = v_deal.id AND status = 'expired';

  v_detail := v_detail
    || jsonb_build_object('skipped', v_skipped, 'pass', v_passes)
    || CASE WHEN p_previous_user IS NULL THEN '{}'::jsonb
            ELSE jsonb_build_object('previous_user_id', p_previous_user) END
    -- Redistribuição pedida por um gestor: fica registrado quem pediu.
    || CASE WHEN auth.uid() IS NULL THEN '{}'::jsonb
            ELSE jsonb_build_object('actor_user_id', auth.uid()) END;

  SELECT COALESCE(NULLIF(name, ''), phone) INTO v_contact_name
  FROM contacts WHERE id = v_deal.contact_id;
  v_title := COALESCE(NULLIF(v_deal.title, ''), v_contact_name, 'Lead');

  -- Fecha a espera anterior, se ainda houver.
  UPDATE lead_assignments
  SET status = 'replaced', closed_at = v_now
  WHERE deal_id = v_deal.id AND status IN ('pending', 'pool');

  PERFORM set_config('crm_imob.in_distribution', '1', true);

  IF v_user IS NULL THEN
    -- 4. Bolsão, ou lead sem dono com aviso ao gestor.
    UPDATE deals
    SET assigned_to = NULL,
        pool_at = CASE WHEN v_set.pool_enabled THEN v_now ELSE NULL END
    WHERE id = v_deal.id;

    INSERT INTO lead_assignments (account_id, deal_id, kind, detail, status, assigned_at)
    VALUES (v_deal.account_id, v_deal.id, 'pool', v_detail,
            CASE WHEN v_set.pool_enabled THEN 'pool' ELSE 'closed' END, v_now);

    PERFORM set_config('crm_imob.in_distribution', '0', true);

    IF v_set.pool_enabled THEN
      PERFORM crm_notify_lead(
        v_deal.account_id, p.user_id, 'lead_pool', v_deal.id, v_deal.contact_id,
        'Lead no bolsão: ' || v_title,
        'Nenhum corretor estava disponível. Quem assumir primeiro atende.')
      FROM profiles p
      WHERE p.account_id = v_deal.account_id AND p.account_role <> 'viewer';
    ELSE
      PERFORM crm_notify_managers(
        v_deal.account_id, 'lead_pool', v_deal.id, v_deal.contact_id,
        'Lead sem corretor: ' || v_title,
        'Nenhum corretor estava disponível e o bolsão está desligado.');
    END IF;

    RETURN jsonb_build_object(
      'status', CASE WHEN v_set.pool_enabled THEN 'pool' ELSE 'unassigned' END,
      'deal_id', v_deal.id, 'skipped', v_skipped);
  END IF;

  SELECT id INTO v_profile_id
  FROM profiles WHERE user_id = v_user AND account_id = v_deal.account_id;

  UPDATE deals
  SET assigned_to = v_profile_id, pool_at = NULL
  WHERE id = v_deal.id;

  -- O corretor entra também na conversa do cliente, sem segundo aviso.
  IF v_deal.contact_id IS NOT NULL THEN
    PERFORM set_config('crm_imob.silent_conversation_assign', '1', true);
    UPDATE conversations
    SET assigned_agent_id = v_user
    WHERE account_id = v_deal.account_id
      AND contact_id = v_deal.contact_id
      AND assigned_agent_id IS DISTINCT FROM v_user;
    PERFORM set_config('crm_imob.silent_conversation_assign', '0', true);
  END IF;

  v_counting := crm_counting_start(v_set, v_now);

  INSERT INTO lead_assignments (
    account_id, deal_id, assigned_user_id, kind, queue_id, rule_id, detail,
    status, assigned_at, counting_from, deadline_at
  ) VALUES (
    v_deal.account_id, v_deal.id, v_user, v_kind, v_queue_id, v_rule_id, v_detail,
    'pending', v_now, v_counting,
    CASE WHEN v_set.response_minutes IS NULL THEN NULL
         ELSE v_counting + make_interval(mins => v_set.response_minutes) END
  );

  PERFORM set_config('crm_imob.in_distribution', '0', true);

  PERFORM crm_notify_lead(
    v_deal.account_id, v_user, 'lead_assigned', v_deal.id, v_deal.contact_id,
    'Novo lead: ' || v_title,
    CASE v_kind
      WHEN 'memory' THEN 'Este cliente já é atendido por você.'
      WHEN 'rule_user' THEN 'Regra "' || (v_detail ->> 'rule_name') || '" manda este lead para você.'
      WHEN 'listing_agent' THEN 'Você é o captador do imóvel.'
      ELSE 'Era a sua vez na fila "' || COALESCE(v_detail ->> 'queue_name', '') || '".'
    END
    || CASE WHEN v_set.response_minutes IS NULL THEN ''
            ELSE ' Atenda em até ' || v_set.response_minutes || ' min.' END
  );

  RETURN jsonb_build_object(
    'status', 'assigned', 'deal_id', v_deal.id, 'user_id', v_user,
    'kind', v_kind, 'skipped', v_skipped);
END;
$$;

-- ------------------------------------------------------------
-- Chegada do lead
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION crm_create_lead(
  p_account uuid,
  p_contact uuid,
  p_property uuid DEFAULT NULL,
  p_source text DEFAULT NULL,
  p_message text DEFAULT NULL,
  p_meta jsonb DEFAULT NULL,
  p_title text DEFAULT NULL,
  p_distribute boolean DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_set lead_settings;
  v_now timestamptz := now();
  v_contact contacts;
  v_property properties;
  v_existing deals;
  v_owner uuid;
  v_pipeline uuid;
  v_stage uuid;
  v_deal_id uuid;
  v_title text;
  v_value numeric;
  v_distribution jsonb := NULL;
  v_assignee uuid;
  v_stage_names text[] := ARRAY[
    'Novo lead', 'Em atendimento', 'Visita agendada', 'Visita realizada',
    'Proposta', 'Negociação', 'Fechado'
  ];
  v_stage_colors text[] := ARRAY[
    '#3b82f6', '#8b5cf6', '#06b6d4', '#14b8a6', '#f59e0b', '#f97316', '#22c55e'
  ];
  i integer;
BEGIN
  SELECT * INTO v_contact FROM contacts WHERE id = p_contact AND account_id = p_account;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Contact not found in this account' USING ERRCODE = '22023';
  END IF;

  IF p_property IS NOT NULL THEN
    SELECT * INTO v_property FROM properties WHERE id = p_property AND account_id = p_account;
  END IF;

  v_set := crm_lead_settings(p_account);

  -- O mesmo cliente pedindo contato de novo não vira negócio repetido:
  -- o lead aberto dele é reaproveitado e o corretor é avisado.
  SELECT * INTO v_existing
  FROM deals d
  WHERE d.account_id = p_account
    AND d.contact_id = p_contact
    AND d.status = 'open'
    AND (v_property.id IS NULL OR d.property_id IS NULL OR d.property_id = v_property.id)
  ORDER BY (d.property_id IS NOT DISTINCT FROM v_property.id) DESC, d.created_at DESC
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    UPDATE deals
    SET last_lead_at = v_now,
        property_id = COALESCE(property_id, v_property.id),
        lead_source = COALESCE(lead_source, NULLIF(btrim(p_source), '')),
        lead_message = COALESCE(NULLIF(btrim(p_message), ''), lead_message),
        lead_meta = COALESCE(lead_meta, '{}'::jsonb) || COALESCE(p_meta, '{}'::jsonb),
        received_at = COALESCE(received_at, v_now)
    WHERE id = v_existing.id;

    SELECT user_id INTO v_assignee FROM profiles WHERE id = v_existing.assigned_to;
    IF v_assignee IS NOT NULL THEN
      PERFORM crm_notify_lead(
        p_account, v_assignee, 'lead_returned', v_existing.id, p_contact,
        'Cliente voltou a pedir contato: ' || COALESCE(NULLIF(v_contact.name, ''), v_contact.phone),
        COALESCE(NULLIF(left(btrim(p_message), 300), ''), 'Sem mensagem.'));
    ELSIF v_existing.pool_at IS NULL AND COALESCE(p_distribute, v_set.auto_distribute) THEN
      v_distribution := crm_distribute_deal(v_existing.id);
    END IF;

    RETURN jsonb_build_object(
      'status', 'duplicate', 'deal_id', v_existing.id, 'distribution', v_distribution);
  END IF;

  SELECT owner_user_id INTO v_owner FROM accounts WHERE id = p_account;

  -- Funil que recebe o lead.
  SELECT id INTO v_pipeline FROM pipelines
  WHERE id = v_set.default_pipeline_id AND account_id = p_account;
  IF v_pipeline IS NULL THEN
    SELECT id INTO v_pipeline FROM pipelines
    WHERE account_id = p_account ORDER BY created_at, id LIMIT 1;
  END IF;
  IF v_pipeline IS NULL THEN
    INSERT INTO pipelines (user_id, account_id, name)
    VALUES (v_owner, p_account, 'Funil de vendas')
    RETURNING id INTO v_pipeline;
    FOR i IN 1..array_length(v_stage_names, 1) LOOP
      INSERT INTO pipeline_stages (pipeline_id, name, position, color)
      VALUES (v_pipeline, v_stage_names[i], i - 1, v_stage_colors[i]);
    END LOOP;
  END IF;

  SELECT id INTO v_stage FROM pipeline_stages
  WHERE pipeline_id = v_pipeline ORDER BY position, created_at LIMIT 1;
  IF v_stage IS NULL THEN
    INSERT INTO pipeline_stages (pipeline_id, name, position)
    VALUES (v_pipeline, v_stage_names[1], 0)
    RETURNING id INTO v_stage;
  END IF;

  v_title := COALESCE(
    NULLIF(btrim(p_title), ''),
    concat_ws(' · ', v_property.code, COALESCE(NULLIF(v_contact.name, ''), v_contact.phone))
  );
  v_value := COALESCE(
    CASE WHEN v_property.listing_type = 'rent' THEN v_property.rent_price
         ELSE COALESCE(v_property.sale_price, v_property.rent_price) END,
    0
  );

  INSERT INTO deals (
    user_id, account_id, pipeline_id, stage_id, contact_id, property_id,
    title, value, lead_source, lead_message, lead_meta, received_at, last_lead_at
  ) VALUES (
    v_owner, p_account, v_pipeline, v_stage, p_contact, v_property.id,
    left(v_title, 200), LEAST(v_value, 9999999999.99),
    NULLIF(btrim(p_source), ''), NULLIF(btrim(p_message), ''), p_meta, v_now, v_now
  )
  RETURNING id INTO v_deal_id;

  IF COALESCE(p_distribute, v_set.auto_distribute) THEN
    v_distribution := crm_distribute_deal(v_deal_id);
  END IF;

  RETURN jsonb_build_object(
    'status', 'created', 'deal_id', v_deal_id, 'distribution', v_distribution);
END;
$$;

-- ------------------------------------------------------------
-- Atendimento, bolsão e atribuição manual
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION crm_mark_assignments_attended(p_deal_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE lead_assignments
  SET status = 'attended', attended_at = now(), closed_at = now()
  WHERE deal_id = p_deal_id AND status = 'pending';
  IF FOUND THEN
    UPDATE deals SET first_attended_at = COALESCE(first_attended_at, now())
    WHERE id = p_deal_id;
  END IF;
END;
$$;

-- Botão "Iniciar atendimento": o corretor do lead ou um gestor.
CREATE OR REPLACE FUNCTION crm_mark_lead_attended(p_deal_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deal deals;
BEGIN
  SELECT * INTO v_deal FROM deals WHERE id = p_deal_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Deal not found' USING ERRCODE = '22023';
  END IF;
  IF NOT (
    is_account_member(v_deal.account_id, 'admin')
    OR (
      is_account_member(v_deal.account_id, 'agent')
      AND EXISTS (
        SELECT 1 FROM profiles
        WHERE id = v_deal.assigned_to AND user_id = auth.uid()
      )
    )
  ) THEN
    RAISE EXCEPTION 'Only the assigned agent or an admin can do this' USING ERRCODE = '42501';
  END IF;
  PERFORM crm_mark_assignments_attended(p_deal_id);
END;
$$;

-- Assumir um lead do bolsão. Quem chega primeiro leva.
CREATE OR REPLACE FUNCTION crm_claim_pool_lead(p_deal_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deal deals;
  v_profile_id uuid;
  v_now timestamptz := now();
BEGIN
  SELECT * INTO v_deal FROM deals WHERE id = p_deal_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Deal not found' USING ERRCODE = '22023';
  END IF;
  IF NOT is_account_member(v_deal.account_id, 'agent') THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
  END IF;
  IF v_deal.pool_at IS NULL OR v_deal.assigned_to IS NOT NULL OR v_deal.status <> 'open' THEN
    RETURN jsonb_build_object('status', 'taken');
  END IF;

  SELECT id INTO v_profile_id
  FROM profiles WHERE user_id = auth.uid() AND account_id = v_deal.account_id;

  UPDATE lead_assignments
  SET status = 'replaced', closed_at = v_now
  WHERE deal_id = v_deal.id AND status IN ('pending', 'pool');

  PERFORM set_config('crm_imob.in_distribution', '1', true);
  UPDATE deals
  SET assigned_to = v_profile_id, pool_at = NULL,
      first_attended_at = COALESCE(first_attended_at, v_now)
  WHERE id = v_deal.id;
  PERFORM set_config('crm_imob.in_distribution', '0', true);

  IF v_deal.contact_id IS NOT NULL THEN
    UPDATE conversations
    SET assigned_agent_id = auth.uid()
    WHERE account_id = v_deal.account_id
      AND contact_id = v_deal.contact_id
      AND assigned_agent_id IS DISTINCT FROM auth.uid();
  END IF;

  INSERT INTO lead_assignments (
    account_id, deal_id, assigned_user_id, kind, detail, status,
    assigned_at, attended_at, closed_at
  ) VALUES (
    v_deal.account_id, v_deal.id, auth.uid(), 'claimed', '{}'::jsonb, 'attended',
    v_now, v_now, v_now
  );

  RETURN jsonb_build_object('status', 'claimed', 'deal_id', v_deal.id);
END;
$$;

-- Troca de corretor feita à mão (formulário do negócio): entra no
-- histórico com quem fez, e o novo corretor é avisado.
CREATE OR REPLACE FUNCTION crm_log_manual_assignment()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid;
  v_actor uuid := auth.uid();
  v_actor_name text;
BEGIN
  IF current_setting('crm_imob.in_distribution', true) = '1' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.assigned_to IS NOT DISTINCT FROM OLD.assigned_to THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' AND NEW.assigned_to IS NULL THEN
    RETURN NEW;
  END IF;

  UPDATE lead_assignments
  SET status = 'replaced', closed_at = now()
  WHERE deal_id = NEW.id AND status IN ('pending', 'pool');

  IF NEW.pool_at IS NOT NULL THEN
    UPDATE deals SET pool_at = NULL WHERE id = NEW.id;
  END IF;

  IF NEW.assigned_to IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT user_id INTO v_user FROM profiles WHERE id = NEW.assigned_to;
  IF v_user IS NULL THEN
    RETURN NEW;
  END IF;

  INSERT INTO lead_assignments (
    account_id, deal_id, assigned_user_id, kind, detail, status,
    assigned_at, attended_at, closed_at
  ) VALUES (
    NEW.account_id, NEW.id, v_user, 'manual',
    CASE WHEN v_actor IS NULL THEN '{}'::jsonb
         ELSE jsonb_build_object('actor_user_id', v_actor) END,
    'attended', now(), now(), now()
  );

  IF v_actor IS DISTINCT FROM v_user THEN
    SELECT full_name INTO v_actor_name FROM profiles WHERE user_id = v_actor;
    PERFORM crm_notify_lead(
      NEW.account_id, v_user, 'lead_assigned', NEW.id, NEW.contact_id,
      'Novo lead: ' || NEW.title,
      COALESCE(v_actor_name, 'O sistema') || ' passou este lead para você.',
      v_actor);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS deals_log_manual_assignment ON deals;
CREATE TRIGGER deals_log_manual_assignment
  AFTER INSERT OR UPDATE OF assigned_to ON deals
  FOR EACH ROW EXECUTE FUNCTION crm_log_manual_assignment();

-- Mover o negócio de etapa conta como atendimento; fechar o negócio
-- encerra a espera.
CREATE OR REPLACE FUNCTION crm_deal_activity_attends()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status <> 'open' AND OLD.status = 'open' THEN
    UPDATE lead_assignments
    SET status = 'closed', closed_at = now()
    WHERE deal_id = NEW.id AND status IN ('pending', 'pool');
    IF NEW.pool_at IS NOT NULL THEN
      UPDATE deals SET pool_at = NULL WHERE id = NEW.id;
    END IF;
  ELSIF NEW.stage_id IS DISTINCT FROM OLD.stage_id THEN
    PERFORM crm_mark_assignments_attended(NEW.id);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS deals_activity_attends ON deals;
CREATE TRIGGER deals_activity_attends
  AFTER UPDATE OF stage_id, status ON deals
  FOR EACH ROW EXECUTE FUNCTION crm_deal_activity_attends();

-- Resposta do corretor na conversa conta como atendimento. Resposta
-- automática (IA) não conta.
CREATE OR REPLACE FUNCTION crm_agent_reply_attends()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deal uuid;
BEGIN
  IF NEW.sender_type <> 'agent' OR COALESCE(NEW.ai_generated, false) THEN
    RETURN NEW;
  END IF;
  FOR v_deal IN
    SELECT a.deal_id
    FROM conversations c
    JOIN deals d ON d.account_id = c.account_id AND d.contact_id = c.contact_id
    JOIN lead_assignments a ON a.deal_id = d.id AND a.status = 'pending'
    WHERE c.id = NEW.conversation_id
  LOOP
    PERFORM crm_mark_assignments_attended(v_deal);
  END LOOP;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'crm_agent_reply_attends failed for message %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS messages_agent_reply_attends ON messages;
CREATE TRIGGER messages_agent_reply_attends
  AFTER INSERT ON messages
  FOR EACH ROW EXECUTE FUNCTION crm_agent_reply_attends();

-- ------------------------------------------------------------
-- Cobrança: alertas e repasse por falta de atendimento
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION crm_distribution_tick()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
  v_row record;
  v_set lead_settings;
  v_waited integer;
  v_level integer;
  v_alerts integer := 0;
  v_expired integer := 0;
  v_passes integer;
  v_exclude uuid[];
  v_title text;
BEGIN
  -- Alertas.
  FOR v_row IN
    SELECT a.id, a.account_id, a.deal_id, a.assigned_user_id, a.alert_level,
           a.counting_from, d.title, d.contact_id
    FROM lead_assignments a
    JOIN deals d ON d.id = a.deal_id
    WHERE a.status = 'pending'
      AND d.status = 'open'
      AND a.counting_from IS NOT NULL
      AND a.counting_from <= v_now
      AND (a.deadline_at IS NULL OR a.deadline_at > v_now)
    FOR UPDATE OF a SKIP LOCKED
  LOOP
    v_set := crm_lead_settings(v_row.account_id);
    v_waited := floor(extract(epoch FROM (v_now - v_row.counting_from)) / 60);
    v_level := v_row.alert_level;
    WHILE v_level < cardinality(v_set.alert_minutes)
      AND v_waited >= v_set.alert_minutes[v_level + 1]
    LOOP
      v_level := v_level + 1;
    END LOOP;
    IF v_level > v_row.alert_level THEN
      v_title := 'Lead sem atendimento há ' || v_waited || ' min: ' || v_row.title;
      PERFORM crm_notify_lead(
        v_row.account_id, v_row.assigned_user_id, 'lead_alert', v_row.deal_id,
        v_row.contact_id, v_title,
        'Abra o lead e inicie o atendimento para ele não passar adiante.');
      IF v_level >= 2 THEN
        PERFORM crm_notify_managers(
          v_row.account_id, 'lead_alert', v_row.deal_id, v_row.contact_id, v_title,
          'O corretor responsável ainda não atendeu.', v_row.assigned_user_id);
      END IF;
      UPDATE lead_assignments SET alert_level = v_level WHERE id = v_row.id;
      v_alerts := v_alerts + 1;
    END IF;
  END LOOP;

  -- Tempo de atendimento estourado.
  FOR v_row IN
    SELECT a.id, a.account_id, a.deal_id, a.assigned_user_id, d.title, d.contact_id
    FROM lead_assignments a
    JOIN deals d ON d.id = a.deal_id
    WHERE a.status = 'pending'
      AND d.status = 'open'
      AND a.deadline_at IS NOT NULL
      AND a.deadline_at <= v_now
    FOR UPDATE OF a SKIP LOCKED
  LOOP
    v_set := crm_lead_settings(v_row.account_id);

    UPDATE lead_assignments
    SET status = 'expired', closed_at = v_now
    WHERE id = v_row.id;
    v_expired := v_expired + 1;

    PERFORM crm_notify_lead(
      v_row.account_id, v_row.assigned_user_id, 'lead_expired', v_row.deal_id,
      v_row.contact_id, 'Lead repassado: ' || v_row.title,
      'O tempo de atendimento acabou e o lead saiu da sua carteira.');

    SELECT count(*), array_agg(DISTINCT assigned_user_id)
    INTO v_passes, v_exclude
    FROM lead_assignments
    WHERE deal_id = v_row.deal_id AND status = 'expired' AND assigned_user_id IS NOT NULL;

    IF v_passes > v_set.max_passes THEN
      -- Esgotou os repasses: bolsão, sem passar por ninguém.
      v_exclude := ARRAY(
        SELECT user_id FROM profiles WHERE account_id = v_row.account_id
      );
    END IF;

    PERFORM crm_distribute_deal(v_row.deal_id, v_exclude, v_row.assigned_user_id);
  END LOOP;

  RETURN jsonb_build_object('alerts', v_alerts, 'expired', v_expired);
END;
$$;

-- ------------------------------------------------------------
-- Quem pode chamar o quê
-- ------------------------------------------------------------
DO $$
DECLARE
  v_fn text;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY[
    'crm_validate_lead_settings()',
    'crm_notify_lead(uuid, uuid, text, uuid, uuid, text, text, uuid)',
    'crm_notify_managers(uuid, text, uuid, uuid, text, text, uuid)',
    'crm_lead_settings(uuid)',
    'crm_counting_start(lead_settings, timestamptz)',
    'crm_user_on_duty(uuid, uuid, text, timestamptz)',
    'crm_ineligible_reason(uuid, uuid, uuid[], boolean, integer, text, timestamptz)',
    'crm_pick_from_queue(uuid, uuid[], text, timestamptz)',
    'crm_distribute_deal(uuid, uuid[], uuid)',
    'crm_create_lead(uuid, uuid, uuid, text, text, jsonb, text, boolean)',
    'crm_mark_assignments_attended(uuid)',
    'crm_mark_lead_attended(uuid)',
    'crm_claim_pool_lead(uuid)',
    'crm_log_manual_assignment()',
    'crm_deal_activity_attends()',
    'crm_agent_reply_attends()',
    'crm_distribution_tick()'
  ] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO postgres', v_fn);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', v_fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', v_fn);
  END LOOP;
END
$$;

-- A tela chama só estas três. Cada uma confere o papel de quem chama.
GRANT EXECUTE ON FUNCTION crm_distribute_deal(uuid, uuid[], uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION crm_mark_lead_attended(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION crm_claim_pool_lead(uuid) TO authenticated;

-- ------------------------------------------------------------
-- Relógio. Onde o banco tem pg_cron, a cobrança roda sozinha a cada
-- minuto. Onde não tem, o aplicativo expõe GET /api/leads/cron para um
-- agendador externo. Rodar os dois não faz mal: as linhas são travadas.
-- ------------------------------------------------------------
DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_cron;
  PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'crm-imob-distribution-tick';
  PERFORM cron.schedule(
    'crm-imob-distribution-tick', '* * * * *', 'SELECT public.crm_distribution_tick()');
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_cron indisponível (%). Use GET /api/leads/cron com um agendador externo.', SQLERRM;
END
$$;
