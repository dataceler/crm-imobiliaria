#!/usr/bin/env bash
# Faz o backup do CRM Imob em uma pasta com a data e a hora.
#
#   ./backup.sh                     grava na pasta de backups (BACKUP_DIR do .env; se vazio,
#                                   "crm-imob-backups" ao lado da pasta do programa)
#   ./backup.sh /caminho/da/pasta   grava em outra pasta (um HD externo, por exemplo)
#
# O que entra: o banco (banco.dump), os arquivos enviados e recebidos (arquivos.tar.gz) e
# uma cópia do .env (arquivo "env"), que tem a chave que abre os tokens gravados no banco.
# A pasta do backup abre a instalação inteira: guarde como guarda as chaves da imobiliária.
# O CRM continua funcionando enquanto o backup roda.
set -euo pipefail
# shellcheck source=comum.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/comum.sh"

case "${1:-}" in
  -h | --help | --ajuda) sed -n '2,11p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
esac

conferir_docker
exigir_env
servico_rodando db ||
  falhar "o banco não está rodando. Suba com 'docker compose up -d' nesta pasta e tente de novo."

BASE="${1:-$(pasta_de_backups)}"
CARIMBO="$(date +%Y-%m-%d_%H%M%S)"
mkdir -p "$BASE"
BASE="$(cd "$BASE" && pwd)"
FINAL="$BASE/$CARIMBO"
PASTA="$FINAL.incompleto"
[ ! -e "$FINAL" ] || falhar "a pasta $FINAL já existe."
(umask 077 && mkdir "$PASTA")
trap 'rm -rf "$PASTA"' EXIT

passo "Banco de dados"
# Entra todo esquema que não é do próprio Supabase: auth (usuários), storage (índice dos
# arquivos), public (os dados do CRM), supabase_migrations e qualquer esquema novo.
ESQUEMAS="$(psql_db supabase_admin -Atc "select nspname from pg_namespace where nspname !~ '^pg_' and nspname not in ($ESQUEMAS_DO_SUPABASE) order by 1")"
[ -n "$ESQUEMAS" ] || falhar "não consegui listar os esquemas do banco."
ARGS=""
for esquema in $ESQUEMAS; do
  printf '%s' "$esquema" | grep -Eq '^[a-z_][a-z0-9_]*$' ||
    falhar "esquema com nome fora do esperado: $esquema"
  ARGS="$ARGS -n $esquema"
done
# shellcheck disable=SC2086
dc exec -T db pg_dump -U supabase_admin -h 127.0.0.1 -d postgres -Fc $ARGS >"$PASTA/banco.dump"
ITENS="$(dc exec -T db pg_restore -l <"$PASTA/banco.dump" | grep -c ';' || true)"
[ "${ITENS:-0}" -gt 10 ] || falhar "o dump do banco saiu vazio ou ilegível."

# O dump por esquema não leva três coisas que ficam "fora" dos esquemas. Elas vão em arquivos
# próprios e o restore.sh recoloca: as extensões ligadas, as tabelas inscritas no tempo real
# (publicações) e as tarefas agendadas no pg_cron, se houver.
LISTA_SQL="$(printf '%s' "$ESQUEMAS" | sed "s/.*/'&'/" | paste -sd, -)"
psql_db supabase_admin -Atc "select e.extname || '|' || n.nspname from pg_extension e join pg_namespace n on n.oid = e.extnamespace order by 1" >"$PASTA/extensoes.txt"
psql_db supabase_admin -Atc "select pubname || '|' || schemaname || '|' || tablename from pg_publication_tables where schemaname in ($LISTA_SQL) order by 1" >"$PASTA/publicacoes.txt"
: >"$PASTA/cron.sql"
if [ "$(psql_db supabase_admin -Atc "select (to_regclass('cron.job') is not null)::int")" = "1" ]; then
  psql_db supabase_admin -Atc "select format('select cron.schedule_in_database(%L, %L, %L, %L, %L, %L);', coalesce(jobname, 'tarefa_' || jobid), schedule, command, database, username, active) from cron.job order by jobid" >"$PASTA/cron.sql"
fi
# Números para o restore.sh conferir no fim.
psql_db supabase_admin -Atc "$SQL_CONFERENCIA" >"$PASTA/conferencia.txt"
dizer "    esquemas: $(printf '%s' "$ESQUEMAS" | tr '\n' ' ')"
dizer "    banco.dump: $(wc -c <"$PASTA/banco.dump" | tr -d ' ') bytes, $ITENS itens"
dizer "    $(grep -v '^privilegios=' "$PASTA/conferencia.txt" | tr '\n' ' ')e a impressão dos privilégios"
dizer "    tabelas no tempo real: $(grep -c . "$PASTA/publicacoes.txt" || true), tarefas do pg_cron: $(grep -c . "$PASTA/cron.sql" || true)"

passo "Arquivos (fotos, áudios e anexos)"
tar_dos_arquivos -czf - -C /var/lib/storage . >"$PASTA/arquivos.tar.gz"
ARQUIVOS="$(tar_dos_arquivos -tzf - <"$PASTA/arquivos.tar.gz" | grep -vc '/$' || true)"
dizer "    arquivos.tar.gz: $(wc -c <"$PASTA/arquivos.tar.gz" | tr -d ' ') bytes, ${ARQUIVOS:-0} arquivo(s)"

passo "Configuração"
cp "$ENV_ARQ" "$PASTA/env"
chmod 600 "$PASTA/env"
{
  printf 'Backup do CRM Imob\n'
  printf 'Feito em: %s\n' "$(date '+%Y-%m-%d %H:%M:%S %z')"
  printf 'Endereço da instalação: %s\n' "$(env_ler PUBLIC_URL)"
  printf 'Versão do aplicativo: %s\n' "$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$RAIZ/package.json" | head -n 1)"
  printf 'Migrações aplicadas: %s (última: %s)\n' "$(contar_migracoes)" \
    "$(psql_db postgres -Atc "select version || '_' || coalesce(name, '') from supabase_migrations.schema_migrations order by version::bigint desc limit 1" 2>/dev/null || true)"
  printf 'Imagem do banco: %s\n' "$(docker inspect --format '{{.Config.Image}}' "$(dc ps -q db)" 2>/dev/null || true)"
  printf '\nConteúdo:\n'
  printf '  banco.dump        banco de dados (pg_dump, formato custom)\n'
  printf '  extensoes.txt     extensões do Postgres ligadas no momento do backup\n'
  printf '  publicacoes.txt   tabelas inscritas no tempo real\n'
  printf '  cron.sql          tarefas agendadas dentro do banco (pg_cron), se houver\n'
  printf '  conferencia.txt   contagens para conferir depois de restaurar\n'
  printf '  arquivos.tar.gz   arquivos enviados e recebidos\n'
  printf '  env               cópia do .env, COM OS SEGREDOS. Não compartilhe.\n'
  printf '\nPara restaurar: ./restore.sh "<caminho desta pasta>" (veja docs/instalacao.md)\n'
} >"$PASTA/LEIA-ME.txt"

mv "$PASTA" "$FINAL"
trap - EXIT
dizer ""
dizer "Backup pronto em: $FINAL"
dizer "Essa pasta tem os segredos da instalação. Copie para fora deste computador (HD externo"
dizer "ou nuvem da imobiliária) e não envie a ninguém."
