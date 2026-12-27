-- ============================================================
-- 905_crm_imob_corretor_ve_so_os_seus
--
-- CRM Imob: com o ajuste "O que o corretor enxerga" em "só o que é
-- dele" (lead_settings.agent_visibility = 'own'), quem tem o papel de
-- corretor (agent) deixa de enxergar o que é dos colegas.
--
-- O que o corretor continua vendo nesse modo:
--   * negócios atribuídos a ele e os leads do bolsão;
--   * conversas atribuídas a ele (as mensagens seguem a conversa);
--   * contatos que ele cadastrou, dos negócios e conversas dele, dos
--     imóveis que ele captou (proprietário) e das visitas dele;
--   * visitas que ele acompanha ou marcou, e as dos negócios dele;
--   * tarefas dele ou criadas por ele;
--   * a carteira de imóveis inteira (é o estoque da imobiliária).
--
-- Dono, administrador e o perfil de consulta (viewer) veem tudo, nos
-- dois modos. No modo padrão ('all') nada muda para ninguém.
--
-- É uma regra do banco (RLS), não da tela: vale para a tela, para o
-- tempo real e para qualquer consulta feita com a sessão do corretor.
--
-- Limites conhecidos, registrados em docs/crm-imob.md:
--   * os números do painel são agregados da conta inteira;
--   * rotas do servidor que agem com a chave de serviço conferem o
--     papel, não o dono do registro.
--
-- Idempotente: pode rodar mais de uma vez.
-- ============================================================

-- Verdadeiro para quem enxerga a conta inteira.
CREATE OR REPLACE FUNCTION crm_sees_all(p_account uuid)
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
      AND p.account_id = p_account
      AND (
        p.account_role <> 'agent'
        OR NOT EXISTS (
          SELECT 1 FROM lead_settings s
          WHERE s.account_id = p_account AND s.agent_visibility = 'own'
        )
      )
  );
$$;

-- O `profiles.id` de quem chama (deals.assigned_to aponta para ele).
CREATE OR REPLACE FUNCTION crm_my_profile_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT id FROM profiles WHERE user_id = auth.uid();
$$;

-- As conferências abaixo rodam como dono das tabelas, sem RLS, para uma
-- política não depender da política de outra tabela (e não entrar em
-- laço: contatos olham negócios, visitas olham negócios).
CREATE OR REPLACE FUNCTION crm_deal_is_mine(p_deal uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM deals d
    JOIN profiles p ON p.id = d.assigned_to
    WHERE d.id = p_deal AND p.user_id = auth.uid()
  );
$$;

CREATE OR REPLACE FUNCTION crm_contact_is_mine(p_contact uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    EXISTS (
      SELECT 1 FROM contacts c
      WHERE c.id = p_contact AND c.user_id = auth.uid()
    )
    OR EXISTS (
      SELECT 1 FROM deals d
      JOIN profiles p ON p.id = d.assigned_to
      WHERE d.contact_id = p_contact AND p.user_id = auth.uid()
    )
    OR EXISTS (
      SELECT 1 FROM conversations c
      WHERE c.contact_id = p_contact AND c.assigned_agent_id = auth.uid()
    )
    OR EXISTS (
      SELECT 1 FROM properties pr
      WHERE pr.owner_contact_id = p_contact AND pr.listing_agent_id = auth.uid()
    )
    OR EXISTS (
      SELECT 1 FROM visits v
      WHERE v.contact_id = p_contact
        AND (v.agent_id = auth.uid() OR v.created_by = auth.uid())
    );
$$;

DO $$
DECLARE
  v_fn text;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY[
    'crm_sees_all(uuid)', 'crm_my_profile_id()',
    'crm_deal_is_mine(uuid)', 'crm_contact_is_mine(uuid)'
  ] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO postgres', v_fn);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', v_fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', v_fn);
  END LOOP;
END
$$;

-- ------------------------------------------------------------
-- Leitura
-- ------------------------------------------------------------
DROP POLICY IF EXISTS deals_select ON deals;
CREATE POLICY deals_select ON deals FOR SELECT
  USING (
    is_account_member(account_id)
    AND (
      crm_sees_all(account_id)
      OR assigned_to = crm_my_profile_id()
      OR pool_at IS NOT NULL
    )
  );

DROP POLICY IF EXISTS conversations_select ON conversations;
CREATE POLICY conversations_select ON conversations FOR SELECT
  USING (
    is_account_member(account_id)
    AND (crm_sees_all(account_id) OR assigned_agent_id = auth.uid())
  );

DROP POLICY IF EXISTS contacts_select ON contacts;
CREATE POLICY contacts_select ON contacts FOR SELECT
  USING (
    is_account_member(account_id)
    AND (crm_sees_all(account_id) OR crm_contact_is_mine(id))
  );

DROP POLICY IF EXISTS contact_notes_select ON contact_notes;
CREATE POLICY contact_notes_select ON contact_notes FOR SELECT
  USING (
    is_account_member(account_id)
    AND (crm_sees_all(account_id) OR crm_contact_is_mine(contact_id))
  );

DROP POLICY IF EXISTS visits_select ON visits;
CREATE POLICY visits_select ON visits FOR SELECT
  USING (
    is_account_member(account_id)
    AND (
      crm_sees_all(account_id)
      OR agent_id = auth.uid()
      OR created_by = auth.uid()
      OR crm_deal_is_mine(deal_id)
    )
  );

DROP POLICY IF EXISTS tasks_select ON tasks;
CREATE POLICY tasks_select ON tasks FOR SELECT
  USING (
    is_account_member(account_id)
    AND (
      crm_sees_all(account_id)
      OR assigned_to = auth.uid()
      OR created_by = auth.uid()
    )
  );

DROP POLICY IF EXISTS lead_assignments_select ON lead_assignments;
CREATE POLICY lead_assignments_select ON lead_assignments FOR SELECT
  USING (
    is_account_member(account_id)
    AND (
      crm_sees_all(account_id)
      OR assigned_user_id = auth.uid()
      OR crm_deal_is_mine(deal_id)
    )
  );

-- ------------------------------------------------------------
-- O que o corretor cria nesse modo já nasce dele, para não sumir da
-- frente de quem acabou de cadastrar.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION crm_own_mode_claims_new_row()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR crm_sees_all(NEW.account_id) THEN
    RETURN NEW;
  END IF;
  -- Só quem é corretor desta conta chega aqui.
  IF NOT is_account_member(NEW.account_id, 'agent') THEN
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'deals' THEN
    IF NEW.assigned_to IS NULL AND NEW.pool_at IS NULL THEN
      NEW.assigned_to := crm_my_profile_id();
    END IF;
  ELSIF TG_TABLE_NAME = 'conversations' THEN
    IF NEW.assigned_agent_id IS NULL THEN
      NEW.assigned_agent_id := auth.uid();
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

ALTER FUNCTION crm_own_mode_claims_new_row() OWNER TO postgres;
REVOKE ALL ON FUNCTION crm_own_mode_claims_new_row() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS deals_own_mode_claims ON deals;
CREATE TRIGGER deals_own_mode_claims
  BEFORE INSERT ON deals
  FOR EACH ROW EXECUTE FUNCTION crm_own_mode_claims_new_row();

DROP TRIGGER IF EXISTS conversations_own_mode_claims ON conversations;
CREATE TRIGGER conversations_own_mode_claims
  BEFORE INSERT ON conversations
  FOR EACH ROW EXECUTE FUNCTION crm_own_mode_claims_new_row();
