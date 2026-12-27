// Testes de unidade das defesas do motor. Os ataques com o aplicativo ligado estão em
// seguranca.mjs, nesta pasta.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ehDoCrm, podeAbrirFora } from "../app/enderecos.mjs";
import { certificadoDaRede, redeInterna } from "../motor/certificado.mjs";
import { destinoDe, hospedeiroAceito, origemRecusada } from "../motor/porteiro.mjs";
import { criarFreio } from "../motor/tentativas.mjs";

describe("freio de tentativas de senha", () => {
  let agora;
  let freio;
  const errar = (email, aparelho, n) => {
    for (let i = 0; i < n; i += 1) {
      if (freio.espera(email, aparelho) > 0) return i;
      freio.comecar(email, aparelho)("errada");
    }
    return n;
  };
  beforeEach(() => {
    agora = 1_000_000;
    freio = criarFreio({ agora: () => agora });
  });

  it("para depois de cinco erros da mesma pessoa no mesmo aparelho, e a espera dobra", () => {
    expect(errar("a@x.com", "10.0.0.5", 50)).toBe(5);
    expect(freio.espera("a@x.com", "10.0.0.5")).toBe(60);
    agora += 61_000;
    expect(errar("a@x.com", "10.0.0.5", 50)).toBe(5);
    expect(freio.espera("a@x.com", "10.0.0.5")).toBe(120);
  });
  it("não deixa o colega de outro aparelho travado por poucos erros", () => {
    errar("a@x.com", "10.0.0.5", 5);
    expect(freio.espera("a@x.com", "10.0.0.6")).toBe(0);
  });
  it("para o aparelho que testa muitas contas", () => {
    let total = 0;
    for (let i = 0; i < 100; i += 1) total += errar(`p${i}@x.com`, "10.0.0.5", 1);
    expect(total).toBe(30);
  });
  it("trata maiúscula e espaço como a mesma conta", () => {
    errar("a@x.com", "10.0.0.5", 5);
    expect(freio.espera("  A@X.com ", "10.0.0.5")).toBeGreaterThan(0);
  });
  it("conta as tentativas que ainda não tiveram resposta", () => {
    const abertas = [];
    let passaram = 0;
    for (let i = 0; i < 1000; i += 1) {
      if (freio.espera("a@x.com", "10.0.0.5") > 0) continue;
      passaram += 1;
      abertas.push(freio.comecar("a@x.com", "10.0.0.5"));
    }
    expect(passaram).toBe(5);
    abertas.forEach((fim) => fim("errada"));
  });
  it("senha certa zera a contagem da pessoa", () => {
    errar("a@x.com", "10.0.0.5", 4);
    freio.comecar("a@x.com", "10.0.0.5")("certa");
    expect(errar("a@x.com", "10.0.0.5", 4)).toBe(4);
  });
  it("não cresce sem fim", () => {
    for (let i = 0; i < 30_000; i += 1) freio.comecar(`p${i}@x.com`, `10.${i % 250}.${i % 200}.1`)("errada");
    expect(freio.tamanho()).toBeLessThanOrEqual(20_000);
  }, 60_000);
});

describe("para onde o porteiro manda cada pedido", () => {
  it("abre só o que o CRM usa", () => {
    expect(destinoDe("/auth/v1/token?grant_type=password", false)).toMatchObject({ destino: "login" });
    expect(destinoDe("/rest/v1/contacts?select=id", false)).toMatchObject({ destino: "api", caminho: "/contacts?select=id" });
    expect(destinoDe("/rest/v1/rpc/touch_presence", false)).toMatchObject({ destino: "api" });
    expect(destinoDe("/storage/v1/object/sign/chat-media/a.jpg", false)).toMatchObject({ destino: "arquivos" });
    expect(destinoDe("/dashboard", false)).toMatchObject({ destino: "sistema" });
  });
  it.each([
    "/storage/v1/upload/resumable/sign", "/storage/v1/upload/resumable/%73ign", "/storage/v1/s3/x", "/storage/v1/iceberg/v1",
    "/storage/v1/metrics", "/storage/v1/documentation", "/storage/v1/vector/x", "/storage/v1/object/../upload/resumable",
    "/storage/v1/object/%2e%2e/upload/resumable", "/storage/v1/object/..%2fupload", "/rest/v1/", "/rest/v1", "/rest/v1/contacts/x",
    "/auth/v1/admin/users", "/auth/v1/", "/auth/v1/otp", "/auth/v1/magiclink", "/auth/v1/authorize", "/auth/v1/sso",
    "http://127.0.0.1/storage/v1/object/a", "//evil/storage/v1/object/a", "*",
  ])("fecha %s para a rede", (url) => {
    expect(destinoDe(url, false)).toBeNull();
  });
  it("administração de usuários só de dentro", () => {
    expect(destinoDe("/auth/v1/admin/users", true)).toMatchObject({ destino: "login" });
  });
});

describe("por qual nome o CRM atende", () => {
  it.each(["localhost:4810", "127.0.0.1:4810", "192.168.0.10:4810", "[::1]:4810", os.hostname()])("aceita %s", (h) => {
    expect(hospedeiroAceito(h)).toBe(true);
  });
  it.each(["mal.example", "localhost.mal.example", "127.0.0.1.mal.example:4810", "", undefined])("recusa %s", (h) => {
    expect(hospedeiroAceito(h)).toBe(false);
  });
  it("aceita o nome liberado de propósito", () => {
    expect(hospedeiroAceito("crm.imob.com.br", ["crm.imob.com.br"])).toBe(true);
  });
});

describe("pedido vindo de outro site", () => {
  const pedido = (method, url, origin, host = "localhost:4810") => ({ method, url, headers: { host, origin } });
  it("recusa mudança e fala direta com as peças", () => {
    expect(origemRecusada(pedido("POST", "/api/leads", "http://mal.example"), {})).toBe(true);
    expect(origemRecusada(pedido("POST", "/api/leads", "http://localhost:3000"), {})).toBe(true);
    expect(origemRecusada(pedido("POST", "/api/leads", "null"), {})).toBe(true);
    expect(origemRecusada(pedido("GET", "/auth/v1/settings", "http://mal.example"), { peca: true })).toBe(true);
  });
  it("deixa a própria página, quem não é navegador e o formulário do site", () => {
    expect(origemRecusada(pedido("POST", "/api/leads", "http://localhost:4810"), {})).toBe(false);
    expect(origemRecusada(pedido("POST", "/api/leads", undefined), {})).toBe(false);
    expect(origemRecusada(pedido("POST", "/api/leads/in/abc", "https://imobiliaria.com.br"), {})).toBe(false);
  });
});

describe("certificado da rede", () => {
  let pasta;
  beforeEach(() => {
    pasta = fs.mkdtempSync(path.join(os.tmpdir(), "crm-cert-"));
  });
  afterEach(() => fs.rmSync(pasta, { recursive: true, force: true }));

  it("sai assinado pela autoridade da instalação e vale para os endereços", () => {
    const c = certificadoDaRede(pasta, ["192.168.0.10"]);
    const autoridade = new crypto.X509Certificate(c.autoridade);
    const folha = new crypto.X509Certificate(c.cert);
    expect(folha.verify(autoridade.publicKey)).toBe(true);
    expect(folha.checkIssued(autoridade)).toBe(true);
    expect(folha.checkIP("192.168.0.10")).toBe("192.168.0.10");
    expect(folha.checkIP("192.168.0.11")).toBeUndefined();
    expect(autoridade.ca).toBe(true);
    expect(folha.ca).toBe(false);
  });
  it("guarda a autoridade e troca só o do computador quando o endereço muda", () => {
    const a = certificadoDaRede(pasta, ["192.168.0.10"]);
    const b = certificadoDaRede(pasta, ["192.168.0.10"]);
    const c = certificadoDaRede(pasta, ["10.0.0.7"]);
    expect(b.cert).toBe(a.cert);
    expect(c.cert).not.toBe(a.cert);
    expect(c.autoridade).toBe(a.autoridade);
  });
  it.skipIf(process.platform === "win32")("a chave só o dono lê", () => {
    certificadoDaRede(pasta, []);
    expect(fs.statSync(path.join(pasta, "certificado.json")).mode & 0o777).toBe(0o600);
  });
  it("reconhece rede interna", () => {
    expect(["10.1.2.3", "172.16.0.1", "192.168.1.1"].every(redeInterna)).toBe(true);
    expect(["8.8.8.8", "172.32.0.1", "::1", "x"].some(redeInterna)).toBe(false);
  });
});

describe("links na janela do aplicativo", () => {
  const crm = "http://localhost:4810";
  it("reconhece só a própria origem", () => {
    expect(ehDoCrm("http://localhost:4810/inbox?a=1", crm)).toBe(true);
    for (const url of ["http://localhost:48100/", "http://localhost:4810@mal.example/", "http://localhost:4810.mal.example/", "https://localhost:4810/", "file:///etc/passwd", "javascript:alert(1)", "lixo"]) {
      expect(ehDoCrm(url, crm), url).toBe(false);
    }
    expect(ehDoCrm("http://localhost:4810/", null)).toBe(false);
  });
  it("só abre fora página, e-mail e telefone", () => {
    expect(["https://a.com", "http://a.com", "mailto:a@b.c", "tel:+5561"].every(podeAbrirFora)).toBe(true);
    expect(["file:///Applications/Calculator.app", "smb://x/y", "ms-msdt:/id", "javascript:1", "data:text/html,x", "vbscript:x", ""].some(podeAbrirFora)).toBe(false);
  });
});
