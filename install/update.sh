#!/usr/bin/env bash
# Atualiza o CRM Imob para a versão que está nesta pasta.
#
#   ./update.sh              faz um backup, reconstrói o aplicativo e aplica as migrações novas
#   ./update.sh --baixar     antes, baixa a versão nova com "git pull" (só se a pasta do
#                            programa veio de um "git clone")
#   ./update.sh --sem-backup pula o backup de antes (não recomendado)
#
# Baixou a versão nova em .zip? Extraia por cima da pasta do programa (o install/.env fica
# onde está) e rode ./update.sh.
set -euo pipefail
# shellcheck source=comum.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/comum.sh"

BAIXAR=0
SEM_BACKUP=0
while [ $# -gt 0 ]; do
  case "$1" in
    --baixar) BAIXAR=1; shift ;;
    --sem-backup) SEM_BACKUP=1; shift ;;
    -h | --help | --ajuda) sed -n '2,10p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) falhar "opção desconhecida: $1 (veja ./update.sh --ajuda)" ;;
  esac
done

conferir_docker
exigir_env

if [ "$BAIXAR" = "1" ]; then
  passo "Baixando a versão nova"
  command -v git >/dev/null 2>&1 || falhar "o git não está instalado nesta máquina."
  [ -d "$RAIZ/.git" ] || falhar "esta pasta não veio de um 'git clone'. Baixe o .zip da versão nova e extraia por cima."
  git -C "$RAIZ" pull --ff-only
  # O próprio update.sh pode ter mudado: recomeça com o arquivo novo.
  if [ "$SEM_BACKUP" = "1" ]; then
    exec bash "$AQUI/update.sh" --sem-backup
  fi
  exec bash "$AQUI/update.sh"
fi

if [ "$SEM_BACKUP" != "1" ]; then
  if servico_rodando db; then
    passo "Backup de antes da atualização"
    bash "$AQUI/backup.sh"
  else
    aviso "o banco não está rodando, então não deu para fazer o backup de antes."
  fi
fi

# Daqui em diante é o mesmo caminho da instalação: ela não troca segredo, só reconstrói o
# aplicativo, aplica as migrações que faltam e recria o que mudou.
bash "$AQUI/install.sh" --sim

# Sobras de construções antigas desta instalação (só as desta, pelo rótulo do projeto).
docker image prune -f --filter "label=com.docker.compose.project=$COMPOSE_PROJECT_NAME" >/dev/null 2>&1 || true

dizer ""
dizer "Atualização concluída."
