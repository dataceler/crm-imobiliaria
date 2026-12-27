#!/usr/bin/env bash
# Monta o serviço de arquivos (supabase/storage) do aplicativo: baixa o código, aplica o
# remendo, constrói e junta em um arquivo só. O resultado serve para Mac e Windows, e fica em
# desktop/vendor/comum/storage. Chamado por pecas-mac.sh e pelo roteiro de Windows.
#
# Segurança: não volte para versão anterior à 1.105.1. As anteriores têm falhas públicas graves
# (GHSA-8rrf-w776-x75g: envio e troca de arquivo sem login; GHSA-fgvp-cqg6-q8h2; e outras).
set -euo pipefail

AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
STORAGE=v1.112.46
F="$AQUI/fontes/storage-$STORAGE"
S="$AQUI/vendor/comum/storage"

mkdir -p "$AQUI/fontes" "$AQUI/vendor/comum"
# A pasta leva a versão no nome: trocar a versão acima baixa o código de novo.
[ -d "$F" ] || {
  git clone -q --depth 1 --branch "$STORAGE" https://github.com/supabase/storage.git "$F"
  git -C "$F" apply --ignore-whitespace "$AQUI/patches/storage-$STORAGE-metadados.patch"
}
# "npm install" e não "npm ci": o remendo tira uma dependência nativa (fs-xattr, que não existe
# no Windows), e o arquivo de trava do projeto original ainda a lista. "npm audit fix" troca as
# bibliotecas com falha conhecida que tenham correção compatível. O projeto pede Node 26; o
# resultado é gerado para o Node 24, que é o do aplicativo, e provado nele.
(cd "$F" && export npm_config_engine_strict=false \
  && npm install --ignore-scripts --no-audit --no-fund --loglevel=error >/dev/null \
  && { npm audit fix --ignore-scripts --no-fund >/dev/null 2>&1 || true; } \
  && rm -rf dist && node build.js)
rm -rf "$S" && mkdir -p "$S"
(cd "$F" && npm_config_engine_strict=false npx esbuild dist/start/server.js --bundle --platform=node --target=node24 \
  --format=cjs --outfile="$S/server.js" --external:pg-native --external:fsevents --external:pino --log-level=error)
cp -R "$F/migrations" "$S/migrations"
cp "$F/LICENSE" "$S/"
# Dois arquivos que as bibliotecas leem da própria pasta em tempo de execução.
cp "$F/node_modules/pg-format/lib/reserved.js" "$S/"
cp "$F/node_modules/postgres-migrations/dist/migrations/0_create-migrations-table.sql" "$S/migrations/"
# O registro de eventos (pino) roda em uma linha de execução à parte, que lê os próprios
# arquivos: fica fora do arquivo único, como biblioteca comum.
node -e '
const pino = require(process.argv[3] + "/node_modules/pino/package.json").version;
require("fs").writeFileSync(process.argv[1] + "/package.json", JSON.stringify({
  name: "crm-imob-arquivos", version: process.argv[2], private: true, license: "Apache-2.0",
  description: "Serviço de arquivos (supabase/storage, Apache-2.0) empacotado para o CRM Imob.",
  dependencies: { pino },
}, null, 2));
' "$S" "${STORAGE#v}" "$F"
(cd "$S" && npm install --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error >/dev/null)
echo "Serviço de arquivos pronto em $S."
