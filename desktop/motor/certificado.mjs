// Certificado desta instalação, para o acesso da equipe pela rede sair cifrado (HTTPS).
//
// Um computador de escritório não tem endereço público, então nenhuma autoridade conhecida
// emite certificado para ele. O motor cria a própria autoridade na primeira vez e emite com ela
// o certificado do computador. Quem acessa pela rede vê o aviso do navegador uma vez, ou instala
// a autoridade (baixada em /certificado) e não vê mais.
//
// A autoridade só vale para endereço de rede interna e para nome terminado em ".local"
// (restrição de nomes, crítica): mesmo que a chave dela vaze, não serve para imitar um banco ou
// um site da internet em quem a instalou.
//
// O Node não cria certificado. Aqui se monta só o formato (X.509 em DER); chave, sorteio e
// assinatura são do módulo crypto.

import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const DIA = 24 * 3600 * 1000;
const VALIDADE = 397; // dias; acima de 825 os aparelhos da Apple recusam
const RENOVAR = 30; // dias antes do fim

// ------------------------------------------------------------------ DER

function tlv(marca, ...partes) {
  const corpo = Buffer.concat(partes);
  const n = corpo.length;
  let tamanho;
  if (n < 0x80) tamanho = Buffer.from([n]);
  else {
    const bytes = [];
    for (let v = n; v > 0; v = Math.floor(v / 256)) bytes.unshift(v & 0xff);
    tamanho = Buffer.from([0x80 | bytes.length, ...bytes]);
  }
  return Buffer.concat([Buffer.from([marca]), tamanho, corpo]);
}
const seq = (...p) => tlv(0x30, ...p);
const octetos = (b) => tlv(0x04, b);
const bits = (b, sobra = 0) => tlv(0x03, Buffer.from([sobra]), b);
const verdadeiro = Buffer.from([0x01, 0x01, 0xff]);
const texto = (t) => tlv(0x0c, Buffer.from(t, "utf8"));
const inteiro = (b) => tlv(0x02, b[0] & 0x80 ? Buffer.concat([Buffer.from([0]), b]) : b);

function oid(codigo) {
  const [a, b, ...resto] = codigo.split(".").map(Number);
  const bytes = [a * 40 + b];
  for (const n of resto) {
    const grupo = [n & 0x7f];
    for (let v = n >>> 7; v > 0; v >>>= 7) grupo.unshift((v & 0x7f) | 0x80);
    bytes.push(...grupo);
  }
  return tlv(0x06, Buffer.from(bytes));
}

/** Hora em UTCTime (até 2049) ou GeneralizedTime. */
function hora(data) {
  const s = data.toISOString().replace(/[-:T]/g, "").slice(0, 14);
  return data.getUTCFullYear() < 2050 ? tlv(0x17, Buffer.from(`${s.slice(2)}Z`)) : tlv(0x18, Buffer.from(`${s}Z`));
}

const nome = (cn) =>
  seq(tlv(0x31, seq(oid("2.5.4.10"), texto("CRM Imob"))), tlv(0x31, seq(oid("2.5.4.3"), texto(cn))));
const extensao = (id, valor, critica = false) => seq(oid(id), ...(critica ? [verdadeiro] : []), octetos(valor));
const ipEmBytes = (ip) => Buffer.from(ip.split(".").map(Number));
const ECDSA_SHA256 = seq(oid("1.2.840.10045.4.3.2"));

function serial() {
  const s = crypto.randomBytes(16);
  s[0] = (s[0] & 0x7f) | 0x40;
  return inteiro(s);
}

/** Identificador da chave (SHA-1 do SubjectPublicKeyInfo; só um nome, sem papel de segurança). */
const idDaChave = (spki) => crypto.createHash("sha1").update(spki).digest();

function emitir({ titular, emissor, chavePublica, chaveDoEmissor, spkiDoEmissor, dias, extensoes }) {
  const agora = Date.now();
  const spki = chavePublica.export({ type: "spki", format: "der" });
  const corpo = seq(
    tlv(0xa0, inteiro(Buffer.from([2]))),
    serial(),
    ECDSA_SHA256,
    nome(emissor),
    seq(hora(new Date(agora - DIA)), hora(new Date(agora + dias * DIA))),
    nome(titular),
    spki,
    tlv(0xa3, seq(
      ...extensoes,
      extensao("2.5.29.14", octetos(idDaChave(spki))),
      extensao("2.5.29.35", seq(tlv(0x80, idDaChave(spkiDoEmissor)))),
    )),
  );
  const assinatura = crypto.sign("sha256", corpo, chaveDoEmissor);
  const der = seq(corpo, ECDSA_SHA256, bits(assinatura));
  return `-----BEGIN CERTIFICATE-----\n${der.toString("base64").match(/.{1,64}/g).join("\n")}\n-----END CERTIFICATE-----\n`;
}

// ------------------------------------------------------------ endereços

/** Endereços IPv4 de rede interna deste computador (os que a autoridade pode atestar). */
export function enderecosInternos() {
  const lista = [];
  for (const interfaces of Object.values(os.networkInterfaces())) {
    for (const i of interfaces ?? []) {
      if (i.family === "IPv4" && !i.internal && redeInterna(i.address)) lista.push(i.address);
    }
  }
  return [...new Set(lista)].sort();
}

export function redeInterna(ip) {
  if (net.isIPv4(ip) === false) return false;
  const [a, b] = ip.split(".").map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
}

/** Nome deste computador na rede, no formato "nome.local". */
export function nomeNaRede() {
  const base = os.hostname().replace(/\.(local|lan|home)$/i, "").split(".")[0].toLowerCase().replace(/[^a-z0-9-]/g, "-");
  return `${base || "crm-imob"}.local`;
}

// ------------------------------------------------------------ autoridade

const REDES_PERMITIDAS = [
  ["10.0.0.0", "255.0.0.0"], ["172.16.0.0", "255.240.0.0"], ["192.168.0.0", "255.255.0.0"],
  ["169.254.0.0", "255.255.0.0"], ["127.0.0.0", "255.0.0.0"],
];

function criarAutoridade() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const spki = publicKey.export({ type: "spki", format: "der" });
  const titular = `CRM Imob, este escritório (${crypto.randomBytes(3).toString("hex")})`;
  const permitidos = [
    seq(tlv(0x82, Buffer.from("local"))),
    seq(tlv(0x82, Buffer.from("localhost"))),
    ...REDES_PERMITIDAS.map(([rede, mascara]) => seq(tlv(0x87, ipEmBytes(rede), ipEmBytes(mascara)))),
  ];
  const cert = emitir({
    titular, emissor: titular, chavePublica: publicKey, chaveDoEmissor: privateKey, spkiDoEmissor: spki, dias: 3650,
    extensoes: [
      extensao("2.5.29.19", seq(verdadeiro, inteiro(Buffer.from([0]))), true), // é autoridade, sem outra abaixo
      extensao("2.5.29.15", bits(Buffer.from([0x06]), 1), true), // assina certificado e lista de revogação
      extensao("2.5.29.30", seq(tlv(0xa0, ...permitidos)), true), // só rede interna
    ],
  });
  return { titular, cert, chave: privateKey.export({ type: "pkcs8", format: "pem" }) };
}

function emitirDoComputador(autoridade, nomes, ips) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const chaveDoEmissor = crypto.createPrivateKey(autoridade.chave);
  const alternativos = [
    ...nomes.map((n) => tlv(0x82, Buffer.from(n))),
    ...ips.map((ip) => tlv(0x87, ipEmBytes(ip))),
  ];
  const cert = emitir({
    titular: nomes[0], emissor: autoridade.titular, chavePublica: publicKey, chaveDoEmissor,
    spkiDoEmissor: crypto.createPublicKey(chaveDoEmissor).export({ type: "spki", format: "der" }), dias: VALIDADE,
    extensoes: [
      extensao("2.5.29.19", seq(), true),
      extensao("2.5.29.15", bits(Buffer.from([0x80]), 7), true),
      extensao("2.5.29.37", seq(oid("1.3.6.1.5.5.7.3.1"))),
      extensao("2.5.29.17", seq(...alternativos)),
    ],
  });
  return { cert, chave: privateKey.export({ type: "pkcs8", format: "pem" }), nomes, ips };
}

/**
 * Certificado para os endereços de agora. Cria o que falta, e troca o do computador quando os
 * endereços mudam ou a validade está no fim. A autoridade é sempre a mesma, para quem já a
 * instalou não precisar instalar de novo.
 */
export function certificadoDaRede(dados, ips = enderecosInternos()) {
  const arquivo = path.join(dados, "certificado.json");
  let guardado = null;
  try {
    guardado = JSON.parse(fs.readFileSync(arquivo, "utf8"));
  } catch {
    // primeira vez, ou arquivo estragado: cria outro
  }
  const autoridade = guardado?.autoridade ?? criarAutoridade();
  const nomes = [nomeNaRede(), "localhost"];
  const todos = [...new Set([...ips, "127.0.0.1"])].sort();
  let computador = guardado?.computador;
  const vence = computador ? new Date(new crypto.X509Certificate(computador.cert).validTo).getTime() : 0;
  const serve = computador && vence - Date.now() > RENOVAR * DIA
    && nomes.every((n) => computador.nomes.includes(n)) && todos.every((ip) => computador.ips.includes(ip));
  if (!serve) {
    computador = emitirDoComputador(autoridade, nomes, todos);
    fs.writeFileSync(arquivo, JSON.stringify({ autoridade, computador }, null, 2), { mode: 0o600 });
  }
  return { cert: `${computador.cert}${autoridade.cert}`, key: computador.chave, autoridade: autoridade.cert, ips: todos };
}
