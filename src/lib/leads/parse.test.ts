import { describe, expect, it } from "vitest";

import { emailFromBody, htmlToText, looksLikeEmail, parseLeadEmail } from "./parse-email";
import { parseLeadPayload } from "./parse-payload";

describe("parseLeadPayload", () => {
  it("lê o formato de portal com DDD separado", () => {
    const lead = parseLeadPayload({
      leadOrigin: "VivaReal",
      timestamp: "2030-01-10T12:00:00Z",
      originLeadId: "abc-123",
      originListingId: "999",
      clientListingId: "AP-0101",
      name: "Maria Souza",
      email: "maria@exemplo.com",
      ddd: "61",
      phone: "999998888",
      message: "Tenho interesse",
      temperature: "Alta",
      transactionType: "SELL",
      extraData: { leadType: "CONTACT_FORM" },
    });
    expect(lead).toMatchObject({
      name: "Maria Souza",
      phone: "61999998888",
      email: "maria@exemplo.com",
      message: "Tenho interesse",
      source: "VivaReal",
      propertyCode: "AP-0101",
      externalId: "abc-123",
    });
    expect(lead.meta).toMatchObject({
      temperature: "Alta",
      transactiontype: "SELL",
      leadtype: "CONTACT_FORM",
      originlistingid: "999",
      external_id: "abc-123",
    });
  });

  it("lê formulário de site em português", () => {
    const lead = parseLeadPayload({
      Nome: "João",
      Telefone: "(11) 3333-4444",
      "E-mail": "joao@exemplo.com",
      Mensagem: "Quero visitar",
      "Código do imóvel": "CA-22",
      origem: "site",
    });
    expect(lead).toMatchObject({
      name: "João",
      phone: "(11) 3333-4444",
      email: "joao@exemplo.com",
      message: "Quero visitar",
      propertyCode: "CA-22",
      source: "site",
    });
  });

  it("lê campos embrulhados e junta nome e sobrenome", () => {
    const lead = parseLeadPayload({
      lead: { first_name: "Ana", last_name: "Lima", whatsapp: "+55 61 98888-7777" },
      utm_campaign: "lancamento",
    });
    expect(lead.name).toBe("Ana Lima");
    expect(lead.phone).toBe("+55 61 98888-7777");
    expect(lead.meta.utmcampaign).toBe("lancamento");
  });

  it("não quebra com corpo vazio ou torto", () => {
    for (const body of [null, undefined, "texto", [1, 2], {}]) {
      const lead = parseLeadPayload(body);
      expect(lead.name).toBeNull();
      expect(lead.phone).toBeNull();
    }
  });

  it("ignora valores que não são texto", () => {
    const lead = parseLeadPayload({ name: { first: "x" }, phone: ["1"], email: true });
    expect(lead.name).toBeNull();
    expect(lead.phone).toBeNull();
    expect(lead.email).toBeNull();
  });
});

describe("htmlToText", () => {
  it("separa linhas e decodifica entidades", () => {
    expect(
      htmlToText("<p>Nome:&nbsp;Jo&atilde;o</p><div>Telefone: (61)&#32;99999-8888<br>Fim &amp; ponto</div>"),
    ).toBe("Nome: João\nTelefone: (61) 99999-8888\nFim & ponto");
  });

  it("descarta estilo e script", () => {
    expect(htmlToText("<style>p{color:red}</style><p>Oi</p><script>x()</script>")).toBe("Oi");
  });
});

describe("parseLeadEmail", () => {
  it("lê os marcadores de título no HTML", () => {
    const lead = parseLeadEmail({
      from: "Canal Pro <noreply@zapimoveis.com.br>",
      subject: "Novo lead para o seu anúncio",
      html: `
        <table>
          <tr><td>Nome</td><td><span title="lead-name">Carlos Pereira</span></td></tr>
          <tr><td>E-mail</td><td><a title="lead-email" href="mailto:carlos@exemplo.com">carlos@exemplo.com</a></td></tr>
          <tr><td>Telefone</td><td><span title="lead-phoneNumber">(61) 99999-1111</span></td></tr>
          <tr><td>Código</td><td><b title="listing-externalCode">AP-0101</b></td></tr>
        </table>`,
    });
    expect(lead).toMatchObject({
      name: "Carlos Pereira",
      email: "carlos@exemplo.com",
      phone: "(61) 99999-1111",
      propertyCode: "AP-0101",
      source: "zap",
    });
  });

  it("lê rótulos no texto, com mensagem em várias linhas", () => {
    const lead = parseLeadEmail({
      from: "leads@imovelweb.com.br",
      subject: "Você recebeu um contato",
      text: [
        "Você recebeu um novo contato.",
        "",
        "Nome: Fernanda Alves",
        "Telefone: 61 98888-2222",
        "E-mail: fernanda@exemplo.com",
        "Mensagem: Olá, gostaria de mais informações.",
        "Posso visitar no sábado?",
        "Código do imóvel: CA-0042",
        "",
        "Atenciosamente, atendimento@imovelweb.com.br",
      ].join("\n"),
    });
    expect(lead).toMatchObject({
      name: "Fernanda Alves",
      phone: "61 98888-2222",
      email: "fernanda@exemplo.com",
      message: "Olá, gostaria de mais informações.\nPosso visitar no sábado?",
      propertyCode: "CA-0042",
      source: "imovelweb",
    });
  });

  it("acha telefone e e-mail soltos quando não há rótulo", () => {
    const lead = parseLeadEmail({
      from: "noreply@portal-qualquer.com.br",
      subject: "Contato pelo site",
      html: "<p>O cliente Pedro deixou o contato pedro@exemplo.com e o número (11) 97777-6666.</p><p>Dúvidas: suporte@portal-qualquer.com.br</p>",
    });
    expect(lead.email).toBe("pedro@exemplo.com");
    expect(lead.phone).toBe("(11) 97777-6666");
    expect(lead.source).toBeNull();
  });

  it("não toma o endereço do portal como e-mail do cliente", () => {
    const lead = parseLeadEmail({
      from: "noreply@vivareal.com.br",
      text: "Novo contato.\nTelefone: (61) 99999-0000\nResponda por atendimento@vivareal.com.br",
    });
    expect(lead.email).toBeNull();
    expect(lead.source).toBe("vivareal");
  });
});

describe("e-mail feito para travar o CRM", () => {
  // Qualquer pessoa com o endereço manda o que quiser. Com as expressões de antes, meio
  // megabyte destes textos segurava o servidor por minutos.
  const N = 500_000;
  const casos: Array<[string, { text?: string; html?: string }]> = [
    ["texto sem fim, sem arroba", { text: "a".repeat(N) }],
    ["arroba sem domínio", { text: "a@".repeat(N / 2) }],
    ["sinal de menor repetido", { html: "<".repeat(N) }],
    ["estilo que nunca fecha", { html: "<style>".repeat(N / 7) }],
    ["marcador que nunca fecha", { html: `${"<a ".repeat(N / 4)}title="lead-name">x` }],
    ["espaços e quebras", { text: `Nome:${" \n".repeat(N / 2)}` }],
  ];
  it.each(casos)("%s", (_nome, corpo) => {
    const inicio = performance.now();
    parseLeadEmail({ subject: "x", ...corpo });
    expect(performance.now() - inicio).toBeLessThan(3000);
  });
});

describe("corpo com cara de e-mail", () => {
  it("reconhece os nomes de campo dos serviços de recebimento", () => {
    const body = { sender: "a@b.com", subject: "Lead", "body-plain": "Nome: Zé", "body-html": "<p>Nome: Zé</p>" };
    expect(looksLikeEmail(body)).toBe(true);
    expect(emailFromBody(body)).toEqual({
      from: "a@b.com",
      subject: "Lead",
      text: "Nome: Zé",
      html: "<p>Nome: Zé</p>",
    });
    expect(looksLikeEmail({ name: "Zé", phone: "61999998888", text: "oi" })).toBe(false);
  });
});
