// Janelinha que pede uma senha (backup). A senha volta para o aplicativo pela própria página, sem
// passar por endereço, arquivo ou registro.

import { BrowserWindow, nativeTheme } from "electron";

const texto = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** Devolve a senha, ou null se a pessoa desistiu. */
export function pedirSenha(pai, { titulo, texto: explicacao, botao, minimo = 1, repetir = false }) {
  const pagina = `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${texto(titulo)}</title><style>
:root{color-scheme:light dark;--app:#eef1f6;--t:#0b1b36;--t2:#5f5f65;--campo:#fff;--linha:rgba(11,27,54,.16);--botao:#0b1b36;--sobre:#fff;--erro:#b3261e}
@media(prefers-color-scheme:dark){:root{--app:#07090d;--t:#fcfcfc;--t2:#a9a9af;--campo:#14171d;--linha:rgba(255,255,255,.16);--botao:#fcfcfc;--sobre:#07090d;--erro:#ff8a80}}
*{box-sizing:border-box}html,body{margin:0;height:100%}
body{font:14px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI Variable Text","Segoe UI",sans-serif;background:var(--app);color:var(--t);padding:24px;-webkit-font-smoothing:antialiased}
form{display:flex;flex-direction:column;height:100%}h1{font-size:18px;line-height:1.25;font-weight:600;letter-spacing:-.015em;margin:0 0 6px}p{margin:0 0 16px;color:var(--t2)}
label{font-weight:500;margin-bottom:6px}input{font:inherit;color:inherit;height:40px;padding:0 12px;border-radius:12px;border:1px solid var(--linha);background:var(--campo);margin-bottom:12px}
input:focus-visible,button:focus-visible{outline:2px solid #2f6fe4;outline-offset:2px}#erro{color:var(--erro);min-height:20px;margin:0}
.fim{margin-top:auto;display:flex;justify-content:flex-end;gap:8px}button{font:inherit;font-weight:500;height:40px;padding:0 18px;border-radius:999px;border:0;background:transparent;color:var(--t)}button[type=submit]{background:var(--botao);color:var(--sobre)}
</style><form id="f"><h1>${texto(titulo)}</h1><p>${texto(explicacao)}</p>
<label for="a">Senha</label><input id="a" type="password" autocomplete="off" autofocus>
${repetir ? '<label for="b">Repita a senha</label><input id="b" type="password" autocomplete="off">' : ""}
<p id="erro" role="alert"></p><div class="fim"><button type="button" id="nao">Cancelar</button><button type="submit">${texto(botao)}</button></div></form>`;

  return new Promise((resolve) => {
    const janela = new BrowserWindow({
      parent: pai ?? undefined, modal: Boolean(pai), width: 440, height: repetir ? 430 : 310, resizable: false, minimizable: false,
      maximizable: false, fullscreenable: false, title: titulo, autoHideMenuBar: true, show: false,
      backgroundColor: nativeTheme.shouldUseDarkColors ? "#07090d" : "#eef1f6",
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, partition: "senha" },
    });
    let resposta = null;
    janela.once("ready-to-show", () => janela.show());
    janela.on("closed", () => resolve(resposta));
    janela.webContents.on("did-finish-load", () => {
      janela.webContents
        .executeJavaScript(`new Promise((pronto) => {
          const a = document.getElementById("a"), b = document.getElementById("b"), erro = document.getElementById("erro");
          document.getElementById("nao").onclick = () => pronto(null);
          addEventListener("keydown", (e) => { if (e.key === "Escape") pronto(null); });
          document.getElementById("f").onsubmit = (e) => {
            e.preventDefault();
            if (a.value.length < ${Number(minimo)}) { erro.textContent = "Use pelo menos ${Number(minimo)} caracteres."; a.focus(); return; }
            if (b && a.value !== b.value) { erro.textContent = "As duas senhas não são iguais."; b.focus(); return; }
            pronto(a.value);
          };
          a.focus();
        })`)
        .then((senha) => {
          resposta = senha;
          if (!janela.isDestroyed()) janela.close();
        })
        .catch(() => {});
    });
    janela.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(pagina)}`);
  });
}
