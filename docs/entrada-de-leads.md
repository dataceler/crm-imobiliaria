# Entrada de leads

Como o lead de um portal, do site ou de um e-mail chega ao CRM Imob, entra no funil e é
entregue a um corretor.

## O que acontece com cada lead

1. O sistema procura o cliente pelo telefone (ou pelo e-mail, se não houver telefone). Se já
   existe, usa o cadastro que está lá; se não, cria o contato.
2. Procura o imóvel pelo código do anúncio. Se o código não está na carteira, o lead entra do
   mesmo jeito e o código fica anotado no negócio.
3. Cria o negócio na primeira etapa do funil. Se o mesmo cliente já tem um negócio aberto para
   o mesmo imóvel (ou sem imóvel), o negócio é reaproveitado e o corretor recebe o aviso
   "cliente voltou a pedir contato".
4. Distribui conforme a aba Distribuição: memória, regras, fila e, se ninguém puder atender,
   bolsão.

O telefone pode vir como o cliente escreve: `(61) 99999-8888`, `061 99999-8888`,
`5561999998888`. O sistema acrescenta o `+55`, confere o DDD e completa o nono dígito de
celular antigo. Telefone que não forma um número válido é recusado, e o envio aparece em
"Últimos envios recebidos" com o motivo.

## Criar uma entrada

Em **Distribuição, aba Entradas**, o administrador cria a entrada e escolhe:

| Campo | Para que serve |
|---|---|
| Nome | Para reconhecer na lista: "ZAP e Viva Real", "Formulário do site" |
| O que chega | "Portal ou site" recebe os campos do lead. "E-mail de portal" recebe o e-mail de lead e lê os campos dele |
| Origem dos leads | A origem gravada quando o envio não diz de onde veio |

O sistema mostra o endereço **uma única vez**. Copie na hora. Se perder, use "Trocar endereço":
o antigo para de funcionar e nasce um novo.

O endereço tem este formato:

```text
https://SEU-ENDERECO/api/leads/in/crmimob_in_XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX
```

Quem conhece o endereço consegue criar leads na sua conta. Trate como senha.

O endereço precisa ser alcançável de fora: instalação só em `localhost` não recebe lead de
portal. Veja a publicação com HTTPS em [instalacao.md](instalacao.md).

## Portal ou site

O endereço aceita `POST` com JSON ou com dados de formulário. Os nomes dos campos são lidos sem
diferenciar maiúscula, acento, espaço ou sublinhado. Vale qualquer um destes:

| Informação | Nomes aceitos |
|---|---|
| Nome | `name`, `nome`, `nome completo`, `cliente`, ou `first_name` com `last_name` |
| Telefone | `phone`, `telefone`, `celular`, `whatsapp`, `phoneNumber`, ou `ddd` com `phone` |
| E-mail | `email`, `e-mail` |
| Mensagem | `message`, `mensagem`, `comentário`, `observação` |
| Código do imóvel | `clientListingId`, `prop_ref`, `código do imóvel`, `código`, `referência`, `ref` |
| Origem | `source`, `origem`, `leadOrigin`, `portal` |
| Identificador do lead na origem | `originLeadId`, `external_id`, `lead_id` |

Precisa de telefone ou de e-mail. O resto é opcional.

Exemplo com JSON:

```bash
curl -X POST "https://SEU-ENDERECO/api/leads/in/SEU-TOKEN" -H "Content-Type: application/json" -d '{"name":"Maria Souza","phone":"(61) 99999-8888","message":"Quero visitar","codigo":"AP-0101","source":"site"}'
```

Exemplo com formulário:

```bash
curl -X POST "https://SEU-ENDERECO/api/leads/in/SEU-TOKEN" --data-urlencode "Nome=Maria Souza" --data-urlencode "Telefone=(61) 99999-8888" --data-urlencode "Código do imóvel=AP-0101"
```

Respostas:

| Resposta | Significado |
|---|---|
| `200 {"ok":true,"status":"created"}` | Lead criado |
| `200 {"ok":true,"status":"duplicate"}` | O cliente já tinha lead aberto; o corretor foi avisado |
| `200 {"ok":true,"status":"already_received"}` | O portal reenviou um lead que já tinha entrado |
| `422 {"error":"missing_contact"}` | Veio sem telefone e sem e-mail |
| `422 {"error":"invalid_phone"}` | O telefone não é um número válido e não veio e-mail |
| `404` | Endereço errado, apagado ou desligado |
| `429` | Mais de 120 envios por minuto do mesmo remetente |

### ZAP, Viva Real e OLX

Esses portais entregam o lead por endereço: no painel do anunciante há a opção de receber os
leads no CRM, onde se cola o endereço da entrada. O formato que eles mandam (`leadOrigin`,
`originLeadId`, `clientListingId`, `name`, `email`, `ddd`, `phone`, `message`) é lido direto, e
o `originLeadId` evita que a reentrega do mesmo lead vire lead repetido.

Para o lead cair no imóvel certo, o código do imóvel no CRM precisa ser o mesmo código do
anúncio no portal.

Não conferido: se o portal aceita qualquer endereço ou só o de sistemas homologados por ele. O
envio foi testado aqui com um corpo no formato publicado pelo portal, não com o portal de
verdade.

## E-mail de portal

Para o portal que só avisa por e-mail. A entrada do tipo "E-mail de portal" recebe o e-mail em
JSON e lê os campos:

```json
{ "from": "remetente", "subject": "assunto", "text": "corpo em texto", "html": "corpo em HTML" }
```

A leitura procura primeiro os marcadores que alguns portais põem no HTML (`title="lead-name"`,
`title="lead-phoneNumber"`, `title="lead-email"`, `title="listing-externalCode"`) e depois os
rótulos no texto ("Nome:", "Telefone:", "E-mail:", "Mensagem:", "Código do imóvel:"). A origem
é reconhecida pelo remetente e pelo assunto.

Não conferido: a leitura foi testada com e-mails montados no formato descrito, não com e-mails
reais de cada portal. No primeiro e-mail de cada portal, confira o lead criado e a lista
"Últimos envios recebidos".

### Encaminhar a partir do Gmail, sem custo

1. No Gmail, crie o marcador `lead-crm` e um filtro que aplique esse marcador aos e-mails de
   lead dos portais (pelo remetente).
2. Abra [script.google.com](https://script.google.com), crie um projeto e cole o código abaixo,
   com o endereço da entrada.
3. Em Acionadores, crie um acionador de tempo para a função `enviarLeads`, a cada minuto.

```js
const ENDERECO = "COLE_AQUI_O_ENDERECO_DA_ENTRADA";
const MARCADOR = "lead-crm";

function enviarLeads() {
  const props = PropertiesService.getScriptProperties();
  // Na primeira vez, olha só a última hora.
  const ultimo = Number(props.getProperty("ultimo") || Date.now() - 3600 * 1000);
  let maisRecente = ultimo;

  const conversas = GmailApp.search(
    "label:" + MARCADOR + " after:" + Math.floor(ultimo / 1000), 0, 50);

  conversas.forEach(function (conversa) {
    conversa.getMessages().forEach(function (mensagem) {
      const quando = mensagem.getDate().getTime();
      if (quando <= ultimo) return;
      const resposta = UrlFetchApp.fetch(ENDERECO, {
        method: "post",
        contentType: "application/json",
        payload: JSON.stringify({
          from: mensagem.getFrom(),
          subject: mensagem.getSubject(),
          text: mensagem.getPlainBody(),
          html: mensagem.getBody(),
        }),
        muteHttpExceptions: true,
      });
      // Erro do servidor: tenta de novo na próxima rodada.
      if (resposta.getResponseCode() < 500) maisRecente = Math.max(maisRecente, quando);
    });
  });

  props.setProperty("ultimo", String(maisRecente));
}
```

Não conferido: este script não foi executado numa conta do Google. Teste com um e-mail antes de
depender dele.

Outros caminhos que mandam o mesmo JSON: uma rota de recebimento de e-mail de um provedor de
e-mail transacional, ou um encaminhador de e-mail do serviço de DNS. Os nomes de campo desses
serviços (`sender`, `subject`, `body-plain`, `body-html`) também são lidos.

O que não existe: leitura direta de uma caixa de e-mail por IMAP. O e-mail precisa ser
encaminhado para o endereço da entrada.

## Pela API, com chave

Quem integra por sistema pode usar a API pública com uma chave criada em Configurações, com o
escopo `leads:write`:

```bash
curl -X POST "https://SEU-ENDERECO/api/v1/leads" -H "Authorization: Bearer SUA-CHAVE" -H "Content-Type: application/json" -d '{"name":"Maria Souza","phone":"(61) 99999-8888","property_code":"AP-0101","source":"site"}'
```

## WhatsApp

Quem escreve pela primeira vez para o WhatsApp da imobiliária vira lead com origem "WhatsApp" e
entra na distribuição. O corretor que recebe o lead fica também como responsável pela conversa.
Dá para desligar em Distribuição, aba Ajustes.

## Cadastro manual

Em Distribuição, "Novo lead": para o cliente que ligou ou entrou no plantão. Segue a mesma
distribuição, a menos que quem cadastra marque "Eu mesmo atendo".

## Conferir o que chegou

A aba Entradas mostra os últimos 30 envios, com o resultado de cada um. O conteúdo do envio só
é guardado quando o lead foi recusado, cortado em 4 mil caracteres, para dar para entender o
que o portal mandou.
