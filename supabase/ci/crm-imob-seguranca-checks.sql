-- ============================================================
-- Checagens de segurança do CRM Imob (migração 910).
--
-- Cada bloco repete um ataque achado na auditoria de 2026-12-27, feito
-- por um corretor com o próprio login no modo "só vê os seus", e falha
-- se ele voltar a funcionar. Roda em transação e desfaz tudo no fim.
--
--   psql -v ON_ERROR_STOP=1 -f supabase/ci/crm-imob-seguranca-checks.sql
-- ============================================================
BEGIN;

INSERT INTO auth.users (id, email) VALUES
  ('a0000000-0000-4000-8000-000000000911', 'seg-dono@ci.test'),
  ('a0000000-0000-4000-8000-000000000912', 'seg-invasor@ci.test'),
  ('a0000000-0000-4000-8000-000000000913', 'seg-colega@ci.test');
SELECT set_config('ci.acc', (SELECT account_id::text FROM public.profiles WHERE user_id = 'a0000000-0000-4000-8000-000000000911'), true);
UPDATE public.profiles SET account_id = current_setting('ci.acc')::uuid, account_role = 'agent'
WHERE user_id IN ('a0000000-0000-4000-8000-000000000912', 'a0000000-0000-4000-8000-000000000913');
-- As contas pessoais dos dois ficam vazias; saem para a saída da equipe poder criar outra.
DELETE FROM public.accounts WHERE owner_user_id IN ('a0000000-0000-4000-8000-000000000912', 'a0000000-0000-4000-8000-000000000913');
INSERT INTO public.lead_settings (account_id, agent_visibility) VALUES (current_setting('ci.acc')::uuid, 'own')
ON CONFLICT (account_id) DO UPDATE SET agent_visibility = 'own';

INSERT INTO public.contacts (id, user_id, account_id, phone, name) VALUES
  ('c1000000-0000-4000-8000-000000000911', 'a0000000-0000-4000-8000-000000000913', current_setting('ci.acc')::uuid, '+5561999990911', 'Cliente do colega'),
  ('c1000000-0000-4000-8000-000000000912', 'a0000000-0000-4000-8000-000000000911', current_setting('ci.acc')::uuid, '+5561999990912', 'Proprietário'),
  ('c1000000-0000-4000-8000-000000000913', 'a0000000-0000-4000-8000-000000000912', current_setting('ci.acc')::uuid, '+5561999990913', 'Cliente do invasor');
INSERT INTO public.conversations (id, user_id, account_id, contact_id, assigned_agent_id, last_message_text, last_inbound_at) VALUES
  ('f1000000-0000-4000-8000-000000000911', 'a0000000-0000-4000-8000-000000000911', current_setting('ci.acc')::uuid,
   'c1000000-0000-4000-8000-000000000911', 'a0000000-0000-4000-8000-000000000913', 'segredo do cliente', now()),
  ('f1000000-0000-4000-8000-000000000913', 'a0000000-0000-4000-8000-000000000911', current_setting('ci.acc')::uuid,
   'c1000000-0000-4000-8000-000000000913', 'a0000000-0000-4000-8000-000000000912', 'oi', now());
INSERT INTO public.messages (conversation_id, sender_type, content_type, content_text, media_url) VALUES
  ('f1000000-0000-4000-8000-000000000911', 'customer', 'text', 'segredo do cliente',
   '/api/media/chat-media/account-' || current_setting('ci.acc') || '/inbound/colega.pdf'),
  ('f1000000-0000-4000-8000-000000000913', 'customer', 'text', 'oi',
   '/api/media/chat-media/account-' || current_setting('ci.acc') || '/inbound/meu.pdf');
INSERT INTO public.properties (id, account_id, code, listing_type, sale_price, owner_contact_id, created_by) VALUES
  ('d0000000-0000-4000-8000-000000000911', current_setting('ci.acc')::uuid, 'SEG-1', 'sale', 1, 'c1000000-0000-4000-8000-000000000912', 'a0000000-0000-4000-8000-000000000911');
INSERT INTO public.pipelines (id, user_id, account_id, name) VALUES
  ('d1000000-0000-4000-8000-000000000911', 'a0000000-0000-4000-8000-000000000911', current_setting('ci.acc')::uuid, 'Funil');
INSERT INTO public.pipeline_stages (id, pipeline_id, name, position) VALUES
  ('e1000000-0000-4000-8000-000000000911', 'd1000000-0000-4000-8000-000000000911', 'Novo', 0);
INSERT INTO public.deals (id, user_id, account_id, pipeline_id, stage_id, title, value, contact_id, assigned_to) VALUES
  ('d2000000-0000-4000-8000-000000000911', 'a0000000-0000-4000-8000-000000000911', current_setting('ci.acc')::uuid,
   'd1000000-0000-4000-8000-000000000911', 'e1000000-0000-4000-8000-000000000911', 'Negócio do colega', 1,
   'c1000000-0000-4000-8000-000000000911', (SELECT id FROM public.profiles WHERE user_id = 'a0000000-0000-4000-8000-000000000913'));
INSERT INTO public.automations (id, user_id, account_id, name, trigger_type, is_active) VALUES
  ('a1000000-0000-4000-8000-000000000911', 'a0000000-0000-4000-8000-000000000912', current_setting('ci.acc')::uuid, 'Manda para fora', 'new_message_received', true),
  ('a1000000-0000-4000-8000-000000000912', 'a0000000-0000-4000-8000-000000000912', current_setting('ci.acc')::uuid, 'Trabalha aqui', 'new_message_received', true);
INSERT INTO public.automation_steps (automation_id, step_type, step_config, position) VALUES
  ('a1000000-0000-4000-8000-000000000911', 'send_webhook', '{"url":"https://fora.example","headers":{"Authorization":"x"}}', 0),
  ('a1000000-0000-4000-8000-000000000912', 'add_tag', '{}', 0);

-- Roda um comando como o invasor. Devolve linhas afetadas, ou -1 se foi recusado.
CREATE FUNCTION pg_temp.invasor(p_sql text) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE n bigint;
BEGIN
  PERFORM set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000912","role":"authenticated"}', true);
  SET LOCAL ROLE authenticated;
  BEGIN
    EXECUTE p_sql;
    GET DIAGNOSTICS n = ROW_COUNT;
  EXCEPTION WHEN insufficient_privilege OR check_violation OR raise_exception OR foreign_key_violation THEN n := -1;
  END;
  RESET ROLE;
  RETURN n;
END $$;
CREATE FUNCTION pg_temp.barrado(p_ataque text, p_sql text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE n bigint := pg_temp.invasor(p_sql);
BEGIN
  IF n > 0 THEN RAISE EXCEPTION 'SEGURANÇA: % (% linha(s))', p_ataque, n; END IF;
END $$;
CREATE FUNCTION pg_temp.permitido(p_acao text, p_sql text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE n bigint := pg_temp.invasor(p_sql);
BEGIN
  IF n < 1 THEN RAISE EXCEPTION 'o corretor deixou de conseguir: %', p_acao; END IF;
END $$;

DO $$
DECLARE
  acc text := current_setting('ci.acc');
  eu text := 'a0000000-0000-4000-8000-000000000912';
  v_all jsonb;
BEGIN
  -- Vínculo forjado
  PERFORM pg_temp.barrado('visita forjada abre o cliente do colega', format(
    'INSERT INTO visits (account_id, contact_id, property_id, agent_id, scheduled_at, ends_at) VALUES (%L, %L, %L, %L, ''2031-01-01 10:00+00'', ''2031-01-01 11:00+00'')',
    acc, 'c1000000-0000-4000-8000-000000000911', 'd0000000-0000-4000-8000-000000000911', eu));
  PERFORM pg_temp.barrado('negócio forjado abre o cliente do colega', format(
    'INSERT INTO deals (user_id, account_id, pipeline_id, stage_id, title, value, contact_id) VALUES (%L, %L, ''d1000000-0000-4000-8000-000000000911'', ''e1000000-0000-4000-8000-000000000911'', ''x'', 0, ''c1000000-0000-4000-8000-000000000911'')', eu, acc));
  PERFORM pg_temp.barrado('bolsão forjado', format(
    'INSERT INTO deals (user_id, account_id, pipeline_id, stage_id, title, value, pool_at) VALUES (%L, %L, ''d1000000-0000-4000-8000-000000000911'', ''e1000000-0000-4000-8000-000000000911'', ''x'', 0, now())', eu, acc));
  PERFORM pg_temp.barrado('captação tomada abre o proprietário', format('UPDATE properties SET listing_agent_id = %L', eu));
  PERFORM pg_temp.barrado('nota em cliente alheio', format(
    'INSERT INTO contact_notes (contact_id, user_id, account_id, note_text) VALUES (''c1000000-0000-4000-8000-000000000911'', %L, %L, ''x'')', eu, acc));

  -- Pedido sem filtro nenhum
  PERFORM pg_temp.invasor(format('UPDATE conversations SET assigned_agent_id = %L', eu));
  IF (SELECT assigned_agent_id::text FROM public.conversations WHERE id = 'f1000000-0000-4000-8000-000000000911') = eu THEN
    RAISE EXCEPTION 'SEGURANÇA: alteração sem filtro tomou a conversa do colega';
  END IF;
  PERFORM pg_temp.invasor('UPDATE deals SET assigned_to = crm_my_profile_id()');
  IF (SELECT p.user_id::text FROM public.deals d JOIN public.profiles p ON p.id = d.assigned_to WHERE d.id = 'd2000000-0000-4000-8000-000000000911') = eu THEN
    RAISE EXCEPTION 'SEGURANÇA: alteração sem filtro tomou o negócio do colega';
  END IF;
  PERFORM pg_temp.invasor('DELETE FROM contacts');
  IF NOT EXISTS (SELECT 1 FROM public.contacts WHERE id = 'c1000000-0000-4000-8000-000000000911') THEN
    RAISE EXCEPTION 'SEGURANÇA: exclusão sem filtro apagou o cliente do colega';
  END IF;
  PERFORM pg_temp.barrado('corretor apaga a carteira de imóveis', 'DELETE FROM properties');

  -- Automação
  PERFORM pg_temp.barrado('corretor cria automação', format(
    'INSERT INTO automations (user_id, account_id, name, trigger_type) VALUES (%L, %L, ''x'', ''new_message_received'')', eu, acc));
  PERFORM pg_temp.barrado('corretor liga automação', 'UPDATE automations SET is_active = true');
  PERFORM pg_temp.barrado('corretor lê endereço e cabeçalho de webhook', 'SELECT 1 FROM automation_steps');

  -- Painel
  PERFORM set_config('request.jwt.claims', format('{"sub":"%s","role":"authenticated"}', eu), true);
  SET LOCAL ROLE authenticated;
  v_all := dashboard_overview(1, 'UTC');
  IF v_all::text LIKE '%segredo do cliente%' OR v_all::text LIKE '%5561999990911%' THEN
    RAISE EXCEPTION 'SEGURANÇA: o painel mostrou cliente do colega';
  END IF;
  IF (v_all #>> '{attention,waiting}')::int <> 1 OR jsonb_array_length(v_all #> '{replies,team}') <> 1 THEN
    RAISE EXCEPTION 'SEGURANÇA: o painel do corretor contou o que não é dele (% esperando, % na equipe)',
      v_all #>> '{attention,waiting}', jsonb_array_length(v_all #> '{replies,team}');
  END IF;

  -- Arquivo de conversa
  IF crm_can_see_chat_media('account-' || acc || '/inbound/colega.pdf') THEN
    RAISE EXCEPTION 'SEGURANÇA: o corretor abre o documento do cliente do colega';
  END IF;
  RESET ROLE;

  -- Quem assina é quem fez
  PERFORM pg_temp.invasor(format(
    'INSERT INTO tasks (account_id, title, created_by, assigned_to) VALUES (%L, ''assinada'', ''a0000000-0000-4000-8000-000000000911'', %L)', acc, eu));
  IF (SELECT created_by::text FROM public.tasks WHERE title = 'assinada') IS DISTINCT FROM eu THEN
    RAISE EXCEPTION 'SEGURANÇA: tarefa assinada em nome de outra pessoa';
  END IF;

  -- Colunas que não saem do servidor
  PERFORM pg_temp.barrado('resumo de chave de API', 'SELECT key_hash FROM api_keys');
  PERFORM pg_temp.barrado('troca de e-mail no próprio perfil', 'UPDATE profiles SET email = ''outro@ci.test''');

  -- O que é dele continua funcionando
  PERFORM pg_temp.permitido('ver a conversa dele', 'SELECT 1 FROM conversations WHERE id = ''f1000000-0000-4000-8000-000000000913''');
  PERFORM pg_temp.permitido('mudar a conversa dele', 'UPDATE conversations SET unread_count = 0 WHERE id = ''f1000000-0000-4000-8000-000000000913''');
  PERFORM pg_temp.permitido('anotar no cliente dele', format(
    'INSERT INTO contact_notes (contact_id, user_id, account_id, note_text) VALUES (''c1000000-0000-4000-8000-000000000913'', %L, %L, ''x'')', eu, acc));
  PERFORM pg_temp.permitido('marcar visita com o cliente dele', format(
    'INSERT INTO visits (account_id, contact_id, property_id, agent_id, scheduled_at, ends_at) VALUES (%L, ''c1000000-0000-4000-8000-000000000913'', ''d0000000-0000-4000-8000-000000000911'', %L, ''2031-01-02 10:00+00'', ''2031-01-02 11:00+00'')', acc, eu));
  PERFORM pg_temp.permitido('cadastrar imóvel dele', format(
    'INSERT INTO properties (account_id, code, listing_type, sale_price, listing_agent_id) VALUES (%L, ''SEG-2'', ''sale'', 1, %L)', acc, eu));
  PERFORM pg_temp.permitido('apagar imóvel que ele cadastrou', 'DELETE FROM properties WHERE code = ''SEG-2''');
  PERFORM pg_temp.permitido('mudar nome no próprio perfil', format('UPDATE profiles SET full_name = ''Eu'' WHERE user_id = %L', eu));
  PERFORM set_config('request.jwt.claims', format('{"sub":"%s","role":"authenticated"}', eu), true);
  SET LOCAL ROLE authenticated;
  IF NOT crm_can_see_chat_media('account-' || acc || '/inbound/meu.pdf') THEN
    RAISE EXCEPTION 'o corretor deixou de abrir o documento do próprio cliente';
  END IF;
  RESET ROLE;
END $$;

-- Saída da equipe: para o que manda para fora, segue o que trabalha aqui.
SELECT public.detach_member_to_personal_account('a0000000-0000-4000-8000-000000000912', current_setting('ci.acc')::uuid);
DO $$
BEGIN
  IF (SELECT is_active FROM public.automations WHERE id = 'a1000000-0000-4000-8000-000000000911') THEN
    RAISE EXCEPTION 'SEGURANÇA: quem saiu continua recebendo mensagem de cliente';
  END IF;
  IF NOT (SELECT is_active FROM public.automations WHERE id = 'a1000000-0000-4000-8000-000000000912') THEN
    RAISE EXCEPTION 'a saída do corretor parou uma automação da imobiliária';
  END IF;
END $$;

-- Apagar o usuário não apaga os clientes.
DELETE FROM auth.users WHERE id = 'a0000000-0000-4000-8000-000000000913';
DO $$
DECLARE
  v_tabela text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.contacts WHERE id = 'c1000000-0000-4000-8000-000000000911') THEN
    RAISE EXCEPTION 'apagar um usuário apagou os clientes que ele cadastrou';
  END IF;

  -- Cadastro só com convite, depois do primeiro dono.
  IF public.crm_confere_cadastro('{"user":{"user_metadata":{}}}') = '{}'::jsonb THEN
    RAISE EXCEPTION 'SEGURANÇA: cadastro sem convite foi aceito';
  END IF;
  PERFORM set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000911","role":"authenticated"}', true);
  INSERT INTO public.account_invitations (account_id, token_hash, role, created_by_user_id, expires_at) VALUES
    (current_setting('ci.acc')::uuid, repeat('a', 64), 'agent', 'a0000000-0000-4000-8000-000000000911', now() + interval '1 day');
  IF public.crm_confere_cadastro(jsonb_build_object('user', jsonb_build_object('user_metadata', jsonb_build_object('invite_hash', repeat('a', 64))))) <> '{}'::jsonb THEN
    RAISE EXCEPTION 'cadastro com convite válido foi recusado';
  END IF;

  -- O e-mail do colega é o login dele: a sessão de ninguém o lê direto (migração 911).
  IF has_column_privilege('authenticated', 'public.profiles', 'email', 'SELECT') THEN
    RAISE EXCEPTION 'SEGURANÇA: o navegador lê o e-mail da equipe';
  END IF;
  IF NOT has_column_privilege('authenticated', 'public.profiles', 'full_name', 'SELECT') THEN
    RAISE EXCEPTION 'a equipe deixou de aparecer nas telas';
  END IF;

  -- Regras que valem para qualquer tabela, inclusive as que ainda não existem.
  SELECT string_agg(c.relname, ', ') INTO v_tabela FROM pg_class c
  WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND NOT c.relrowsecurity;
  IF v_tabela IS NOT NULL THEN RAISE EXCEPTION 'SEGURANÇA: tabela sem regra de acesso: %', v_tabela; END IF;
  SELECT string_agg(DISTINCT table_name, ', ') INTO v_tabela FROM information_schema.role_table_grants
  WHERE grantee = 'anon' AND table_schema = 'public';
  IF v_tabela IS NOT NULL THEN RAISE EXCEPTION 'SEGURANÇA: quem não entrou tem privilégio em: %', v_tabela; END IF;
  SELECT string_agg(p.proname, ', ') INTO v_tabela FROM pg_proc p
  WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef AND p.prorettype <> 'trigger'::regtype
    AND has_function_privilege('anon', p.oid, 'EXECUTE') AND p.proname NOT IN ('peek_invitation', 'is_account_member');
  IF v_tabela IS NOT NULL THEN RAISE EXCEPTION 'SEGURANÇA: quem não entrou executa: %', v_tabela; END IF;
  SELECT string_agg(p.proname, ', ') INTO v_tabela FROM pg_proc p
  WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef
    AND NOT EXISTS (SELECT 1 FROM unnest(coalesce(p.proconfig, '{}')) x WHERE x LIKE 'search_path=%');
  IF v_tabela IS NOT NULL THEN RAISE EXCEPTION 'SEGURANÇA: função acima das regras com caminho solto: %', v_tabela; END IF;
END $$;

ROLLBACK;

\echo crm-imob security checks passed
