-- ============================================================
-- 907_crm_imob_fotos_e_funil_por_imovel
--
-- CRM Imob: fotos do imóvel e o funil por imóvel.
--
-- Fotos
--   Os arquivos ficam no balde privado `property-photos`, no caminho
--   <conta>/<imóvel>/<arquivo>. A tabela `property_photos` guarda a
--   ordem; a foto de posição 0 é a capa. Quem é da conta lê; corretor
--   ou acima envia e apaga. O arquivo é servido por endereço assinado,
--   que vence: não existe link público de foto.
--
-- Funil por imóvel
--   `crm_property_funnel(dias)` devolve, para cada imóvel, quantos
--   leads chegaram no período, quantas visitas estão marcadas e
--   quantas aconteceram. É a pergunta "qual imóvel recebe lead e não
--   recebe visita". A função roda com a permissão de quem chama: no
--   modo "corretor só vê os seus" cada um enxerga a parte dele.
--
-- Idempotente: pode rodar mais de uma vez.
-- ============================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'property-photos', 'property-photos', false, 8388608,
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
SET public = false,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

-- A primeira pasta do caminho é a conta. O texto é comparado como
-- texto: um caminho torto não derruba a consulta com erro de conversão.
DROP POLICY IF EXISTS "Members can read property photos" ON storage.objects;
CREATE POLICY "Members can read property photos"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'property-photos'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND p.account_id::text = (storage.foldername(name))[1]
    )
  );

DROP POLICY IF EXISTS "Agents can upload property photos" ON storage.objects;
CREATE POLICY "Agents can upload property photos"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'property-photos'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND p.account_id::text = (storage.foldername(name))[1]
        AND p.account_role IN ('owner', 'admin', 'agent')
    )
  );

DROP POLICY IF EXISTS "Agents can delete property photos" ON storage.objects;
CREATE POLICY "Agents can delete property photos"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'property-photos'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND p.account_id::text = (storage.foldername(name))[1]
        AND p.account_role IN ('owner', 'admin', 'agent')
    )
  );

CREATE TABLE IF NOT EXISTS property_photos (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id   uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  property_id  uuid NOT NULL,
  -- Caminho dentro do balde `property-photos`.
  storage_path text NOT NULL UNIQUE,
  position     integer NOT NULL DEFAULT 0,
  created_by   uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT property_photos_property_fkey
    FOREIGN KEY (property_id, account_id)
    REFERENCES properties(id, account_id) ON DELETE CASCADE,
  -- O caminho tem de estar na pasta da própria conta e do próprio imóvel.
  CONSTRAINT property_photos_path_scope
    CHECK (storage_path LIKE account_id::text || '/' || property_id::text || '/%')
);

-- Quem criou fica gravado pelo banco, mesmo quando quem grava não informa
-- (integração, API). O modo "corretor só vê os seus" depende disso.
ALTER TABLE property_photos ALTER COLUMN created_by SET DEFAULT auth.uid();

CREATE INDEX IF NOT EXISTS idx_property_photos_property
  ON property_photos (property_id, position);
CREATE INDEX IF NOT EXISTS idx_property_photos_account ON property_photos (account_id);

ALTER TABLE property_photos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS property_photos_select ON property_photos;
CREATE POLICY property_photos_select ON property_photos FOR SELECT
  USING (is_account_member(account_id));
DROP POLICY IF EXISTS property_photos_insert ON property_photos;
CREATE POLICY property_photos_insert ON property_photos FOR INSERT
  WITH CHECK (is_account_member(account_id, 'agent'));
DROP POLICY IF EXISTS property_photos_update ON property_photos;
CREATE POLICY property_photos_update ON property_photos FOR UPDATE
  USING (is_account_member(account_id, 'agent'))
  WITH CHECK (is_account_member(account_id, 'agent'));
DROP POLICY IF EXISTS property_photos_delete ON property_photos;
CREATE POLICY property_photos_delete ON property_photos FOR DELETE
  USING (is_account_member(account_id, 'agent'));

-- ------------------------------------------------------------
-- Funil por imóvel
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION crm_property_funnel(p_days integer DEFAULT 90)
RETURNS TABLE (
  property_id      uuid,
  leads            integer,
  open_leads       integer,
  visits_upcoming  integer,
  visits_done      integer,
  visits_no_show   integer,
  won              integer,
  last_lead_at     timestamptz,
  last_visit_at    timestamptz
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH period AS (
    SELECT now() - make_interval(days => LEAST(GREATEST(COALESCE(p_days, 90), 1), 3650)) AS since
  )
  SELECT
    p.id,
    COALESCE(d.leads, 0)::integer,
    COALESCE(d.open_leads, 0)::integer,
    COALESCE(v.upcoming, 0)::integer,
    COALESCE(v.done, 0)::integer,
    COALESCE(v.no_show, 0)::integer,
    COALESCE(d.won, 0)::integer,
    d.last_lead_at,
    v.last_visit_at
  FROM properties p
  CROSS JOIN period
  LEFT JOIN LATERAL (
    SELECT
      count(*) FILTER (WHERE COALESCE(x.received_at, x.created_at) >= period.since) AS leads,
      count(*) FILTER (WHERE x.status = 'open') AS open_leads,
      count(*) FILTER (WHERE x.status = 'won' AND x.closed_at >= period.since) AS won,
      max(COALESCE(x.last_lead_at, x.received_at, x.created_at)) AS last_lead_at
    FROM deals x
    WHERE x.property_id = p.id
  ) d ON true
  LEFT JOIN LATERAL (
    SELECT
      count(*) FILTER (WHERE y.status IN ('scheduled', 'confirmed') AND y.scheduled_at >= now()) AS upcoming,
      count(*) FILTER (WHERE y.status = 'done' AND y.scheduled_at >= period.since) AS done,
      count(*) FILTER (WHERE y.status = 'no_show' AND y.scheduled_at >= period.since) AS no_show,
      max(y.scheduled_at) FILTER (WHERE y.status = 'done') AS last_visit_at
    FROM visits y
    WHERE y.property_id = p.id
  ) v ON true;
$$;

ALTER FUNCTION crm_property_funnel(integer) OWNER TO postgres;
REVOKE ALL ON FUNCTION crm_property_funnel(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION crm_property_funnel(integer) TO authenticated, service_role;
