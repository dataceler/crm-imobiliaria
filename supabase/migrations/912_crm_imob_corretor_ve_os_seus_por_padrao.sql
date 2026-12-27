-- Instalação nova já começa com "o corretor vê só o que é dele". Abrir a carteira para a equipe toda
-- passa a ser uma escolha do gestor (Leads, Ajustes), não o ponto de partida.
--
-- Quem já usa o CRM não muda: cada conta existente fica com a escolha que tem, gravada antes da troca
-- do padrão.

INSERT INTO public.lead_settings (account_id)
SELECT id FROM public.accounts
ON CONFLICT (account_id) DO NOTHING;

ALTER TABLE public.lead_settings ALTER COLUMN agent_visibility SET DEFAULT 'own';

-- Conta sem ajuste gravado vale o padrão: restrito.
CREATE OR REPLACE FUNCTION public.crm_sees_all(p_account uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM profiles p
    WHERE p.user_id = auth.uid()
      AND p.account_id = p_account
      AND (
        p.account_role <> 'agent'
        OR EXISTS (
          SELECT 1 FROM lead_settings s
          WHERE s.account_id = p_account AND s.agent_visibility = 'all'
        )
      )
  );
$$;
