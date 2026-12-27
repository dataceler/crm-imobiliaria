# CRM Imob

**Nenhum lead da imobiliária sem resposta.** Você abre e vê com quem está cada lead, há quanto tempo ele
espera e o que já foi feito. Se um corretor não atende, o próximo atende.

Gratuito, de código aberto e instalado no computador da própria imobiliária: os clientes ficam com você.

![A tela de hoje: leads esperando, visitas do dia e tarefas](docs/imagens/hoje-claro.webp)

## O que muda na imobiliária

| Hoje | Com o CRM Imob |
|---|---|
| O lead chega e ninguém sabe quem ficou com ele | Cada lead tem um dono e um prazo. Passou do prazo, vai para outro corretor, e a tela explica por quê |
| O mesmo cliente é atendido por dois corretores | Quem já conversou com ele recebe o lead de volta |
| Duas visitas no mesmo imóvel, na mesma hora | O sistema recusa a segunda |
| Imóvel com lead e sem visita passa despercebido | O funil por imóvel mostra quantos leads viraram visita |
| Quem sai da equipe leva a carteira | A carteira fica na imobiliária, e cada corretor vê só o que é dele |

Os leads entram por portal, site, e-mail e WhatsApp oficial, ou são cadastrados à mão. O que ainda não foi
provado com um portal ou um número de verdade está em [docs/crm-imob.md](docs/crm-imob.md).

## Como usar

| Para quem | Caminho |
|---|---|
| Quer instalar e abrir, em Mac ou Windows | O aplicativo. Os instaladores ainda não foram publicados; dá para montar o seu com [`desktop/README.md`](desktop/README.md) |
| Quer pôr num servidor próprio | O pacote com Docker: [`docs/instalacao.md`](docs/instalacao.md) |
| Quer mexer no código | Os passos abaixo |

O aplicativo pede Mac com chip da Apple e macOS 15 ou mais novo, ou Windows 10 ou 11 de 64 bits.

### Rodar o código

Precisa de Node 22.12 ou mais novo, Go e, no Mac, as ferramentas de linha de comando do Xcode.

```bash
npm install
bash desktop/pecas-mac.sh
(cd desktop && npm install && cd motor && npm install)
cd desktop && npm run sistema && npm run app
```

O segundo comando baixa e compila o banco, o login e as outras peças, uma vez só. O último abre o CRM com
os dados numa pasta separada do código.

## Documentos

| Assunto | Onde |
|---|---|
| O que o sistema faz, como distribui os leads e o que falta | [docs/crm-imob.md](docs/crm-imob.md) |
| Como o lead entra por portal, site, e-mail e API | [docs/entrada-de-leads.md](docs/entrada-de-leads.md) |
| Segurança: o que foi conferido e o que não está resolvido | [docs/seguranca.md](docs/seguranca.md) |
| O aplicativo por dentro | [desktop/README.md](desktop/README.md) |
| Como contribuir | [CONTRIBUTING.md](CONTRIBUTING.md) |

Os documentos em inglês em `docs/` vêm do projeto de origem e continuam valendo para a parte de WhatsApp,
API e servidor.

## Os dados ficam com a imobiliária

A Dataceler não guarda, não recebe e não tem como ver contato, conversa ou qualquer informação do seu CRM.
Não há servidor nosso, cadastro para baixar nem medição de uso. Tudo fica no computador, ou no servidor, da
própria imobiliária.

O que sai de lá, e só quando alguém da imobiliária liga ou usa:

| Para onde | O quê |
|---|---|
| WhatsApp (Meta) | As mensagens da conta que o gestor conectar |
| ViaCEP e BrasilAPI | O CEP digitado, para preencher o endereço |
| A empresa de inteligência artificial que o gestor configurar | O texto da conversa, para sugerir a resposta |
| O sistema que o gestor ligar por webhook | Os avisos que ele escolher |

Um teste automático vigia as conexões do aplicativo e falha se algo sair sozinho
([docs/seguranca.md](docs/seguranca.md)). Quem usa decide o que cadastra, quem tem acesso e quando apaga, e
responde por isso perante a lei de proteção de dados. O programa é entregue como está, sem garantia, nos
termos da [licença](LICENSE).

**Ao pedir ajuda aqui, não mande dado de cliente.** Issue e imagem no GitHub são públicas.

## Licença e origem

MIT. O CRM Imob é feito pela [Dataceler](https://github.com/dataceler) a partir do
[wacrm](https://github.com/ArnasDon/wacrm), de Arnas Donauskas, também MIT. As peças de terceiros estão em
[LICENCAS-DE-TERCEIROS.md](LICENCAS-DE-TERCEIROS.md).
