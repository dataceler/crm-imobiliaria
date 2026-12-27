# Segurança do CRM Imob

O que protege os dados da imobiliária, o que foi testado e o que ainda depende de alguém.
Auditoria e correções de 2026-12-27: duas revisões independentes do código e do banco, mais
ataques de verdade contra o aplicativo ligado.

## Onde está o risco

O CRM guarda nome, telefone, documento e conversa de cliente. No aplicativo de instalar tudo
fica no computador da imobiliária. Quem pode tentar chegar nesses dados:

| Quem | Por onde |
|---|---|
| Quem está no mesmo Wi-Fi | O endereço que o gestor libera para a equipe |
| Um site qualquer, aberto no navegador de quem usa o CRM | Pedidos escondidos para o endereço do CRM |
| Um corretor da própria equipe, ou que saiu | O login dele |
| Quem manda lead ou mensagem | O texto e os arquivos que ele envia |
| Quem pega o computador ou o arquivo de backup | O disco |

## O que foi achado e corrigido

Entre imobiliárias diferentes não havia vazamento. O que havia:

| Gravidade | Falha | Correção |
|---|---|---|
| Crítica | O serviço de arquivos usado (1.29.0) tinha falha pública que deixa trocar arquivo sem login (GHSA-8rrf-w776-x75g) | Versão 1.112.46, e o porteiro só abre os dois caminhos que o CRM usa |
| Alta | Uma mensagem malformada, sem login, derrubava o CRM, que não abria mais | Formato conferido e quantidade limitada; depois de uma queda, o motor recolhe o banco e abre |
| Alta | Senha podia ser testada sem limite | Cinco erros da mesma pessoa no mesmo aparelho fazem esperar, e a espera dobra (`motor/tentativas.mjs`) |
| Alta | Pela rede, senha e dados iam sem cifra | HTTPS com certificado da própria instalação (`motor/certificado.mjs`); sem cifra, só neste computador |
| Alta | O backup saía aberto, com todos os clientes e os segredos | Backup cifrado com senha (AES-256-GCM, scrypt) |
| Alta | Com "o corretor vê só o que é dele" ligado, o corretor contornava a regra: vínculo forjado, pedido sem filtro, painel, arquivos das conversas, bolsão, automação que manda mensagens para fora | Migração 910 e rotas |
| Alta | Um e-mail de lead feito para isso travava o servidor por minutos | Leitura que anda uma vez só pelo texto |
| Média | Qualquer aparelho da rede criava conta | Só o primeiro dono, ou com convite |
| Média | Quem saía da equipe continuava recebendo mensagens pela automação dele | A saída desliga a automação que manda para fora |
| Média | Qualquer corretor apagava a carteira inteira de imóveis | Gestor, ou quem cadastrou ou capta |
| Média | Apagar um usuário no banco levava junto os clientes que ele cadastrou | O vínculo passa a ficar vazio |
| Média | Link de mensagem podia fazer o computador abrir arquivo ou programa | Só página, e-mail e telefone abrem fora |
| Média | A política que impede script de fora só avisava | Agora bloqueia |
| Baixa | Erro do banco e telefone de cliente apareciam em resposta e registro; convite podia apontar para outro site; senha de 6 caracteres; lead público completava o telefone de cliente existente | Corrigidos |

### O que chegava ao navegador sem precisar

Segunda verificação, só da tela, em 2026-12-27. O código entregue ao navegador estava limpo (sem
chave, segredo ou mapa de código), e nenhuma tela fala com site de fora.

| Gravidade | Falha | Correção |
|---|---|---|
| Média | Seis telas recebiam a ficha inteira da equipe: corretor e leitora ficavam com o e-mail, que é o login, de todos, embora a tela não mostrasse | O banco não entrega mais o e-mail à sessão de ninguém (migração 911); gestor vê pela rota da equipe |
| Média | Resposta com cliente, conversa e arquivo saía sem "não guardar", e a mídia do WhatsApp mandava guardar por 24 horas: podia ficar no disco de um computador compartilhado depois de sair | `no-store` no porteiro, no gateway do Docker, nas rotas de mídia e no cliente das telas |
| Média | Sair com o serviço de login fora do ar não saía: a próxima pessoa entrava na conta | A sessão deste navegador é apagada de qualquer jeito (`src/lib/auth/sign-out.ts`) |
| Média | A sessão aberta por HTTPS também viajava sem cifra se alguém digitasse `http://` | Cookie só por HTTPS quando a entrada foi por HTTPS |
| Baixa | A tela de cadastro dizia a um estranho se um e-mail tinha conta | Sem convite, a resposta é sempre a mesma, no aplicativo e no servidor |
| Baixa | Instalação nova começava com a equipe toda vendo todos os clientes | Começa com o corretor vendo só o que é dele; abrir é escolha do gestor (migração 912) |
| Baixa | As instruções dadas à inteligência artificial chegavam ao corretor | Só gestor |
| Baixa | A política da página permitia falar com qualquer projeto da nuvem Supabase; site de fora recebia o endereço do CRM; telefone de cliente no console ao importar; erro técnico do banco em quatro telas | Corrigidos |

## Como o aplicativo se defende

- **Uma porta só.** Banco, login, API e arquivos escutam apenas dentro do computador, em portas
  sorteadas. Para fora atende o porteiro (`desktop/motor/porteiro.mjs`), que só encaminha o que o
  CRM usa. Fora do modo "equipe pela rede", nem ele aparece na rede.
- **Nome e origem.** Só atende pelos nomes deste computador e recusa mudança pedida por página de
  outro endereço. Nome a mais (um túnel, por exemplo) entra por `CRM_NOMES`.
- **Certificado.** A instalação cria a própria autoridade, que só vale para endereço de rede
  interna. O arquivo para instalar no aparelho está em `http://<endereço>/certificado`.
- **Regras no banco.** Quem pode ver, mudar e apagar cada linha é decidido no PostgreSQL. Vale
  para a tela, para o tempo real e para qualquer pedido feito com a sessão da pessoa.
- **Segredos.** Gerados em cada instalação, em `config.json`, que só o dono do computador lê. Token
  de WhatsApp e chave de IA ficam cifrados no banco (AES-256-GCM) e não voltam para a tela.
- **O que sai do computador.** WhatsApp (Meta), consulta de CEP (só o CEP, para ViaCEP e
  BrasilAPI), a empresa de IA que o gestor configurar e os webhooks que ele criar. A Dataceler não
  recebe nada.

## Conferências

| O quê | Como |
|---|---|
| Ataques ao aplicativo ligado (75), com o que o navegador recebe e guarda, e se algo sai do computador | `node desktop/testes/seguranca.mjs <pasta de dados nova> <porta>`, motor em `--rede todos` |
| Cada contorno do corretor, no banco | `supabase/ci/crm-imob-seguranca-checks.sql` |
| Freio de senha, porteiro, certificado, leitura de e-mail | `npx vitest run desktop/testes src/lib/leads` |
| Backup: não mostra nada sem senha, recusa senha errada e arquivo adulterado | `bash desktop/testes/copia.sh`; em qualquer sistema, `node desktop/testes/copia-de-pasta.mjs` |
| Pacote para servidor: instalação do zero, ataques, regressão e regras do banco | o roteiro `.github/workflows/pacote-servidor.yml` (`scripts/ataques-servidor.mjs`) |
| Tudo isso no Windows, e quais portas aparecem na rede | o roteiro `.github/workflows/aplicativo-windows.yml` |

Tabela nova sem regra de acesso, privilégio dado a quem não entrou e função acima das regras com
caminho solto fazem a checagem do banco falhar.

## O que não está resolvido

| O quê | Por que importa | Depende de |
|---|---|---|
| Assinatura digital do instalador | Sem ela, ninguém distingue o nosso instalador de uma cópia alterada, e o sistema pede para a pessoa ignorar um aviso | Certificados da Apple e de Windows |
| Atualização automática | Falha achada depois só é corrigida em quem baixar de novo por conta própria | Endereço de publicação |
| Disco do computador | O banco fica legível para quem levar um computador sem FileVault ou BitLocker. O menu avisa, mas não liga sozinho | A imobiliária |
| Imóveis e nomes da equipe | A carteira de imóveis e a lista de colegas (nome, foto e papel) são visíveis a todos, de propósito | |
| Endereço de entrada de lead | Continua valendo se o gestor que o criou sair. Quem o guardou manda lead falso, mas não lê nada: trocar na aba Entradas | O gestor |
| Segundo fator no login | Não existe nas telas | |
| Mensagem do lead no bolsão | Todo corretor lê a mensagem antes de assumir, de propósito. Se o cliente escreveu o telefone nela, o telefone aparece | |
| Sessão legível por script da página | É como a biblioteca do Supabase funciona. A defesa é não deixar script de fora rodar | |
| Celular de verdade | O certificado da instalação foi testado no Chrome do computador, pela rede. Falta abrir num iPhone e num Android, em especial o tempo real, que o Safari pode recusar enquanto a autoridade não for instalada | Alguém com o aparelho |
| Windows de verdade | As conferências passaram em máquina do GitHub (2026-12-27). Falta uma pessoa usar num computador comum. | Alguém com Windows |
| Teste de invasão por terceiro | A auditoria foi feita por quem escreveu o código, com ajuda de revisões separadas | |

Nenhum sistema é invulnerável. Este documento diz o que foi conferido, não que não haja falha.
O que a lei exige da imobiliária e da Dataceler (LGPD, termos de uso, responsabilidade de quem
distribui) não está respondido aqui.

## Se alguém relatar uma falha

1. Reproduzir em dados de teste, com um caso novo em `desktop/testes/seguranca.mjs` ou em
   `supabase/ci/crm-imob-seguranca-checks.sql`.
2. Corrigir, rodar as conferências acima e a regressão, e gerar os instaladores.
3. Publicar a versão nova e avisar quem baixou. Hoje não há lista de quem baixou.

Versão das peças: conferir os avisos de segurança de supabase/auth, supabase/storage, PostgREST,
PostgreSQL e Electron antes de cada versão. `npm audit` não enxerga essas peças, porque vêm
compiladas ou baixadas prontas. O que ele ainda aponta em `desktop/` é da ferramenta que monta o
instalador, que não vai dentro dele.
