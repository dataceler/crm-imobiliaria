#!/usr/bin/env node
// Monta a pasta que vai para a internet: a página de download, o arquivo de versão e os instaladores.
//
//   node app/publicar.mjs [--arquivos https://endereco/da/pasta/dos/instaladores/] [--saida pasta] [--codigo https://...]
//
// Lê de dist/ os instaladores da versão do package.json (o de Mac, o de Windows ou os dois), calcula
// tamanho e sha512 e grava em dist/publicar/:
//   index.html    a página, já com a versão e os tamanhos
//   imagens/      as telas do sistema que aparecem na página
//   versao.json   o que a página consulta ao abrir, para nunca oferecer versão velha
//   os instaladores (com --arquivos eles ficam em outro endereço e não são copiados)
// Sistema sem instalador em dist/ não aparece na página.
//
// Este comando só monta a pasta. Nada sai do computador.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const RAIZ = path.resolve(import.meta.dirname, "..");
const pacote = JSON.parse(fs.readFileSync(path.join(RAIZ, "package.json"), "utf8"));
const versao = pacote.version;

function sair(texto) {
  console.error(`\n${texto}\n`);
  process.exit(1);
}
function opcao(nome) {
  const i = process.argv.indexOf(`--${nome}`);
  return i >= 0 ? process.argv[i + 1] || "" : "";
}
const sha512 = (arquivo) =>
  new Promise((ok, erro) => {
    const h = crypto.createHash("sha512");
    fs.createReadStream(arquivo).on("data", (d) => h.update(d)).on("end", () => ok(h.digest("base64"))).on("error", erro);
  });

if (!/^\d+\.\d+\.\d+$/.test(versao)) sair("A versão do package.json precisa ser do tipo 1.2.3.");
const base = opcao("arquivos");
if (base && !/^https:\/\/[^/]+\/.*\/$/.test(base)) sair("--arquivos precisa ser um endereço https terminado em /.");
const codigo = opcao("codigo");
const saida = path.resolve(RAIZ, opcao("saida") || "dist/publicar");

const nomes = { mac: `CRM-Imob-${versao}-mac-arm64.dmg`, windows: `CRM-Imob-${versao}-windows.exe` };
const arquivos = {};
for (const [sistema, nome] of Object.entries(nomes)) {
  const arquivo = path.join(RAIZ, "dist", nome);
  if (!fs.existsSync(arquivo)) continue;
  arquivos[sistema] = { nome, url: base ? base + nome : nome, tamanho: fs.statSync(arquivo).size, sha512: await sha512(arquivo) };
}
if (Object.keys(arquivos).length === 0) sair(`Não achei instalador da versão ${versao} em dist/. Rode: npm run mac (ou npm run win).`);

const dados = JSON.stringify({ versao, data: new Date().toISOString().slice(0, 10), arquivos });
const modelo = fs.readFileSync(path.join(RAIZ, "app", "pagina", "index.html"), "utf8");
if (!modelo.includes("/*MANIFESTO*/null") || !modelo.includes('/*CODIGO*/""')) sair("A página modelo mudou e o gerador não achou onde gravar a versão.");

fs.mkdirSync(saida, { recursive: true });
fs.writeFileSync(path.join(saida, "versao.json"), `${JSON.stringify({ dados })}\n`);
const seguro = (texto) => texto.replace(/</g, "\\u003c");
fs.writeFileSync(
  path.join(saida, "index.html"),
  modelo.replace("/*MANIFESTO*/null", seguro(dados)).replace('/*CODIGO*/""', seguro(JSON.stringify(/^https:\/\//.test(codigo) ? codigo : ""))),
);
// Imagens do sistema usadas pela página (geradas por scripts/imagens-da-pagina.mjs).
fs.cpSync(path.join(RAIZ, "app", "pagina", "imagens"), path.join(saida, "imagens"), { recursive: true });
if (!base) {
  for (const { nome } of Object.values(arquivos)) {
    const de = path.join(RAIZ, "dist", nome);
    const para = path.join(saida, nome);
    fs.rmSync(para, { force: true });
    try {
      fs.linkSync(de, para);
    } catch {
      fs.copyFileSync(de, para);
    }
  }
}
console.log(
  `Versão ${versao} pronta em ${path.relative(RAIZ, saida)}/\n` +
    Object.entries(arquivos).map(([sistema, a]) => `  ${sistema}: ${a.nome}  ${Math.round(a.tamanho / 1048576)} MB`).join("\n") +
    (Object.keys(arquivos).length < 2 ? `\n  (só ${Object.keys(arquivos).join(", ")}: o outro sistema não aparece na página)` : "") +
    "\n\nNada foi publicado. Para pôr no ar, suba o conteúdo dessa pasta para um endereço https.",
);
