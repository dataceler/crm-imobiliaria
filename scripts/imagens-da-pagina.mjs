// Tira as telas do sistema, com a imobiliária de exemplo, para a página de download.
// Antes: sistema ligado em 5191 e scripts/imobiliaria-exemplo.mjs rodado.
//
//   PLAYWRIGHT=/pasta/node_modules/playwright node --env-file=.env.local scripts/imagens-da-pagina.mjs
//
// Com SAIDA=/pasta grava PNG de todas as telas (computador e celular, claro e escuro), para conferir.
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT ?? "playwright");
const APP = process.env.APP_URL ?? "http://localhost:5191";
const revisao = process.env.SAIDA;
const saida = revisao ?? path.resolve(import.meta.dirname, "../desktop/app/pagina/imagens");
fs.mkdirSync(saida, { recursive: true });

const TODAS = ["dashboard", "leads", "inbox", "pipelines", "visits", "tasks", "properties", "contacts", "notifications", "settings", "automations", ...(process.env.EXTRAS?.split(",") ?? [])];
const PAGINA = [["hoje", "dashboard"], ["imoveis", "properties#Funil por imóvel"], ["historico", "leads?tab=history"], ["carteira", "properties"]];
const so = process.env.SO?.split(",");

const navegador = await chromium.launch({ channel: "chrome" });
const erros = [];
async function abrir(modo, celular) {
  const contexto = await navegador.newContext({
    viewport: celular ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    deviceScaleFactor: revisao ? 1 : 2,
    isMobile: celular,
    hasTouch: celular,
    colorScheme: modo,
    locale: "pt-BR",
    reducedMotion: "reduce",
  });
  const p = await contexto.newPage();
  p.on("pageerror", (e) => erros.push(`${p.url()}: ${e.message.slice(0, 200)}`));
  p.on("console", (m) => m.type() === "error" && erros.push(`${p.url()}: ${m.text().slice(0, 200)}`));
  await p.goto(`${APP}/login`);
  await p.locator('input[type="email"]').fill(process.env.LOCAL_DEMO_EMAIL);
  await p.locator('input[autocomplete="current-password"], input[type="password"]').first().fill(process.env.LOCAL_DEMO_PASSWORD);
  await p.locator('button[type="submit"]').click();
  await p.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30_000 });
  return p;
}
// "rota#Texto" abre a rota e toca na aba com aquele nome.
async function foto(p, rotaCompleta, arquivo) {
  const [rota, aba] = rotaCompleta.split("#");
  await p.goto(`${APP}/${rota}`);
  await p.waitForLoadState("networkidle", { timeout: 6000 }).catch(() => {});
  if (aba) {
    await p.getByRole("tab", { name: aba }).click();
    await p.waitForTimeout(1500);
  }
  await p.addStyleTag({ content: "nextjs-portal{display:none!important}" });
  await p.waitForTimeout(900);
  const largura = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  if (largura > 0) erros.push(`${rota}: rolagem horizontal de ${largura}px em ${p.viewportSize().width}`);
  const png = path.join(saida, `${arquivo}.png`);
  await p.screenshot({ path: png });
  if (!revisao) {
    execFileSync("cwebp", ["-quiet", "-q", "82", png, "-o", png.replace(".png", ".webp")]);
    fs.rmSync(png);
  }
}
const combinacoes = [["light", "claro"], ["dark", "escuro"]]
  .filter(([, nome]) => !process.env.MODO || process.env.MODO === nome)
  .flatMap((m) => [false, true].map((celular) => [...m, celular]))
  .filter(([, , celular]) => !process.env.APARELHO || (process.env.APARELHO === "celular") === celular);
await Promise.all(
  combinacoes.map(async ([modo, nome, celular]) => {
    const p = await abrir(modo, celular);
    if (revisao) {
      for (const rota of so ?? TODAS) await foto(p, rota, `${rota.replace(/[^\w]+/g, "_")}-${celular ? "celular" : "computador"}-${nome}`);
    } else if (celular) await foto(p, "dashboard", `celular-${nome}`);
    else for (const [arquivo, rota] of PAGINA) await foto(p, rota, `${arquivo}-${nome}`);
    await p.context().close();
  }),
);
await navegador.close();
console.log(erros.length ? [...new Set(erros)].join("\n") : "Sem erro nem rolagem horizontal.");
