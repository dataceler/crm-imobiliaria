#!/usr/bin/env bash
# Baixa e compila as peças do aplicativo de instalar para Mac com chip da Apple.
#
#   bash desktop/pecas-mac.sh
#
# Deixa tudo em desktop/vendor (programas prontos) e desktop/fontes (código de terceiros usado
# para compilar). As duas pastas ficam fora do Git. Precisa de Node 22+, Go, git e as
# ferramentas de linha de comando do Xcode.
#
# É a transcrição dos comandos usados em 2026-12-26. Cada um foi executado; o roteiro inteiro,
# do zero, ainda não.
set -euo pipefail

AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
V="$AQUI/vendor/darwin-arm64"
F="$AQUI/fontes"
PG=17.12.0
PG_SHA=2f752033b208f9a6a12ef64a9ee23bf19149cff160841980db1e221bf7d24809
POSTGREST=v13.0.8
POSTGREST_SHA=c97a913d2760893a70e4eb747ce3d336bc3a259aa1ee614d09f28f6f6eac886a
# Não volte para antes da 2.200.0 (GHSA-3vm6-7667-4q5h e outras).
AUTH=v2.200.0
PGVECTOR=v0.8.7

conferir() { # arquivo soma
  [ "$(shasum -a 256 "$1" | cut -c1-64)" = "$2" ] || { echo "ERRO: $1 não confere com a soma esperada." >&2; exit 1; }
}

mkdir -p "$V/dl" "$V/postgres" "$V/postgrest" "$V/auth" "$F" "$AQUI/vendor/comum"

echo "== Banco (PostgreSQL $PG)"
curl -sL -o "$V/dl/pg.tar.gz" "https://github.com/theseus-rs/postgresql-binaries/releases/download/$PG/postgresql-$PG-aarch64-apple-darwin.tar.gz"
conferir "$V/dl/pg.tar.gz" "$PG_SHA"
tar -xzf "$V/dl/pg.tar.gz" -C "$V/postgres" --strip-components=1

echo "== API do banco (PostgREST $POSTGREST)"
curl -sL -o "$V/dl/postgrest.tar.xz" "https://github.com/PostgREST/postgrest/releases/download/$POSTGREST/postgrest-$POSTGREST-macos-aarch64.tar.xz"
conferir "$V/dl/postgrest.tar.xz" "$POSTGREST_SHA"
tar -xJf "$V/dl/postgrest.tar.xz" -C "$V/postgrest"
# O binário publicado procura a biblioteca do banco na pasta do Homebrew; aponta para a do pacote.
install_name_tool -change /opt/homebrew/opt/libpq/lib/libpq.5.dylib @executable_path/../postgres/lib/libpq.5.dylib "$V/postgrest/postgrest"
codesign -s - -f "$V/postgrest/postgrest"

echo "== Extensão de vetores (pgvector $PGVECTOR)"
[ -d "$F/pgvector-$PGVECTOR" ] || git clone -q --depth 1 --branch "$PGVECTOR" https://github.com/pgvector/pgvector.git "$F/pgvector-$PGVECTOR"
SDK="$(xcrun --show-sdk-path)"
make -C "$F/pgvector-$PGVECTOR" clean PG_CONFIG="$V/postgres/bin/pg_config" >/dev/null 2>&1 || true
# Sem fixar a versão mínima, a extensão só carregaria no macOS de quem compilou. O banco pede macOS 15.
MACOSX_DEPLOYMENT_TARGET=15.0 make -C "$F/pgvector-$PGVECTOR" PG_CONFIG="$V/postgres/bin/pg_config" PG_SYSROOT="$SDK" with_llvm=no >/dev/null
MACOSX_DEPLOYMENT_TARGET=15.0 make -C "$F/pgvector-$PGVECTOR" install PG_CONFIG="$V/postgres/bin/pg_config" PG_SYSROOT="$SDK" with_llvm=no >/dev/null

echo "== Login (supabase/auth $AUTH)"
[ -d "$F/auth-$AUTH" ] || {
  git clone -q --depth 1 --branch "$AUTH" https://github.com/supabase/auth.git "$F/auth-$AUTH"
  git -C "$F/auth-$AUTH" apply --ignore-whitespace "$AQUI/patches/auth-$AUTH-windows.patch"
}
# CGO desligado: binário de Go puro, que não herda a versão do macOS de quem compilou.
rm -f "$V/auth/auth"
(cd "$F/auth-$AUTH" && CGO_ENABLED=0 MACOSX_DEPLOYMENT_TARGET=13.0 go build -o "$V/auth/auth" .)
rm -rf "$V/auth/migrations" && cp -R "$F/auth-$AUTH/migrations" "$V/auth/migrations"
# O mesmo código compila para Windows:
#   (cd "$F/auth-$AUTH" && GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -o "$AQUI/vendor/win32-x64/auth/auth.exe" .)

echo "== Arquivos (supabase/storage)"
bash "$AQUI/pecas-arquivos.sh"

echo "Peças prontas em $AQUI/vendor."
