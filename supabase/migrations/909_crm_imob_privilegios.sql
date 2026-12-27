-- ============================================================
-- 909_crm_imob_privilegios
--
-- CRM Imob: privilégios explícitos das tabelas criadas da 901 à 907.
--
-- A migração 064 da origem deixou os privilégios da API explícitos:
-- usuário autenticado lê e escreve (a RLS decide as linhas), e quem não
-- está autenticado (`anon`) não tem privilégio nenhum. Em alguns bancos
-- o Supabase ainda concede privilégios padrão a `anon` em tabela nova.
-- A RLS já impede que ele leia qualquer linha, mas aqui a porta fica
-- fechada também no privilégio, como nas tabelas da origem.
--
-- As três tabelas em que só o servidor escreve têm a escrita do usuário
-- autenticado retirada de novo, para a ordem em que as migrações rodam
-- não afrouxar isso.
--
-- Idempotente: pode rodar mais de uma vez.
-- ============================================================

REVOKE ALL ON TABLE
  properties, property_photos, visits, tasks,
  lead_settings, lead_queues, lead_queue_members, agent_shifts, agent_availability,
  lead_rules, lead_assignments, lead_sources, lead_intake_log
FROM anon;

REVOKE INSERT, UPDATE, DELETE ON lead_assignments FROM authenticated;
REVOKE INSERT, UPDATE, DELETE ON lead_intake_log FROM authenticated;
REVOKE INSERT, UPDATE ON lead_sources FROM authenticated;
GRANT UPDATE (name, is_active, default_source) ON lead_sources TO authenticated;
