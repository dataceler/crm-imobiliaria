#!/usr/bin/env bash
# Troca a senha de um usuário do CRM sem precisar de e-mail.
#
#   ./redefinir-senha.sh pessoa@imobiliaria.com.br
#
# Serve para quando alguém esquece a senha e a instalação não tem servidor de e-mail (SMTP)
# configurado. A senha nova é digitada aqui e não aparece na tela.
set -euo pipefail
# shellcheck source=comum.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/comum.sh"

EMAIL="${1:-}"
case "$EMAIL" in
  "" | -h | --help | --ajuda) sed -n '2,7p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
esac
printf '%s' "$EMAIL" | grep -Eq '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' ||
  falhar "isso não parece um e-mail: $EMAIL"

conferir_docker
exigir_env
servico_rodando db || falhar "o banco não está rodando. Suba com 'docker compose up -d' nesta pasta."

if [ -t 0 ]; then
  read -r -s -p "Senha nova (mínimo 8 caracteres): " SENHA
  printf '\n'
  read -r -s -p "Repita a senha nova: " SENHA2
  printf '\n'
  [ "$SENHA" = "$SENHA2" ] || falhar "as duas senhas não são iguais. Nada foi alterado."
else
  # Sem terminal (uso por outro script): a senha vem pela entrada padrão.
  IFS= read -r SENHA
fi
[ "${#SENHA}" -ge 8 ] || falhar "a senha precisa ter pelo menos 8 caracteres. Nada foi alterado."

# O e-mail e a senha vão para o banco pela entrada padrão, com as aspas escapadas, e não
# pela linha de comando.
EMAIL_SQL="$(printf '%s' "$EMAIL" | sed "s/'/''/g")"
SENHA_SQL="$(printf '%s' "$SENHA" | sed "s/'/''/g")"
ALTERADOS="$(
  printf "set standard_conforming_strings = on;\nwith alterado as (update auth.users set encrypted_password = extensions.crypt('%s', extensions.gen_salt('bf', 10)), updated_at = now() where lower(email) = lower('%s') returning id) select count(*) from alterado;\n" \
    "$SENHA_SQL" "$EMAIL_SQL" | psql_db supabase_admin -At -f -
)"
unset SENHA SENHA2 SENHA_SQL

if [ "$ALTERADOS" = "1" ]; then
  dizer "Senha trocada. $EMAIL já pode entrar com a senha nova."
else
  falhar "não achei nenhum usuário com o e-mail $EMAIL. Nada foi alterado."
fi
