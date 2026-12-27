-- ============================================================
-- Checagens do CRM Imob (migrações 900 em diante).
--
-- Roda dentro de uma transação e desfaz tudo no fim: pode ser
-- executada num banco com dados. Qualquer regra quebrada levanta
-- uma exceção com a frase do que deixou de valer.
--
--   psql -v ON_ERROR_STOP=1 -f supabase/ci/crm-imob-checks.sql
-- ============================================================
BEGIN;

INSERT INTO auth.users (id, email) VALUES
  ('a0000000-0000-4000-8000-000000000901', 'imob-a@ci.test'),
  ('a0000000-0000-4000-8000-000000000902', 'imob-a2@ci.test'),
  ('b0000000-0000-4000-8000-000000000903', 'imob-b@ci.test');

SELECT set_config('ci.account_a', (SELECT account_id::TEXT FROM public.profiles WHERE user_id = 'a0000000-0000-4000-8000-000000000901'), true),
       set_config('ci.account_b', (SELECT account_id::TEXT FROM public.profiles WHERE user_id = 'b0000000-0000-4000-8000-000000000903'), true);

-- O segundo usuário de A entra na conta A como corretor. A conta
-- pessoal dele fica vazia e sem uso nestas checagens.
UPDATE public.profiles
SET account_id = current_setting('ci.account_a')::UUID, account_role = 'agent'
WHERE user_id = 'a0000000-0000-4000-8000-000000000902';

INSERT INTO public.contacts (id, user_id, account_id, phone, name) VALUES
  ('c1000000-0000-4000-8000-000000000901', 'a0000000-0000-4000-8000-000000000901', current_setting('ci.account_a')::UUID, '+5561999990001', 'Cliente A'),
  ('c1000000-0000-4000-8000-000000000903', 'b0000000-0000-4000-8000-000000000903', current_setting('ci.account_b')::UUID, '+5561999990003', 'Cliente B');

INSERT INTO public.properties (id, account_id, code, neighborhood, city, listing_type, sale_price, listing_agent_id) VALUES
  ('d0000000-0000-4000-8000-000000000901', current_setting('ci.account_a')::UUID, 'CI-001', 'Asa Sul', 'Brasília', 'sale', 900000, NULL),
  ('d0000000-0000-4000-8000-000000000902', current_setting('ci.account_a')::UUID, 'CI-002', 'Lago Norte', 'Brasília', 'rent', NULL, 'a0000000-0000-4000-8000-000000000902'),
  ('d0000000-0000-4000-8000-000000000903', current_setting('ci.account_b')::UUID, 'CI-001', 'Centro', 'Goiânia', 'sale', 300000, NULL);

INSERT INTO public.pipelines (id, user_id, account_id, name) VALUES
  ('d1000000-0000-4000-8000-000000000901', 'a0000000-0000-4000-8000-000000000901', current_setting('ci.account_a')::UUID, 'Funil de vendas');
INSERT INTO public.pipeline_stages (id, pipeline_id, name, position) VALUES
  ('e1000000-0000-4000-8000-000000000901', 'd1000000-0000-4000-8000-000000000901', 'Novo lead', 0),
  ('e1000000-0000-4000-8000-000000000902', 'd1000000-0000-4000-8000-000000000901', 'Em atendimento', 1);

-- ------------------------------------------------------------
-- 903: visitas e tarefas
-- ------------------------------------------------------------
DO $$
DECLARE
  v_acc_a uuid := current_setting('ci.account_a')::uuid;
  v_visit uuid;
BEGIN
  INSERT INTO public.visits (account_id, property_id, contact_id, agent_id, scheduled_at, ends_at)
  VALUES (v_acc_a, 'd0000000-0000-4000-8000-000000000901', 'c1000000-0000-4000-8000-000000000901',
          'a0000000-0000-4000-8000-000000000901', '2030-01-10 14:00+00', '2030-01-10 15:00+00')
  RETURNING id INTO v_visit;

  -- Mesmo imóvel, horário que se sobrepõe, outro corretor.
  BEGIN
    INSERT INTO public.visits (account_id, property_id, agent_id, scheduled_at, ends_at)
    VALUES (v_acc_a, 'd0000000-0000-4000-8000-000000000901',
            'a0000000-0000-4000-8000-000000000902', '2030-01-10 14:30+00', '2030-01-10 15:30+00');
    RAISE EXCEPTION 'duas visitas ativas no mesmo imóvel e na mesma hora foram aceitas';
  EXCEPTION WHEN exclusion_violation THEN NULL;
  END;

  -- Mesmo corretor, outro imóvel, horário que se sobrepõe.
  BEGIN
    INSERT INTO public.visits (account_id, property_id, agent_id, scheduled_at, ends_at)
    VALUES (v_acc_a, 'd0000000-0000-4000-8000-000000000902',
            'a0000000-0000-4000-8000-000000000901', '2030-01-10 14:59+00', '2030-01-10 16:00+00');
    RAISE EXCEPTION 'o mesmo corretor ficou com duas visitas na mesma hora';
  EXCEPTION WHEN exclusion_violation THEN NULL;
  END;

  -- Visita que começa quando a outra termina não é conflito.
  INSERT INTO public.visits (account_id, property_id, agent_id, scheduled_at, ends_at)
  VALUES (v_acc_a, 'd0000000-0000-4000-8000-000000000901',
          'a0000000-0000-4000-8000-000000000901', '2030-01-10 15:00+00', '2030-01-10 16:00+00');

  -- O mesmo cliente pode visitar outro imóvel no mesmo dia.
  INSERT INTO public.visits (account_id, property_id, contact_id, agent_id, scheduled_at, ends_at)
  VALUES (v_acc_a, 'd0000000-0000-4000-8000-000000000902', 'c1000000-0000-4000-8000-000000000901',
          'a0000000-0000-4000-8000-000000000902', '2030-01-10 17:00+00', '2030-01-10 18:00+00');

  -- Visita cancelada libera o horário.
  UPDATE public.visits SET status = 'canceled' WHERE id = v_visit;
  INSERT INTO public.visits (account_id, property_id, agent_id, scheduled_at, ends_at)
  VALUES (v_acc_a, 'd0000000-0000-4000-8000-000000000901',
          'a0000000-0000-4000-8000-000000000902', '2030-01-10 14:00+00', '2030-01-10 15:00+00');

  -- Visita não aponta para imóvel de outra conta.
  BEGIN
    INSERT INTO public.visits (account_id, property_id, scheduled_at, ends_at)
    VALUES (v_acc_a, 'd0000000-0000-4000-8000-000000000903', '2030-02-01 10:00+00', '2030-02-01 11:00+00');
    RAISE EXCEPTION 'uma visita foi ligada ao imóvel de outra conta';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;

  -- Corretor de outra conta não recebe visita.
  BEGIN
    INSERT INTO public.visits (account_id, agent_id, scheduled_at, ends_at)
    VALUES (v_acc_a, 'b0000000-0000-4000-8000-000000000903', '2030-02-02 10:00+00', '2030-02-02 11:00+00');
    RAISE EXCEPTION 'uma visita foi dada a um usuário de outra conta';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  -- Fim antes do início.
  BEGIN
    INSERT INTO public.visits (account_id, scheduled_at, ends_at)
    VALUES (v_acc_a, '2030-02-03 11:00+00', '2030-02-03 10:00+00');
    RAISE EXCEPTION 'uma visita com fim antes do início foi aceita';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END
$$;

DO $$
DECLARE
  v_acc_a uuid := current_setting('ci.account_a')::uuid;
  v_task uuid;
  v_done timestamptz;
BEGIN
  INSERT INTO public.tasks (account_id, title, assigned_to, contact_id)
  VALUES (v_acc_a, 'Ligar para o cliente', 'a0000000-0000-4000-8000-000000000902',
          'c1000000-0000-4000-8000-000000000901')
  RETURNING id INTO v_task;

  UPDATE public.tasks SET status = 'done' WHERE id = v_task
  RETURNING completed_at INTO v_done;
  IF v_done IS NULL THEN
    RAISE EXCEPTION 'tarefa concluída ficou sem a hora de conclusão';
  END IF;

  UPDATE public.tasks SET status = 'open' WHERE id = v_task
  RETURNING completed_at INTO v_done;
  IF v_done IS NOT NULL THEN
    RAISE EXCEPTION 'tarefa reaberta manteve a hora de conclusão';
  END IF;

  BEGIN
    INSERT INTO public.tasks (account_id, title, assigned_to)
    VALUES (v_acc_a, 'Tarefa', 'b0000000-0000-4000-8000-000000000903');
    RAISE EXCEPTION 'uma tarefa foi dada a um usuário de outra conta';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  BEGIN
    INSERT INTO public.tasks (account_id, title, contact_id)
    VALUES (v_acc_a, 'Tarefa', 'c1000000-0000-4000-8000-000000000903');
    RAISE EXCEPTION 'uma tarefa foi ligada ao contato de outra conta';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
END
$$;

-- ------------------------------------------------------------
-- 904: distribuição de leads
-- ------------------------------------------------------------
INSERT INTO auth.users (id, email) VALUES
  ('a0000000-0000-4000-8000-000000000904', 'imob-a3@ci.test');
UPDATE public.profiles
SET account_id = current_setting('ci.account_a')::UUID, account_role = 'agent'
WHERE user_id = 'a0000000-0000-4000-8000-000000000904';

INSERT INTO public.contacts (id, user_id, account_id, phone, name)
SELECT ('c2000000-0000-4000-8000-0000000009' || lpad(n::text, 2, '0'))::uuid,
       'a0000000-0000-4000-8000-000000000901', current_setting('ci.account_a')::UUID,
       '+55619888800' || lpad(n::text, 2, '0'), 'Lead ' || n
FROM generate_series(1, 20) n;

-- Relógio previsível: sem horário de atendimento nestas checagens.
INSERT INTO public.lead_settings (account_id, business_hours_enabled, response_minutes, max_passes, agent_visibility)
VALUES (current_setting('ci.account_a')::UUID, false, 30, 1, 'all');

INSERT INTO public.lead_queues (id, account_id, name, position) VALUES
  ('f0000000-0000-4000-8000-000000000901', current_setting('ci.account_a')::UUID, 'Vendas', 0);
INSERT INTO public.lead_queue_members (queue_id, account_id, user_id, position) VALUES
  ('f0000000-0000-4000-8000-000000000901', current_setting('ci.account_a')::UUID, 'a0000000-0000-4000-8000-000000000901', 0),
  ('f0000000-0000-4000-8000-000000000901', current_setting('ci.account_a')::UUID, 'a0000000-0000-4000-8000-000000000902', 1),
  ('f0000000-0000-4000-8000-000000000901', current_setting('ci.account_a')::UUID, 'a0000000-0000-4000-8000-000000000904', 2);

CREATE FUNCTION pg_temp.contact(n integer) RETURNS uuid LANGUAGE sql AS
$$ SELECT ('c2000000-0000-4000-8000-0000000009' || lpad(n::text, 2, '0'))::uuid $$;

-- Cria um lead e devolve quem recebeu (NULL: bolsão ou sem dono).
CREATE FUNCTION pg_temp.lead(n integer, p_property uuid DEFAULT NULL, p_source text DEFAULT 'site')
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
  v_result jsonb;
BEGIN
  v_result := public.crm_create_lead(
    current_setting('ci.account_a')::uuid, pg_temp.contact(n), p_property, p_source, 'Tenho interesse');
  RETURN (v_result -> 'distribution' ->> 'user_id')::uuid;
END $$;

DO $$
DECLARE
  v_acc uuid := current_setting('ci.account_a')::uuid;
  u1 constant uuid := 'a0000000-0000-4000-8000-000000000901';
  u2 constant uuid := 'a0000000-0000-4000-8000-000000000902';
  u3 constant uuid := 'a0000000-0000-4000-8000-000000000904';
  v_queue constant uuid := 'f0000000-0000-4000-8000-000000000901';
  v_got uuid;
  v_result jsonb;
  v_deal uuid;
  v_deal2 uuid;
  v_row record;
  v_count integer;
BEGIN
  -- Rodízio: um para cada, na ordem, e volta ao primeiro.
  IF pg_temp.lead(1) <> u1 OR pg_temp.lead(2) <> u2 OR pg_temp.lead(3) <> u3 OR pg_temp.lead(4) <> u1 THEN
    RAISE EXCEPTION 'o rodízio não seguiu a ordem da fila';
  END IF;

  -- Pausado na fila é pulado, e o motivo fica no histórico.
  UPDATE public.lead_queue_members SET is_paused = true WHERE queue_id = v_queue AND user_id = u2;
  v_got := pg_temp.lead(5);
  IF v_got <> u3 THEN
    RAISE EXCEPTION 'corretor pausado recebeu lead ou o seguinte não recebeu';
  END IF;
  SELECT a.detail INTO v_row FROM public.lead_assignments a
  JOIN public.deals d ON d.id = a.deal_id
  WHERE d.contact_id = pg_temp.contact(5) AND a.status = 'pending';
  IF NOT v_row.detail -> 'skipped' @> jsonb_build_array(jsonb_build_object('user_id', u2, 'reason', 'paused')) THEN
    RAISE EXCEPTION 'o histórico não guardou quem foi pulado e por quê: %', v_row.detail;
  END IF;
  UPDATE public.lead_queue_members SET is_paused = false WHERE queue_id = v_queue AND user_id = u2;

  -- Indisponível por conta própria é pulado.
  INSERT INTO public.agent_availability (account_id, user_id, is_available) VALUES (v_acc, u1, false);
  IF pg_temp.lead(6) <> u2 THEN
    RAISE EXCEPTION 'corretor indisponível recebeu lead';
  END IF;
  UPDATE public.agent_availability SET is_available = true WHERE user_id = u1;

  -- Teto de leads esperando: u2 e u3 já têm lead sem atendimento.
  UPDATE public.lead_queues SET max_waiting_leads = 1 WHERE id = v_queue;
  UPDATE public.lead_assignments SET status = 'attended' WHERE assigned_user_id = u1 AND status = 'pending';
  IF pg_temp.lead(7) <> u1 THEN
    RAISE EXCEPTION 'o teto de leads esperando não pulou quem estava cheio';
  END IF;
  -- Agora todos estão no teto: bolsão.
  IF pg_temp.lead(8) IS NOT NULL THEN
    RAISE EXCEPTION 'com todos no teto o lead deveria ir para o bolsão';
  END IF;
  SELECT d.id, d.pool_at, d.assigned_to INTO v_row FROM public.deals d WHERE d.contact_id = pg_temp.contact(8);
  IF v_row.pool_at IS NULL OR v_row.assigned_to IS NOT NULL THEN
    RAISE EXCEPTION 'lead sem corretor elegível não entrou no bolsão';
  END IF;
  v_deal := v_row.id;
  UPDATE public.lead_queues SET max_waiting_leads = NULL WHERE id = v_queue;
  UPDATE public.lead_assignments SET status = 'attended' WHERE account_id = v_acc AND status = 'pending';

  -- Bolsão: quem chega primeiro leva; o segundo recebe "já assumido".
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u2, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_result := public.crm_claim_pool_lead(v_deal);
  RESET ROLE;
  IF v_result ->> 'status' <> 'claimed' THEN
    RAISE EXCEPTION 'corretor não conseguiu assumir o lead do bolsão: %', v_result;
  END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u3, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_result := public.crm_claim_pool_lead(v_deal);
  -- Corretor não redistribui lead: só gestor.
  BEGIN
    PERFORM public.crm_distribute_deal(v_deal);
    RAISE EXCEPTION 'um corretor conseguiu redistribuir um lead';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  -- A criação de lead é só do servidor.
  BEGIN
    PERFORM public.crm_create_lead(v_acc, pg_temp.contact(9));
    RAISE EXCEPTION 'um usuário comum conseguiu chamar a criação de lead';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  IF v_result ->> 'status' <> 'taken' THEN
    RAISE EXCEPTION 'o mesmo lead do bolsão foi assumido duas vezes';
  END IF;
  IF (SELECT p.user_id FROM public.deals d JOIN public.profiles p ON p.id = d.assigned_to WHERE d.id = v_deal) <> u2 THEN
    RAISE EXCEPTION 'o lead do bolsão não ficou com quem assumiu primeiro';
  END IF;

  -- Memória: o cliente 2 já é do corretor u2. Novo interesse dele, em
  -- outro imóvel, volta para u2 mesmo fora da vez.
  v_got := pg_temp.lead(2, 'd0000000-0000-4000-8000-000000000901');
  IF v_got IS NOT NULL THEN
    RAISE EXCEPTION 'pedido repetido do mesmo cliente deveria reaproveitar o lead aberto';
  END IF;
  SELECT count(*) INTO v_count FROM public.deals WHERE contact_id = pg_temp.contact(2);
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'pedido repetido do mesmo cliente criou negócio duplicado';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.notifications WHERE type = 'lead_returned' AND user_id = u2) THEN
    RAISE EXCEPTION 'o corretor não foi avisado de que o cliente voltou a pedir contato';
  END IF;
  -- Com o primeiro negócio ligado ao CI-001, o interesse no CI-002 é lead novo.
  v_got := pg_temp.lead(2, 'd0000000-0000-4000-8000-000000000902');
  IF v_got <> u2 THEN
    RAISE EXCEPTION 'a regra de memória não devolveu o cliente ao mesmo corretor';
  END IF;
  SELECT a.kind INTO v_row FROM public.lead_assignments a
  JOIN public.deals d ON d.id = a.deal_id
  WHERE d.contact_id = pg_temp.contact(2) AND a.status = 'pending';
  IF v_row.kind <> 'memory' THEN
    RAISE EXCEPTION 'a decisão por memória não ficou registrada como memória: %', v_row.kind;
  END IF;

  -- Regras diretas, na ordem: bairro leva a um corretor; captador leva
  -- o lead do imóvel que ele trouxe.
  INSERT INTO public.lead_rules (account_id, name, position, neighborhoods, target_type, target_user_id)
  VALUES (v_acc, 'Asa Sul com o corretor 3', 0, ARRAY['asa sul'], 'user', u3);
  INSERT INTO public.lead_rules (account_id, name, position, listing_type, target_type)
  VALUES (v_acc, 'Locação com o captador', 1, 'rent', 'listing_agent');
  IF pg_temp.lead(10, 'd0000000-0000-4000-8000-000000000901') <> u3 THEN
    RAISE EXCEPTION 'a regra de bairro não levou o lead ao corretor da regra';
  END IF;
  IF pg_temp.lead(11, 'd0000000-0000-4000-8000-000000000902') <> u2 THEN
    RAISE EXCEPTION 'a regra do captador não levou o lead a quem captou o imóvel';
  END IF;
  -- Regra que não bate cai na fila padrão.
  IF pg_temp.lead(12) NOT IN (u1, u2, u3) THEN
    RAISE EXCEPTION 'lead sem regra não caiu na fila padrão';
  END IF;
  DELETE FROM public.lead_rules WHERE account_id = v_acc;

  -- Tempo estourado: o lead passa para outro corretor e, depois do
  -- número de repasses (1 nestas checagens), vai para o bolsão.
  UPDATE public.lead_assignments SET status = 'attended' WHERE account_id = v_acc AND status = 'pending';
  v_got := pg_temp.lead(13);
  SELECT id INTO v_deal FROM public.deals WHERE contact_id = pg_temp.contact(13);
  UPDATE public.lead_assignments SET deadline_at = now() - interval '1 minute'
  WHERE deal_id = v_deal AND status = 'pending';
  PERFORM public.crm_distribution_tick();
  SELECT a.assigned_user_id INTO v_row FROM public.lead_assignments a
  WHERE a.deal_id = v_deal AND a.status = 'pending';
  IF v_row.assigned_user_id IS NULL OR v_row.assigned_user_id = v_got THEN
    RAISE EXCEPTION 'lead com tempo estourado não passou para outro corretor';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.notifications WHERE type = 'lead_expired' AND user_id = v_got AND deal_id = v_deal) THEN
    RAISE EXCEPTION 'quem perdeu o lead por tempo não foi avisado';
  END IF;
  UPDATE public.lead_assignments SET deadline_at = now() - interval '1 minute'
  WHERE deal_id = v_deal AND status = 'pending';
  PERFORM public.crm_distribution_tick();
  IF (SELECT pool_at FROM public.deals WHERE id = v_deal) IS NULL THEN
    RAISE EXCEPTION 'lead que esgotou os repasses não foi para o bolsão';
  END IF;

  -- Atendimento: mover de etapa encerra a espera, e a cobrança não repassa.
  v_got := pg_temp.lead(14);
  SELECT id INTO v_deal FROM public.deals WHERE contact_id = pg_temp.contact(14);
  UPDATE public.deals SET stage_id = 'e1000000-0000-4000-8000-000000000902' WHERE id = v_deal;
  IF EXISTS (SELECT 1 FROM public.lead_assignments WHERE deal_id = v_deal AND status = 'pending') THEN
    RAISE EXCEPTION 'mover o negócio de etapa não contou como atendimento';
  END IF;
  IF (SELECT first_attended_at FROM public.deals WHERE id = v_deal) IS NULL THEN
    RAISE EXCEPTION 'o negócio atendido ficou sem a hora do primeiro atendimento';
  END IF;

  -- Alertas: o primeiro vai ao corretor; o segundo também aos gestores.
  v_got := pg_temp.lead(15);
  SELECT id INTO v_deal FROM public.deals WHERE contact_id = pg_temp.contact(15);
  UPDATE public.lead_assignments SET counting_from = now() - interval '16 minutes'
  WHERE deal_id = v_deal AND status = 'pending';
  PERFORM public.crm_distribution_tick();
  IF (SELECT alert_level FROM public.lead_assignments WHERE deal_id = v_deal AND status = 'pending') <> 2 THEN
    RAISE EXCEPTION 'os alertas de espera não subiram de nível';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.notifications WHERE type = 'lead_alert' AND deal_id = v_deal AND user_id = v_got) THEN
    RAISE EXCEPTION 'o corretor não recebeu o alerta de lead esperando';
  END IF;
  IF v_got <> u1 AND NOT EXISTS (SELECT 1 FROM public.notifications WHERE type = 'lead_alert' AND deal_id = v_deal AND user_id = u1) THEN
    RAISE EXCEPTION 'o gestor não recebeu o alerta de lead esperando';
  END IF;
  -- Rodar de novo não repete o alerta.
  SELECT count(*) INTO v_count FROM public.notifications WHERE type = 'lead_alert' AND deal_id = v_deal;
  PERFORM public.crm_distribution_tick();
  IF (SELECT count(*) FROM public.notifications WHERE type = 'lead_alert' AND deal_id = v_deal) <> v_count THEN
    RAISE EXCEPTION 'o mesmo alerta foi enviado duas vezes';
  END IF;

  -- Plantão: fila que exige plantão não entrega a quem está fora dele.
  UPDATE public.lead_assignments SET status = 'attended' WHERE account_id = v_acc AND status = 'pending';
  UPDATE public.lead_queues SET only_on_duty = true WHERE id = v_queue;
  IF pg_temp.lead(16) IS NOT NULL THEN
    RAISE EXCEPTION 'fila de plantão entregou lead a quem não está de plantão';
  END IF;
  INSERT INTO public.agent_shifts (account_id, user_id, weekday, starts_at, ends_at)
  VALUES (v_acc, u3,
          extract(dow FROM (now() AT TIME ZONE 'America/Sao_Paulo'))::smallint, '00:00', '23:59:59');
  IF pg_temp.lead(17) <> u3 THEN
    RAISE EXCEPTION 'fila de plantão não entregou o lead a quem está de plantão';
  END IF;
  UPDATE public.lead_queues SET only_on_duty = false WHERE id = v_queue;

  -- Troca manual de corretor entra no histórico com quem fez.
  SELECT id INTO v_deal FROM public.deals WHERE contact_id = pg_temp.contact(17);
  UPDATE public.deals SET assigned_to = (SELECT id FROM public.profiles WHERE user_id = u1) WHERE id = v_deal;
  IF NOT EXISTS (
    SELECT 1 FROM public.lead_assignments
    WHERE deal_id = v_deal AND kind = 'manual' AND assigned_user_id = u1
  ) OR EXISTS (SELECT 1 FROM public.lead_assignments WHERE deal_id = v_deal AND status = 'pending') THEN
    RAISE EXCEPTION 'a troca manual de corretor não entrou no histórico';
  END IF;

  -- Negócio fechado encerra a espera.
  v_got := pg_temp.lead(18);
  SELECT id INTO v_deal FROM public.deals WHERE contact_id = pg_temp.contact(18);
  UPDATE public.deals SET status = 'lost' WHERE id = v_deal;
  IF EXISTS (SELECT 1 FROM public.lead_assignments WHERE deal_id = v_deal AND status = 'pending') THEN
    RAISE EXCEPTION 'negócio fechado continuou esperando atendimento';
  END IF;

  -- Lead não aponta para contato de outra conta.
  BEGIN
    PERFORM public.crm_create_lead(v_acc, 'c1000000-0000-4000-8000-000000000903');
    RAISE EXCEPTION 'um lead foi criado com o contato de outra conta';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
END
$$;

-- Horário de atendimento: o relógio começa na abertura seguinte.
DO $$
DECLARE
  v_set public.lead_settings;
  v_start timestamptz;
BEGIN
  SELECT * INTO v_set FROM public.lead_settings WHERE account_id = current_setting('ci.account_a')::uuid;
  v_set.business_hours_enabled := true;
  v_set.business_start := '08:00';
  v_set.business_end := '20:00';
  v_set.business_weekdays := '{1,2,3,4,5,6}';
  v_set.timezone := 'America/Sao_Paulo';

  -- Quarta-feira, 10h: dentro do expediente.
  v_start := public.crm_counting_start(v_set, '2030-01-09 10:00-03');
  IF v_start <> '2030-01-09 10:00-03' THEN
    RAISE EXCEPTION 'dentro do expediente o relógio deveria começar na hora: %', v_start;
  END IF;
  -- Quarta-feira, 21h: quinta às 8h.
  v_start := public.crm_counting_start(v_set, '2030-01-09 21:00-03');
  IF v_start <> '2030-01-10 08:00-03' THEN
    RAISE EXCEPTION 'depois do expediente o relógio deveria começar na manhã seguinte: %', v_start;
  END IF;
  -- Quarta-feira, 6h: o mesmo dia às 8h.
  v_start := public.crm_counting_start(v_set, '2030-01-09 06:00-03');
  IF v_start <> '2030-01-09 08:00-03' THEN
    RAISE EXCEPTION 'antes do expediente o relógio deveria começar na abertura: %', v_start;
  END IF;
  -- Domingo, 10h: segunda às 8h.
  v_start := public.crm_counting_start(v_set, '2030-01-13 10:00-03');
  IF v_start <> '2030-01-14 08:00-03' THEN
    RAISE EXCEPTION 'no dia sem expediente o relógio deveria começar no próximo dia útil: %', v_start;
  END IF;

  BEGIN
    UPDATE public.lead_settings SET timezone = 'Marte/Olimpo'
    WHERE account_id = current_setting('ci.account_a')::uuid;
    RAISE EXCEPTION 'um fuso horário inválido foi aceito';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
END
$$;

-- ------------------------------------------------------------
-- 905: corretor só vê os seus
-- ------------------------------------------------------------
CREATE FUNCTION pg_temp.as_user(p_user uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
END $$;

DO $$
DECLARE
  v_acc uuid := current_setting('ci.account_a')::uuid;
  u1 constant uuid := 'a0000000-0000-4000-8000-000000000901';
  u2 constant uuid := 'a0000000-0000-4000-8000-000000000902';
  u3 constant uuid := 'a0000000-0000-4000-8000-000000000904';
  v_total integer;
  v_seen integer;
  v_other integer;
  v_deal uuid;
  v_assignee uuid;
BEGIN
  -- Conversas dos clientes 1 e 2, cada uma com o seu corretor, e uma
  -- tarefa e uma visita de cada.
  INSERT INTO public.conversations (user_id, account_id, contact_id, assigned_agent_id) VALUES
    (u1, v_acc, pg_temp.contact(19), u2),
    (u1, v_acc, pg_temp.contact(20), u3);
  INSERT INTO public.tasks (account_id, title, assigned_to, created_by) VALUES
    (v_acc, 'Tarefa do corretor 2', u2, u1),
    (v_acc, 'Tarefa do corretor 3', u3, u1);
  INSERT INTO public.visits (account_id, property_id, agent_id, created_by, scheduled_at, ends_at) VALUES
    (v_acc, 'd0000000-0000-4000-8000-000000000901', u2, u1, '2031-03-01 10:00+00', '2031-03-01 11:00+00'),
    (v_acc, 'd0000000-0000-4000-8000-000000000902', u3, u1, '2031-03-01 10:00+00', '2031-03-01 11:00+00');

  SELECT count(*) INTO v_total FROM public.deals WHERE account_id = v_acc;

  -- Modo padrão: o corretor vê tudo da conta.
  PERFORM pg_temp.as_user(u2);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_seen FROM public.deals;
  RESET ROLE;
  IF v_seen <> v_total THEN
    RAISE EXCEPTION 'no modo padrão o corretor deveria ver todos os negócios da conta (% de %)', v_seen, v_total;
  END IF;

  UPDATE public.lead_settings SET agent_visibility = 'own' WHERE account_id = v_acc;

  PERFORM pg_temp.as_user(u2);
  SET LOCAL ROLE authenticated;

  SELECT count(*) FILTER (WHERE d.assigned_to IS DISTINCT FROM public.crm_my_profile_id() AND d.pool_at IS NULL),
         count(*)
  INTO v_other, v_seen
  FROM public.deals d;
  IF v_other <> 0 THEN
    RAISE EXCEPTION 'no modo restrito o corretor viu % negócios de colegas', v_other;
  END IF;
  IF v_seen = 0 OR v_seen >= v_total THEN
    RAISE EXCEPTION 'no modo restrito o corretor deveria ver só os dele e o bolsão (viu % de %)', v_seen, v_total;
  END IF;

  IF EXISTS (SELECT 1 FROM public.conversations WHERE assigned_agent_id IS DISTINCT FROM u2) THEN
    RAISE EXCEPTION 'no modo restrito o corretor viu conversa de colega';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.conversations) THEN
    RAISE EXCEPTION 'no modo restrito o corretor deixou de ver a própria conversa';
  END IF;

  -- Contato do colega não aparece; o da própria conversa aparece.
  IF EXISTS (SELECT 1 FROM public.contacts WHERE id = pg_temp.contact(20)) THEN
    RAISE EXCEPTION 'no modo restrito o corretor viu o contato de um colega';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.contacts WHERE id = pg_temp.contact(19)) THEN
    RAISE EXCEPTION 'no modo restrito o corretor deixou de ver o próprio contato';
  END IF;

  IF (SELECT count(*) FROM public.tasks WHERE title LIKE 'Tarefa do corretor%') <> 1 OR (SELECT count(*) FROM public.visits WHERE scheduled_at > '2031-01-01') <> 1 THEN
    RAISE EXCEPTION 'no modo restrito o corretor viu tarefa ou visita de colega';
  END IF;

  -- A fila dos colegas não aparece: nem o lead, nem com quem ele está.
  IF EXISTS (
    SELECT 1 FROM public.lead_assignments a
    WHERE a.assigned_user_id IS DISTINCT FROM u2 AND NOT public.crm_deal_is_mine(a.deal_id)
  ) THEN
    RAISE EXCEPTION 'no modo restrito o corretor viu o histórico de distribuição de colegas';
  END IF;

  -- A carteira de imóveis continua inteira.
  IF (SELECT count(*) FROM public.properties) < 2 THEN
    RAISE EXCEPTION 'no modo restrito o corretor deixou de ver a carteira de imóveis';
  END IF;

  -- Negócio que o corretor cria sem escolher responsável nasce dele.
  INSERT INTO public.deals (user_id, account_id, pipeline_id, stage_id, title, value)
  VALUES (u2, v_acc, 'd1000000-0000-4000-8000-000000000901', 'e1000000-0000-4000-8000-000000000901', 'Negócio do corretor', 0)
  RETURNING id, assigned_to INTO v_deal, v_assignee;
  IF v_assignee IS DISTINCT FROM public.crm_my_profile_id() THEN
    RAISE EXCEPTION 'no modo restrito o negócio criado pelo corretor não ficou com ele';
  END IF;

  RESET ROLE;

  -- O gestor continua vendo tudo.
  PERFORM pg_temp.as_user(u1);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_seen FROM public.deals;
  RESET ROLE;
  IF v_seen <> v_total + 1 THEN
    RAISE EXCEPTION 'no modo restrito o gestor deixou de ver negócios (% de %)', v_seen, v_total + 1;
  END IF;

  -- Quem não é da conta continua sem ver nada dela.
  PERFORM pg_temp.as_user('b0000000-0000-4000-8000-000000000903');
  SET LOCAL ROLE authenticated;
  IF EXISTS (SELECT 1 FROM public.deals WHERE account_id = v_acc)
     OR EXISTS (SELECT 1 FROM public.lead_assignments WHERE account_id = v_acc)
     OR EXISTS (SELECT 1 FROM public.lead_queues WHERE account_id = v_acc)
     OR EXISTS (SELECT 1 FROM public.visits WHERE account_id = v_acc)
     OR EXISTS (SELECT 1 FROM public.tasks WHERE account_id = v_acc) THEN
    RAISE EXCEPTION 'um usuário de outra conta viu dados desta conta';
  END IF;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
END
$$;

-- ------------------------------------------------------------
-- 906 e 907: entradas de lead, fotos e funil por imóvel
-- ------------------------------------------------------------
DO $$
DECLARE
  v_acc uuid := current_setting('ci.account_a')::uuid;
  v_acc_b uuid := current_setting('ci.account_b')::uuid;
  u1 constant uuid := 'a0000000-0000-4000-8000-000000000901';
  u2 constant uuid := 'a0000000-0000-4000-8000-000000000902';
  v_leads integer;
BEGIN
  INSERT INTO public.lead_sources (account_id, name, token_hash, token_prefix)
  VALUES (v_acc, 'Portal', 'hash-de-teste-ci', 'crmimob_in_ci');
  INSERT INTO public.lead_intake_log (account_id, status) VALUES (v_acc, 'created');

  -- Corretor não vê as entradas nem o registro do que chegou.
  PERFORM pg_temp.as_user(u2);
  SET LOCAL ROLE authenticated;
  IF EXISTS (SELECT 1 FROM public.lead_sources) OR EXISTS (SELECT 1 FROM public.lead_intake_log) THEN
    RAISE EXCEPTION 'um corretor viu as entradas de lead ou o registro de envios';
  END IF;
  -- Nem cria entrada direto na tabela: a criação é do servidor.
  BEGIN
    INSERT INTO public.lead_sources (account_id, name, token_hash, token_prefix)
    VALUES (v_acc, 'Forjada', 'hash-forjado', 'crmimob_in_xx');
    RAISE EXCEPTION 'um usuário criou uma entrada de lead direto na tabela';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;

  -- O gestor vê, mas não troca o hash do token pela tela.
  PERFORM pg_temp.as_user(u1);
  SET LOCAL ROLE authenticated;
  IF NOT EXISTS (SELECT 1 FROM public.lead_sources) THEN
    RAISE EXCEPTION 'o gestor não viu a entrada de lead';
  END IF;
  BEGIN
    UPDATE public.lead_sources SET token_hash = 'outro' WHERE account_id = v_acc;
    RAISE EXCEPTION 'o hash do token foi trocado pela sessão do usuário';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  UPDATE public.lead_sources SET is_active = false WHERE account_id = v_acc;

  -- Funil por imóvel: o CI-001 recebeu lead nestas checagens.
  SELECT f.leads INTO v_leads FROM public.crm_property_funnel(90) f
  WHERE f.property_id = 'd0000000-0000-4000-8000-000000000901';
  IF COALESCE(v_leads, 0) < 1 THEN
    RAISE EXCEPTION 'o funil por imóvel não contou os leads do imóvel';
  END IF;
  -- E não traz imóvel de outra conta.
  IF EXISTS (
    SELECT 1 FROM public.crm_property_funnel(90) f
    WHERE f.property_id = 'd0000000-0000-4000-8000-000000000903'
  ) THEN
    RAISE EXCEPTION 'o funil por imóvel mostrou imóvel de outra conta';
  END IF;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);

  -- Foto só entra com o caminho da própria conta e do próprio imóvel.
  INSERT INTO public.property_photos (account_id, property_id, storage_path)
  VALUES (v_acc, 'd0000000-0000-4000-8000-000000000901',
          v_acc::text || '/d0000000-0000-4000-8000-000000000901/foto.jpg');
  BEGIN
    INSERT INTO public.property_photos (account_id, property_id, storage_path)
    VALUES (v_acc, 'd0000000-0000-4000-8000-000000000901',
            v_acc_b::text || '/d0000000-0000-4000-8000-000000000901/foto.jpg');
    RAISE EXCEPTION 'uma foto foi gravada com o caminho de outra conta';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO public.property_photos (account_id, property_id, storage_path)
    VALUES (v_acc, 'd0000000-0000-4000-8000-000000000903',
            v_acc::text || '/d0000000-0000-4000-8000-000000000903/foto.jpg');
    RAISE EXCEPTION 'uma foto foi ligada ao imóvel de outra conta';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
END
$$;

-- Autoria gravada pelo banco: quem cria imóvel, visita, tarefa ou foto
-- fica registrado mesmo quando quem grava não manda o campo. O modo
-- "corretor só vê os seus" usa essa coluna para mostrar o que é dele.
DO $$
DECLARE
  v_acc uuid := current_setting('ci.account_a')::uuid;
  v_missing text;
  v_author uuid;
BEGIN
  SELECT string_agg(c.table_name, ', ') INTO v_missing
  FROM information_schema.columns c
  WHERE c.table_schema = 'public' AND c.column_name = 'created_by'
    AND c.table_name IN ('properties', 'visits', 'tasks', 'property_photos')
    AND c.column_default IS DISTINCT FROM 'auth.uid()';
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'created_by sem o padrão auth.uid() em: %', v_missing;
  END IF;

  PERFORM set_config('request.jwt.claims',
    '{"sub":"a0000000-0000-4000-8000-000000000902","role":"authenticated"}', true);
  SET LOCAL ROLE authenticated;
  INSERT INTO public.tasks (account_id, title) VALUES (v_acc, 'ci: autoria pelo banco')
  RETURNING created_by INTO v_author;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  IF v_author IS DISTINCT FROM 'a0000000-0000-4000-8000-000000000902'::uuid THEN
    RAISE EXCEPTION 'a tarefa criada sem informar o autor não ficou com quem criou';
  END IF;
END
$$;

-- >>> novas checagens entram acima desta linha

ROLLBACK;

\echo crm-imob checks passed
