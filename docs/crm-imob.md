# CRM Imob: o que este sistema acrescenta à base

O CRM Imob é o projeto aberto wacrm (licença MIT, ver `LICENSE`) recortado e estendido para
imobiliária. Este documento lista o que é nosso, onde mora e o que ainda não foi feito.

O ponto de partida é o commit [`d5b642f`](https://github.com/ArnasDon/wacrm/commit/d5b642f) do wacrm. As migrações da base vão
até a 074; as nossas começam na 900. O ponto único que diz o que o produto é (nome, módulos
desligados) é `src/lib/product.ts`.

## O que foi acrescentado

| Parte | O que faz | Onde mora |
|---|---|---|
| Produto | Nome, português, real, menu sem disparos, fluxos e agentes de IA, instalável como aplicativo | `src/lib/product.ts`, `src/app/manifest.ts`, migração 900 |
| Imóveis | Carteira com código do anúncio, valores, endereço pelo CEP, proprietário, captador e fotos | `/properties`, migrações 901 e 907 |
| Funil por imóvel | Leads, visitas marcadas e visitas feitas por imóvel, com a leitura "lead sem visita" | `/properties`, aba "Funil por imóvel", `crm_property_funnel` |
| Visitas | Agenda por imóvel. O banco recusa dois agendamentos no mesmo imóvel, ou com o mesmo corretor, na mesma hora | `/visits`, migração 903 |
| Tarefas | O que cada pessoa precisa fazer, com prazo, ligado a cliente ou imóvel | `/tasks`, migração 903 |
| Distribuição | Memória, regras diretas, filas com rodízio, plantão, teto de leads esperando, bolsão, alertas, repasse por tempo e a explicação de cada decisão | `/leads`, migração 904 |
| Corretor só vê os seus | Ligado em instalação nova; o gestor pode abrir a carteira para a equipe | `/leads`, aba Ajustes, migrações 905 e 912 |
| Entrada de lead | Endereço secreto para portal e site, leitura de e-mail de portal, API com chave, conversa nova de WhatsApp, cadastro manual, telefone brasileiro | `/leads`, aba Entradas, migração 906, [entrada-de-leads.md](entrada-de-leads.md) |
| Instalação | Pacote para a imobiliária rodar por conta própria | `install/`, [instalacao.md](instalacao.md) |

## Aplicativo de instalar

O CRM também roda como aplicativo de Mac e Windows, sem Docker: uma janela e, por trás, um
motor que liga o banco, o login, a API, os arquivos e o sistema no computador de quem instala.
Tudo sobre ele (como funciona, como construir, o que foi provado e o que falta) está em
[`desktop/README.md`](../desktop/README.md). No código do sistema, a única parte que existe por
causa dele é `src/lib/supabase/url.ts` (o modo "endereço único").

## Como a distribuição decide

Na ordem, para cada lead que chega:

1. **Memória.** O cliente já conversa com um corretor, ou teve negócio com ele nos últimos dias
   configurados? O lead volta para ele.
2. **Regras diretas**, de cima para baixo. A primeira que bater decide: um corretor, o captador
   do imóvel ou uma fila.
3. **Fila padrão**, a primeira fila ativa. Rodízio entre os corretores, pulando quem está
   pausado, marcou que não está recebendo, está fora do plantão (se a fila exigir) ou já tem o
   máximo de leads esperando.
4. **Bolsão**, quando ninguém pode atender. Quem assumir primeiro atende.

Depois de entregue, o lead espera atendimento. Conta como atendimento: o botão "Iniciar
atendimento", mover o negócio de etapa ou responder ao cliente na conversa. Enquanto espera,
saem os alertas; passado o tempo configurado, o lead vai para o próximo corretor e, depois do
número de repasses, para o bolsão. O relógio só corre no horário de atendimento da conta.

Cada decisão fica em `lead_assignments`, com o motivo e quem foi pulado. É o que a tela mostra
em "Por que este lead está com Fulano".

A lógica está no banco (funções `crm_*` da migração 904), para valer em qualquer caminho de
entrada e para o rodízio não entregar dois leads simultâneos à mesma pessoa.

### O relógio da cobrança

A função `crm_distribution_tick()` manda os alertas e faz os repasses. Ela precisa rodar a cada
minuto:

- onde o banco tem a extensão `pg_cron`, a migração 904 já agenda;
- onde não tem, um agendador externo chama `GET /api/leads/cron` com o cabeçalho
  `x-cron-secret` igual à variável `AUTOMATION_CRON_SECRET`.

Rodar os dois ao mesmo tempo não duplica alerta nem repasse.

## Conferências

| O quê | Como rodar |
|---|---|
| Regras do banco (conflito de visita, rodízio, bolsão, memória, visibilidade, entradas, fotos) | `psql -v ON_ERROR_STOP=1 -f supabase/ci/crm-imob-checks.sql` |
| Regras de segurança (cada ataque da auditoria, repetido) | `psql -v ON_ERROR_STOP=1 -f supabase/ci/crm-imob-seguranca-checks.sql` |
| Funções puras (telefone, leitura de e-mail, explicação, prazos) | `npm test` |
| Tipos e estilo | `npm run typecheck` e `npm run lint` |
| Sistema inteiro por requisição (convites, papéis, distribuição, entradas, fotos, WhatsApp simulado, isolamento entre contas) | `node --env-file=.env.local scripts/regressao-api.mjs`, com o sistema ligado |

`crm-imob-checks.sql` roda numa transação e desfaz tudo no fim; pode ser executado num banco
com dados.

`scripts/regressao-api.mjs` cria duas imobiliárias novas, convida corretores pelo fluxo real,
faz mais de 350 verificações e apaga o que criou. Usa a chave de serviço: rode só em banco de
desenvolvimento ou de teste, nunca na instalação que a imobiliária usa. Apontado para uma
instalação feita pelo pacote (`APP_URL` e `SUPA_URL` com o endereço dela), confere também a
rota de cobrança. O cabeçalho do arquivo lista as variáveis.

Depois de mexer em `install/backup.sh` ou `install/restore.sh`, repita o ciclo completo numa
instalação de teste: backup, estragar dados, restaurar e rodar as checagens de `supabase/ci/`
no banco restaurado. Foi esse ciclo que mostrou, em 2026-12-26, que a restauração devolvia os
dados com as regras de acesso abertas; a correção e a conferência automática estão no
`restore.sh`.

## O que não foi feito ou não foi conferido

- **Portais de verdade.** A entrada foi testada com envios no formato publicado pelos portais,
  não com um portal real. Não foi conferido se o portal aceita o endereço de um sistema que não
  é homologado por ele.
- **E-mail real de portal.** A leitura de e-mail foi testada com e-mails montados, não com
  e-mails reais. Não existe leitura direta de caixa de e-mail (IMAP): o e-mail precisa ser
  encaminhado para o endereço da entrada.
- **WhatsApp.** O vínculo "conversa nova vira lead" foi testado com mensagens simuladas e
  assinadas como as da Meta (contato, conversa, lead, distribuição, resposta do corretor
  contando como atendimento), mas não com um número de WhatsApp ligado.
- **Corretor só vê os seus.** A regra foi conferida no banco, por requisição e no navegador,
  com usuários de papéis diferentes. A migração 910 fechou os contornos achados na auditoria de
  2026-12-27 (ver [segurança](seguranca.md)). Limites: no modo restrito só o gestor
  passa um negócio de um corretor para outro; conversa criada pela API pública nasce sem
  corretor e só o gestor a vê até ser atribuída.
- **Idiomas.** As telas novas só têm texto em português. Em inglês, espanhol e coreano elas
  aparecem em português.
- **Fotos.** Sem miniatura na lista de imóveis e sem reordenar arrastando; a capa é escolhida
  por um botão. Foto de celular em HEIC só é aceita no navegador que souber ler o formato.
- **Etapas do funil padrão** ("Novo lead" a "Fechado") são uma proposta e podem ser trocadas em
  Funil, nas configurações do funil.
- **Visita não move o negócio de etapa** sozinha. Marcar a visita e mover o cartão são dois
  gestos.
- **Aplicativo instalado.** O manifesto e os ícones estão publicados; a instalação em celular
  de verdade não foi testada.

## Atualizar a partir da base

Este repositório começou com o histórico limpo, então a novidade da base entra comparando o wacrm
desde o commit `d5b642f` e aplicando o que interessa. Depois, rodar as migrações novas com `supabase migration up --include-all` e repetir as conferências acima.
Os pontos em que tocamos arquivos da base, e que podem dar conflito, são: `src/middleware.ts`,
`src/components/layout/sidebar.tsx` e `header.tsx`, `src/components/pipelines/deal-form.tsx` e
`deal-card.tsx`, `src/app/(dashboard)/pipelines/page.tsx`, `src/app/(dashboard)/notifications/page.tsx`,
`src/app/api/whatsapp/webhook/route.ts` (uma chamada), `src/components/contacts/contact-form.tsx`
e `contact-detail-view.tsx` (telefone), `src/lib/api-keys/scopes.ts` (um escopo) e `messages/*.json`.
A função `notify_conversation_assigned` da base foi redefinida na migração 904 com uma linha a
mais; se a base mudar essa função, a nossa versão precisa acompanhar.
