-- ============================================================
-- 900_crm_imob_moeda_real
--
-- CRM Imob: a moeda padrão passa a ser o real.
--
-- As migrações do CRM Imob começam em 900 para ficarem depois das do
-- projeto de origem (001 a 0xx), que continuam chegando por lá. Ao
-- trazer uma migração nova da origem para um banco que já recebeu as
-- nossas, aplique com `supabase migration up --include-all`.
--
-- O que muda:
--   1. Conta nova nasce com `default_currency = 'BRL'`.
--   2. Negócio novo sem moeda informada nasce em 'BRL'.
--   3. Conta que ainda está no padrão antigo ('USD') e não tem nenhum
--      negócio passa para 'BRL'. Conta com negócio lançado não é
--      tocada: o valor já foi digitado numa moeda e trocar o rótulo
--      mudaria o significado do número.
-- ============================================================

ALTER TABLE accounts
  ALTER COLUMN default_currency SET DEFAULT 'BRL';

ALTER TABLE deals
  ALTER COLUMN currency SET DEFAULT 'BRL';

UPDATE accounts a
   SET default_currency = 'BRL'
 WHERE a.default_currency = 'USD'
   AND NOT EXISTS (SELECT 1 FROM deals d WHERE d.account_id = a.id);
