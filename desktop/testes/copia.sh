#!/usr/bin/env bash
# Prova do backup e da restauração do aplicativo, de ponta a ponta, com o motor de verdade.
#
#   bash desktop/testes/copia.sh [pasta de trabalho]
#
# Sobe o motor numa pasta de dados de teste, enche o CRM com a regressão (inclusive uma foto),
# faz o backup, estraga os dados, restaura e confere que tudo voltou igual. Usa a porta 4811.
set -uo pipefail

RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
T="${1:-$(mktemp -d)}"
D="$T/dados"
PORTA=4811
FOTO="${PHOTO_FILE:-$RAIZ/desktop/testes/foto-teste.jpg}"
PSQL="$RAIZ/desktop/vendor/$(node -p 'process.platform + "-" + process.arch')/postgres/bin/psql"
falhas=0

t() { # nome condição
  if [ "$2" = "sim" ]; then echo "  ok   $1"; else echo "  FALHOU $1"; falhas=$((falhas + 1)); fi
}
ler() { node -e 'process.stdout.write(String(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))[process.argv[2]]))' "$1" "$2"; }
subir() {
  node "$RAIZ/desktop/motor/iniciar.mjs" --dados "$D" --porta "$PORTA" > "$T/motor.log" 2>&1 &
  for _ in $(seq 1 240); do sleep 1; grep -qE "no ar em|ERRO" "$T/motor.log" 2>/dev/null && break; done
  grep -q "no ar em" "$T/motor.log"
}
parar() {
  kill -TERM "$(ler "$D/em-execucao.json" pid)" 2>/dev/null
  # Espera o banco fechar e o próprio motor sair (ele ainda encerra as outras peças).
  for _ in $(seq 1 30); do sleep 1; [ ! -f "$D/banco/postmaster.pid" ] && ! pgrep -f "$D" >/dev/null && break; done
}
sql() { PGPASSWORD="$(ler "$D/config.json" senhaDoBanco)" "$PSQL" -X -q -h 127.0.0.1 -p "$(ler "$D/em-execucao.json" portaDoBanco)" -U postgres -d postgres "$@"; }
CONTAGEM="select 'usuarios',count(*) from auth.users union all select 'negocios',count(*) from deals union all select 'contatos',count(*) from contacts union all select 'visitas',count(*) from visits union all select 'fotos',count(*) from storage.objects union all select 'historico',count(*) from lead_assignments order by 1"

SENHA="$(openssl rand -hex 12)"

rm -rf "$D" "$T"/dados.* "$T"/*.crmbackup 2>/dev/null
mkdir -p "$T"

subir && t "o motor sobe do zero" sim || { t "o motor sobe do zero" nao; cat "$T/motor.log"; exit 1; }

export APP_URL="http://localhost:$PORTA" SUPA_URL="http://localhost:$PORTA" COOKIE_NAME=sb-crm-imob-auth-token
export NEXT_PUBLIC_SUPABASE_ANON_KEY="$(ler "$D/config.json" chavePublica)"
export SUPABASE_SERVICE_ROLE_KEY="$(ler "$D/config.json" chaveDeServico)"
export ENCRYPTION_KEY="$(ler "$D/config.json" chaveDeCifra)"
export AUTOMATION_CRON_SECRET="$(ler "$D/config.json" segredoDoAgendador)"
(cd "$RAIZ" && KEEP=1 PHOTO_FILE="$FOTO" node scripts/regressao-api.mjs > "$T/regressao.log" 2>&1)
grep -E "RESUMO" "$T/regressao.log"
sql -At -F' ' -c "$CONTAGEM" > "$T/antes.txt"
echo "  dados criados: $(tr '\n' ';' < "$T/antes.txt")"
FOTO_NO_BANCO="$(sql -At -c "select name from storage.objects where bucket_id='property-photos' limit 1")"

parar
ARQUIVO="$(cd "$RAIZ" && node -e '
import("./desktop/app/copia.mjs").then(async (c) => {
  const [dados, pasta, senha] = process.argv.slice(1);
  const destino = pasta + "/" + c.nomeDoBackup();
  await c.criarBackup(dados, destino, senha, "teste");
  const aberto = await c.abrirBackup(dados, destino, senha);
  aberto.descartar();
  if (aberto.ficha.sistema !== process.platform) throw new Error("ficha errada");
  process.stdout.write(destino);
});' "$D" "$T" "$SENHA")"
[ -s "$ARQUIVO" ] && t "o backup é gravado em um arquivo só ($(du -h "$ARQUIVO" | cut -f1 | tr -d ' '))" sim || t "o backup é gravado" nao
[ ! -f "$D/crm-imob-backup.json" ] && t "o backup não deixa resto na pasta de dados" sim || t "o backup não deixa resto na pasta de dados" nao
CHAVE="$(ler "$D/config.json" chaveDeServico)"
if tar -tzf "$ARQUIVO" >/dev/null 2>&1 || LC_ALL=C grep -qa -e "$CHAVE" -e "PG_VERSION" "$ARQUIVO"; then t "sem a senha, o backup não mostra nada" nao; else t "sem a senha, o backup não mostra nada" sim; fi
CIFRA="$(cd "$RAIZ" && node -e '
import("./desktop/app/copia.mjs").then(async (c) => {
  const fs = require("fs");
  const [dados, arquivo, senha] = process.argv.slice(1);
  const recusa = async (a, s) => { try { (await c.abrirBackup(dados, a, s)).descartar(); return "abriu"; } catch { return "recusou"; } };
  const mexido = arquivo + ".mexido";
  const bytes = fs.readFileSync(arquivo); bytes[Math.floor(bytes.length / 2)] ^= 1; fs.writeFileSync(mexido, bytes);
  const r = [await recusa(arquivo, senha + "x"), await recusa(arquivo, ""), await recusa(mexido, senha)];
  let curta = "aceitou"; try { await c.criarBackup(dados, arquivo + ".curta", "123", "t"); } catch { curta = "recusou"; }
  fs.rmSync(mexido);
  console.log([...r, curta, fs.existsSync(dados + ".abrindo-backup") ? "sobrou" : "limpo"].join(" "));
});' "$D" "$ARQUIVO" "$SENHA")"
[ "$CIFRA" = "recusou recusou recusou recusou limpo" ] && t "senha errada, arquivo adulterado e senha curta são recusados" sim || { t "senha errada, arquivo adulterado e senha curta são recusados" nao; echo "     $CIFRA"; }

subir >/dev/null
sql -q -c "delete from lead_assignments; delete from visits; delete from tasks; delete from deals; update contacts set name = 'ESTRAGADO';" >/dev/null 2>&1
rm -rf "$D/arquivos/crm-imob"
[ "$(sql -At -c "select count(*) from deals")" = "0" ] && t "dados estragados de propósito" sim || t "dados estragados de propósito" nao

RECUSA="$(cd "$RAIZ" && node -e '
import("./desktop/app/copia.mjs").then(async (c) => {
  const [dados, arquivo, senha] = process.argv.slice(1);
  const aberto = await c.abrirBackup(dados, arquivo, senha);
  try { c.restaurarBackup(dados, aberto); console.log("restaurou"); } catch { console.log("recusou"); } finally { aberto.descartar(); }
});' "$D" "$ARQUIVO" "$SENHA")"
[ "$RECUSA" = "recusou" ] && t "com o CRM ligado, a restauração é recusada" sim || t "com o CRM ligado, a restauração é recusada" nao

parar
SAIDA="$(cd "$RAIZ" && node -e '
import("./desktop/app/copia.mjs").then(async (c) => {
  const [dados, arquivo, qualquer, senha] = process.argv.slice(1);
  const aberto = await c.abrirBackup(dados, arquivo, senha);
  const guardada = c.restaurarBackup(dados, aberto);
  aberto.descartar();
  let recusou = false;
  try { await c.abrirBackup(dados, qualquer); } catch { recusou = true; }
  console.log((guardada && require("fs").existsSync(guardada) ? "guardou" : "nao-guardou") + " " + (recusou ? "recusou" : "aceitou"));
});' "$D" "$ARQUIVO" "$RAIZ/package.json" "$SENHA")"
[ "${SAIDA%% *}" = "guardou" ] && t "os dados que estavam em uso ficam guardados ao lado" sim || t "os dados que estavam em uso ficam guardados ao lado" nao
[ "${SAIDA##* }" = "recusou" ] && t "arquivo que não é backup é recusado" sim || t "arquivo que não é backup é recusado" nao

subir && t "o motor sobe com os dados restaurados" sim || { t "o motor sobe com os dados restaurados" nao; tail -5 "$T/motor.log"; }
sql -At -F' ' -c "$CONTAGEM" > "$T/depois.txt"
diff -q "$T/antes.txt" "$T/depois.txt" >/dev/null && t "as contagens voltam iguais às do backup" sim || t "as contagens voltam iguais às do backup" nao
[ "$(sql -At -c "select count(*) from contacts where name = 'ESTRAGADO'")" = "0" ] && t "o estrago some" sim || t "o estrago some" nao
if [ -n "$FOTO" ] && [ -n "$FOTO_NO_BANCO" ]; then
  curl -s -o "$T/foto.jpg" -H "apikey: $SUPABASE_SERVICE_ROLE_KEY" -H "Authorization: Bearer $SUPABASE_SERVICE_ROLE_KEY" "http://localhost:$PORTA/storage/v1/object/authenticated/property-photos/$FOTO_NO_BANCO"
  cmp -s "$T/foto.jpg" "$FOTO" && t "a foto volta idêntica" sim || t "a foto volta idêntica" nao
  TIPO="$(curl -s -o /dev/null -w '%{content_type}' -H "apikey: $SUPABASE_SERVICE_ROLE_KEY" -H "Authorization: Bearer $SUPABASE_SERVICE_ROLE_KEY" "http://localhost:$PORTA/storage/v1/object/authenticated/property-photos/$FOTO_NO_BANCO")"
  [ "$TIPO" = "image/jpeg" ] && t "a foto volta com o tipo certo ($TIPO)" sim || t "a foto volta com o tipo certo ($TIPO)" nao
fi
for checagem in crm-imob-checks crm-imob-seguranca-checks tenant-write-checks secret-columns-checks; do
  sql -v ON_ERROR_STOP=1 < "$RAIZ/supabase/ci/$checagem.sql" > "$T/$checagem.log" 2>&1 && t "$checagem passa no banco restaurado" sim || t "$checagem passa no banco restaurado" nao
done

parar
[ "$(pgrep -f "$D" | wc -l | tr -d ' ')" = "0" ] && t "nada fica rodando no fim" sim || t "nada fica rodando no fim" nao
echo
echo "RESUMO: backup e restauração, $falhas falha(s). Pasta de trabalho: $T"
exit "$falhas"
