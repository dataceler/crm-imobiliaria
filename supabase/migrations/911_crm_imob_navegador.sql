-- O que o navegador de cada pessoa consegue pedir ao banco.
--
-- A lista da equipe é de todos (nome, foto e papel), mas o e-mail é o login do colega: só os
-- gestores o veem, pela rota /api/account/members. Até aqui a tela escondia e o banco entregava.
-- Privilégio de coluna: `select *` em profiles passa a ser recusado; as telas pedem as colunas.

REVOKE SELECT ON public.profiles FROM authenticated;
GRANT SELECT (id, user_id, full_name, avatar_url, role, beta_features, created_at, updated_at, account_id, account_role)
  ON public.profiles TO authenticated;

-- As instruções dadas à inteligência artificial são da gestão; a tela do corretor só precisa saber
-- se a resposta automática está ligada, e pergunta isso à rota.
DROP POLICY IF EXISTS ai_configs_select ON public.ai_configs;
CREATE POLICY ai_configs_select ON public.ai_configs FOR SELECT
  USING (is_account_member(account_id, 'admin'::account_role_enum));

NOTIFY pgrst, 'reload schema';
