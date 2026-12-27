#!/usr/bin/env bash
# Restaura um backup feito pelo ./backup.sh.
#
#   ./restore.sh /caminho/crm-imob-backups/2026-12-26_101500
#
# ATENÇÃO: troca o banco e os arquivos desta instalação pelos do backup. Tudo que foi
# cadastrado depois da data do backup se perde. Antes de trocar, o script guarda o estado
# atual em um backup novo (a não ser com --sem-backup).
#
#   --sim          não pede a confirmação digitada
#   --sem-backup   não guarda o estado atual antes de restaurar
#
# Em um computador novo: instale o Docker, copie a pasta do programa e a pasta do backup, e
# rode este comando. Não precisa rodar o install.sh antes: o .env vem de dentro do backup.
set -euo pipefail
# shellcheck source=comum.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/comum.sh"

PASTA=""
SEM_PERGUNTAS=0
SEM_BACKUP=0
while [ $# -gt 0 ]; do
  case "$1" in
    --sim | -y) SEM_PERGUNTAS=1; shift ;;
    --sem-backup) SEM_BACKUP=1; shift ;;
    -h | --help | --ajuda) sed -n '2,14p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
    -*) falhar "opção desconhecida: $1" ;;
    *) [ -z "$PASTA" ] || falhar "informe uma pasta de backup só."; PASTA="$1"; shift ;;
  esac
done
[ -n "$PASTA" ] || falhar "informe a pasta do backup. Exemplo: ./restore.sh $(pasta_de_backups)/2026-12-26_101500"
[ -d "$PASTA" ] || falhar "não achei a pasta $PASTA."
PASTA="$(cd "$PASTA" && pwd)"
for arquivo in banco.dump arquivos.tar.gz env extensoes.txt; do
  [ -s "$PASTA/$arquivo" ] || [ "$arquivo" = "extensoes.txt" ] ||
    falhar "o backup está incompleto: falta $PASTA/$arquivo."
done

conferir_docker

# ------------------------------------------------------------------------------------------
# .env: sem um, usa o do backup. Com um, mantém o endereço e as senhas atuais e traz do
# backup só a chave que abre os tokens gravados no banco (ela precisa ser a do backup).
# ------------------------------------------------------------------------------------------
if [ ! -f "$ENV_ARQ" ]; then
  passo "Instalação nova: usando a configuração que veio no backup"
  (umask 077 && cp "$PASTA/env" "$ENV_ARQ")
  chmod 600 "$ENV_ARQ"
fi
exigir_env
PROJETO="$COMPOSE_PROJECT_NAME"

if [ "$(env_ler ENCRYPTION_KEY)" != "$(env_ler_de "$PASTA/env" ENCRYPTION_KEY)" ] ||
  [ "$(env_ler ENCRYPTION_KEYS)" != "$(env_ler_de "$PASTA/env" ENCRYPTION_KEYS)" ]; then
  GUARDADO="$ENV_ARQ.antes-da-restauracao-$(date +%Y-%m-%d_%H%M%S)"
  cp "$ENV_ARQ" "$GUARDADO"
  chmod 600 "$GUARDADO"
  env_gravar ENCRYPTION_KEY "$(env_ler_de "$PASTA/env" ENCRYPTION_KEY)"
  env_gravar ENCRYPTION_KEYS "$(env_ler_de "$PASTA/env" ENCRYPTION_KEYS)"
  aviso "a chave ENCRYPTION_KEY do backup é diferente da que estava no .env. Gravei a do backup, porque os tokens do backup só abrem com ela. O .env anterior ficou em $(basename "$GUARDADO")."
fi

dizer ""
dizer "Backup:      $PASTA"
[ ! -f "$PASTA/LEIA-ME.txt" ] || sed -n '2,5p' "$PASTA/LEIA-ME.txt" | sed 's/^/             /'
dizer "Instalação:  $(env_ler PUBLIC_URL) (projeto $PROJETO)"
dizer ""
dizer "O banco e os arquivos atuais desta instalação serão TROCADOS pelos do backup."
if [ "$SEM_PERGUNTAS" != "1" ]; then
  [ -t 0 ] || falhar "sem terminal para confirmar. Use --sim se é isso mesmo que você quer."
  read -r -p "Para continuar, digite RESTAURAR: " resposta
  [ "$resposta" = "RESTAURAR" ] || falhar "cancelado. Nada foi alterado."
fi

if [ "$SEM_BACKUP" != "1" ] && servico_rodando db; then
  passo "Guardando o estado atual antes de trocar"
  bash "$AQUI/backup.sh"
fi

passo "Parando o CRM"
dc --profile https --profile studio down --remove-orphans
if docker volume inspect "${PROJETO}_db-data" >/dev/null 2>&1; then
  docker volume rm "${PROJETO}_db-data" >/dev/null
fi

passo "Criando um banco limpo"
subir_e_esperar db

passo "Restaurando o banco"
# Extensões que estavam ligadas no backup (a vector, por exemplo) precisam existir antes.
if [ -s "$PASTA/extensoes.txt" ]; then
  while IFS='|' read -r extensao esquema; do
    extensao="${extensao%$'\r'}"
    esquema="${esquema%$'\r'}"
    [ -n "$extensao" ] || continue
    printf '%s|%s' "$extensao" "$esquema" | grep -Eq '^[A-Za-z0-9_-]+\|[A-Za-z0-9_]+$' ||
      falhar "linha estranha em extensoes.txt: $extensao|$esquema"
    if [ "$esquema" = "pg_catalog" ]; then
      printf 'create extension if not exists "%s";\n' "$extensao"
    else
      printf 'create schema if not exists "%s";\ncreate extension if not exists "%s" with schema "%s";\n' \
        "$esquema" "$extensao" "$esquema"
    fi
  done <"$PASTA/extensoes.txt" | { printf 'set client_min_messages = warning;\n'; cat; } |
    psql_db supabase_admin -f - >/dev/null
fi

dc cp "$PASTA/banco.dump" db:/tmp/crm-restauracao.dump >/dev/null 2>&1 ||
  falhar "não consegui copiar o dump para dentro do contêiner do banco."
# Dentro do contêiner do banco:
#   1. lista o que há no dump;
#   2. apaga os esquemas que o dump vai recriar (auth e storage vêm quase vazios na imagem);
#   3. restaura tudo em uma transação só: ou entra inteiro, ou não entra nada.
# O esquema "public" já existe no banco limpo, vazio: só a criação dele é pulada.
dc exec -T db sh -eu -s <<'NO_BANCO' ||
cd /tmp
export PGUSER=supabase_admin PGHOST=127.0.0.1 PGDATABASE=postgres
pg_restore -l crm-restauracao.dump > crm-restauracao.lista
objetos="$(psql -X -Atc "select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e')" </dev/null)"
if [ "$objetos" != "0" ]; then
  echo "o esquema public do banco novo não está vazio ($objetos objetos)" >&2
  exit 1
fi
sed -n 's/^[0-9]*; [0-9]* [0-9]* SCHEMA - \([a-z_][a-z0-9_]*\) .*/\1/p' crm-restauracao.lista | grep -vx public |
  while read -r esquema; do
    psql -X -q -v ON_ERROR_STOP=1 -c "set client_min_messages = warning; drop schema if exists \"$esquema\" cascade" </dev/null
  done
grep -vE '^[0-9]+; [0-9]+ [0-9]+ (SCHEMA - public|COMMENT - SCHEMA public) ' crm-restauracao.lista > crm-restauracao.filtrada
# Privilégios. O banco limpo dá, por padrão, acesso total a anon, authenticated e
# service_role em tudo que este usuário cria nos esquemas do CRM. O dump só diz o que
# conceder, não o que tirar: sem desligar esse padrão, a restauração devolveria os dados com
# as travas das migrações abertas (colunas protegidas, tabelas só de leitura, funções
# internas). O padrão é anotado, desligado durante a restauração e religado depois, dê certo
# ou não, para as próximas migrações rodarem como em uma instalação nova.
esquemas="public$(sed -n 's/^[0-9]*; [0-9]* [0-9]* SCHEMA - \([a-z_][a-z0-9_]*\) .*/,\1/p' crm-restauracao.lista | tr -d '\n')"
filtro="from pg_default_acl d join pg_roles r on r.oid = d.defaclrole join pg_namespace n on n.oid = d.defaclnamespace cross join lateral aclexplode(d.defaclacl) a left join pg_roles g on g.oid = a.grantee where r.rolname = current_user and d.defaclobjtype in ('r', 'S', 'f') and n.nspname = any(string_to_array('$esquemas', ','))"
tipo="case d.defaclobjtype when 'r' then 'tables' when 'S' then 'sequences' else 'functions' end"
quem="case when a.grantee = 0 then 'public' else quote_ident(g.rolname) end"
psql -X -q -At -v ON_ERROR_STOP=1 -c "select format('alter default privileges for role %I in schema %I grant %s on %s to %s%s;', r.rolname, n.nspname, string_agg(a.privilege_type, ', ' order by a.privilege_type), $tipo, $quem, case when a.is_grantable then ' with grant option' else '' end) $filtro group by r.rolname, n.nspname, d.defaclobjtype, a.grantee, g.rolname, a.is_grantable" </dev/null > crm-restauracao.padrao-volta.sql
psql -X -q -At -v ON_ERROR_STOP=1 -c "select distinct format('alter default privileges for role %I in schema %I revoke all on %s from %s;', r.rolname, n.nspname, $tipo, $quem) $filtro" </dev/null > crm-restauracao.padrao-ida.sql
psql -X -q -v ON_ERROR_STOP=1 -f crm-restauracao.padrao-ida.sql </dev/null
resultado=0
pg_restore --single-transaction --exit-on-error -L crm-restauracao.filtrada -d postgres crm-restauracao.dump </dev/null || resultado=$?
psql -X -q -v ON_ERROR_STOP=1 -f crm-restauracao.padrao-volta.sql </dev/null
rm -f crm-restauracao.dump crm-restauracao.lista crm-restauracao.filtrada crm-restauracao.padrao-ida.sql crm-restauracao.padrao-volta.sql
exit "$resultado"
NO_BANCO
  falhar "a restauração do banco falhou. O banco ficou sem os dados (a transação foi desfeita). O backup não foi alterado: corrija a causa mostrada acima e rode de novo."

# O que o dump por esquema não leva: tabelas inscritas no tempo real e tarefas do pg_cron.
if [ -s "$PASTA/publicacoes.txt" ]; then
  while IFS='|' read -r publicacao esquema tabela; do
    tabela="${tabela%$'\r'}"
    [ -n "$publicacao" ] || continue
    printf '%s|%s|%s' "$publicacao" "$esquema" "$tabela" | grep -Eq '^[a-z_][a-z0-9_]*\|[a-z_][a-z0-9_]*\|[a-z_][a-z0-9_]*$' ||
      falhar "linha estranha em publicacoes.txt: $publicacao|$esquema|$tabela"
    printf "do \$\$ begin if not exists (select 1 from pg_publication where pubname = '%s') then execute 'create publication \"%s\"'; end if; if to_regclass('\"%s\".\"%s\"') is not null and not exists (select 1 from pg_publication_tables where pubname = '%s' and schemaname = '%s' and tablename = '%s') then execute 'alter publication \"%s\" add table \"%s\".\"%s\"'; end if; end \$\$;\n" \
      "$publicacao" "$publicacao" "$esquema" "$tabela" "$publicacao" "$esquema" "$tabela" "$publicacao" "$esquema" "$tabela"
  done <"$PASTA/publicacoes.txt" | psql_db supabase_admin -f - >/dev/null ||
    falhar "não consegui reinscrever as tabelas no tempo real (publicacoes.txt)."
fi
if [ -s "$PASTA/cron.sql" ]; then
  psql_db supabase_admin -f - <"$PASTA/cron.sql" >/dev/null ||
    falhar "não consegui recriar as tarefas agendadas do banco (cron.sql)."
fi

# Conferência: os números do banco restaurado têm de bater com os do dia do backup.
AGORA="$(psql_db supabase_admin -Atc "$SQL_CONFERENCIA")"
dizer "    banco restaurado: $(printf '%s\n' "$AGORA" | grep -v '^privilegios=' | tr '\n' ' ')"
if [ -s "$PASTA/conferencia.txt" ]; then
  # Cada linha anotada no backup tem de aparecer igual agora. Backup antigo, sem a linha dos
  # privilégios, é conferido só pelos números.
  while IFS= read -r anotado; do
    anotado="${anotado%$'\r'}"
    [ -n "$anotado" ] || continue
    if ! printf '%s\n' "$AGORA" | grep -Fxq -- "$anotado"; then
      case "$anotado" in
        privilegios=*)
          falhar "os privilégios do banco restaurado não são os do dia do backup: alguma trava de acesso ficou diferente. Não suba o CRM assim: guarde a saída acima e peça ajuda." ;;
        *)
          falhar "os números do banco restaurado não batem com os do backup (esperado: $anotado). Não suba o CRM assim: guarde a saída acima e peça ajuda." ;;
      esac
    fi
  done <"$PASTA/conferencia.txt"
  if grep -q '^privilegios=' "$PASTA/conferencia.txt"; then
    dizer "    números e privilégios conferem com o que foi anotado no backup."
  else
    dizer "    números conferem com o que foi anotado no backup (backup antigo, sem a anotação dos privilégios)."
  fi
fi

passo "Restaurando os arquivos"
dc up --no-start storage >/dev/null 2>&1 ||
  falhar "não consegui preparar o serviço de arquivos. Veja: docker compose up --no-start storage"
docker run --rm --network none --user 0 --entrypoint find \
  -v "${PROJETO}_storage-data:/var/lib/storage" \
  "$(docker inspect --format '{{.Config.Image}}' "$(dc ps -aq db | head -n 1)")" \
  /var/lib/storage -mindepth 1 -delete
tar_dos_arquivos -xzf - -C /var/lib/storage <"$PASTA/arquivos.tar.gz"
dizer "    $(tar_dos_arquivos -tzf - <"$PASTA/arquivos.tar.gz" | grep -vc '/$' || true) arquivo(s) de volta no lugar."

passo "Subindo tudo de novo (e aplicando migrações mais novas que o backup, se houver)"
bash "$AQUI/install.sh" --sim

dizer ""
dizer "Restauração concluída a partir de: $PASTA"
