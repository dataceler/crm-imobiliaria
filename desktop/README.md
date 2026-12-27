# CRM Imob como aplicativo de instalar

Esta pasta transforma o CRM Imob em um aplicativo que a imobiliária baixa e abre, sem Docker,
sem terminal e sem servidor nosso. Provado em 2026-12-26 no Mac com chip da Apple (nesta
máquina) e no Windows (em máquina do GitHub, pelo roteiro `aplicativo-windows.yml`).

| Arquivo | Para quê |
|---|---|
| `app/principal.mjs` | A janela, o menu e a parte que liga e desliga o motor |
| `app/copia.mjs` | Backup e restauração (menu do aplicativo) |
| `app/pagina/index.html`, `app/publicar.mjs` | A página de download e o comando que monta a pasta de publicação |
| `motor/iniciar.mjs`, `motor/bootstrap.sql`, `motor/tempo-real.mjs` | O motor: sobe as peças, prepara o banco e faz o tempo real |
| `pecas-mac.sh`, `pecas-arquivos.sh`, `patches/` | Como as peças são baixadas, remendadas e compiladas |
| `testes/` | As provas do tempo real e do backup |
| `motor/substitutos/` | Substituto em SQL da extensão `uuid-ossp`, que o PostgreSQL de Windows não traz |
| `../.github/workflows/aplicativo-windows.yml` | O roteiro de Windows: monta as peças, roda as provas, gera o instalador, instala e abre |

## Como funciona

O aplicativo é uma janela (Electron) e, por trás dela, um motor que liga neste computador tudo
de que o CRM precisa, como programas comuns:

| Peça | O que é | De onde vem |
|---|---|---|
| Banco | PostgreSQL 17.12, com `btree_gist`, `uuid-ossp`, `pgcrypto` e `vector` | Binários prontos de [theseus-rs/postgresql-binaries](https://github.com/theseus-rs/postgresql-binaries); `vector` compilado de [pgvector 0.8.7](https://github.com/pgvector/pgvector) |
| API do banco | PostgREST 13.0.8 | Binário publicado pelo próprio [PostgREST](https://github.com/PostgREST/postgrest/releases) |
| Login | supabase/auth 2.200.0 | Compilado do código (Go), com o remendo `patches/auth-v2.200.0-windows.patch` |
| Arquivos | supabase/storage 1.112.46 | Construído do código (Node), com o remendo `patches/storage-v1.112.46-metadados.patch`, e juntado em um arquivo só |
| Tempo real | `motor/tempo-real.mjs`, escrito aqui | Substitui o serviço de tempo real da Supabase, que não roda como programa comum no Windows |
| Sistema | O próprio CRM, construído em modo "endereço único" | `npm run sistema` |
| Porteiro | `motor/porteiro.mjs`, com `motor/certificado.mjs` e `motor/tentativas.mjs` | A única porta para fora. Substitui o Kong do pacote Docker e é a primeira defesa: ver [segurança](../docs/seguranca.md) |
| Agendador | Dentro de `motor/iniciar.mjs` | Substitui o contêiner agendador do pacote Docker |

As versões são as mesmas do pacote Docker (`install/docker-compose.yml`), menos o banco, que
aqui é o PostgreSQL de origem e não a imagem da Supabase. `motor/bootstrap.sql` cria os papéis,
os esquemas e os privilégios padrão que aquela imagem traz prontos.

### Endereço único

O sistema é construído uma vez e roda em computadores e endereços que não se conhecem antes.
Por isso, nesta construção:

- o navegador fala com o Supabase na própria origem da página (`src/lib/supabase/url.ts`);
- o servidor fala com as peças pelo endereço interno do porteiro, lido na hora;
- a chave pública gravada no sistema é fixa e sem valor (`crm-imob-anon`): o porteiro troca
  pela chave verdadeira, que é gerada em cada instalação e nunca sai do computador;
- o cookie da sessão tem nome fixo (`sb-crm-imob-auth-token`).

Nada disso muda o uso comum (hospedado ou com o pacote Docker): só vale quando o sistema é
construído com `NEXT_PUBLIC_SUPABASE_SAME_ORIGIN=1`.

O idioma também é gravado na construção: sem `NEXT_PUBLIC_APP_LOCALE=pt` o sistema sai em
inglês. `npm run sistema` e o roteiro de Windows já passam a variável.

### Onde ficam os dados

No Mac, em `~/Library/Application Support/CRM Imob/dados`: o banco, os arquivos enviados, os
registros (`logs/`) e `config.json`, com os segredos gerados na primeira abertura. Só o usuário
do computador que instalou lê a pasta. Ela fica
fora do aplicativo e sobrevive a atualizações e reinstalações. Quem copia essa pasta leva a
instalação inteira.

## Construir

Precisa de Node 22 ou mais novo, Go e as ferramentas de linha de comando do Xcode.

```bash
bash desktop/pecas-mac.sh        # baixa e compila as peças em desktop/vendor (uma vez)
cd desktop
npm install                      # Electron e electron-builder
(cd motor && npm install)        # as duas bibliotecas do motor
npm run sistema                  # constrói o CRM em modo "endereço único"
npm run app                      # abre o aplicativo a partir do projeto
npm run mac                      # gera desktop/dist/CRM-Imob-<versão>-mac-arm64.dmg
npm run publicar                 # monta desktop/dist/publicar (página, versão e instaladores)
```

`npm run publicar` não publica nada: só monta a pasta. Sistema sem instalador em `dist/` não
aparece na página.

Para rodar só o motor, sem janela: `node desktop/motor/iniciar.mjs --dados /caminho --porta 4810`.

`pecas-mac.sh` é a transcrição dos comandos usados em 2026-12-26. Os comandos foram executados
um a um; o roteiro inteiro, do zero, ainda não foi reexecutado.

## Conferências

Com o aplicativo (ou o motor) aberto, na pasta do projeto:

| O quê | Como |
|---|---|
| Sistema inteiro por requisição | `scripts/regressao-api.mjs`, com `APP_URL` e `SUPA_URL` no endereço do aplicativo, `COOKIE_NAME=sb-crm-imob-auth-token` e as chaves de `dados/config.json` |
| Tempo real, com o cliente que o navegador usa | `node desktop/testes/tempo-real.mjs` |
| Regras do banco | os arquivos de `supabase/ci/`, com o `psql` de `desktop/vendor/<sistema>/postgres/bin` |
| Ataques ao aplicativo ligado | `node desktop/testes/seguranca.mjs <pasta de dados> <porta>`, com o motor em `--rede todos` e uma pasta de dados nova |
| Backup e restauração, de ponta a ponta | `bash desktop/testes/copia.sh` (sobe um motor próprio na porta 4811; só Mac e Linux) |
| Backup em pasta com acento e milhares de arquivos | `node desktop/testes/copia-de-pasta.mjs <pasta de dados> <pasta de trabalho>`, em qualquer sistema |

Resultado em 2026-12-27, no aplicativo empacotado para Mac, depois das correções de segurança:
regressão 371 de 371 e tempo real 15 de 15; ataques e conferências, 73 de 73.

Em 2026-12-26: regressão 364 de 364 e tempo real 14 de 14. Primeira abertura (cria o banco e aplica 82 migrações) em 6 segundos; as seguintes em
4. No motor rodando a partir do projeto, com o mesmo banco: as 8 checagens de `supabase/ci/`
passam e as políticas de acesso do esquema `public` são iguais às do banco com Docker.

## Windows

O instalador de Windows não é gerado no Mac: sai do roteiro
`.github/workflows/aplicativo-windows.yml`, disparado à mão no GitHub (Actions, "Aplicativo de
instalar (Windows)", Run workflow). Leva cerca de 25 minutos e entrega o instalador como
arquivo da execução. Na mesma execução ele sobe o CRM sem Docker, roda a regressão, o tempo
real, as regras do banco e os ataques, confere quais portas aparecem na rede, faz e restaura um
backup, instala o aplicativo em modo silencioso e confere que o CRM abre, inclusive em pasta com
acento.

Resultado em 2026-12-27, no commit `102b877`: regressão 371 de 371, tempo real 15 de 15, ataques
49 de 49 (os outros 6 são permissões de arquivo que só existem em Mac e Linux), regras do banco
passando, backup restaurado idêntico, e o aplicativo instalado abriu em português em 8 segundos.

Esse instalador ainda não tem a segunda parte da [segurança](../docs/seguranca.md), a do que chega ao
navegador: falta rodar o roteiro de novo.

Instalador de Windows gerado antes desse commit não deve ser distribuído: o de até a manhã de
2026-12-27 tem as falhas de [segurança](../docs/seguranca.md), e nenhum deles abre para quem tem
acento no nome de usuário.

O que o Windows pediu de diferente:

- **O banco não liga com usuário administrador.** Lá quem liga é o `pg_ctl`, que retira essas
  permissões; o motor vigia o banco, que passa a ser um processo à parte.
- **Falta a extensão `uuid-ossp`** no PostgreSQL de Windows. Entra o substituto em SQL de
  `motor/substitutos/`. O CRM não usa as funções dela.
- **A extensão de vetores** é compilada na hora, com o compilador da Microsoft.
- **Acento no nome do usuário.** O aplicativo se instala em `C:\Users\<nome>\AppData`, e o
  `initdb` falha quando o próprio caminho tem acento. O motor lhe dá um atalho temporário de nome
  sem acento, só durante a criação do banco (`atalhoDosModelos`, em `motor/iniciar.mjs`).
- **Programa do sistema se chama pelo caminho inteiro.** Pelo nome, o Windows pega o primeiro que
  achar: o `tar` do Git, por exemplo, não abre o backup.
- **Quebra de linha.** O Git do Windows troca as quebras ao baixar e os remendos deixam de
  aplicar; o roteiro desliga isso e `desktop/.gitattributes` fixa a quebra Unix.

Não conferido no Windows: uma pessoa usando o aplicativo com as próprias mãos, o backup pelo
menu (a prova chama o mesmo código, sem as janelas), outro aparelho entrando pela rede, o aviso
do firewall e o Windows 10. A máquina do GitHub é um Windows Server recente, e a conta de lá não
tem acento: a prova usa uma cópia do programa em pasta com acento.

## Backup

Menu do aplicativo, "Fazer backup..." e "Restaurar um backup...". O backup é um arquivo
`.crmbackup` com a pasta de dados inteira, cifrado com a senha que a pessoa escolhe, feito com o
CRM desligado por alguns segundos. Sem a senha ninguém abre, nem nós. O backup antigo
(`.tar.gz`, sem senha) ainda é restaurado.
Restaurar troca a pasta de dados pela do backup e guarda ao lado a que estava em uso. O backup
volta em computador do mesmo tipo em que foi feito (mesmo sistema e mesmo processador).

## Requisitos de quem instala

Mac com chip da Apple e macOS 15 ou mais novo. O limite do macOS vem do PostgREST (14) e,
principalmente, dos binários do PostgreSQL usados aqui (15). As duas peças compiladas neste
projeto (login e extensão de vetores) são feitas com a versão mínima fixada: sem isso, só
abririam no macOS de quem compilou.

## O que falta

- **Mac com processador Intel.** Só as peças de chip da Apple foram montadas, e esta máquina não
  consegue executar as de Intel para testar.
- **Mac com macOS 14 ou anterior.** Pede outro PostgreSQL, compilado para versão mais antiga.
- **Assinatura digital.** O aplicativo sai com assinatura local. Baixado da internet, o Mac
  recusa abrir na primeira vez e o Windows mostra aviso. Pede certificado pago nos dois.
- **Atualização automática.** Não feita: a versão nova é baixada e instalada por cima (os dados
  ficam fora do aplicativo).
- **Acesso de fora do escritório.** O menu libera o CRM para a rede local. Lead de portal e
  WhatsApp oficial pedem endereço público, que o aplicativo ainda não oferece.
- **Limpeza do serviço de arquivos.** O remendo guarda o tipo de cada arquivo em
  `arquivos/.metadados`; ao apagar um arquivo, o auxiliar dele fica para trás (poucos bytes).
- **Tamanho.** O instalador de Mac tem cerca de 200 MB e o aplicativo instalado, perto de 600 MB.

## Licenças das peças

Estão em [`LICENCAS-DE-TERCEIROS.md`](../LICENCAS-DE-TERCEIROS.md), que vai dentro do instalador.
