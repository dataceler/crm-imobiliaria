// Casca do CRM Imob como aplicativo de instalar (Mac e Windows).
//
// Abre uma janela e, por trás dela, liga o motor (desktop/motor/iniciar.mjs), que sobe o
// banco, o login, a API, os arquivos e o sistema neste computador. Fechar o aplicativo
// desliga tudo com limpeza. Os dados ficam na pasta do usuário, fora do aplicativo, e
// sobrevivem a atualizações e reinstalações.

import { app, BrowserWindow, Menu, clipboard, dialog, nativeTheme, session, shell } from "electron";
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { abrirBackup, criarBackup, nomeDoBackup, restaurarBackup, SENHA_MINIMA, temSenha } from "./copia.mjs";
import { FUNDO_CLARO, FUNDO_ESCURO } from "./fundo.mjs";
import { ehDoCrm, podeAbrirFora } from "./enderecos.mjs";
import { pedirSenha } from "./senha.mjs";

const NOME = "CRM Imob";
const MAC = process.platform === "darwin";
const AQUI = path.dirname(fileURLToPath(import.meta.url));
const PORTA_PADRAO = 4810;

app.setName(NOME);

// Um CRM aberto por vez: o banco e a porta são os mesmos.
if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

/** Onde estão o motor, as peças e o sistema: dentro do aplicativo instalado, ou no projeto. */
function recursos() {
  if (app.isPackaged) {
    const base = process.resourcesPath;
    return {
      motor: path.join(base, "motor", "iniciar.mjs"),
      pecas: path.join(base, "pecas", "plataforma"),
      sistema: path.join(base, "standalone"),
      migracoes: path.join(base, "migracoes"),
    };
  }
  const raiz = path.resolve(AQUI, "..", "..");
  return {
    motor: path.join(raiz, "desktop", "motor", "iniciar.mjs"),
    pecas: path.join(raiz, "desktop", "vendor", `${process.platform}-${process.arch}`),
    sistema: path.join(raiz, "next-desktop", "standalone"),
    migracoes: path.join(raiz, "supabase", "migrations"),
  };
}

const pastaDeDados = () => process.env.CRM_DADOS || path.join(app.getPath("userData"), "dados");
const arquivoDeAjustes = () => path.join(app.getPath("userData"), "aplicativo.json");

function lerAjustes() {
  try {
    return JSON.parse(fs.readFileSync(arquivoDeAjustes(), "utf8"));
  } catch {
    return {};
  }
}

function gravarAjustes(ajustes) {
  fs.mkdirSync(path.dirname(arquivoDeAjustes()), { recursive: true });
  fs.writeFileSync(arquivoDeAjustes(), JSON.stringify(ajustes, null, 2));
}

let ajustes = {};
let janela = null;
let motor = null;
let origem = null;
let saindo = false;
let ultimasLinhas = [];

// ------------------------------------------------------------------ motor

function portaLivre(porta) {
  return new Promise((resolve) => {
    const teste = net.createServer();
    teste.once("error", () => resolve(false));
    teste.once("listening", () => teste.close(() => resolve(true)));
    teste.listen(porta, "127.0.0.1");
  });
}

async function escolherPorta() {
  const preferida = Number(process.env.CRM_PORTA) || ajustes.porta || PORTA_PADRAO;
  for (let porta = preferida; porta < preferida + 20; porta += 1) {
    if (await portaLivre(porta)) return porta;
  }
  throw new Error(`as portas de ${preferida} a ${preferida + 19} estão ocupadas por outros programas.`);
}

function ligarMotor(porta) {
  const r = recursos();
  return new Promise((resolve, reject) => {
    const filho = spawn(
      process.execPath,
      [
        r.motor,
        "--dados", pastaDeDados(),
        "--porta", String(porta),
        "--rede", ajustes.rede === "todos" ? "todos" : "local",
        "--pecas", r.pecas,
        "--sistema", r.sistema,
        "--migracoes", r.migracoes,
        "--controle", "entrada",
      ],
      { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, stdio: ["pipe", "pipe", "pipe"], windowsHide: true },
    );
    motor = filho;
    let pronto = false;
    const ler = (dados) => {
      for (const linha of String(dados).split("\n").map((l) => l.trim()).filter(Boolean)) {
        ultimasLinhas = [...ultimasLinhas.slice(-8), linha];
        mostrarPasso(linha);
        if (!pronto && linha.includes("no ar em")) {
          pronto = true;
          resolve(`http://localhost:${porta}`);
        }
      }
    };
    filho.stdout.on("data", ler);
    filho.stderr.on("data", ler);
    filho.on("error", (erro) => reject(erro));
    filho.on("exit", (codigo) => {
      motor = null;
      if (!pronto) reject(new Error(ultimasLinhas.filter((l) => l.startsWith("ERRO")).pop() ?? `o motor parou (código ${codigo}).`));
      else if (!saindo) {
        dialog.showErrorBox(NOME, `O CRM parou de funcionar.\n\n${ultimasLinhas.slice(-3).join("\n")}\n\nAbra o aplicativo de novo. Se repetir, envie a pasta de registros (menu ${NOME}, Abrir a pasta de dados).`);
        app.quit();
      }
    });
  });
}

function desligarMotor() {
  return new Promise((resolve) => {
    if (!motor) return resolve();
    const filho = motor;
    const limite = setTimeout(() => {
      try {
        filho.kill();
      } catch {
        // já parou
      }
      resolve();
    }, 15000);
    filho.once("exit", () => {
      clearTimeout(limite);
      resolve();
    });
    try {
      filho.stdin.write("sair\n");
    } catch {
      filho.kill();
    }
  });
}

// ----------------------------------------------------------------- janela

// Mesmo desenho do CRM (src/app/globals.css): marca marinho, fundo de dobras de luz, segue o tema do sistema.
const TELA_DE_ESPERA = `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><html lang="pt-BR"><meta charset="utf-8">
<title>${NOME}</title>
<style>
  :root{color-scheme:light dark;--app:#eef1f6;--t:#0b1b36;--t2:#5f5f65;--fundo:url('${FUNDO_CLARO}');--trilho:rgba(11,27,54,.1);--barra:#0b1b36}
  @media(prefers-color-scheme:dark){:root{--app:#07090d;--t:#fcfcfc;--t2:#a9a9af;--fundo:url('${FUNDO_ESCURO}');--trilho:rgba(255,255,255,.12);--barra:#fcfcfc}}
  html,body{height:100%;margin:0}
  body{font:15px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI Variable Text","Segoe UI",sans-serif;-webkit-font-smoothing:antialiased;color:var(--t);cursor:default;user-select:none;
    background:var(--app) var(--fundo) center/cover no-repeat;
    display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;text-align:center}
  .marca{width:72px;height:72px;border-radius:18px;background:#0b1b36;color:#fff;display:grid;place-items:center;margin-bottom:16px;box-shadow:inset 0 0 0 1px rgba(255,255,255,.14),0 16px 32px -16px rgba(11,27,54,.5)}
  h1{font-size:24px;line-height:1.2;font-weight:600;letter-spacing:-.022em;margin:0}
  p{margin:0;color:var(--t2);min-height:22px}
  .trilho{width:200px;height:4px;border-radius:9px;background:var(--trilho);overflow:hidden;margin-top:18px}
  .trilho i{display:block;width:40%;height:100%;border-radius:9px;background:var(--barra);animation:v 1.6s cubic-bezier(.65,0,.35,1) infinite alternate}
  @keyframes v{from{transform:translateX(-20%)}to{transform:translateX(170%)}}
  @media(prefers-reduced-motion:reduce){.trilho i{animation:none;width:100%;opacity:.4}}
</style>
<div class="marca" aria-hidden="true"><svg width="38" height="38" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg></div>
<h1>Abrindo o ${NOME}</h1><p id="passo" role="status">Preparando os seus dados</p><div class="trilho" aria-hidden="true"><i></i></div>`)}`;

// O motor fala para o registro; na tela, cada passo vira uma frase para quem usa.
const PASSOS = [
  [/^Criando o banco/, "Primeira abertura: criando o espaço dos seus dados"],
  [/^Preparando o banco/, "Deixando tudo pronto para o primeiro uso"],
  [/^Banco /, "Quase lá"],
  [/ no ar em /, "Abrindo"],
];

function mostrarPasso(linha) {
  if (!janela || janela.isDestroyed() || origem) return;
  const texto = linha.startsWith("ERRO") ? "" : (PASSOS.find(([quando]) => quando.test(linha))?.[1] ?? linha);
  if (!texto) return;
  janela.webContents
    .executeJavaScript(`(() => { const p = document.getElementById("passo"); if (p) p.textContent = ${JSON.stringify(texto)}; })()`)
    .catch(() => {});
}

function abrirFora(url) {
  if (podeAbrirFora(url)) shell.openExternal(url);
}

function abrirJanela() {
  const medidas = ajustes.janela ?? { width: 1280, height: 860 };
  janela = new BrowserWindow({
    width: medidas.width,
    height: medidas.height,
    minWidth: 380,
    minHeight: 560,
    title: NOME,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#07090d" : "#eef1f6",
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  janela.once("ready-to-show", () => janela.show());
  // Link para fora do CRM abre no navegador do computador, não dentro do aplicativo. O link pode
  // ter vindo na mensagem de um desconhecido: só endereço de página, e-mail e telefone. Os outros
  // (file:, smb:, ms-...) fariam o computador abrir arquivo ou programa.
  janela.webContents.setWindowOpenHandler(({ url }) => {
    if (ehDoCrm(url, origem)) return { action: "allow" };
    abrirFora(url);
    return { action: "deny" };
  });
  janela.on("close", (evento) => {
    if (!janela.isDestroyed()) {
      const [width, height] = janela.getSize();
      ajustes.janela = { width, height };
      gravarAjustes(ajustes);
    }
    if (saindo) return;
    if (MAC) {
      // No Mac, fechar a janela deixa o CRM ligado (quem está na rede continua usando).
      evento.preventDefault();
      janela.hide();
      return;
    }
    if (ajustes.rede === "todos") {
      const escolha = dialog.showMessageBoxSync(janela, {
        type: "question",
        buttons: ["Minimizar e deixar ligado", "Fechar e desligar"],
        defaultId: 0,
        cancelId: 0,
        title: NOME,
        message: "A equipe usa o CRM por este computador.",
        detail: "Se você fechar, ninguém mais consegue acessar até abrir de novo.",
      });
      if (escolha === 0) {
        evento.preventDefault();
        janela.minimize();
      }
    }
  });
  janela.on("closed", () => {
    janela = null;
  });
  janela.loadURL(origem ?? TELA_DE_ESPERA);
}

// ---------------------------------------------------------- acesso na rede

function enderecosDaRede(porta) {
  const lista = [];
  for (const interfaces of Object.values(os.networkInterfaces())) {
    for (const i of interfaces ?? []) {
      if (i.family === "IPv4" && !i.internal) lista.push(`https://${i.address}:${porta}`);
    }
  }
  return lista;
}

async function ajustarRede() {
  const ligado = ajustes.rede === "todos";
  const porta = ajustes.porta ?? PORTA_PADRAO;
  if (ligado) {
    const enderecos = enderecosDaRede(porta);
    const escolha = dialog.showMessageBoxSync(janela, {
      type: "info",
      buttons: ["Copiar o endereço", "Desligar o acesso da equipe", "Fechar"],
      defaultId: 0,
      cancelId: 2,
      title: NOME,
      message: "A equipe acessa o CRM por este endereço",
      detail: `${enderecos.join("\n") || "Este computador não está em nenhuma rede agora."}\n\nVale para quem está na mesma rede (o Wi-Fi do escritório), no navegador do computador ou do celular. Este computador precisa ficar ligado, com o CRM aberto.\n\nO acesso é cifrado. Na primeira vez o navegador avisa que não conhece o certificado: é o deste computador, e a pessoa escolhe continuar. Para o aviso não aparecer mais, abra ${(enderecos[0] ?? "").replace("https:", "http:")}/certificado no aparelho e instale o arquivo.\n\nUse só em rede com senha. Em rede de visitante, deixe desligado.`,
    });
    if (escolha === 0 && enderecos[0]) clipboard.writeText(enderecos[0]);
    if (escolha !== 1) return;
  } else {
    const escolha = dialog.showMessageBoxSync(janela, {
      type: "question",
      buttons: ["Liberar para a equipe", "Agora não"],
      defaultId: 0,
      cancelId: 1,
      title: NOME,
      message: "Liberar o CRM para os outros computadores e celulares da rede?",
      detail: "Hoje só este computador abre o CRM. Liberando, quem estiver no mesmo Wi-Fi acessa pelo navegador, com o próprio login e por conexão cifrada. O CRM reinicia para aplicar (leva alguns segundos).",
    });
    if (escolha !== 0) return;
  }
  ajustes.rede = ligado ? "local" : "todos";
  gravarAjustes(ajustes);
  await reiniciar();
  if (ajustes.rede === "todos") await ajustarRede();
}

async function reiniciar() {
  origem = null;
  if (janela && !janela.isDestroyed()) await janela.loadURL(TELA_DE_ESPERA);
  await desligarMotor();
  await subir();
}

// ---------------------------------------------------------------- backup

/** Desliga o CRM, faz o serviço e liga de novo, mesmo que o serviço falhe. */
async function comOCrmDesligado(aviso, servico) {
  origem = null;
  if (janela && !janela.isDestroyed()) {
    await janela.loadURL(TELA_DE_ESPERA);
    mostrarPasso(aviso);
  }
  await desligarMotor();
  try {
    return await servico();
  } finally {
    await subir();
  }
}

async function fazerBackup() {
  const escolha = await dialog.showSaveDialog(janela, {
    title: "Guardar o backup do CRM Imob",
    defaultPath: path.join(app.getPath("documents"), nomeDoBackup()),
    filters: [{ name: "Backup do CRM Imob", extensions: ["crmbackup"] }],
  });
  if (escolha.canceled || !escolha.filePath) return;
  const senha = await pedirSenha(janela, {
    titulo: "Senha do backup",
    texto: "Quem tiver este arquivo e a senha abre todos os dados da imobiliária. Guarde a senha em outro lugar: sem ela ninguém recupera o backup, nem a Dataceler.",
    botao: "Guardar backup",
    minimo: SENHA_MINIMA,
    repetir: true,
  });
  if (!senha) return;
  const tamanho = await comOCrmDesligado("Guardando o backup...", () => criarBackup(pastaDeDados(), escolha.filePath, senha, app.getVersion()));
  ajustes.ultimoBackup = new Date().toISOString();
  gravarAjustes(ajustes);
  dialog.showMessageBox(janela, {
    type: "info",
    title: NOME,
    message: "Backup guardado",
    detail: `${escolha.filePath}\n${Math.max(1, Math.round(tamanho / 1048576))} MB\n\nCopie este arquivo para fora deste computador (HD externo ou nuvem da imobiliária). Ele só abre com a senha que você escolheu.`,
  });
}

async function restaurarUmBackup() {
  const escolha = await dialog.showOpenDialog(janela, {
    title: "Escolher o backup para restaurar",
    properties: ["openFile"],
    filters: [{ name: "Backup do CRM Imob", extensions: ["crmbackup", "gz"] }],
  });
  if (escolha.canceled || !escolha.filePaths[0]) return;
  const arquivo = escolha.filePaths[0];
  let senha = "";
  if (temSenha(arquivo)) {
    senha = await pedirSenha(janela, { titulo: "Senha do backup", texto: "A senha escolhida quando este backup foi guardado.", botao: "Abrir backup" });
    if (!senha) return;
  }
  const aberto = await abrirBackup(pastaDeDados(), arquivo, senha);
  try {
    await confirmarERestaurar(aberto);
  } finally {
    aberto.descartar();
  }
}

async function confirmarERestaurar(aberto) {
  const { ficha } = aberto;
  const quando = new Date(ficha.feitoEm).toLocaleString("pt-BR", { dateStyle: "long", timeStyle: "short" });
  const confirma = dialog.showMessageBoxSync(janela, {
    type: "warning",
    buttons: ["Restaurar", "Cancelar"],
    defaultId: 1,
    cancelId: 1,
    title: NOME,
    message: `Restaurar o backup de ${quando}?`,
    detail: "O CRM volta a ser como era nesse dia. Tudo o que foi cadastrado depois deixa de aparecer. Restaure só backup feito por você: ele traz também usuários e senhas. Os dados de agora não são apagados: ficam guardados em uma pasta ao lado da pasta de dados.",
  });
  if (confirma !== 0) return;
  const guardada = await comOCrmDesligado("Restaurando o backup...", () => restaurarBackup(pastaDeDados(), aberto));
  dialog.showMessageBox(janela, {
    type: "info",
    title: NOME,
    message: "Backup restaurado",
    detail: guardada ? `Os dados que estavam em uso ficaram guardados em:\n${guardada}` : "",
  });
}

const comAviso = (acao) => () => acao().catch((erro) => dialog.showErrorBox(NOME, String(erro?.message ?? erro)));

// ------------------------------------------------------------------- menu

function montarMenu() {
  const doAplicativo = [
    { label: `Sobre o ${NOME}`, click: () => dialog.showMessageBox(janela, { type: "info", title: NOME, message: `${NOME} ${app.getVersion()}`, detail: "CRM para imobiliárias. Código aberto, licença MIT. Feito pela Dataceler.\n\nOs dados ficam neste computador." }) },
    { type: "separator" },
    { label: "Abrir no navegador", click: () => origem && shell.openExternal(origem) },
    { label: "Acesso da equipe pela rede...", click: comAviso(ajustarRede) },
    { type: "separator" },
    { label: "Segurança deste computador...", click: comAviso(mostrarSeguranca) },
    { label: "Fazer backup...", click: comAviso(fazerBackup) },
    { label: "Restaurar um backup...", click: comAviso(restaurarUmBackup) },
    { label: "Abrir a pasta de dados", click: () => shell.openPath(pastaDeDados()) },
    { type: "separator" },
    { label: `Sair do ${NOME}`, accelerator: "CmdOrCtrl+Q", click: () => app.quit() },
  ];
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { label: NOME, submenu: doAplicativo },
      { label: "Editar", submenu: [{ role: "undo", label: "Desfazer" }, { role: "redo", label: "Refazer" }, { type: "separator" }, { role: "cut", label: "Recortar" }, { role: "copy", label: "Copiar" }, { role: "paste", label: "Colar" }, { role: "selectAll", label: "Selecionar tudo" }] },
      { label: "Ver", submenu: [{ role: "reload", label: "Recarregar" }, { role: "resetZoom", label: "Tamanho normal" }, { role: "zoomIn", label: "Aumentar" }, { role: "zoomOut", label: "Diminuir" }, { type: "separator" }, { role: "togglefullscreen", label: "Tela cheia" }] },
    ]),
  );
}

// ----------------------------------------------------------------- começo

async function subir() {
  const porta = await escolherPorta();
  ajustes.porta = porta;
  gravarAjustes(ajustes);
  origem = await ligarMotor(porta);
  if (janela && !janela.isDestroyed()) await janela.loadURL(origem);
}

app.on("second-instance", () => {
  if (!janela) return abrirJanela();
  if (janela.isMinimized()) janela.restore();
  janela.show();
  janela.focus();
});
app.on("activate", () => {
  if (janela) janela.show();
  else abrirJanela();
});
app.on("window-all-closed", () => {
  if (!MAC) app.quit();
});
app.on("before-quit", (evento) => {
  if (saindo) return;
  saindo = true;
  if (!motor) return;
  // Segura a saída até o banco fechar com limpeza.
  evento.preventDefault();
  desligarMotor().finally(() => app.quit());
});
// Vale para toda janela que o aplicativo abrir, não só a primeira: nenhuma embute outro navegador
// nem sai do CRM.
app.on("web-contents-created", (_evento, conteudo) => {
  conteudo.on("will-attach-webview", (e) => e.preventDefault());
  const segurar = (evento, url) => {
    if (ehDoCrm(url, origem)) return;
    evento.preventDefault();
    abrirFora(url);
  };
  conteudo.on("will-navigate", segurar);
  conteudo.on("will-redirect", segurar);
});

// ------------------------------------------------- segurança deste computador

/** O disco está cifrado? true, false ou null (não deu para saber). */
function discoCifrado() {
  return new Promise((resolve) => {
    const [programa, argumentos] = MAC
      ? ["/usr/bin/fdesetup", ["status"]]
      : [path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe"), ["-NoProfile", "-NonInteractive", "-Command", "(New-Object -ComObject Shell.Application).NameSpace($env:SystemDrive).Self.ExtendedProperty('System.Volume.BitLockerProtection')"]];
    execFile(programa, argumentos, { timeout: 15000, windowsHide: true }, (erro, saida) => {
      if (erro) return resolve(null);
      if (MAC) return resolve(/FileVault is On/i.test(saida) ? true : /FileVault is Off/i.test(saida) ? false : null);
      // 1, 3 e 5: cifrado ou cifrando. 2: sem cifra.
      resolve(["1", "3", "5"].includes(saida.trim()) ? true : saida.trim() === "2" ? false : null);
    });
  });
}

async function mostrarSeguranca() {
  const cifrado = await discoCifrado();
  const recurso = MAC ? "FileVault" : "BitLocker";
  const escolha = await dialog.showMessageBox(janela, {
    type: cifrado === false ? "warning" : "info",
    title: NOME,
    message: "Segurança deste computador",
    detail: [
      cifrado === true ? `Disco: cifrado (${recurso} ligado). Quem levar o computador não lê os dados.`
        : cifrado === false ? `Disco: SEM cifra. Quem levar este computador consegue ler todos os clientes. Ligue o ${recurso} nos ajustes do sistema.`
          : `Disco: não consegui conferir. Veja se o ${recurso} está ligado nos ajustes do sistema.`,
      ajustes.rede === "todos" ? "Acesso da equipe pela rede: ligado, com conexão cifrada." : "Acesso da equipe pela rede: desligado. Só este computador abre o CRM.",
      ajustes.ultimoBackup ? `Último backup: ${new Date(ajustes.ultimoBackup).toLocaleString("pt-BR", { dateStyle: "long", timeStyle: "short" })}.` : "Último backup: nenhum ainda. Se o disco deste computador falhar, os dados se perdem.",
      "Os dados ficam neste computador. A Dataceler não recebe cópia nem tem acesso.",
    ].join("\n\n"),
    buttons: cifrado === false ? ["Abrir os ajustes do sistema", "Fechar"] : ["Fechar"],
    defaultId: 0,
    cancelId: cifrado === false ? 1 : 0,
  });
  if (cifrado === false && escolha.response === 0) {
    shell.openExternal(MAC ? "x-apple.systempreferences:com.apple.preference.security?FileVault" : "ms-settings:deviceencryption");
  }
}

app.whenReady().then(async () => {
  ajustes = lerAjustes();
  // A página só pode gravar áudio (mensagem de voz), avisar e copiar. Câmera, localização, USB e o
  // resto ficam negados, mesmo que um script peça.
  const permitidas = new Set(["media", "notifications", "clipboard-sanitized-write", "fullscreen"]);
  const permite = (tipo, url, detalhes) =>
    permitidas.has(tipo) && ehDoCrm(url, origem) && !(detalhes?.mediaTypes ?? [detalhes?.mediaType]).includes("video");
  session.defaultSession.setPermissionRequestHandler((conteudo, tipo, responder, detalhes) =>
    responder(permite(tipo, detalhes.requestingUrl ?? conteudo.getURL(), detalhes)));
  session.defaultSession.setPermissionCheckHandler((_conteudo, tipo, deOnde, detalhes) => permite(tipo, deOnde, detalhes));
  montarMenu();
  abrirJanela();
  try {
    await subir();
  } catch (erro) {
    dialog.showErrorBox(NOME, `O CRM não conseguiu abrir.\n\n${String(erro?.message ?? erro)}`);
    saindo = true;
    await desligarMotor();
    app.quit();
  }
});
