-- ============================================================
-- 910_crm_imob_seguranca
--
-- CRM Imob: fecha os caminhos achados na auditoria de 2026-12-27. O
-- relato completo, com o que foi testado, está em docs/seguranca.md.
--
-- Entre imobiliárias não havia vazamento. O que se fecha aqui é, na
-- maior parte, dentro da mesma imobiliária: com o ajuste "o corretor vê
-- só o que é dele" ligado, dava para contornar a regra por vínculo
-- forjado, pelo painel, pelos arquivos das conversas e pelos históricos.
--
--   1. alterar e apagar seguem a mesma regra de ver
--   2. vínculo com contato, captador e bolsão não se forja
--   3. automação e fluxo são do gestor, e param quando ele sai
--   4. o painel do corretor mostra só o que é dele
--   5. arquivos das conversas seguem a conversa
--   6. históricos de automação, fluxo e disparo seguem o contato
--   7. apagar imóvel e foto: gestor ou quem cadastrou
--   8. visitante sem login não tem privilégio em tabela nenhuma
--   9. apagar um usuário não leva junto os clientes que ele cadastrou
--  10. conta nova só para o primeiro dono ou com convite
--
-- As funções de gatilho que conferem quem pede são SECURITY INVOKER de
-- propósito: elas perguntam `current_user`. Se virarem DEFINER, passam a
-- ver sempre o dono da função e deixam de conferir.
--
-- Idempotente: pode rodar mais de uma vez.
-- ============================================================

-- ------------------------------------------------------------
-- 1. Alterar e apagar seguem a mesma regra de ver.
--
-- A 905 fechou só o SELECT. O PostgreSQL só soma a regra de leitura ao
-- UPDATE e ao DELETE quando o comando lê alguma coluna: um pedido sem
-- filtro nenhum passava por cima dela e alcançava a conta inteira.
-- ------------------------------------------------------------
DROP POLICY IF EXISTS contacts_update ON contacts;
CREATE POLICY contacts_update ON contacts FOR UPDATE
  USING (is_account_member(account_id, 'agent') AND (crm_sees_all(account_id) OR crm_contact_is_mine(id)))
  WITH CHECK (is_account_member(account_id, 'agent'));
DROP POLICY IF EXISTS contacts_delete ON contacts;
CREATE POLICY contacts_delete ON contacts FOR DELETE
  USING (is_account_member(account_id, 'agent') AND (crm_sees_all(account_id) OR crm_contact_is_mine(id)));

DROP POLICY IF EXISTS conversations_update ON conversations;
CREATE POLICY conversations_update ON conversations FOR UPDATE
  USING (is_account_member(account_id, 'agent') AND (crm_sees_all(account_id) OR assigned_agent_id = auth.uid()))
  WITH CHECK (is_account_member(account_id, 'agent'));
DROP POLICY IF EXISTS conversations_delete ON conversations;
CREATE POLICY conversations_delete ON conversations FOR DELETE
  USING (is_account_member(account_id, 'agent') AND (crm_sees_all(account_id) OR assigned_agent_id = auth.uid()));

-- Lead do bolsão se assume pela função, não por alteração direta.
DROP POLICY IF EXISTS deals_update ON deals;
CREATE POLICY deals_update ON deals FOR UPDATE
  USING (is_account_member(account_id, 'agent') AND (crm_sees_all(account_id) OR assigned_to = crm_my_profile_id()))
  WITH CHECK (is_account_member(account_id, 'agent'));
DROP POLICY IF EXISTS deals_delete ON deals;
CREATE POLICY deals_delete ON deals FOR DELETE
  USING (is_account_member(account_id, 'agent') AND (crm_sees_all(account_id) OR assigned_to = crm_my_profile_id()));

DROP POLICY IF EXISTS contact_notes_insert ON contact_notes;
CREATE POLICY contact_notes_insert ON contact_notes FOR INSERT
  WITH CHECK (
    is_account_member(account_id, 'agent')
    AND (crm_sees_all(account_id) OR crm_contact_is_mine(contact_id))
    AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_id AND c.account_id = contact_notes.account_id)
  );
DROP POLICY IF EXISTS contact_notes_update ON contact_notes;
CREATE POLICY contact_notes_update ON contact_notes FOR UPDATE
  USING (is_account_member(account_id, 'agent') AND (crm_sees_all(account_id) OR crm_contact_is_mine(contact_id)))
  WITH CHECK (
    is_account_member(account_id, 'agent')
    AND (crm_sees_all(account_id) OR crm_contact_is_mine(contact_id))
    AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_id AND c.account_id = contact_notes.account_id)
  );
DROP POLICY IF EXISTS contact_notes_delete ON contact_notes;
CREATE POLICY contact_notes_delete ON contact_notes FOR DELETE
  USING (is_account_member(account_id, 'agent') AND (crm_sees_all(account_id) OR crm_contact_is_mine(contact_id)));

DROP POLICY IF EXISTS visits_update ON visits;
CREATE POLICY visits_update ON visits FOR UPDATE
  USING (
    is_account_member(account_id, 'agent')
    AND (crm_sees_all(account_id) OR agent_id = auth.uid() OR created_by = auth.uid() OR crm_deal_is_mine(deal_id))
  )
  WITH CHECK (is_account_member(account_id, 'agent'));
DROP POLICY IF EXISTS visits_delete ON visits;
CREATE POLICY visits_delete ON visits FOR DELETE
  USING (
    is_account_member(account_id, 'agent')
    AND (crm_sees_all(account_id) OR agent_id = auth.uid() OR created_by = auth.uid() OR crm_deal_is_mine(deal_id))
  );

DROP POLICY IF EXISTS tasks_update ON tasks;
CREATE POLICY tasks_update ON tasks FOR UPDATE
  USING (
    is_account_member(account_id, 'agent')
    AND (crm_sees_all(account_id) OR assigned_to = auth.uid() OR created_by = auth.uid())
  )
  WITH CHECK (is_account_member(account_id, 'agent'));
DROP POLICY IF EXISTS tasks_delete ON tasks;
CREATE POLICY tasks_delete ON tasks FOR DELETE
  USING (
    is_account_member(account_id, 'agent')
    AND (crm_sees_all(account_id) OR assigned_to = auth.uid() OR created_by = auth.uid())
  );

-- ------------------------------------------------------------
-- 2. Vínculo não se forja.
--
-- "É meu" sai do vínculo (negócio, visita, conversa, imóvel captado).
-- Quem podia criar o vínculo com qualquer código de contato se dava
-- acesso ao cliente do colega.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION crm_guard_contact_link()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_new uuid := (to_jsonb(NEW) ->> TG_ARGV[0])::uuid;
  v_old uuid;
BEGIN
  IF current_user <> 'authenticated' OR v_new IS NULL OR crm_sees_all(NEW.account_id) THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    v_old := (to_jsonb(OLD) ->> TG_ARGV[0])::uuid;
  END IF;
  IF v_new IS DISTINCT FROM v_old AND NOT crm_contact_is_mine(v_new) THEN
    RAISE EXCEPTION 'contact not available' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DO $$
DECLARE
  v record;
BEGIN
  FOR v IN SELECT * FROM (VALUES
    ('deals', 'contact_id'), ('visits', 'contact_id'), ('tasks', 'contact_id'),
    ('conversations', 'contact_id'), ('properties', 'owner_contact_id')
  ) AS x(tabela, coluna) LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS crm_guard_contact_link ON %I', v.tabela);
    EXECUTE format(
      'CREATE TRIGGER crm_guard_contact_link BEFORE INSERT OR UPDATE OF %I ON %I '
      'FOR EACH ROW EXECUTE FUNCTION crm_guard_contact_link(%L)', v.coluna, v.tabela, v.coluna);
  END LOOP;
END
$$;

-- O bolsão é aberto pela distribuição, que roda no servidor.
CREATE OR REPLACE FUNCTION crm_guard_pool_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user = 'authenticated'
     AND NEW.pool_at IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.pool_at IS DISTINCT FROM OLD.pool_at)
     AND NOT is_account_member(NEW.account_id, 'admin') THEN
    RAISE EXCEPTION 'pool_at is server-managed' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS crm_guard_pool_at ON deals;
CREATE TRIGGER crm_guard_pool_at BEFORE INSERT OR UPDATE OF pool_at ON deals
  FOR EACH ROW EXECUTE FUNCTION crm_guard_pool_at();

-- Captador de imóvel enxerga o proprietário. No modo restrito, quem
-- escolhe outro captador é o gestor; o corretor cadastra como seu.
CREATE OR REPLACE FUNCTION crm_guard_listing_agent()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user <> 'authenticated' OR crm_sees_all(NEW.account_id) THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.listing_agent_id IS NOT NULL AND NEW.listing_agent_id <> auth.uid() THEN
      RAISE EXCEPTION 'only managers choose another listing agent' USING ERRCODE = '42501';
    END IF;
  ELSIF NEW.listing_agent_id IS DISTINCT FROM OLD.listing_agent_id THEN
    RAISE EXCEPTION 'only managers change the listing agent' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS crm_guard_listing_agent ON properties;
CREATE TRIGGER crm_guard_listing_agent BEFORE INSERT OR UPDATE OF listing_agent_id ON properties
  FOR EACH ROW EXECUTE FUNCTION crm_guard_listing_agent();
DROP TRIGGER IF EXISTS properties_agent_same_account ON properties;
CREATE TRIGGER properties_agent_same_account BEFORE INSERT OR UPDATE OF listing_agent_id, account_id ON properties
  FOR EACH ROW EXECUTE FUNCTION crm_enforce_same_account_user('listing_agent_id');

-- Quem assina é quem fez: a autoria não vem do pedido.
CREATE OR REPLACE FUNCTION crm_stamp_author()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user = 'authenticated' THEN
    IF TG_ARGV[0] = 'created_by' THEN
      NEW.created_by := CASE WHEN TG_OP = 'INSERT' THEN auth.uid() ELSE OLD.created_by END;
    ELSE
      NEW.user_id := CASE WHEN TG_OP = 'INSERT' THEN auth.uid() ELSE OLD.user_id END;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DO $$
DECLARE
  v record;
BEGIN
  FOR v IN SELECT * FROM (VALUES
    ('visits', 'created_by'), ('tasks', 'created_by'), ('properties', 'created_by'),
    ('property_photos', 'created_by'), ('contacts', 'user_id'), ('contact_notes', 'user_id'),
    ('deals', 'user_id'), ('conversations', 'user_id')
  ) AS x(tabela, coluna) LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS crm_stamp_author ON %I', v.tabela);
    EXECUTE format(
      'CREATE TRIGGER crm_stamp_author BEFORE INSERT OR UPDATE OF %I ON %I '
      'FOR EACH ROW EXECUTE FUNCTION crm_stamp_author(%L)', v.coluna, v.tabela, v.coluna);
  END LOOP;
END
$$;

CREATE OR REPLACE FUNCTION public.crm_claim_pool_lead(p_deal_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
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

  -- Só vale o bolsão que a distribuição abriu. `pool_at` sozinho não prova nada.
  IF NOT EXISTS (
    SELECT 1 FROM lead_assignments WHERE deal_id = v_deal.id AND status = 'pool'
  ) THEN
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

-- ------------------------------------------------------------
-- 3. Automação e fluxo são do gestor.
--
-- O motor roda com a chave do servidor e enxerga a conta inteira: quem
-- escreve a automação escolhe para onde vai cada mensagem recebida.
-- ------------------------------------------------------------
DROP POLICY IF EXISTS automations_insert ON automations;
CREATE POLICY automations_insert ON automations FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS automations_update ON automations;
CREATE POLICY automations_update ON automations FOR UPDATE
  USING (is_account_member(account_id, 'admin')) WITH CHECK (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS automations_delete ON automations;
CREATE POLICY automations_delete ON automations FOR DELETE USING (is_account_member(account_id, 'admin'));

-- Os passos guardam endereço e cabeçalho de webhook, onde costuma haver senha de outro sistema.
DROP POLICY IF EXISTS automation_steps_select ON automation_steps;
DROP POLICY IF EXISTS automation_steps_modify ON automation_steps;
CREATE POLICY automation_steps_modify ON automation_steps FOR ALL
  USING (EXISTS (SELECT 1 FROM automations a WHERE a.id = automation_id AND is_account_member(a.account_id, 'admin')))
  WITH CHECK (EXISTS (SELECT 1 FROM automations a WHERE a.id = automation_id AND is_account_member(a.account_id, 'admin')));

DROP POLICY IF EXISTS flows_insert ON flows;
CREATE POLICY flows_insert ON flows FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS flows_update ON flows;
CREATE POLICY flows_update ON flows FOR UPDATE
  USING (is_account_member(account_id, 'admin')) WITH CHECK (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS flows_delete ON flows;
CREATE POLICY flows_delete ON flows FOR DELETE USING (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS flow_nodes_select ON flow_nodes;
DROP POLICY IF EXISTS flow_nodes_modify ON flow_nodes;
CREATE POLICY flow_nodes_modify ON flow_nodes FOR ALL
  USING (EXISTS (SELECT 1 FROM flows f WHERE f.id = flow_id AND is_account_member(f.account_id, 'admin')))
  WITH CHECK (EXISTS (SELECT 1 FROM flows f WHERE f.id = flow_id AND is_account_member(f.account_id, 'admin')));

CREATE OR REPLACE FUNCTION public.replace_flow_nodes(p_flow_id uuid, p_nodes jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
DECLARE
  v_account_id UUID;
  v_cancelled INTEGER;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  IF p_nodes IS NULL OR jsonb_typeof(p_nodes) <> 'array' THEN
    RAISE EXCEPTION 'p_nodes must be a JSON array' USING ERRCODE = '22023';
  END IF;

  SELECT account_id INTO v_account_id
  FROM flows
  WHERE id = p_flow_id
  FOR UPDATE;

  IF v_account_id IS NULL OR NOT is_account_member(v_account_id, 'admin') THEN
    RAISE EXCEPTION 'Flow not found' USING ERRCODE = '42501';
  END IF;

  DELETE FROM flow_nodes WHERE flow_id = p_flow_id;

  INSERT INTO flow_nodes (flow_id, node_key, node_type, config, position_x, position_y)
  SELECT
    p_flow_id,
    n->>'node_key',
    n->>'node_type',
    COALESCE(n->'config', '{}'::jsonb),
    COALESCE((n->>'position_x')::INTEGER, 0),
    COALESCE((n->>'position_y')::INTEGER, 0)
  FROM jsonb_array_elements(p_nodes) AS n;

  UPDATE flow_runs r
  SET status = 'cancelled',
      ended_at = NOW(),
      end_reason = 'current_node_removed'
  WHERE r.flow_id = p_flow_id
    AND r.status = 'active'
    AND NOT EXISTS (
      SELECT 1 FROM flow_nodes fn
      WHERE fn.flow_id = p_flow_id
        AND fn.node_key = r.current_node_key
    );
  GET DIAGNOSTICS v_cancelled = ROW_COUNT;

  RETURN v_cancelled;
END;
$$;

DROP POLICY IF EXISTS webhook_endpoints_select ON webhook_endpoints;
CREATE POLICY webhook_endpoints_select ON webhook_endpoints FOR SELECT USING (is_account_member(account_id, 'admin'));

-- Quem sai (ou deixa de ser gestor) não continua recebendo mensagem de
-- cliente em endereço dele. Só para as automações que mandam para fora:
-- as outras seguem trabalhando para a imobiliária.
CREATE OR REPLACE FUNCTION public.crm_stop_outside_automations(p_account uuid, p_user uuid)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE automations a
  SET is_active = false
  WHERE a.account_id = p_account AND a.user_id = p_user AND a.is_active
    AND EXISTS (SELECT 1 FROM automation_steps s WHERE s.automation_id = a.id AND s.step_type = 'send_webhook');
$$;
ALTER FUNCTION public.crm_stop_outside_automations(uuid, uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.crm_stop_outside_automations(uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.detach_member_to_personal_account(p_user_id uuid, p_account_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
DECLARE
  v_profile_id UUID;
  v_name TEXT;
  v_email TEXT;
  v_new_account_id UUID;
BEGIN
  SELECT id, full_name, email
  INTO v_profile_id, v_name, v_email
  FROM profiles
  WHERE user_id = p_user_id
    AND account_id = p_account_id;

  IF v_profile_id IS NULL THEN
    RAISE EXCEPTION 'Target user is not a member of this account'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO accounts (name, owner_user_id)
  VALUES (
    COALESCE(NULLIF(v_name, ''), v_email, 'My account'),
    p_user_id
  )
  RETURNING id INTO v_new_account_id;

  UPDATE profiles
  SET account_id = v_new_account_id,
      account_role = 'owner'
  WHERE user_id = p_user_id;

  UPDATE conversations
  SET assigned_agent_id = NULL
  WHERE account_id = p_account_id
    AND assigned_agent_id = p_user_id;

  UPDATE deals
  SET assigned_to = NULL
  WHERE account_id = p_account_id
    AND assigned_to = v_profile_id;

  UPDATE ai_configs
  SET handoff_agent_id = NULL
  WHERE account_id = p_account_id
    AND handoff_agent_id = p_user_id;

  PERFORM crm_stop_outside_automations(p_account_id, p_user_id);

  DELETE FROM notifications
  WHERE account_id = p_account_id
    AND user_id = p_user_id;

  RETURN v_new_account_id;
END;
$$;

REVOKE ALL ON FUNCTION public.detach_member_to_personal_account(uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.stop_access_of_former_admin()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
BEGIN
  DELETE FROM public.account_invitations
  WHERE account_id = OLD.account_id
    AND created_by_user_id = OLD.user_id
    AND accepted_at IS NULL;

  UPDATE public.webhook_endpoints
  SET is_active = false
  WHERE account_id = OLD.account_id
    AND created_by = OLD.user_id
    AND is_active;

  UPDATE public.api_keys
  SET revoked_at = NOW()
  WHERE account_id = OLD.account_id
    AND created_by = OLD.user_id
    AND revoked_at IS NULL;

  PERFORM public.crm_stop_outside_automations(OLD.account_id, OLD.user_id);

  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.stop_access_of_former_admin() FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------
-- 4. O painel do corretor mostra só o que é dele.
--
-- A função roda acima das regras de acesso e devolvia nome, telefone e
-- trecho de mensagem de clientes da conta inteira.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.dashboard_overview(
  p_days INTEGER,
  p_tz TEXT DEFAULT 'UTC'
) RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_account UUID;
  v_all BOOLEAN;   -- enxerga a conta inteira?
  v_me UUID := auth.uid();
  v_profile UUID;
  v_tz TEXT := 'UTC';
  v_now TIMESTAMPTZ := now();
  v_start TIMESTAMPTZ;
  v_prev_start TIMESTAMPTZ;
  v_prev_end TIMESTAMPTZ;
  v_unit TEXT;
  v_step INTERVAL;
  v_target INTEGER;
  v_attention JSONB;
  v_replies JSONB;
  v_volume JSONB;
  v_kpis JSONB;
  v_pipeline JSONB;
  v_campaigns JSONB;
  v_setup JSONB;
BEGIN
  SELECT p.account_id, p.id INTO v_account, v_profile
  FROM profiles p
  WHERE p.user_id = auth.uid();

  IF v_account IS NULL THEN
    RAISE EXCEPTION 'caller is not a member of an account' USING ERRCODE = '42501';
  END IF;

  v_all := crm_sees_all(v_account);

  IF p_days IS NULL OR p_days NOT IN (1, 7, 30, 90) THEN
    RAISE EXCEPTION 'p_days must be one of 1, 7, 30, 90' USING ERRCODE = '22023';
  END IF;

  IF p_tz IS NOT NULL THEN
    BEGIN
      PERFORM v_now AT TIME ZONE p_tz;
      v_tz := p_tz;
    EXCEPTION WHEN invalid_parameter_value THEN
      v_tz := 'UTC';
    END;
  END IF;

  v_start := (date_trunc('day', v_now AT TIME ZONE v_tz) - make_interval(days => p_days - 1)) AT TIME ZONE v_tz;
  v_prev_start := v_start - make_interval(days => p_days);
  v_prev_end := v_now - make_interval(days => p_days);
  v_unit := CASE WHEN p_days = 1 THEN 'hour' ELSE 'day' END;
  v_step := CASE WHEN p_days = 1 THEN interval '1 hour' ELSE interval '1 day' END;

  SELECT a.reply_target_minutes INTO v_target FROM accounts a WHERE a.id = v_account;
  v_target := COALESCE(v_target, 5);

  WITH awaiting AS (
    SELECT
      c.id,
      c.contact_id,
      c.assigned_agent_id,
      c.last_message_text,
      c.last_inbound_at,
      (c.ai_autoreply_disabled AND c.ai_handoff_summary IS NOT NULL) AS handed_off,
      COALESCE((
        SELECT min(m.created_at)
        FROM messages m
        WHERE m.conversation_id = c.id
          AND m.sender_type = 'customer'
          AND m.created_at > COALESCE(c.last_reply_at, '-infinity'::timestamptz)
      ), c.last_inbound_at) AS waiting_since
    FROM conversations c
    WHERE c.account_id = v_account AND (v_all OR c.assigned_agent_id = v_me)
      AND c.status <> 'closed'
      AND c.last_inbound_at IS NOT NULL
      AND (c.last_reply_at IS NULL OR c.last_reply_at < c.last_inbound_at)
  ),
  failed AS (
    SELECT m.id, m.conversation_id, m.content_text, m.error_code, m.error_title, m.created_at,
           ct.name AS contact_name, ct.phone AS contact_phone
    FROM messages m
    JOIN conversations c ON c.id = m.conversation_id
    LEFT JOIN contacts ct ON ct.id = c.contact_id
    WHERE c.account_id = v_account AND (v_all OR c.assigned_agent_id = v_me)
      AND m.sender_type <> 'customer'
      AND m.status = 'failed'
      AND m.created_at >= v_now - interval '24 hours'
  )
  SELECT jsonb_build_object(
    'waiting', (SELECT count(*) FROM awaiting),
    'oldestWaitingSince', (SELECT min(waiting_since) FROM awaiting),
    'waitingOverTarget', (SELECT count(*) FROM awaiting WHERE waiting_since < v_now - make_interval(mins => v_target)),
    'unassigned', (
      SELECT count(*) FROM conversations c
      WHERE c.account_id = v_account AND (v_all OR c.assigned_agent_id = v_me) AND c.status = 'open' AND c.assigned_agent_id IS NULL
    ),
    'windowsClosing', (
      SELECT count(*) FROM awaiting
      WHERE last_inbound_at > v_now - interval '24 hours'
        AND last_inbound_at <= v_now - interval '22 hours'
    ),
    'failed', (SELECT count(*) FROM failed),
    'failedMessages', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', f.id,
        'conversationId', f.conversation_id,
        'contactName', f.contact_name,
        'contactPhone', f.contact_phone,
        'preview', left(f.content_text, 120),
        'errorCode', f.error_code,
        'errorTitle', f.error_title,
        'at', f.created_at
      ) ORDER BY f.created_at DESC)
      FROM (SELECT * FROM failed ORDER BY created_at DESC LIMIT 10) f
    ), '[]'::jsonb),
    'queue', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'conversationId', q.id,
        'contactName', ct.name,
        'contactPhone', ct.phone,
        'avatarUrl', ct.avatar_url,
        'preview', left(q.last_message_text, 120),
        'waitingSince', q.waiting_since,
        'windowClosesAt', q.last_inbound_at + interval '24 hours',
        'assignedAgentId', q.assigned_agent_id,
        'handedOff', COALESCE(q.handed_off, false)
      ) ORDER BY q.waiting_since)
      FROM (SELECT * FROM awaiting ORDER BY waiting_since LIMIT 6) q
      LEFT JOIN contacts ct ON ct.id = q.contact_id
    ), '[]'::jsonb)
  ) INTO v_attention;

  WITH msgs AS (
    SELECT m.id, m.conversation_id, m.sender_type, m.ai_generated, m.status, m.created_at
    FROM messages m
    JOIN conversations c ON c.id = m.conversation_id
    WHERE c.account_id = v_account AND (v_all OR c.assigned_agent_id = v_me)
      AND m.created_at >= v_prev_start - interval '1 day'
  ),
  streams AS (
    SELECT
      'human'::text AS kind,
      conversation_id,
      created_at,
      sender_type = 'customer' AS is_customer,
      lag(sender_type = 'customer') OVER (PARTITION BY conversation_id ORDER BY created_at, id) AS prev_customer
    FROM msgs
    WHERE sender_type = 'customer' OR (sender_type = 'agent' AND status <> 'failed')
    UNION ALL
    SELECT
      'ai'::text,
      conversation_id,
      created_at,
      sender_type = 'customer',
      lag(sender_type = 'customer') OVER (PARTITION BY conversation_id ORDER BY created_at, id)
    FROM msgs
    WHERE sender_type = 'customer' OR (ai_generated AND status <> 'failed')
  ),
  turns AS (
    SELECT
      s.kind,
      s.created_at AS asked_at,
      r.sender_id AS reply_agent,
      extract(epoch FROM r.created_at - s.created_at) / 60.0 AS minutes
    FROM streams s
    CROSS JOIN LATERAL (
      SELECT m2.sender_id, m2.created_at
      FROM messages m2
      WHERE m2.conversation_id = s.conversation_id
        AND m2.created_at > s.created_at
        AND m2.status <> 'failed'
        AND CASE WHEN s.kind = 'human' THEN m2.sender_type = 'agent' ELSE m2.ai_generated END
      ORDER BY m2.created_at, m2.id
      LIMIT 1
    ) r
    WHERE s.is_customer
      AND s.prev_customer IS NOT TRUE
      AND s.created_at >= v_prev_start
  ),
  members AS (
    SELECT p.user_id, p.full_name, p.avatar_url, p.account_role
    FROM profiles p
    WHERE p.account_id = v_account AND (v_all OR p.user_id = v_me)
  )
  SELECT jsonb_build_object(
    'medianHuman', (
      SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY minutes)
      FROM turns WHERE kind = 'human' AND asked_at >= v_start
    ),
    'medianHumanPrevious', (
      SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY minutes)
      FROM turns WHERE kind = 'human' AND asked_at >= v_prev_start AND asked_at < v_prev_end
    ),
    'team', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'userId', mb.user_id,
        'name', mb.full_name,
        'avatarUrl', mb.avatar_url,
        'role', mb.account_role,
        'presence', mp.status,
        'lastSeenAt', mp.last_seen_at,
        'open', (
          SELECT count(*) FROM conversations c
          WHERE c.account_id = v_account AND (v_all OR c.assigned_agent_id = v_me) AND c.status <> 'closed' AND c.assigned_agent_id = mb.user_id
        ),
        'replies', (
          SELECT count(*) FROM turns
          WHERE kind = 'human' AND reply_agent = mb.user_id AND asked_at >= v_start
        ),
        'medianMinutes', (
          SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY minutes)
          FROM turns
          WHERE kind = 'human' AND reply_agent = mb.user_id AND asked_at >= v_start
        )
      ) ORDER BY mb.full_name NULLS LAST)
      FROM members mb
      LEFT JOIN member_presence mp ON mp.user_id = mb.user_id AND mp.account_id = v_account
    ), '[]'::jsonb),
    'ai', jsonb_build_object(
      'replies', (
        SELECT count(*)
        FROM messages m
        JOIN conversations c ON c.id = m.conversation_id
        WHERE c.account_id = v_account AND (v_all OR c.assigned_agent_id = v_me) AND m.ai_generated AND m.created_at >= v_start
      ),
      'medianMinutes', (
        SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY minutes)
        FROM turns WHERE kind = 'ai' AND asked_at >= v_start
      )
    )
  ) INTO v_replies;

  WITH buckets AS (
    SELECT b
    FROM generate_series(
      date_trunc(v_unit, v_start AT TIME ZONE v_tz),
      date_trunc(v_unit, v_now AT TIME ZONE v_tz),
      v_step
    ) AS b
  ),
  period_msgs AS (
    SELECT m.sender_type, m.created_at AT TIME ZONE v_tz AS local_at
    FROM messages m
    JOIN conversations c ON c.id = m.conversation_id
    WHERE c.account_id = v_account AND (v_all OR c.assigned_agent_id = v_me)
      AND m.created_at >= v_start
  ),
  msg_counts AS (
    SELECT date_trunc(v_unit, local_at) AS b,
           count(*) FILTER (WHERE sender_type = 'customer') AS incoming,
           count(*) FILTER (WHERE sender_type <> 'customer') AS outgoing
    FROM period_msgs
    GROUP BY 1
  ),
  conv_counts AS (
    SELECT date_trunc(v_unit, created_at AT TIME ZONE v_tz) AS b, count(*) AS n
    FROM conversations
    WHERE account_id = v_account AND (v_all OR assigned_agent_id = v_me) AND created_at >= v_start
    GROUP BY 1
  ),
  resolved_counts AS (
    SELECT date_trunc(v_unit, closed_at AT TIME ZONE v_tz) AS b, count(*) AS n
    FROM conversations
    WHERE account_id = v_account AND (v_all OR assigned_agent_id = v_me) AND status = 'closed' AND closed_at >= v_start
    GROUP BY 1
  ),
  won_counts AS (
    SELECT date_trunc(v_unit, closed_at AT TIME ZONE v_tz) AS b, count(*) AS n
    FROM deals
    WHERE account_id = v_account AND (v_all OR assigned_to = v_profile) AND status = 'won' AND closed_at >= v_start
    GROUP BY 1
  )
  SELECT jsonb_build_object(
    'series', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        't', to_char(bk.b, 'YYYY-MM-DD"T"HH24:MI'),
        'incoming', COALESCE(mc.incoming, 0),
        'outgoing', COALESCE(mc.outgoing, 0),
        'newConversations', COALESCE(cc.n, 0),
        'resolved', COALESCE(rc.n, 0),
        'dealsWon', COALESCE(wc.n, 0)
      ) ORDER BY bk.b)
      FROM buckets bk
      LEFT JOIN msg_counts mc ON mc.b = bk.b
      LEFT JOIN conv_counts cc ON cc.b = bk.b
      LEFT JOIN resolved_counts rc ON rc.b = bk.b
      LEFT JOIN won_counts wc ON wc.b = bk.b
    ), '[]'::jsonb),
    'hourly', (
      SELECT jsonb_agg(COALESCE(h.n, 0) ORDER BY hr.hour)
      FROM generate_series(0, 23) AS hr(hour)
      LEFT JOIN (
        SELECT extract(hour FROM local_at)::int AS hour, count(*) AS n
        FROM period_msgs
        WHERE sender_type = 'customer'
        GROUP BY 1
      ) h ON h.hour = hr.hour
    )
  ) INTO v_volume;

  SELECT jsonb_build_object(
    'newConversations', (
      SELECT count(*) FROM conversations
      WHERE account_id = v_account AND (v_all OR assigned_agent_id = v_me) AND created_at >= v_start
    ),
    'newConversationsPrevious', (
      SELECT count(*) FROM conversations
      WHERE account_id = v_account AND (v_all OR assigned_agent_id = v_me) AND created_at >= v_prev_start AND created_at < v_prev_end
    ),
    'resolved', (
      SELECT count(*) FROM conversations
      WHERE account_id = v_account AND (v_all OR assigned_agent_id = v_me) AND status = 'closed' AND closed_at >= v_start
    ),
    'resolvedPrevious', (
      SELECT count(*) FROM conversations
      WHERE account_id = v_account AND (v_all OR assigned_agent_id = v_me) AND status = 'closed' AND closed_at >= v_prev_start AND closed_at < v_prev_end
    ),
    'dealsWon', (
      SELECT count(*) FROM deals
      WHERE account_id = v_account AND (v_all OR assigned_to = v_profile) AND status = 'won' AND closed_at >= v_start
    ),
    'dealsWonPrevious', (
      SELECT count(*) FROM deals
      WHERE account_id = v_account AND (v_all OR assigned_to = v_profile) AND status = 'won' AND closed_at >= v_prev_start AND closed_at < v_prev_end
    ),
    'dealsWonValue', (
      SELECT COALESCE(sum(value), 0) FROM deals
      WHERE account_id = v_account AND (v_all OR assigned_to = v_profile) AND status = 'won' AND closed_at >= v_start
    ),
    'broadcastDelivered', (
      SELECT COALESCE(sum(delivered_count), 0) FROM broadcasts
      WHERE account_id = v_account AND status IN ('sending', 'sent')
        AND COALESCE(scheduled_at, created_at) >= v_start
    ),
    'broadcastRead', (
      SELECT COALESCE(sum(read_count), 0) FROM broadcasts
      WHERE account_id = v_account AND status IN ('sending', 'sent')
        AND COALESCE(scheduled_at, created_at) >= v_start
    ),
    'broadcastDeliveredPrevious', (
      SELECT COALESCE(sum(delivered_count), 0) FROM broadcasts
      WHERE account_id = v_account AND status IN ('sending', 'sent')
        AND COALESCE(scheduled_at, created_at) >= v_prev_start
        AND COALESCE(scheduled_at, created_at) < v_prev_end
    ),
    'broadcastReadPrevious', (
      SELECT COALESCE(sum(read_count), 0) FROM broadcasts
      WHERE account_id = v_account AND status IN ('sending', 'sent')
        AND COALESCE(scheduled_at, created_at) >= v_prev_start
        AND COALESCE(scheduled_at, created_at) < v_prev_end
    )
  ) INTO v_kpis;

  SELECT jsonb_build_object(
    'pipelines', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', pl.id, 'name', pl.name) ORDER BY pl.created_at, pl.id)
      FROM pipelines pl
      WHERE pl.account_id = v_account
    ), '[]'::jsonb),
    'stages', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', s.id,
        'pipelineId', s.pipeline_id,
        'name', s.name,
        'color', s.color,
        'dealCount', (SELECT count(*) FROM deals d WHERE d.account_id = v_account AND (v_all OR d.assigned_to = v_profile) AND d.stage_id = s.id AND d.status = 'open'),
        'totalValue', (SELECT COALESCE(sum(d.value), 0) FROM deals d WHERE d.account_id = v_account AND (v_all OR d.assigned_to = v_profile) AND d.stage_id = s.id AND d.status = 'open')
      ) ORDER BY s.position, s.created_at)
      FROM pipeline_stages s
      JOIN pipelines pl ON pl.id = s.pipeline_id
      WHERE pl.account_id = v_account
    ), '[]'::jsonb),
    'stats', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'pipelineId', pl.id,
        'won', (
          SELECT count(*) FROM deals d
          WHERE d.account_id = v_account AND (v_all OR d.assigned_to = v_profile) AND d.pipeline_id = pl.id AND d.status = 'won' AND d.closed_at >= v_start
        ),
        'lost', (
          SELECT count(*) FROM deals d
          WHERE d.account_id = v_account AND (v_all OR d.assigned_to = v_profile) AND d.pipeline_id = pl.id AND d.status = 'lost' AND d.closed_at >= v_start
        ),
        'avgDaysToWin', (
          SELECT avg(extract(epoch FROM d.closed_at - d.created_at) / 86400.0) FROM deals d
          WHERE d.account_id = v_account AND (v_all OR d.assigned_to = v_profile) AND d.pipeline_id = pl.id AND d.status = 'won' AND d.closed_at >= v_start
        ),
        'idleDeals', (
          SELECT count(*) FROM deals d
          WHERE d.account_id = v_account AND (v_all OR d.assigned_to = v_profile) AND d.pipeline_id = pl.id AND d.status = 'open' AND d.updated_at < v_now - interval '7 days'
        )
      ))
      FROM pipelines pl
      WHERE pl.account_id = v_account
    ), '[]'::jsonb)
  ) INTO v_pipeline;

  SELECT jsonb_build_object(
    'latestBroadcast', (
      SELECT jsonb_build_object(
        'id', b.id,
        'name', b.name,
        'status', b.status,
        'at', COALESCE(b.scheduled_at, b.created_at),
        'recipients', b.total_recipients,
        'delivered', b.delivered_count,
        'read', b.read_count,
        'replied', b.replied_count,
        'failed', b.failed_count
      )
      FROM broadcasts b
      WHERE b.account_id = v_account AND b.status IN ('sending', 'sent', 'failed')
      ORDER BY COALESCE(b.scheduled_at, b.created_at) DESC
      LIMIT 1
    ),
    'automationRuns', (
      SELECT count(*) FROM automation_logs
      WHERE account_id = v_account AND created_at >= v_start
    ),
    'automationFailed', (
      SELECT count(*) FROM automation_logs
      WHERE account_id = v_account AND created_at >= v_start AND status = 'failed'
    ),
    'flowFailed', (
      SELECT count(*) FROM flow_runs
      WHERE account_id = v_account AND status = 'failed' AND ended_at >= v_start
    ),
    'topFailingFlow', (
      SELECT jsonb_build_object('id', f.id, 'name', f.name, 'failed', count(*))
      FROM flow_runs r
      JOIN flows f ON f.id = r.flow_id
      WHERE r.account_id = v_account AND r.status = 'failed' AND r.ended_at >= v_start
      GROUP BY f.id, f.name
      ORDER BY count(*) DESC, f.name
      LIMIT 1
    ),
    'templatesApproved', (
      SELECT count(*) FROM message_templates
      WHERE account_id = v_account AND status = 'APPROVED'
    ),
    'templatesRejected', (
      SELECT count(*) FROM message_templates
      WHERE account_id = v_account AND status = 'REJECTED'
    )
  ) INTO v_campaigns;

  SELECT jsonb_build_object(
    'whatsappConnected', EXISTS (
      SELECT 1 FROM whatsapp_config WHERE account_id = v_account AND status = 'connected'
    ),
    'hasContacts', EXISTS (SELECT 1 FROM contacts WHERE account_id = v_account),
    'hasApprovedTemplate', EXISTS (
      SELECT 1 FROM message_templates WHERE account_id = v_account AND status = 'APPROVED'
    ),
    'memberCount', (SELECT count(*) FROM profiles WHERE account_id = v_account),
    'hasConversations', EXISTS (SELECT 1 FROM conversations WHERE account_id = v_account)
  ) INTO v_setup;

  RETURN jsonb_build_object(
    'generatedAt', v_now,
    'timeZone', v_tz,
    'days', p_days,
    'unit', v_unit,
    'periodStart', v_start,
    'previousStart', v_prev_start,
    'previousEnd', v_prev_end,
    'replyTargetMinutes', v_target,
    'attention', v_attention,
    'replies', v_replies,
    'volume', v_volume,
    'kpis', v_kpis,
    'pipeline', v_pipeline,
    'campaigns', v_campaigns,
    'setup', v_setup
  );
END;
$$;

-- ------------------------------------------------------------
-- 5. Arquivo de conversa segue a conversa.
--
-- Documento, comprovante e áudio de cliente eram listáveis e apagáveis
-- por qualquer pessoa da conta.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION crm_can_see_chat_media(p_path text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM profiles p
    WHERE p.user_id = auth.uid()
      AND 'account-' || p.account_id::text = split_part(p_path, '/', 1)
      AND (
        crm_sees_all(p.account_id)
        OR EXISTS (
          SELECT 1 FROM storage.objects o
          WHERE o.bucket_id = 'chat-media' AND o.name = p_path AND o.owner_id = auth.uid()::text
        )
        OR EXISTS (
          SELECT 1 FROM conversations c
          JOIN messages m ON m.conversation_id = c.id
          WHERE c.account_id = p.account_id
            AND c.assigned_agent_id = auth.uid()
            AND m.media_url LIKE '%/' || split_part(p_path, '/', -1)
            AND right(split_part(m.media_url, '?', 1), length(p_path)) = p_path
        )
        OR EXISTS (
          SELECT 1 FROM message_templates t
          WHERE t.account_id = p.account_id AND right(split_part(t.header_media_url, '?', 1), length(p_path)) = p_path
        )
      )
  );
$$;
ALTER FUNCTION crm_can_see_chat_media(text) OWNER TO postgres;
REVOKE ALL ON FUNCTION crm_can_see_chat_media(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION crm_can_see_chat_media(text) TO authenticated, service_role;

-- A 910 roda com o dono das tabelas do CRM; as de storage são do serviço
-- de arquivos, e o papel daqui pode mexer nas políticas delas (043, 907).
DROP POLICY IF EXISTS "Members can read chat media" ON storage.objects;
CREATE POLICY "Members can read chat media" ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'chat-media'
    AND (
      crm_can_see_chat_media(name)
      OR (owner_id = auth.uid()::text AND EXISTS (
        SELECT 1 FROM profiles p
        WHERE p.user_id = auth.uid() AND 'account-' || p.account_id::text = (storage.foldername(name))[1]
      ))
    )
  );
DROP POLICY IF EXISTS "Members can update chat media" ON storage.objects;
CREATE POLICY "Members can update chat media" ON storage.objects FOR UPDATE TO authenticated
  USING (
    bucket_id = 'chat-media'
    AND EXISTS (
      SELECT 1 FROM profiles p
      WHERE p.user_id = auth.uid() AND p.account_role IN ('owner', 'admin', 'agent')
        AND 'account-' || p.account_id::text = (storage.foldername(name))[1]
        AND (p.account_role <> 'agent' OR owner_id = auth.uid()::text)
    )
  )
  WITH CHECK (
    bucket_id = 'chat-media'
    AND EXISTS (
      SELECT 1 FROM profiles p
      WHERE p.user_id = auth.uid() AND p.account_role IN ('owner', 'admin', 'agent')
        AND 'account-' || p.account_id::text = (storage.foldername(name))[1])
  );
DROP POLICY IF EXISTS "Members can delete chat media" ON storage.objects;
CREATE POLICY "Members can delete chat media" ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'chat-media'
    AND EXISTS (
      SELECT 1 FROM profiles p
      WHERE p.user_id = auth.uid() AND p.account_role IN ('owner', 'admin', 'agent')
        AND 'account-' || p.account_id::text = (storage.foldername(name))[1]
        AND (p.account_role <> 'agent' OR owner_id = auth.uid()::text)
    )
  );

-- ------------------------------------------------------------
-- 6. Históricos seguem o contato.
-- ------------------------------------------------------------
DROP POLICY IF EXISTS automation_logs_select ON automation_logs;
CREATE POLICY automation_logs_select ON automation_logs FOR SELECT
  USING (is_account_member(account_id) AND (crm_sees_all(account_id) OR crm_contact_is_mine(contact_id)));
DROP POLICY IF EXISTS flow_runs_select ON flow_runs;
CREATE POLICY flow_runs_select ON flow_runs FOR SELECT
  USING (is_account_member(account_id) AND (crm_sees_all(account_id) OR crm_contact_is_mine(contact_id)));

-- Disparo em massa sai pelo número da imobiliária, com custo: é do gestor.
DROP POLICY IF EXISTS broadcasts_select ON broadcasts;
CREATE POLICY broadcasts_select ON broadcasts FOR SELECT
  USING (is_account_member(account_id) AND (crm_sees_all(account_id) OR user_id = auth.uid()));
DROP POLICY IF EXISTS broadcasts_insert ON broadcasts;
CREATE POLICY broadcasts_insert ON broadcasts FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS broadcasts_update ON broadcasts;
CREATE POLICY broadcasts_update ON broadcasts FOR UPDATE
  USING (is_account_member(account_id, 'admin')) WITH CHECK (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS broadcasts_delete ON broadcasts;
CREATE POLICY broadcasts_delete ON broadcasts FOR DELETE USING (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS broadcast_recipients_select ON broadcast_recipients;
CREATE POLICY broadcast_recipients_select ON broadcast_recipients FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM broadcasts b
    WHERE b.id = broadcast_id AND is_account_member(b.account_id)
      AND (crm_sees_all(b.account_id) OR crm_contact_is_mine(contact_id))
  ));
DROP POLICY IF EXISTS broadcast_recipients_modify ON broadcast_recipients;
CREATE POLICY broadcast_recipients_modify ON broadcast_recipients FOR ALL
  USING (EXISTS (SELECT 1 FROM broadcasts b WHERE b.id = broadcast_id AND is_account_member(b.account_id, 'admin')))
  WITH CHECK (EXISTS (SELECT 1 FROM broadcasts b WHERE b.id = broadcast_id AND is_account_member(b.account_id, 'admin')));

-- ------------------------------------------------------------
-- 7. Apagar imóvel e foto: gestor, ou quem cadastrou ou capta.
--
-- Um pedido só apagava a carteira inteira, com as fotos, sem volta.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION crm_property_is_mine(p_property uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM properties pr
    WHERE pr.id = p_property
      AND is_account_member(pr.account_id, 'agent')
      AND auth.uid() IN (pr.created_by, pr.listing_agent_id)
  );
$$;
ALTER FUNCTION crm_property_is_mine(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION crm_property_is_mine(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION crm_property_is_mine(uuid) TO authenticated, service_role;

DROP POLICY IF EXISTS properties_delete ON properties;
CREATE POLICY properties_delete ON properties FOR DELETE
  USING (
    is_account_member(account_id, 'admin')
    OR (is_account_member(account_id, 'agent') AND auth.uid() IN (created_by, listing_agent_id))
  );
DROP POLICY IF EXISTS property_photos_delete ON property_photos;
CREATE POLICY property_photos_delete ON property_photos FOR DELETE
  USING (
    is_account_member(account_id, 'admin')
    OR (is_account_member(account_id, 'agent') AND (created_by = auth.uid() OR crm_property_is_mine(property_id)))
  );
DROP POLICY IF EXISTS "Agents can delete property photos" ON storage.objects;
CREATE POLICY "Agents can delete property photos" ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'property-photos'
    AND EXISTS (
      SELECT 1 FROM profiles p
      WHERE p.user_id = auth.uid() AND p.account_role IN ('owner', 'admin', 'agent')
        AND p.account_id::text = (storage.foldername(name))[1]
        AND (
          p.account_role <> 'agent'
          OR owner_id = auth.uid()::text
          OR EXISTS (
            SELECT 1 FROM properties pr
            WHERE pr.account_id = p.account_id AND pr.id::text = (storage.foldername(objects.name))[2]
              AND auth.uid() IN (pr.created_by, pr.listing_agent_id)
          )
        )
    )
  );

-- ------------------------------------------------------------
-- 8. Privilégios: quem não entrou não tem nenhum, e o que não precisa
--    sair do servidor não sai.
-- ------------------------------------------------------------
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON ALL TABLES IN SCHEMA public FROM authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM anon;

REVOKE EXECUTE ON FUNCTION redeem_invitation(text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION set_member_role(uuid, account_role_enum) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION transfer_account_ownership(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION touch_presence(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION redeem_invitation(text), set_member_role(uuid, account_role_enum),
  transfer_account_ownership(uuid), touch_presence(text) TO authenticated;

REVOKE SELECT ON api_keys FROM authenticated;
GRANT SELECT (id, account_id, created_by, name, key_prefix, scopes, last_used_at, expires_at, revoked_at, created_at)
  ON api_keys TO authenticated;
DROP POLICY IF EXISTS api_keys_select ON api_keys;
CREATE POLICY api_keys_select ON api_keys FOR SELECT USING (is_account_member(account_id, 'admin'));
REVOKE SELECT ON lead_sources FROM authenticated;
GRANT SELECT (id, account_id, name, kind, default_source, token_prefix, is_active, received_count, last_received_at,
  created_by, created_at, updated_at) ON lead_sources TO authenticated;

-- No próprio perfil a pessoa muda nome e foto. E-mail muda pelo login.
REVOKE UPDATE ON profiles FROM authenticated;
GRANT UPDATE (full_name, avatar_url, updated_at) ON profiles TO authenticated;

-- ------------------------------------------------------------
-- 9. Apagar um usuário não leva junto o que é da imobiliária.
--
-- O vínculo apagava em cascata contatos, conversas, negócios, funis e
-- até a ligação do WhatsApp cadastrados por quem saiu.
-- ------------------------------------------------------------
DO $$
DECLARE
  v_tabela text;
BEGIN
  FOREACH v_tabela IN ARRAY ARRAY[
    'contacts', 'contact_notes', 'conversations', 'deals', 'tags', 'custom_fields', 'pipelines',
    'message_templates', 'whatsapp_config', 'broadcasts', 'quick_replies'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ALTER COLUMN user_id DROP NOT NULL', v_tabela);
    EXECUTE format('ALTER TABLE %I DROP CONSTRAINT IF EXISTS %I', v_tabela, v_tabela || '_user_id_fkey');
    EXECUTE format(
      'ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE SET NULL',
      v_tabela, v_tabela || '_user_id_fkey');
  END LOOP;
END
$$;

-- ------------------------------------------------------------
-- 10. Conta nova só para o primeiro dono ou com convite.
--
-- O serviço de login chama esta função antes de criar a conta, onde a
-- instalação pede (GOTRUE_HOOK_BEFORE_USER_CREATED_*: aplicativo de
-- instalar e pacote Docker). Sem isso, qualquer aparelho da rede criava
-- conta no computador da imobiliária. O cadastro manda o resumo do
-- convite (`invite_hash`), nunca o convite.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_confere_cadastro(event jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM auth.users) THEN
    RETURN '{}'::jsonb;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.account_invitations i
    WHERE i.token_hash = event #>> '{user,user_metadata,invite_hash}'
      AND i.accepted_at IS NULL
      AND i.expires_at > now()
  ) THEN
    RETURN '{}'::jsonb;
  END IF;
  RETURN jsonb_build_object('error', jsonb_build_object(
    'http_code', 403, 'message', 'signup_requires_invite'));
END;
$$;
ALTER FUNCTION public.crm_confere_cadastro(jsonb) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.crm_confere_cadastro(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_confere_cadastro(jsonb) TO supabase_auth_admin;

-- Nome sem limite virava nome de conta. O resto da função é o da origem.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_full_name TEXT;
  v_account_id UUID;
BEGIN
  v_full_name := left(COALESCE(NEW.raw_user_meta_data->>'full_name', ''), 120);

  INSERT INTO public.accounts (name, owner_user_id)
  VALUES (COALESCE(NULLIF(v_full_name, ''), NEW.email, 'My account'), NEW.id)
  RETURNING id INTO v_account_id;

  INSERT INTO public.profiles (user_id, full_name, email, account_id, account_role)
  VALUES (NEW.id, v_full_name, NEW.email, v_account_id, 'owner');

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Failed to bootstrap account/profile for user %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$$;
