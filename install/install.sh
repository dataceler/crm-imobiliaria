#!/usr/bin/env bash
# Instala (ou reconfigura) o CRM Imob neste computador.
#
#   ./install.sh                      pergunta a porta e o endereço
#   ./install.sh --sim                sem perguntas: usa o que já está no .env ou os padrões
#   ./install.sh --url http://192.168.0.10:8080
#   ./install.sh --url https://crm.suaimobiliaria.com.br --caddy
#   ./install.sh --url https://crm.suaimobiliaria.com.br --sem-caddy   (túnel ou proxy seu)
#
# Pode rodar quantas vezes quiser: não troca segredo que já existe, não reaplica migração e
# não recria o que não mudou.
set -euo pipefail
# shellcheck source=comum.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/comum.sh"

uso() {
  sed -n '2,11p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
}

URL_ARG=""
PORTA_ARG=""
CADDY_ARG=""
SEM_PERGUNTAS=0
while [ $# -gt 0 ]; do
  case "$1" in
    --url) [ $# -ge 2 ] || falhar "faltou o endereço depois de --url."; URL_ARG="$2"; shift 2 ;;
    --url=*) URL_ARG="${1#--url=}"; shift ;;
    --porta) [ $# -ge 2 ] || falhar "faltou o número depois de --porta."; PORTA_ARG="$2"; shift 2 ;;
    --porta=*) PORTA_ARG="${1#--porta=}"; shift ;;
    --caddy) CADDY_ARG="sim"; shift ;;
    --sem-caddy) CADDY_ARG="nao"; shift ;;
    --sim | -y) SEM_PERGUNTAS=1; shift ;;
    -h | --help | --ajuda) uso; exit 0 ;;
    *) falhar "opção desconhecida: $1 (veja ./install.sh --ajuda)" ;;
  esac
done
[ -t 0 ] || SEM_PERGUNTAS=1

porta_em_uso() {
  (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null
}

validar_porta() {
  printf '%s' "$1" | grep -Eq '^[0-9]{1,5}$' || falhar "porta inválida: $1"
  [ "$1" -ge 1 ] && [ "$1" -le 65535 ] || falhar "porta fora da faixa (1 a 65535): $1"
  [ "$1" -ne "$PORTA_INTERNA_APP" ] ||
    falhar "a porta $PORTA_INTERNA_APP é usada por dentro pelo aplicativo. Escolha outra."
}

# Liga ou desliga um perfil em COMPOSE_PROFILES sem mexer nos outros.
ajustar_perfil() {
  local perfil="$1" ligar="$2" atuais novo item
  atuais="$(env_ler COMPOSE_PROFILES)"
  novo=""
  for item in $(printf '%s' "$atuais" | tr ',' ' '); do
    [ "$item" = "$perfil" ] || novo="${novo:+$novo,}$item"
  done
  if [ "$ligar" = "sim" ]; then
    novo="${novo:+$novo,}$perfil"
  fi
  env_gravar COMPOSE_PROFILES "$novo"
}

# ------------------------------------------------------------------------------------------
passo "Conferindo o Docker"
conferir_docker
dizer "    Docker $(docker version --format '{{.Server.Version}}'), Compose $(docker compose version --short)"

if [ ! -f "$ENV_ARQ" ]; then
  [ -f "$AQUI/.env.example" ] || falhar "não achei $AQUI/.env.example."
  (umask 077 && cp "$AQUI/.env.example" "$ENV_ARQ")
fi
chmod 600 "$ENV_ARQ"

PROJETO="$(env_ler COMPOSE_PROJECT_NAME)"
if [ -z "$PROJETO" ]; then
  PROJETO="${COMPOSE_PROJECT_NAME:-$PROJETO_PADRAO}"
  printf '%s' "$PROJETO" | grep -Eq '^[a-z0-9][a-z0-9_-]*$' ||
    falhar "nome de projeto inválido: $PROJETO (use minúsculas, números, hífen e sublinhado)."
  env_gravar COMPOSE_PROJECT_NAME "$PROJETO"
fi
export COMPOSE_PROJECT_NAME="$PROJETO"

# ------------------------------------------------------------------------------------------
# Endereço e porta
# ------------------------------------------------------------------------------------------
URL_ATUAL="$(env_ler PUBLIC_URL)"
PORTA_ATUAL="$(env_ler APP_PORT)"
MUDOU_ENDERECO=0
# Primeira vez = ainda não há endereço gravado (o .env pode existir de uma tentativa parada).
PRIMEIRA_VEZ=0
[ -n "$URL_ATUAL" ] || PRIMEIRA_VEZ=1

if [ -z "$URL_ATUAL" ] || [ -z "$PORTA_ATUAL" ] || [ -n "$URL_ARG$PORTA_ARG$CADDY_ARG" ]; then
  passo "Endereço do CRM"

  # Porta: a do argumento, a que veio dentro de um --url http://host:porta, ou a pergunta.
  porta_da_url=""
  case "$URL_ARG" in
    http://*:*) porta_da_url="$(printf '%s' "$URL_ARG" | sed -E 's#^http://[^:/]+:([0-9]+).*#\1#')" ;;
    http://*) porta_da_url="80" ;;
  esac
  porta_padrao="${PORTA_ATUAL:-8080}"
  if [ -n "$PORTA_ARG" ]; then
    PORTA="$PORTA_ARG"
  elif [ -n "$porta_da_url" ]; then
    PORTA="$porta_da_url"
  elif [ "$SEM_PERGUNTAS" = "1" ]; then
    PORTA="$porta_padrao"
  else
    dizer "Em qual porta deste computador o CRM vai atender? Se não souber, aperte Enter."
    read -r -p "Porta [$porta_padrao]: " PORTA || true
    PORTA="${PORTA:-$porta_padrao}"
  fi
  validar_porta "$PORTA"

  if [ -n "$URL_ATUAL" ] && [ "$PORTA" = "$PORTA_ATUAL" ]; then
    url_padrao="$URL_ATUAL"
  else
    url_padrao="http://localhost:$PORTA"
  fi
  if [ -n "$URL_ARG" ]; then
    URL="$URL_ARG"
  elif [ "$SEM_PERGUNTAS" = "1" ]; then
    URL="$url_padrao"
  else
    dizer ""
    dizer "Qual endereço as pessoas vão digitar no navegador?"
    dizer "  - Só neste computador: aperte Enter."
    dizer "  - Outros aparelhos na mesma rede: http://IP-DESTE-COMPUTADOR:$PORTA"
    dizer "  - Pela internet, com domínio seu: https://crm.suaimobiliaria.com.br"
    read -r -p "Endereço [$url_padrao]: " URL || true
    URL="${URL:-$url_padrao}"
  fi
  while [ "${URL%/}" != "$URL" ]; do URL="${URL%/}"; done
  printf '%s' "$URL" | grep -Eq '^https?://[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?(:[0-9]{1,5})?$' ||
    falhar "endereço inválido: $URL. Use o formato http://nome-ou-ip:porta ou https://dominio, sem caminho depois."

  ESQUEMA="${URL%%://*}"
  resto="${URL#*://}"
  HOST="${resto%%:*}"
  porta_url=""
  case "$resto" in *:*) porta_url="${resto##*:}" ;; esac

  USAR_CADDY="nao"
  if [ "$ESQUEMA" = "http" ]; then
    [ "${porta_url:-80}" = "$PORTA" ] ||
      falhar "em endereço http, a porta do endereço (${porta_url:-80}) tem de ser a mesma porta do computador ($PORTA). Exemplo: --porta $PORTA --url http://$HOST:$PORTA"
    [ "$CADDY_ARG" != "sim" ] || falhar "o Caddy só entra com endereço https://dominio."
  else
    [ -z "$porta_url" ] || [ "$porta_url" = "443" ] ||
      falhar "em https só a porta padrão (443) é suportada. Use https://$HOST"
    URL="https://$HOST"
    if printf '%s' "$HOST" | grep -Eq '^[0-9.]+$'; then
      falhar "https precisa de um domínio (não funciona com número de IP)."
    fi
    if [ -n "$CADDY_ARG" ]; then
      USAR_CADDY="$CADDY_ARG"
    elif [ "$SEM_PERGUNTAS" = "1" ]; then
      # Sem perguntas: mantém a escolha anterior. Se nunca houve https aqui, usa o Caddy.
      USAR_CADDY="sim"
      case "$URL_ATUAL" in
        https://*)
          case ",$(env_ler COMPOSE_PROFILES)," in *,https,*) ;; *) USAR_CADDY="nao" ;; esac
          ;;
      esac
    else
      dizer ""
      dizer "O HTTPS pode ser feito pelo Caddy, que vem neste pacote e cuida do certificado sozinho."
      dizer "Ele precisa das portas 80 e 443 deste computador abertas para a internet."
      dizer "Responda n se você vai usar Cloudflare Tunnel ou outro proxy seu."
      read -r -p "Usar o Caddy? [S/n]: " resposta || true
      case "$resposta" in n | N | nao | não | Nao | Não) USAR_CADDY="nao" ;; *) USAR_CADDY="sim" ;; esac
    fi
  fi

  # Portas livres? Só confere o que ainda não é nosso.
  if [ -z "$(dc ps -q kong 2>/dev/null || true)" ] || [ "$PORTA" != "$PORTA_ATUAL" ]; then
    ! porta_em_uso "$PORTA" ||
      falhar "a porta $PORTA já está em uso neste computador. Rode de novo com outra: ./install.sh --porta 8090"
  fi
  if [ "$USAR_CADDY" = "sim" ] && [ -z "$(dc --profile https ps -q caddy 2>/dev/null || true)" ]; then
    for p in 80 443; do
      ! porta_em_uso "$p" ||
        falhar "o Caddy precisa da porta $p e ela já está em uso neste computador."
    done
  fi

  # O que decorre do endereço (explicado no cabeçalho do docker-compose.yml).
  ALIAS="gateway"
  CONFIAVEIS=""
  DOMINIO=""
  if [ "$ESQUEMA" = "http" ]; then
    case "$HOST" in
      localhost | 127.0.0.1) VINCULO="127.0.0.1" ;;
      *)
        VINCULO="0.0.0.0"
        printf '%s' "$HOST" | grep -Eq '^[0-9.]+$' || ALIAS="$HOST"
        ;;
    esac
  else
    VINCULO="127.0.0.1"
    CONFIAVEIS="0.0.0.0/0,::/0"
    if [ "$USAR_CADDY" = "sim" ]; then
      DOMINIO="$HOST"
    fi
  fi

  if [ -n "$URL_ATUAL" ] && [ "$URL" != "$URL_ATUAL" ]; then
    MUDOU_ENDERECO=1
  fi
  env_gravar PUBLIC_URL "$URL"
  env_gravar APP_PORT "$PORTA"
  env_gravar APP_BIND "$VINCULO"
  env_gravar GATEWAY_ALIAS "$ALIAS"
  env_gravar GATEWAY_TRUSTED_IPS "$CONFIAVEIS"
  env_gravar APP_DOMAIN "$DOMINIO"
  ajustar_perfil https "$USAR_CADDY"
  if [ "$USAR_CADDY" != "sim" ]; then
    dc --profile https rm -s -f caddy >/dev/null 2>&1 || true
  fi
  dizer "    Endereço: $URL (porta $PORTA neste computador)"
else
  dizer "    Endereço já configurado: $URL_ATUAL (para trocar: ./install.sh --url NOVO_ENDERECO)"
fi
URL="$(env_ler PUBLIC_URL)"

# ------------------------------------------------------------------------------------------
# Segredos: gera só o que falta, sem mostrar nada na tela
# ------------------------------------------------------------------------------------------
passo "Segredos"
SEGREDOS="POSTGRES_PASSWORD JWT_SECRET ANON_KEY SERVICE_ROLE_KEY REALTIME_SECRET_KEY_BASE REALTIME_DB_ENC_KEY ENCRYPTION_KEY AUTOMATION_CRON_SECRET"
FALTAM=""
for chave in $SEGREDOS; do
  env_tem "$chave" || FALTAM="$FALTAM $chave"
done

if [ -n "$FALTAM" ]; then
  if docker volume inspect "${PROJETO}_db-data" >/dev/null 2>&1; then
    case " $FALTAM " in
      *" POSTGRES_PASSWORD "* | *" JWT_SECRET "* | *" ENCRYPTION_KEY "*)
        falhar "já existe um banco desta instalação (volume ${PROJETO}_db-data), mas o .env perdeu segredos que ele usa:$FALTAM. Gerar novos deixaria o banco inacessível. Recupere o .env de um backup (arquivo 'env' dentro da pasta do backup)."
        ;;
    esac
  fi
  # Sem JWT_SECRET, as duas chaves assinadas com ele também são refeitas.
  if ! env_tem JWT_SECRET; then
    for chave in ANON_KEY SERVICE_ROLE_KEY; do
      case " $FALTAM " in *" $chave "*) ;; *) FALTAM="$FALTAM $chave" ;; esac
    done
  fi

  # Gera tudo dentro de um contêiner Node (a mesma imagem base do aplicativo), para não
  # depender de openssl nem de outra ferramenta nesta máquina. A saída fica em uma variável.
  GERADOS="$(JWT_SECRET="$(env_ler JWT_SECRET)" docker run --rm -e JWT_SECRET node:22-alpine node -e '
    const c = require("node:crypto");
    const hex = (n) => c.randomBytes(n).toString("hex");
    const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const jwtSecret = process.env.JWT_SECRET || hex(32);
    const agora = Math.floor(Date.now() / 1000);
    const assinar = (role) => {
      const corpo = b64({ alg: "HS256", typ: "JWT" }) + "." +
        b64({ role, iss: "supabase", iat: agora, exp: agora + 20 * 365 * 24 * 3600 });
      return corpo + "." + c.createHmac("sha256", jwtSecret).update(corpo).digest("base64url");
    };
    const saida = {
      POSTGRES_PASSWORD: hex(24),
      JWT_SECRET: jwtSecret,
      ANON_KEY: assinar("anon"),
      SERVICE_ROLE_KEY: assinar("service_role"),
      REALTIME_SECRET_KEY_BASE: hex(48),
      REALTIME_DB_ENC_KEY: hex(8),
      ENCRYPTION_KEY: hex(32),
      AUTOMATION_CRON_SECRET: hex(32),
    };
    for (const [chave, valor] of Object.entries(saida)) console.log(chave + "=" + valor);
  ')" || falhar "não consegui gerar os segredos (o Docker conseguiu baixar a imagem node:22-alpine?)."

  while IFS= read -r linha; do
    chave="${linha%%=*}"
    valor="${linha#*=}"
    case " $FALTAM " in
      *" $chave "*) env_gravar "$chave" "$valor" ;;
    esac
  done <<EOF
$GERADOS
EOF
  unset GERADOS linha valor
  for chave in $SEGREDOS; do
    env_tem "$chave" || falhar "o segredo $chave não foi gerado."
  done
  dizer "    Gerados e gravados em install/.env (permissão 600):$FALTAM"
else
  dizer "    Todos já existem no .env. Nada foi trocado."
fi
chmod 600 "$ENV_ARQ"

# ------------------------------------------------------------------------------------------
passo "Construindo o aplicativo (na primeira vez leva alguns minutos)"
dc build app

passo "Subindo o banco de dados"
subir_e_esperar db

passo "Subindo login e arquivos, que criam as tabelas deles no banco"
subir_e_esperar auth storage
esperar_esquemas

passo "Aplicando as migrações do CRM"
aplicar_migracoes
dizer "    $MIGRACOES_APLICADAS_AGORA aplicada(s) agora, $(contar_migracoes) no total."

passo "Subindo o restante (gateway, tempo real, aplicativo e agendador)"
TUDO_SAUDAVEL=1
subir_e_esperar || TUDO_SAUDAVEL=0

passo "Conferindo"
if [ "$TUDO_SAUDAVEL" = "0" ]; then
  aviso "nem todos os serviços ficaram saudáveis no tempo esperado. Situação agora:"
  dc ps --format 'table {{.Service}}\t{{.Status}}' || true
fi
if conferir_saude "$([ "$TUDO_SAUDAVEL" = "1" ] && printf 40 || printf 5)"; then
  dizer "    O aplicativo respondeu em $URL/api/health e alcança o banco."
else
  explicar_falha_de_saude
  exit 1
fi

dizer ""
dizer "Pronto. O CRM Imob está no ar em: $URL"
dizer ""
if [ "$PRIMEIRA_VEZ" = "1" ]; then
  dizer "Primeiro acesso: abra $URL/signup no navegador e crie a conta do dono"
  dizer "da imobiliária. O resto da equipe entra por convite: Configurações, Equipe, Convidar membro."
  dizer ""
fi
if [ "$MUDOU_ENDERECO" = "1" ]; then
  dizer "O endereço mudou: quem estava com o CRM aberto precisa entrar de novo pelo endereço novo."
  dizer ""
fi
dizer "Os segredos desta instalação estão em install/.env. Não envie esse arquivo a ninguém."
dizer "Backup: ./backup.sh    Atualização: ./update.sh    Guia: docs/instalacao.md"
