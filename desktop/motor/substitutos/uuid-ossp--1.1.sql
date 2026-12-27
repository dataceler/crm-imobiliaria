-- Substituto em SQL da extensão uuid-ossp. Traz as duas funções que dão para fazer sem o
-- módulo original; as demais (versões 1, 3 e 5) não existem aqui.
\echo Use "CREATE EXTENSION" para carregar este arquivo. \quit

CREATE FUNCTION uuid_nil() RETURNS uuid
LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$ SELECT '00000000-0000-0000-0000-000000000000'::uuid $$;

CREATE FUNCTION uuid_generate_v4() RETURNS uuid
LANGUAGE sql VOLATILE PARALLEL SAFE
AS $$ SELECT gen_random_uuid() $$;
