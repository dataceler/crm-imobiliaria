# Instalação do CRM Imob na sua imobiliária

Este guia instala o CRM Imob em um computador da própria imobiliária. O programa, o banco de
dados e os arquivos (fotos, áudios, anexos) ficam nesse computador. Nada depende de um
servidor nosso, e nenhum serviço pago é obrigatório para o CRM funcionar.

Ele foi escrito para duas pessoas: o dono da imobiliária, que precisa saber o que está sendo
instalado e como cuidar disso, e quem for fazer a instalação para ele. Os comandos estão
prontos para copiar. Onde houver uma decisão, o guia diz qual é a escolha mais simples.

## Resumo em um minuto

| Pergunta | Resposta |
|---|---|
| Onde os dados ficam? | No computador onde você instalar, dentro do Docker. |
| O que preciso instalar antes? | Só o Docker. |
| Quanto tempo leva? | Depende da internet: a primeira vez baixa alguns GB de programas. Na nossa máquina de teste, com tudo já baixado, a instalação inteira levou cerca de um minuto. |
| Quantos comandos? | Um: `bash install.sh`. Ele faz duas perguntas. |
| Funciona sem internet? | Depois de instalado, sim, no próprio computador e na rede local. A instalação precisa de internet. O WhatsApp oficial precisa sempre. |
| Dá para usar no celular? | Sim. Na mesma rede, pelo navegador. Como aplicativo instalado e pela internet, só com HTTPS (seção 6). |
| E o backup? | Um comando: `bash backup.sh`. Você decide quando roda e para onde copia. |

## 1. O que você precisa

**Um computador que fique ligado** enquanto a equipe usa o CRM. Pode ser um computador da
recepção ou um mini PC. Se ele desligar, o CRM sai do ar até ligar de novo.

| Item | Mínimo | Recomendado |
|---|---|---|
| Sistema | Windows 10 ou 11 (64 bits), macOS ou Linux | o que você já tem |
| Memória | 4 GB | 8 GB |
| Disco livre | 15 GB | 30 GB ou mais, se for guardar muitos anexos |
| Internet | para instalar e atualizar | fixa, se for publicar o CRM na internet |

Os programas ocupam perto de 8 GB em disco depois de baixados. Em uso, na nossa medição com
a instalação vazia, tudo junto ficou abaixo de 1 GB de memória.

**Docker.** É o programa que roda o CRM e o banco dentro de "caixas" isoladas, sem espalhar
nada pelo sistema.

- **Windows:** instale o [Docker Desktop](https://docs.docker.com/desktop/setup/install/windows-install/)
  com a opção WSL 2 marcada (é o padrão). Depois instale o "Ubuntu" pela Microsoft Store e
  abra uma vez para criar o usuário. No Docker Desktop, em Settings, Resources, WSL
  integration, ligue a integração com o Ubuntu. Todos os comandos deste guia são digitados
  na janela do **Ubuntu**, não no Prompt de Comando.
- **Mac:** instale o [Docker Desktop](https://docs.docker.com/desktop/setup/install/mac-install/)
  e use o aplicativo Terminal.
- **Linux:** instale o [Docker Engine](https://docs.docker.com/engine/install/) com o plugin
  Compose. Se o Docker pedir `sudo`, rode os comandos deste guia com `sudo` na frente.

Em qualquer um, o Docker Compose precisa ser o 2.24 ou mais novo. O instalador confere isso
e avisa.

No Docker Desktop, ligue em Settings, General, a opção de iniciar junto com o computador.
Assim o CRM volta sozinho depois de uma queda de energia.

> O Docker Desktop é gratuito para empresas pequenas, dentro dos limites dos termos da
> Docker. Confira os termos atuais no site da Docker antes de instalar. No Linux, o Docker
> Engine é software livre.

## 2. Baixar o programa

Você recebe o CRM Imob como uma pasta (um `.zip`) ou como um endereço de repositório Git.

No Windows, guarde a pasta **dentro do Ubuntu** (por exemplo em `~/crm-imob`), não em
`C:\`. Dentro do Ubuntu a instalação é mais rápida e o arquivo de segredos fica protegido.

```bash
# Com Git:
git clone <<endereço do repositório>> ~/crm-imob

# Ou com o .zip que você recebeu:
unzip crm-imob.zip -d ~/
```

## 3. Instalar

```bash
cd ~/crm-imob/install
bash install.sh
```

O instalador faz duas perguntas:

1. **Porta.** Aperte Enter para aceitar a 8080. Só mude se outro programa já usa essa porta.
2. **Endereço.** Aperte Enter para usar só neste computador (`http://localhost:8080`). Se já
   sabe que outros aparelhos vão acessar, veja antes a seção 5 (rede local) ou a 6 (internet).

Depois ele trabalha sozinho:

| Etapa | O que acontece |
|---|---|
| Segredos | Gera as senhas e chaves desta instalação e grava em `install/.env`, que só o seu usuário consegue ler. Nada é mostrado na tela. |
| Construção | Monta o aplicativo. É a parte demorada na primeira vez. |
| Banco | Sobe o banco de dados, o serviço de login e o de arquivos. |
| Migrações | Cria as tabelas do CRM, na ordem. |
| Conferência | Sobe o resto e testa se o aplicativo responde e alcança o banco. |

Deu certo quando a última mensagem for:

```text
Pronto. O CRM Imob está no ar em: http://localhost:8080
```

Pode rodar `bash install.sh` de novo quando quiser. Ele não troca senha que já existe, não
repete migração e não recria o que não mudou.

Para instalar sem perguntas (por exemplo, por outro script):

```bash
bash install.sh --sim                                  # tudo no padrão
bash install.sh --porta 8090 --sim                     # outra porta
bash install.sh --url http://192.168.0.10:8080         # já com o endereço da rede
```

## 4. Criar o primeiro usuário e chamar a equipe

1. Abra o endereço no navegador e clique em **Criar conta** (ou vá direto em
   `http://localhost:8080/signup`).
2. Preencha nome, e-mail e senha e clique em **Criar conta**.
3. Você entra direto no sistema: nesta instalação a conta já nasce ativa e não chega e-mail
   de confirmação. (Se você ligar um servidor de e-mail e a confirmação, seção 7, a tela
   passa a pedir para verificar o e-mail antes do primeiro acesso.)
4. Essa primeira conta é a da imobiliária. Para trazer corretores e atendentes, entre em
   **Configurações, Equipe, Convidar membro**. O CRM gera um link. Mande o link para a
   pessoa: ela cria a senha dela e já entra na sua conta.

**Cadastro aberto.** Por padrão, qualquer pessoa que alcance o endereço consegue criar uma
conta nova. Ela cai em uma conta separada e não enxerga os dados da sua imobiliária, mas
ocupa espaço no seu computador. Se o CRM está publicado na internet e a equipe já entrou,
feche o cadastro:

```bash
cd ~/crm-imob/install
# abra o arquivo .env em um editor de texto e troque a linha:
#   DISABLE_SIGNUP=true
bash install.sh --sim
```

Com o cadastro fechado, convites também param de funcionar. Para convidar alguém, volte
para `DISABLE_SIGNUP=false`, rode `bash install.sh --sim`, convide e feche de novo.

**Esqueci a senha.** Sem servidor de e-mail, o link "Esqueci minha senha" da tela não
funciona. Quem tem acesso ao computador troca a senha assim:

```bash
bash redefinir-senha.sh pessoa@suaimobiliaria.com.br
```

## 5. Acessar do celular ou de outro computador na mesma rede

O endereço do CRM fica gravado dentro do aplicativo na hora da construção. Por isso cada
instalação tem **um endereço só**. Quem instalou com `http://localhost:8080` só usa no
próprio computador. Para a rede local, troque o endereço pelo número de IP do computador.

1. Descubra o IP do computador na rede:

   | Sistema | Como ver |
   |---|---|
   | Windows | No Prompt de Comando: `ipconfig`. Procure "Endereço IPv4" (algo como `192.168.0.10`). |
   | Mac | No Terminal: `ipconfig getifaddr en0` |
   | Linux | No terminal: `hostname -I` |

2. Reinstale apontando para esse endereço (leva alguns minutos, porque reconstrói o
   aplicativo; os dados não são tocados):

   ```bash
   cd ~/crm-imob/install
   bash install.sh --url http://192.168.0.10:8080
   ```

3. No celular, conectado ao mesmo Wi-Fi, abra `http://192.168.0.10:8080` no navegador.
   Daí em diante, use esse endereço também no próprio computador.

Três cuidados:

- **Firewall.** No Windows, na primeira vez, o sistema pergunta se o Docker pode receber
  conexões na rede privada. Responda que sim. Se o celular não abrir a página, é quase
  sempre isso.
- **IP que muda.** O roteador pode dar outro IP ao computador depois de um tempo, e aí o
  endereço para de funcionar. Peça a quem cuida da internet para **reservar o IP** desse
  computador no roteador. Se o IP mudar mesmo assim, rode o passo 2 com o IP novo.
- **Sem HTTPS, o celular usa pelo navegador, e só.** Instalar o CRM como aplicativo na tela
  do celular e gravar áudio pelo microfone exigem HTTPS. Na rede local sem HTTPS, o CRM
  abre, lista, cadastra e conversa, mas essas duas coisas não funcionam fora do próprio
  computador. Para tê-las, siga a seção 6.

## 6. Publicar na internet com HTTPS

Você precisa disto em três casos: usar o CRM fora da imobiliária, instalar como aplicativo
no celular, ou ligar o WhatsApp oficial (a Meta só entrega mensagens em endereço público com
HTTPS).

Nos dois caminhos abaixo você precisa de um **domínio seu**, por exemplo
`crm.suaimobiliaria.com.br`. O registro de domínio tem custo anual e é o único custo deste
guia. Quem já tem o site da imobiliária já tem o domínio: basta criar o subdomínio `crm`.

### Caminho A: Caddy, que já vem no pacote

O Caddy é um servidor que pede e renova o certificado HTTPS sozinho. É a escolha quando a
internet da imobiliária tem IP fixo, ou quando você consegue abrir portas no roteador.

O que precisa estar pronto antes:

| O quê | Quem faz |
|---|---|
| No painel do domínio, um registro `A` de `crm.suaimobiliaria.com.br` para o IP público da imobiliária | quem cuida do domínio |
| No roteador, as portas **80** e **443** encaminhadas para o computador do CRM | quem cuida da internet |
| Nenhum outro programa usando as portas 80 e 443 nesse computador | quem instala |

Depois:

```bash
cd ~/crm-imob/install
bash install.sh --url https://crm.suaimobiliaria.com.br --caddy
```

O certificado sai em até um ou dois minutos. Se a conferência final falhar, o instalador
diz o que olhar. O mais comum é o domínio ainda não apontar para o lugar certo ou a porta
80 estar fechada. Para acompanhar: `docker compose logs -f caddy`.

Se a internet da imobiliária não tem IP fixo, o IP público muda de tempos em tempos e o
domínio para de apontar para o lugar certo. Nesse caso, prefira o caminho B.

### Caminho B: Cloudflare Tunnel, sem abrir porta no roteador

Não testamos este caminho. Ele está aqui porque resolve o caso em que não dá para abrir
portas (internet sem IP fixo, ou roteador que você não controla). O túnel sai de dentro do
seu computador para a Cloudflare, e a Cloudflare atende o seu domínio com HTTPS.

1. Tenha o domínio gerenciado em uma conta da Cloudflare. Confira no site deles se o plano
   que você usa inclui o Tunnel.
2. Instale o `cloudflared` no computador do CRM e crie um túnel, seguindo a
   [documentação da Cloudflare](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/).
3. No túnel, aponte `crm.suaimobiliaria.com.br` para `http://localhost:8080`.
4. Reconfigure o CRM para esse endereço, sem o Caddy:

   ```bash
   cd ~/crm-imob/install
   bash install.sh --url https://crm.suaimobiliaria.com.br --sem-caddy
   ```

Neste modo a porta 8080 só abre para o próprio computador, então o `cloudflared` precisa
estar instalado nele (não em outro contêiner). E o próprio aplicativo fala com o banco pelo
endereço público: se a internet cair, o CRM para, mesmo para quem está na imobiliária.

### Ligar o WhatsApp oficial

Com o endereço em HTTPS funcionando:

1. Abra `install/.env` e preencha `META_APP_SECRET` (e `META_APP_ID`, se for usar modelos
   de mensagem com imagem). Os valores vêm do painel Meta for Developers, em Configurações
   do aplicativo, Básico.
2. Rode `bash install.sh --sim`.
3. No CRM, em Configurações, WhatsApp, siga o passo a passo da tela. O endereço que a Meta
   pede para o webhook é `https://crm.suaimobiliaria.com.br/api/whatsapp/webhook`.

A conta na Meta e as mensagens do WhatsApp oficial são cobradas pela Meta, não por nós. O
CRM funciona sem o WhatsApp ligado.

## 7. Ligar um servidor de e-mail (opcional)

Sem e-mail, tudo funciona, menos duas coisas: o "Esqueci minha senha" da tela e a
confirmação do e-mail no cadastro. Se quiser as duas, use o servidor de e-mail (SMTP) da
hospedagem do seu domínio ou do seu provedor. Abra `install/.env` e preencha:

```text
SMTP_HOST=smtp.seuprovedor.com.br
SMTP_PORT=587
SMTP_USER=crm@suaimobiliaria.com.br
SMTP_PASS='a senha desse e-mail, entre aspas simples'
SMTP_ADMIN_EMAIL=crm@suaimobiliaria.com.br
SMTP_SENDER_NAME='Sua Imobiliária'
MAILER_AUTOCONFIRM=false
```

Depois rode `bash install.sh --sim`. Deixe `MAILER_AUTOCONFIRM=true` se quiser só o
"Esqueci minha senha", sem exigir confirmação no cadastro. Não testamos o envio com um
servidor real: faça um teste de "Esqueci minha senha" logo depois de configurar.

## 8. Backup e restauração

### Fazer o backup

```bash
cd ~/crm-imob/install
bash backup.sh
```

O CRM continua funcionando enquanto o backup roda. Ele cria uma pasta com a data e a hora,
por exemplo `crm-imob-backups/2026-12-26_101500`, **ao lado** da pasta do programa (fora
dela, para que apagar ou atualizar o programa não leve os backups junto). Para gravar em
outro lugar, como um HD externo:

```bash
bash backup.sh /caminho/do/hd-externo/backups-crm
```

O que tem dentro de cada pasta de backup:

| Arquivo | O que é |
|---|---|
| `banco.dump` | Todos os dados: usuários, contatos, imóveis, conversas, funis. |
| `arquivos.tar.gz` | Fotos, áudios e anexos enviados e recebidos. |
| `env` | Cópia do arquivo de segredos, com a chave que abre os tokens gravados no banco. |
| `extensoes.txt`, `publicacoes.txt`, `cron.sql`, `conferencia.txt` | Ajustes do banco, contagens e a impressão digital das regras de acesso, que a restauração usa para conferir. |
| `LEIA-ME.txt` | Data, versão e o que tem na pasta. |

Três regras que evitam a perda de tudo:

1. **Copie o backup para fora do computador.** Um backup no mesmo disco não protege contra
   roubo, incêndio ou disco queimado. HD externo ou a nuvem da imobiliária.
2. **A pasta do backup abre a instalação inteira.** Ela tem os segredos. Guarde como guarda
   as chaves da imobiliária e não mande por e-mail ou mensagem.
3. **O backup não roda sozinho.** Escolha uma rotina (todo dia no fim do expediente, por
   exemplo) e alguém responsável. Apague de vez em quando os backups muito antigos, porque
   eles não são apagados sozinhos.

Para agendar no Linux ou no Mac, todo dia às 20h, rode `crontab -e` e acrescente:

```text
0 20 * * * cd $HOME/crm-imob/install && bash backup.sh >> $HOME/crm-imob-backup.log 2>&1
```

No Windows, o Agendador de Tarefas pode chamar o mesmo comando dentro do Ubuntu
(`wsl.exe -d Ubuntu -- bash -lc "cd ~/crm-imob/install && bash backup.sh"`). Não testamos
esse agendamento: confira no dia seguinte se a pasta do backup apareceu.

### Restaurar

```bash
cd ~/crm-imob/install
bash restore.sh ../../crm-imob-backups/2026-12-26_101500
```

A restauração **troca** o banco e os arquivos atuais pelos do backup. O que foi cadastrado
depois da data do backup se perde. Por isso o comando pede que você digite `RESTAURAR` e,
antes de trocar, guarda o estado atual em um backup novo. No fim ele compara as contagens
(usuários, tabelas, arquivos) e as regras de acesso do banco (quem pode ler e gravar o quê)
com as anotadas no dia do backup, e só sobe o CRM se baterem. Backup feito por uma versão
antiga do programa, sem a anotação das regras de acesso, é conferido só pelas contagens.

**Computador novo, ou o antigo quebrou:** instale o Docker (seção 1), copie a pasta do
programa e a pasta do backup para o computador novo e rode o mesmo comando. Não precisa
rodar o `install.sh` antes: a configuração vem de dentro do backup, com o mesmo endereço.
Se o endereço mudou (outro IP, por exemplo), rode depois
`bash install.sh --url NOVO_ENDERECO`.

## 9. Atualizar

Quando sair uma versão nova:

```bash
cd ~/crm-imob/install
bash update.sh --baixar      # se a pasta veio de "git clone"
```

Se você recebe as versões em `.zip`, extraia a nova por cima da pasta do programa (o
arquivo `install/.env` continua onde está) e rode `bash update.sh`.

A atualização faz um backup, reconstrói o aplicativo, aplica só as migrações novas e
confere se subiu. Se uma migração falhar, ela é desfeita inteira, a versão anterior
continua no ar e a mensagem diz qual arquivo falhou.

## 10. Dia a dia

Todos estes comandos são rodados dentro de `~/crm-imob/install`.

| Quero | Comando |
|---|---|
| Ver se está tudo no ar | `docker compose ps` |
| Ver o que o aplicativo está registrando | `docker compose logs -f app` |
| Reiniciar só o aplicativo | `docker compose restart app` |
| Parar tudo (os dados ficam) | `docker compose stop` |
| Ligar de novo | `docker compose up -d` |
| Trocar o endereço ou a porta | `bash install.sh --url NOVO_ENDERECO` |
| Aplicar uma mudança feita no `.env` | `bash install.sh --sim` |
| Trocar a senha de alguém | `bash redefinir-senha.sh email@dominio.com.br` |

**Painel do banco (para quem dá suporte).** O pacote traz o Studio do Supabase, desligado.
Para ligar: `docker compose --profile studio up -d studio` e abrir `http://localhost:8083`
no próprio computador. Ele não tem senha própria e por isso só abre nesse computador. Para
desligar: `docker compose --profile studio rm -s -f studio meta`.

**Desinstalar.** `docker compose down` remove os programas e mantém os dados.
`docker compose down -v` apaga também o banco e os arquivos, sem volta. Faça um backup antes.

## 11. Quando algo não funciona

| Sintoma | Causa mais comum | O que fazer |
|---|---|---|
| "o Docker está instalado, mas não está rodando" | Docker Desktop fechado | Abrir o Docker Desktop e esperar ele iniciar. |
| "a porta 8080 já está em uso" | Outro programa usa a porta | `bash install.sh --porta 8090` |
| A página abre no computador e não abre no celular | Firewall, ou o endereço ainda é `localhost` | Seção 5. |
| Funcionava na rede e parou | O IP do computador mudou | `bash install.sh --url http://IP-NOVO:8080` e reservar o IP no roteador. |
| Criei a conta e a tela pede para verificar o e-mail | A confirmação por e-mail foi ligada sem um servidor de e-mail funcionando | Confira a seção 7, ou desligue a confirmação e use `redefinir-senha.sh` para entrar. |
| A tela abre, mas o login não sai do lugar | O endereço digitado não é o endereço da instalação | Usar exatamente o endereço que o instalador mostrou. |
| Instalação termina com "não respondeu 200" | O endereço não chega ao computador (domínio, porta, certificado) | Ler a dica que o instalador mostra e `docker compose logs --tail 50 app kong caddy`. |
| Esqueci a senha | Sem servidor de e-mail | `bash redefinir-senha.sh email` |
| O computador reiniciou e o CRM não voltou | Docker Desktop não inicia sozinho | Ligar a opção de iniciar com o computador e abrir o Docker. |

## 12. Limites desta instalação

Para decidir bem, convém saber o que este pacote não faz.

- **Um endereço por instalação.** O endereço fica gravado no aplicativo. Quem instalou com
  IP da rede não acessa por `localhost` e vice-versa. Trocar exige reconstruir (alguns
  minutos, sem perder dados).
- **Sem HTTPS, o CRM fica limitado fora do próprio computador.** Não instala como
  aplicativo no celular, não grava áudio pelo microfone e não liga o WhatsApp oficial.
- **O WhatsApp oficial depende de terceiros.** Precisa de domínio, endereço público com
  HTTPS e conta na Meta, que cobra pelas mensagens.
- **Sem servidor de e-mail, não há "Esqueci minha senha" pela tela.** A troca de senha é
  pelo comando da seção 4. Convites são sempre por link, com ou sem e-mail.
- **O cadastro vem aberto.** Feche depois que a equipe entrar, se o endereço for público
  (seção 4).
- **Computador desligado, CRM fora do ar.** Não há servidor reserva. Em caso de defeito, o
  caminho é restaurar o último backup em outro computador.
- **O backup depende de você.** Não é automático e fica no mesmo disco até alguém copiar.
- **O disco não é cifrado por este pacote.** Quem levar o computador leva os dados. Ligue a
  criptografia de disco do sistema (BitLocker no Windows, FileVault no Mac).
- **Quem tem acesso ao computador tem acesso a tudo.** O arquivo `install/.env` e a pasta
  de backups abrem o banco inteiro.
- **As versões do banco e dos serviços são fixas.** Elas só mudam quando sai uma versão
  nova do pacote. Não há atualização automática de segurança.
- **Na rede, todos os visitantes podem aparecer com o mesmo IP** para o CRM, por causa do
  Docker Desktop. O limite de tentativas por IP (em links de convite, por exemplo) passa a
  valer para todos juntos.
- **As chaves internas valem 20 anos** a partir da instalação. Antes disso é preciso gerar
  novas.
- **Com Cloudflare Tunnel, sem internet não há CRM**, nem para quem está na imobiliária.

O que foi testado e o que não foi, na data deste guia:

| Testado | Não testado |
|---|---|
| Instalação do zero, reinstalação e troca de endereço em macOS com Docker Desktop | Windows com WSL 2 e Linux |
| Endereço `localhost`, IP da rede local e nome de máquina | Caddy com domínio real e certificado de verdade |
| Cadastro e login pelo navegador, regras de acesso por usuário, arquivos e tempo real | Cloudflare Tunnel |
| Backup, restauração no mesmo computador e do zero, atualização com migração nova | Envio de e-mail por SMTP |
| Painel do banco (Studio) | Uso com muitas pessoas ao mesmo tempo |
| | WhatsApp oficial de ponta a ponta |

## 13. Para quem instala: como o pacote é montado

- `install/docker-compose.yml` sobe o Supabase mínimo (Postgres, GoTrue, PostgREST,
  Realtime, Storage e o gateway Kong), o aplicativo construído pelo `Dockerfile` da raiz e
  um agendador que chama `/api/automations/cron` e `/api/leads/cron` a cada minuto com o
  cabeçalho `x-cron-secret`. Caddy e Studio são perfis opcionais (`https` e `studio`).
- O gateway é a única porta publicada. Ele manda `/auth/v1`, `/rest/v1`, `/realtime/v1` e
  `/storage/v1` para o Supabase e todo o resto para o aplicativo. O navegador fala com uma
  origem só. Por isso o aplicativo não pode ter rota própria começando com esses quatro
  caminhos, e o gateway tira o cabeçalho `Cookie` do que vai para o Supabase (o Realtime
  recusa cabeçalho grande, e o cookie de sessão do aplicativo é grande).
- `NEXT_PUBLIC_SUPABASE_URL` é o próprio endereço público e fica gravado no pacote na
  construção. O servidor do Next usa o mesmo endereço de dentro do contêiner, então esse
  endereço precisa chegar ao gateway também por dentro: com `localhost`, por uma ponte TCP
  no comando do serviço `app`; com nome de máquina, por apelido de rede no gateway; com IP
  da rede, saindo e voltando pela porta publicada; com domínio e Caddy, por apelido de rede
  no Caddy. O cabeçalho do `docker-compose.yml` explica cada caso.
- As migrações de `supabase/migrations` são aplicadas pelo `install.sh` depois que o auth e
  o storage criaram os esquemas deles. O controle fica em
  `supabase_migrations.schema_migrations`, a mesma tabela da Supabase CLI. Cada arquivo
  roda em uma transação.
- `install/.env.example` descreve cada variável. O `.env` de verdade é criado pelo
  instalador com permissão 600 e nunca entra no Git.
- Dados: volumes do Docker `<projeto>_db-data` (banco) e `<projeto>_storage-data`
  (arquivos). O nome do projeto está em `COMPOSE_PROJECT_NAME`, no `.env`.
