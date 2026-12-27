// O porteiro: a única porta do CRM para fora deste processo.
//
// Atende em um endereço só e encaminha cada pedido à peça certa. É também a primeira defesa:
// tudo o que chega aqui pode ter vindo de qualquer aparelho da rede, sem login. Por isso:
//   - pela rede só se fala cifrado (HTTPS); quem chega sem cifra é mandado para o endereço cifrado;
//   - só passam os caminhos que o CRM usa; o resto das peças não aparece para fora;
//   - só atende por endereço deste computador (impede um site de fora de se passar por ele);
//   - pedido que muda dado, vindo de página de outro endereço, é recusado;
//   - senha errada demais faz esperar (tentativas.mjs);
//   - nenhum pedido malformado derruba o processo.

import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import os from "node:os";

import { enderecosInternos, nomeNaRede } from "./certificado.mjs";
import { criarFreio } from "./tentativas.mjs";

/** Chave "de mentira" gravada no sistema construído; o porteiro troca pela verdadeira. */
export const CHAVE_PUBLICA_FIXA = "crm-imob-anon";

const CORPO_MAXIMO = 60 * 1024 * 1024; // o serviço de arquivos aceita até 50 MB
const CORPO_DO_LOGIN = 32 * 1024;
const CAMINHO_DO_CERTIFICADO = "/certificado";

// O que cada peça mostra para fora. Caminho fora da lista não existe (404).
const PECAS = [
  {
    prefixo: "/auth/v1", destino: "login",
    aberto: /^\/(token|signup|user|logout|recover|resend|reauthenticate|verify|settings|health|factors(\/[0-9a-f-]+(\/(challenge|verify))?)?)$/,
    // Administração de usuários: só o próprio sistema, neste computador.
    interno: /^\/admin(\/|$)/,
  },
  { prefixo: "/rest/v1", destino: "api", aberto: /^\/(rpc\/)?[a-z_][a-z0-9_]*$/ },
  { prefixo: "/storage/v1", destino: "arquivos", aberto: /^\/(object|bucket)(\/|$)/ },
];

const local = (ip) => ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";
const semMapa = (ip) => (ip ?? "").replace(/^::ffff:/, "");

/** Decide para onde vai um pedido. `null` = não existe. */
export function destinoDe(url, deDentro) {
  // Só caminho simples: "GET http://outro/..." e truques de subir pasta confundem peça e porteiro.
  if (typeof url !== "string" || !url.startsWith("/") || url.startsWith("//") || url.length > 16_384) return null;
  const corte = url.indexOf("?");
  const caminho = corte === -1 ? url : url.slice(0, corte);
  const resto = corte === -1 ? "" : url.slice(corte);
  for (const peca of PECAS) {
    // Compara já decodificado: "/%73torage" e "/STORAGE" não passam por fora das regras da peça.
    if (caminho !== peca.prefixo && !caminho.startsWith(`${peca.prefixo}/`)) continue;
    const dentro = caminho.slice(peca.prefixo.length) || "/";
    if (/\\|%5c|%00|%2f|(^|\/)(\.|%2e){1,2}(\/|$)/i.test(dentro)) return null;
    if (peca.aberto.test(dentro) || (deDentro && peca.interno?.test(dentro))) {
      return { destino: peca.destino, caminho: dentro + resto, peca: true };
    }
    return null;
  }
  return { destino: "sistema", caminho: url, peca: false };
}

/** O nome pedido (cabeçalho Host) é deste computador? */
export function hospedeiroAceito(host, extras = []) {
  if (typeof host !== "string" || host.length > 255) return false;
  const nome = host.replace(/:\d+$/, "").replace(/^\[|\]$/g, "").toLowerCase();
  if (nome === "localhost" || net.isIP(nome)) return true;
  const daqui = os.hostname().toLowerCase();
  return nome === daqui || nome === daqui.split(".")[0] || nome === nomeNaRede() || extras.includes(nome);
}

// Entradas feitas para receber pedido de fora: têm chave própria e não usam o cookie da sessão.
const ABERTAS_A_OUTROS_SITES = /^\/api\/(leads\/in\/|v1\/|whatsapp\/webhook)/;

/** Pedido de página de outro endereço que mudaria dado, ou que fala direto com uma peça. */
export function origemRecusada(pedido, destino) {
  const origem = pedido.headers.origin;
  if (!origem) return false;
  let hospedeiro = null;
  try {
    hospedeiro = new URL(origem).host;
  } catch {
    // "null" (página de arquivo, moldura isolada): trata como outro endereço
  }
  if (hospedeiro && hospedeiro === (pedido.headers.host ?? "").toLowerCase()) return false;
  if (destino?.peca) return true;
  if (ABERTAS_A_OUTROS_SITES.test(pedido.url ?? "")) return false;
  return !["GET", "HEAD", "OPTIONS"].includes(pedido.method ?? "GET");
}

function responderErro(resposta, status, codigo, mensagem, extras = {}) {
  if (resposta.headersSent) return resposta.destroy();
  resposta.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", ...extras });
  resposta.end(JSON.stringify({ code: status, error_code: codigo, error: codigo, msg: mensagem }));
}

function lerCorpo(pedido, limite) {
  return new Promise((resolve, reject) => {
    const partes = [];
    let total = 0;
    pedido.on("data", (parte) => {
      total += parte.length;
      if (total > limite) reject(new Error("corpo grande demais"));
      else partes.push(parte);
    });
    pedido.on("end", () => resolve(Buffer.concat(partes)));
    pedido.on("error", reject);
    pedido.on("aborted", () => reject(new Error("interrompido")));
  });
}

/**
 * @param opcoes.porta, opcoes.rede ("local" | "todos"), opcoes.portas (peças por nome),
 *   opcoes.chavePublica, opcoes.tempoReal, opcoes.certificado (função, só na rede),
 *   opcoes.nomesExtras, opcoes.registrar, opcoes.aoFalhar
 */
export function criarPorteiro({ porta, rede, portas, chavePublica, tempoReal, certificado, nomesExtras = [], registrar = () => {}, aoFalhar, temDono = async () => true }) {
  const freio = criarFreio();

  function encaminhar(pedido, resposta, destino, cabecalhos, corpo, aoResponder) {
    const adiante = http.request(
      { host: "127.0.0.1", port: portas[destino.destino], method: pedido.method, path: destino.caminho, headers: cabecalhos },
      (vinda) => {
        const saida = { ...vinda.headers };
        // Endereço de rede com certificado próprio não combina com "sempre HTTPS": se o
        // certificado mudasse, o navegador trancaria a pessoa para fora.
        delete saida["strict-transport-security"];
        delete saida["x-powered-by"];
        delete saida.server;
        if (destino.peca) {
          saida["x-content-type-options"] = "nosniff";
          // As peças respondem "qualquer site pode ler"; aqui só o próprio CRM lê.
          delete saida["access-control-allow-origin"];
          delete saida["access-control-allow-credentials"];
          // Cliente, conversa e arquivo não ficam no disco do navegador depois que a pessoa sai.
          saida["cache-control"] = "no-store";
          if (destino.destino === "arquivos" && !/^application\/pdf/i.test(saida["content-type"] ?? "")) {
            // Arquivo enviado por terceiro abre no mesmo endereço do CRM: sem script, isolado.
            saida["content-security-policy"] = "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox";
          }
        }
        aoResponder?.(vinda.statusCode ?? 502);
        vinda.on("error", () => resposta.destroy());
        try {
          resposta.writeHead(vinda.statusCode ?? 502, saida);
        } catch (erro) {
          registrar(`resposta com cabeçalho inválido: ${erro?.message ?? erro}`);
          return adiante.destroy();
        }
        vinda.pipe(resposta);
      },
    );
    adiante.on("error", () => {
      aoResponder?.(502);
      responderErro(resposta, 502, "bad_gateway", "O CRM não respondeu. Tente de novo.");
    });
    resposta.on("close", () => {
      if (!resposta.writableFinished) adiante.destroy();
    });
    if (corpo) return adiante.end(corpo);
    // O tamanho declarado pode faltar: conta o que chega de fato.
    let recebido = 0;
    pedido.on("data", (parte) => {
      recebido += parte.length;
      if (recebido > CORPO_MAXIMO) pedido.destroy();
    });
    pedido.pipe(adiante);
  }

  /** O cadastro traz um convite que ainda vale? */
  async function conviteValido(corpo) {
    let resumo;
    try {
      resumo = JSON.parse(corpo.toString("utf8"))?.data?.invite_hash;
    } catch {
      return false; // corpo que não é JSON não traz convite
    }
    if (typeof resumo !== "string" || !/^[0-9a-f]{64}$/.test(resumo)) return false;
    const vista = await fetch(`http://127.0.0.1:${portas.api}/rpc/peek_invitation`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${chavePublica}` },
      body: JSON.stringify({ p_token_hash: resumo }),
      signal: AbortSignal.timeout(5000),
    });
    return vista.ok && (await vista.json())?.ok === true;
  }

  async function atender(pedido, resposta) {
    const url = pedido.url ?? "/";
    const remoto = semMapa(pedido.socket.remoteAddress);
    const deDentro = local(remoto);
    const cifrado = Boolean(pedido.socket.encrypted);

    if (!hospedeiroAceito(pedido.headers.host, nomesExtras)) {
      return responderErro(resposta, 421, "endereco_recusado", "Este endereço não é do CRM.");
    }
    if (certificado && url === CAMINHO_DO_CERTIFICADO && pedido.method === "GET") {
      resposta.writeHead(200, {
        "content-type": "application/x-x509-ca-cert", "cache-control": "no-store",
        "content-disposition": 'attachment; filename="crm-imob.crt"',
      });
      return resposta.end(certificado().autoridade);
    }
    // Senha e dado de cliente não andam abertos na rede. (Neste computador não há rede no meio.)
    if (!deDentro && !cifrado) {
      resposta.writeHead(["GET", "HEAD"].includes(pedido.method) ? 302 : 308, { location: `https://${pedido.headers.host}${url.startsWith("/") ? url : "/"}`, "cache-control": "no-store" });
      return resposta.end();
    }

    const destino = destinoDe(url, deDentro);
    if (!destino || url.startsWith("/realtime/v1")) return responderErro(resposta, 404, "not_found", "Não existe.");
    if (origemRecusada(pedido, destino)) return responderErro(resposta, 403, "origem_recusada", "Pedido vindo de outro site.");
    if (Number(pedido.headers["content-length"] ?? 0) > CORPO_MAXIMO) {
      return responderErro(resposta, 413, "payload_too_large", "Arquivo grande demais.", { connection: "close" });
    }

    const cabecalhos = { ...pedido.headers };
    for (const nome of Object.keys(cabecalhos)) {
      // O que o pedido alega sobre o próprio caminho não vale, nem instrução interna do Next.
      if (nome.startsWith("x-forwarded-") || nome.startsWith("x-middleware-") || nome === "forwarded" || nome === "x-real-ip") delete cabecalhos[nome];
    }
    cabecalhos["x-real-ip"] = remoto;
    cabecalhos["x-forwarded-for"] = remoto;
    cabecalhos["x-forwarded-host"] = pedido.headers.host ?? "";
    cabecalhos["x-forwarded-proto"] = cifrado ? "https" : "http";
    delete cabecalhos["x-crm-network-address"];
    if (!destino.peca) {
      // Quem convida está neste computador e vê "localhost"; o convite precisa do endereço da rede.
      const ip = certificado && deDentro ? enderecosInternos().find((i) => !i.startsWith("169.254.")) : null;
      if (ip) cabecalhos["x-crm-network-address"] = `https://${ip}:${porta}`;
      return encaminhar(pedido, resposta, destino, cabecalhos);
    }

    // O sistema construído leva uma chave pública fixa; a verdadeira é desta instalação.
    if (cabecalhos.apikey === CHAVE_PUBLICA_FIXA) cabecalhos.apikey = chavePublica;
    if (cabecalhos.authorization === `Bearer ${CHAVE_PUBLICA_FIXA}`) cabecalhos.authorization = `Bearer ${chavePublica}`;
    // As peças autenticam pelo cabeçalho, não por cookie.
    delete cabecalhos.cookie;

    const ehSenha = destino.destino === "login" && /^\/token\?/.test(destino.caminho)
      && new URLSearchParams(destino.caminho.slice(destino.caminho.indexOf("?"))).getAll("grant_type").some((v) => v !== "refresh_token");
    const ehCadastro = destino.destino === "login" && /^\/signup(\?|$)/.test(destino.caminho) && pedido.method === "POST";
    if (!ehSenha && !ehCadastro) return encaminhar(pedido, resposta, destino, cabecalhos);

    const corpo = await lerCorpo(pedido, CORPO_DO_LOGIN);
    if (ehCadastro) {
      // Sem convite, depois do primeiro dono, o pedido nem chega ao serviço de login: ele responderia
      // "já cadastrado" e a tela diria a um estranho quem trabalha na imobiliária. O banco confere de
      // novo (migração 910).
      if (!(await conviteValido(corpo)) && (await temDono())) {
        return responderErro(resposta, 403, "signup_requires_invite", "signup_requires_invite");
      }
      cabecalhos["content-length"] = String(corpo.length);
      delete cabecalhos["transfer-encoding"];
      return encaminhar(pedido, resposta, destino, cabecalhos, corpo);
    }
    let email = "";
    try {
      // O serviço de login aceita "EMAIL" como "email" e fica com o último: a conta aqui também.
      for (const [campo, valor] of Object.entries(JSON.parse(corpo.toString("utf8")))) {
        if (campo.toLowerCase() === "email") email = String(valor);
      }
    } catch {
      // corpo que não é JSON: o serviço de login recusa; conta só pelo aparelho
    }
    const espera = freio.espera(email, remoto);
    if (espera > 0) {
      return responderErro(resposta, 429, "over_request_rate_limit", `Muitas tentativas. Espere ${espera} segundos.`, { "retry-after": String(espera) });
    }
    const terminou = freio.comecar(email, remoto);
    cabecalhos["content-length"] = String(corpo.length);
    delete cabecalhos["transfer-encoding"];
    resposta.on("close", () => terminou("sem resposta"));
    encaminhar(pedido, resposta, destino, cabecalhos, corpo, (status) => {
      terminou(status === 200 ? "certa" : status >= 400 && status < 500 ? "errada" : "sem resposta");
    });
  }

  const tratar = (pedido, resposta) => {
    pedido.on("error", () => {});
    resposta.on("error", () => {});
    atender(pedido, resposta).catch((erro) => {
      registrar(`pedido recusado: ${erro?.code ?? erro?.message ?? erro}`);
      responderErro(resposta, 400, "bad_request", "Pedido inválido.", { connection: "close" });
    });
  };
  const subirConexao = (pedido, soquete, cabeca) => {
    soquete.on("error", () => soquete.destroy());
    const remoto = semMapa(pedido.socket.remoteAddress);
    const aceito = hospedeiroAceito(pedido.headers.host, nomesExtras) && (local(remoto) || pedido.socket.encrypted)
      && (pedido.url ?? "").startsWith("/realtime/v1/websocket") && !origemRecusada(pedido, { peca: true });
    if (!aceito) return soquete.destroy();
    try {
      tempoReal.atender(pedido, soquete, cabeca);
    } catch (erro) {
      registrar(`tempo real recusou uma conexão: ${erro?.message ?? erro}`);
      soquete.destroy();
    }
  };

  // Pedido incompleto não segura a conexão para sempre.
  const limites = { requestTimeout: 10 * 60_000, headersTimeout: 20_000, keepAliveTimeout: 65_000 };
  const aberto = http.createServer(limites, tratar);
  aberto.on("upgrade", subirConexao);
  aberto.on("clientError", (_erro, soquete) => soquete.destroy());
  const servidores = [aberto];

  let entrada = aberto;
  if (rede === "todos") {
    const atual = certificado();
    const cifrado = https.createServer({ ...limites, cert: atual.cert, key: atual.key, minVersion: "TLSv1.2" }, tratar);
    cifrado.on("upgrade", subirConexao);
    cifrado.on("clientError", (_erro, soquete) => soquete.destroy());
    cifrado.on("tlsClientError", (_erro, soquete) => soquete.destroy());
    servidores.push(cifrado);
    // O roteador da rede pode trocar o endereço deste computador: o certificado acompanha.
    let ips = enderecosInternos().join();
    setInterval(() => {
      const agora = enderecosInternos().join();
      if (agora === ips) return;
      ips = agora;
      try {
        const novo = certificado();
        cifrado.setSecureContext({ cert: novo.cert, key: novo.key, minVersion: "TLSv1.2" });
      } catch (erro) {
        registrar(`certificado não renovado: ${erro?.message ?? erro}`);
      }
    }, 30_000).unref();
    // Uma porta só para os dois jeitos: o primeiro byte diz se a conversa é cifrada (0x16).
    entrada = net.createServer({ pauseOnConnect: false }, (soquete) => {
      soquete.on("error", () => soquete.destroy());
      const demora = setTimeout(() => soquete.destroy(), 15_000);
      soquete.once("close", () => clearTimeout(demora));
      soquete.once("readable", function ler() {
        const primeiro = soquete.read(1);
        if (primeiro === null) {
          if (!soquete.readableEnded && !soquete.destroyed) soquete.once("readable", ler);
          return;
        }
        clearTimeout(demora);
        soquete.unshift(primeiro);
        (primeiro[0] === 0x16 ? cifrado : aberto).emit("connection", soquete);
      });
    });
  }
  // Os dois recebem conexões do multiplexador em vez de escutar uma porta: sem este aviso o Node
  // não liga a conferência de tempo máximo deles.
  if (entrada !== aberto) for (const s of servidores) s.emit("listening");
  entrada.on("error", (erro) => aoFalhar?.(`o porteiro não pôde atender na porta ${porta}: ${erro.message}`));
  entrada.listen(porta, rede === "todos" ? "0.0.0.0" : "127.0.0.1");
  return { parar: () => { entrada.close(); for (const s of servidores) s.closeAllConnections?.(); } };
}

/** Registro que passou do tamanho vira ".1"; só o último é guardado. */
export function girarRegistro(arquivo, limite = 5 * 1024 * 1024) {
  try {
    if (fs.statSync(arquivo).size > limite) fs.renameSync(arquivo, `${arquivo}.1`);
  } catch {
    // ainda não existe
  }
}
