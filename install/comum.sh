#!/usr/bin/env bash
# Funções usadas por install.sh, update.sh, backup.sh, restore.sh e redefinir-senha.sh.
# Não é para rodar sozinho.

# Git Bash (Windows) converte caminhos que começam com "/" nos argumentos; isto desliga.
export MSYS_NO_PATHCONV=1

AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RAIZ="$(cd "$AQUI/.." && pwd)"
ENV_ARQ="$AQUI/.env"
MIGRACOES="$RAIZ/supabase/migrations"
PROJETO_PADRAO="crm-imob-instalacao"
PORTA_INTERNA_APP=13000

# Esquemas que pertencem ao Supabase e são recriados pela própria imagem ou pelos serviços.
# Tudo que não está nesta lista entra no backup.
ESQUEMAS_DO_SUPABASE="'information_schema','extensions','graphql','graphql_public','net','pgbouncer','pgsodium','pgsodium_masks','realtime','_realtime','supabase_functions','vault','cron','pgtle','pgmq','_analytics','_supavisor','dbdev','repack','tiger','tiger_data','topology'"

dizer() { printf '%s\n' "$*"; }
passo() { printf '\n==> %s\n' "$*"; }
aviso() { printf 'AVISO: %s\n' "$*" >&2; }
falhar() {
  printf '\nERRO: %s\n' "$*" >&2
  exit 1
}

# ------------------------------------------------------------------------------------------
# Docker
# ------------------------------------------------------------------------------------------

conferir_docker() {
  command -v docker >/dev/null 2>&1 ||
    falhar "o Docker não foi encontrado. Instale o Docker Desktop (Windows e Mac) ou o Docker Engine (Linux) e abra este terminal de novo. Veja docs/instalacao.md."
  docker info >/dev/null 2>&1 ||
    falhar "o Docker está instalado, mas não está rodando. Abra o Docker Desktop, espere ele terminar de iniciar e rode de novo."
  local versao maior menor
  versao="$(docker compose version --short 2>/dev/null || true)"
  [ -n "$versao" ] ||
    falhar "o comando 'docker compose' não existe nesta máquina. Atualize o Docker Desktop ou instale o plugin docker-compose-plugin."
  versao="${versao#v}"
  maior="${versao%%.*}"
  menor="${versao#*.}"
  menor="${menor%%.*}"
  if [ "$maior" -lt 2 ] || { [ "$maior" -eq 2 ] && [ "$menor" -lt 24 ]; }; then
    falhar "o Docker Compose desta máquina é o $versao. É preciso o 2.24 ou mais novo: atualize o Docker."
  fi
}

# docker compose sempre a partir desta pasta, para pegar o docker-compose.yml e o .env daqui.
dc() { (cd "$AQUI" && docker compose "$@"); }

# ------------------------------------------------------------------------------------------
# Arquivo .env: leitura e gravação sem mostrar valores na tela
# ------------------------------------------------------------------------------------------

# env_ler_de ARQUIVO CHAVE: devolve o valor (sem aspas em volta) ou vazio.
env_ler_de() {
  [ -f "$1" ] || return 0
  local linha
  linha="$(grep -E "^$2=" "$1" | tail -n 1 || true)"
  linha="${linha#*=}"
  linha="${linha%$'\r'}"
  case "$linha" in
    \"*\") linha="${linha#\"}"; linha="${linha%\"}" ;;
    \'*\') linha="${linha#\'}"; linha="${linha%\'}" ;;
  esac
  printf '%s' "$linha"
}

# env_ler CHAVE: o mesmo, no .env desta instalação.
env_ler() { env_ler_de "$ENV_ARQ" "$1"; }

# env_tem CHAVE: verdadeiro se a chave existe e não está vazia.
env_tem() { [ -n "$(env_ler "$1")" ]; }

# env_gravar CHAVE VALOR: troca a linha da chave ou acrescenta no fim. O valor passa pelo
# ambiente, não pela linha de comando.
env_gravar() {
  local chave="$1" tmp
  tmp="$(mktemp "$AQUI/.env.tmp.XXXXXX")"
  CRM_ENV_VALOR="$2" awk -v chave="$chave" '
    BEGIN { feito = 0 }
    index($0, chave "=") == 1 { if (!feito) { print chave "=" ENVIRON["CRM_ENV_VALOR"]; feito = 1 }; next }
    { print }
    END { if (!feito) print chave "=" ENVIRON["CRM_ENV_VALOR"] }
  ' "$ENV_ARQ" >"$tmp"
  chmod 600 "$tmp"
  mv "$tmp" "$ENV_ARQ"
}

exigir_env() {
  [ -f "$ENV_ARQ" ] || falhar "não achei $ENV_ARQ. Rode ./install.sh primeiro."
  chmod 600 "$ENV_ARQ" 2>/dev/null || true
  # O nome do projeto gravado na instalação vale sobre o que estiver no terminal, para um
  # comando nunca mexer em outra pilha do Docker por engano.
  local projeto
  projeto="$(env_ler COMPOSE_PROJECT_NAME)"
  [ -n "$projeto" ] || falhar "o .env não tem COMPOSE_PROJECT_NAME. Rode ./install.sh de novo."
  export COMPOSE_PROJECT_NAME="$projeto"
}

# ------------------------------------------------------------------------------------------
# Banco
# ------------------------------------------------------------------------------------------

# psql dentro do contêiner do banco. Conexão local (127.0.0.1), que a imagem aceita sem senha.
# Uso: psql_db PAPEL [argumentos do psql...]
psql_db() {
  local papel="$1"
  shift
  dc exec -T db psql -v ON_ERROR_STOP=1 -X -q -U "$papel" -h 127.0.0.1 -d postgres "$@"
}

subir_e_esperar() {
  # Sobe os serviços pedidos e espera ficarem saudáveis.
  dc up -d --wait --wait-timeout "${ESPERA_SEGUNDOS:-420}" "$@"
}

esperar_esquemas() {
  # As migrações do aplicativo dependem das tabelas que o auth e o storage criam ao subir.
  local tentativa pronto
  for tentativa in $(seq 1 90); do
    pronto="$(psql_db supabase_admin -Atc "select (to_regclass('auth.users') is not null and to_regclass('auth.identities') is not null and to_regclass('storage.buckets') is not null and to_regclass('storage.objects') is not null and exists (select 1 from pg_roles where rolname = 'service_role'))::int" 2>/dev/null || true)"
    [ "$pronto" = "1" ] && return 0
    sleep 2
  done
  falhar "o auth e o storage não terminaram de criar as tabelas deles. Veja: docker compose logs auth storage"
}

# Aplica, em ordem, as migrações de supabase/migrations que ainda não foram aplicadas.
# O controle fica em supabase_migrations.schema_migrations, a mesma tabela que a Supabase
# CLI usa (version = número no começo do nome do arquivo). Cada arquivo roda em uma
# transação junto com o registro: ou entra inteiro, ou não entra.
MIGRACOES_APLICADAS_AGORA=0
aplicar_migracoes() {
  [ -d "$MIGRACOES" ] || falhar "não achei a pasta $MIGRACOES."

  psql_db postgres <<'SQL'
set client_min_messages = warning;
create schema if not exists supabase_migrations;
create table if not exists supabase_migrations.schema_migrations (version text not null primary key);
alter table supabase_migrations.schema_migrations add column if not exists statements text[];
alter table supabase_migrations.schema_migrations add column if not exists name text;
SQL

  local aplicadas lista arquivo base versao nome repetidas
  aplicadas="$(psql_db postgres -Atc "select version from supabase_migrations.schema_migrations")"

  lista="$(cd "$MIGRACOES" && ls -1 | grep -E '\.sql$' | sort -t_ -k1,1n -k2 || true)"
  [ -n "$lista" ] || falhar "a pasta $MIGRACOES não tem nenhum arquivo .sql."

  repetidas="$(printf '%s\n' "$lista" | sed -E 's/_.*//' | sort | uniq -d | tr '\n' ' ')"
  [ -z "${repetidas// /}" ] ||
    falhar "há migrações com o mesmo número no começo do nome: $repetidas. Cada número só pode aparecer uma vez."

  MIGRACOES_APLICADAS_AGORA=0
  while IFS= read -r arquivo; do
    [ -n "$arquivo" ] || continue
    base="${arquivo%.sql}"
    printf '%s' "$base" | grep -Eq '^[0-9]+_[A-Za-z0-9_.-]+$' ||
      falhar "nome de migração fora do padrão (NUMERO_nome.sql): $arquivo"
    versao="${base%%_*}"
    nome="${base#*_}"
    if printf '%s\n' "$aplicadas" | grep -Fxq "$versao"; then
      continue
    fi
    printf '    aplicando %s ... ' "$arquivo"
    if {
      # Os "NOTICE" do Postgres (coisa que já existia e foi pulada) não interessam aqui.
      printf 'set client_min_messages = warning;\n'
      cat "$MIGRACOES/$arquivo"
      printf '\n;\ninsert into supabase_migrations.schema_migrations (version, name) values (%s, %s);\n' \
        "'$versao'" "'$nome'"
    } | psql_db postgres --single-transaction -f - >/dev/null; then
      printf 'ok\n'
      MIGRACOES_APLICADAS_AGORA=$((MIGRACOES_APLICADAS_AGORA + 1))
    else
      printf 'FALHOU\n'
      falhar "a migração $arquivo falhou e foi desfeita (nada dela ficou no banco). As anteriores continuam aplicadas. Corrija e rode de novo: o que já entrou não roda outra vez."
    fi
  done <<EOF
$lista
EOF

  # Avisa o PostgREST para reler o esquema.
  psql_db postgres -c "notify pgrst, 'reload schema'" >/dev/null 2>&1 || true
}

servico_rodando() {
  [ -n "$(dc ps --status running -q "$1" 2>/dev/null || true)" ]
}

# tar sobre o volume dos arquivos, com os atributos estendidos (xattr). O Storage guarda o
# tipo de cada arquivo em xattr, e o tar das imagens Alpine não leva isso: sem eles o arquivo
# volta do backup, mas o Storage responde erro ao abrir. A imagem do banco tem o GNU tar, que
# leva. Entrada e saída padrão passam direto. Uso: tar_dos_arquivos [argumentos do tar...]
tar_dos_arquivos() {
  local imagem
  imagem="$(docker inspect --format '{{.Config.Image}}' "$(dc ps -aq db | head -n 1)" 2>/dev/null || true)"
  [ -n "$imagem" ] || falhar "não achei o contêiner do banco para descobrir a imagem."
  docker run --rm -i --user 0 --network none --entrypoint tar \
    -v "${COMPOSE_PROJECT_NAME}_storage-data:/var/lib/storage" "$imagem" \
    --xattrs "--xattrs-include=user.*" "$@"
}

pasta_de_backups() {
  local pasta
  pasta="$(env_ler BACKUP_DIR)"
  [ -n "$pasta" ] || pasta="$(dirname "$RAIZ")/crm-imob-backups"
  printf '%s' "$pasta"
}

# Consulta de conferência: o backup.sh grava o resultado e o restore.sh compara depois de
# restaurar. Além dos números, leva uma impressão digital dos privilégios do esquema public
# (quem pode o quê em cada tabela, coluna e função). É ela que acusa uma restauração que
# devolveu os dados mas deixou abertas as travas que as migrações fecham.
SQL_CONFERENCIA="
select 'usuarios=' || (select count(*) from auth.users)
union all select 'tabelas_public=' || (select count(*) from pg_tables where schemaname = 'public')
union all select 'migracoes=' || (select count(*) from supabase_migrations.schema_migrations)
union all select 'objetos_storage=' || (select count(*) from storage.objects)
union all select 'privilegios=' || (
  select md5(coalesce(string_agg(linha, chr(10) order by linha), '')) from (
    select 'tabela|' || c.relname || '|' || coalesce(g.rolname, 'public') || '|' || a.privilege_type || '|' || a.is_grantable as linha
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    cross join lateral aclexplode(coalesce(c.relacl, acldefault(case when c.relkind = 'S' then 's' else 'r' end::\"char\", c.relowner))) a
    left join pg_roles g on g.oid = a.grantee
    where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm', 'S')
      and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e')
    union all
    select 'coluna|' || c.relname || '.' || t.attname || '|' || coalesce(g.rolname, 'public') || '|' || a.privilege_type || '|' || a.is_grantable
    from pg_attribute t
    join pg_class c on c.oid = t.attrelid
    join pg_namespace n on n.oid = c.relnamespace
    cross join lateral aclexplode(t.attacl) a
    left join pg_roles g on g.oid = a.grantee
    where n.nspname = 'public' and t.attnum > 0 and not t.attisdropped and t.attacl is not null
    union all
    select 'funcao|' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')|' || coalesce(g.rolname, 'public') || '|' || a.privilege_type || '|' || a.is_grantable
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    cross join lateral aclexplode(coalesce(p.proacl, acldefault('f'::\"char\", p.proowner))) a
    left join pg_roles g on g.oid = a.grantee
    where n.nspname = 'public'
      and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
  ) privilegios
)"

contar_migracoes() {
  psql_db postgres -Atc "select count(*) from supabase_migrations.schema_migrations" 2>/dev/null || printf '0'
}

# ------------------------------------------------------------------------------------------
# Conferência final
# ------------------------------------------------------------------------------------------

# Pede /api/health pelo ENDEREÇO PÚBLICO de dentro do contêiner do aplicativo. É a conta que
# importa: o servidor do Next usa esse mesmo endereço para falar com o Supabase.
conferir_saude() {
  local url tentativas="${1:-40}" i codigo
  url="$(env_ler PUBLIC_URL)"
  for i in $(seq 1 "$tentativas"); do
    codigo="$(dc exec -T -e CRM_URL="$url/api/health" app node -e "fetch(process.env.CRM_URL,{signal:AbortSignal.timeout(8000)}).then(r=>{console.log(r.status)}).catch(()=>{console.log('000')})" 2>/dev/null | tr -d '\r' || true)"
    if [ "$codigo" = "200" ]; then
      return 0
    fi
    sleep 3
  done
  SAUDE_ULTIMO_CODIGO="$codigo"
  return 1
}

explicar_falha_de_saude() {
  local url
  url="$(env_ler PUBLIC_URL)"
  aviso "o aplicativo subiu, mas não respondeu 200 em $url/api/health de dentro do contêiner (última resposta: ${SAUDE_ULTIMO_CODIGO:-nenhuma})."
  case "$url" in
    https://*)
      dizer "  Com https, confira: o domínio aponta para este computador? As portas 80 e 443 estão"
      dizer "  abertas no roteador? O certificado pode levar um minuto: docker compose logs caddy"
      ;;
    *)
      dizer "  Confira se o endereço é alcançável a partir deste computador e veja os registros:"
      dizer "  docker compose logs --tail 50 app kong rest"
      ;;
  esac
}
