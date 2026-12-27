-- Prepara um banco PostgreSQL comum para receber o CRM Imob sem Docker.
--
-- Roda uma vez, logo depois do initdb, com o superusuário `supabase_admin`.
-- Cria os papéis, os esquemas e os privilégios padrão que a imagem de banco
-- da Supabase traz prontos e que o login (auth), a API (PostgREST), os
-- arquivos (storage) e as migrações do CRM esperam encontrar. Escrito a
-- partir da leitura dos roteiros de inicialização daquela imagem; só entra o
-- que o CRM usa (nada de pg_graphql, pgsodium, pg_net ou supautils).
--
-- Variáveis do psql: :'senha' (uma senha só para todos os papéis de serviço;
-- o banco escuta apenas em 127.0.0.1).

\set ON_ERROR_STOP on

create publication supabase_realtime;

create schema if not exists extensions;
create extension if not exists "uuid-ossp" with schema extensions;
create extension if not exists pgcrypto with schema extensions;

-- Papéis da API: o PostgREST entra como `authenticator` e troca para um dos três.
create role anon nologin noinherit;
create role authenticated nologin noinherit;
create role service_role nologin noinherit bypassrls;
create role authenticator noinherit login password :'senha';
grant anon, authenticated, service_role to authenticator;

-- Dono das tabelas do CRM. É com ele que as migrações rodam.
create role postgres superuser login createdb createrole replication bypassrls password :'senha';

create role dashboard_user nosuperuser createdb createrole replication;

grant usage on schema public to postgres, anon, authenticated, service_role;
grant usage on schema extensions to postgres, anon, authenticated, service_role;

-- Privilégios padrão do esquema public, iguais aos da imagem da Supabase:
-- as migrações do CRM contam com eles e fecham o que precisa ser fechado.
alter default privileges for role supabase_admin in schema public grant all on tables to postgres, anon, authenticated, service_role;
alter default privileges for role supabase_admin in schema public grant all on functions to postgres, anon, authenticated, service_role;
alter default privileges for role supabase_admin in schema public grant all on sequences to postgres, anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant all on tables to postgres, anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant all on functions to postgres, anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant all on sequences to postgres, anon, authenticated, service_role;

alter role anon set statement_timeout = '3s';
alter role authenticated set statement_timeout = '8s';
alter role authenticator set statement_timeout = '8s';
alter role authenticator set lock_timeout = '8s';

alter role supabase_admin set search_path to "$user", public, auth, extensions;
alter role postgres set search_path to "$user", public, extensions;

-- Login (auth): o serviço cria as próprias tabelas ao subir.
create role supabase_auth_admin noinherit createrole login noreplication password :'senha';
create schema if not exists auth authorization supabase_auth_admin;
grant usage on schema auth to anon, authenticated, service_role, postgres;
alter role supabase_auth_admin set search_path = auth;
alter default privileges for role supabase_auth_admin in schema auth grant all on tables to postgres, dashboard_user;
alter default privileges for role supabase_auth_admin in schema auth grant all on sequences to postgres, dashboard_user;
alter default privileges for role supabase_auth_admin in schema auth grant execute on functions to postgres, dashboard_user;

-- Arquivos (storage): idem.
create role supabase_storage_admin noinherit createrole login noreplication password :'senha';
create schema if not exists storage authorization supabase_storage_admin;
grant usage on schema storage to postgres, anon, authenticated, service_role;
alter role supabase_storage_admin set search_path = storage;
alter default privileges for role supabase_storage_admin in schema storage grant all on tables to postgres, anon, authenticated, service_role;
alter default privileges for role supabase_storage_admin in schema storage grant all on functions to postgres, anon, authenticated, service_role;
alter default privileges for role supabase_storage_admin in schema storage grant all on sequences to postgres, anon, authenticated, service_role;
-- O serviço de arquivos troca de papel para conferir as regras de acesso de quem pediu.
grant anon, authenticated, service_role to supabase_storage_admin;
grant authenticator to supabase_storage_admin;

grant supabase_auth_admin, supabase_storage_admin to postgres;

-- Os dois serviços criam e ajustam os próprios esquemas ao subir.
grant create on database postgres to supabase_auth_admin, supabase_storage_admin;
