// Desenha o fundo do CRM Imob (dobras de luz) e grava nos três lugares que usam:
// o sistema, a tela de espera do aplicativo e a página de download.
//
//   node scripts/fundo.mjs
//
// As curvas ficam embaixo e à direita, longe dos títulos. No claro, a cor para onde o
// texto cinza (#5f5f65) ainda tem contraste de 4,5 sobre ela: não escureça sem medir.
import fs from "node:fs";
import path from "node:path";

const raiz = path.resolve(import.meta.dirname, "..");
const CURVAS = [
  ["M-100 740C300 640 640 870 1000 560S1480 70 1700 90", [1000, 420, 1210, 830]],
  ["M-100 870C260 770 680 970 1080 730S1520 330 1700 330", [1080, 640, 1250, 980]],
  ["M-100 970C340 900 780 1060 1180 870S1560 600 1700 590", [1180, 820, 1300, 1080]],
];

// dobras: [cor, força, fio de luz na borda], de trás para a frente. luz: brilho no alto à esquerda.
function desenhar({ base, dobras, luz }) {
  const degrades = [];
  const formas = [];
  dobras.forEach(([cor, forca, fio], i) => {
    const [curva, [x1, y1, x2, y2]] = CURVAS[i];
    degrades.push(
      `<linearGradient id="d${i}" gradientUnits="userSpaceOnUse" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"><stop stop-color="${cor}" stop-opacity="${forca}"/><stop offset=".45" stop-color="${cor}" stop-opacity="${(forca * 0.2).toFixed(3)}"/><stop offset="1" stop-color="${cor}" stop-opacity="0"/></linearGradient>`,
    );
    formas.push(
      `<path d="${curva}V1100H-100Z" fill="url(#d${i})"/><path d="${curva}" fill="none" stroke="url(#f)" stroke-opacity="${fio}" stroke-width="1.5"/>`,
    );
  });
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1000" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice"><defs>${degrades.join("")}` +
    `<linearGradient id="f" x1="0" x2="1"><stop stop-color="#fff" stop-opacity="0"/><stop offset=".55" stop-color="#fff"/><stop offset="1" stop-color="#fff" stop-opacity=".2"/></linearGradient>` +
    `<radialGradient id="l" gradientUnits="userSpaceOnUse" cx="260" cy="-60" r="950"><stop stop-color="${luz[0]}" stop-opacity="${luz[1]}"/><stop offset="1" stop-color="${luz[0]}" stop-opacity="0"/></radialGradient></defs>` +
    `<path fill="${base}" d="M0 0h1600v1000H0z"/><path fill="url(#l)" d="M0 0h1600v1000H0z"/>${formas.join("")}</svg>`
  );
}

const claro = desenhar({
  base: "#eef1f6",
  dobras: [["#2f6fe4", 0.115, 1], ["#2f6fe4", 0.08, 1], ["#2f6fe4", 0.06, 1]],
  luz: ["#ffffff", 0.9],
});
const escuro = desenhar({
  base: "#07090d",
  dobras: [["#2f6fe4", 0.24, 0.17], ["#2356b4", 0.26, 0.15], ["#1b4288", 0.3, 0.12]],
  luz: ["#14284f", 0.5],
});

const uri = (svg) => `data:image/svg+xml,${encodeURIComponent(svg).replace(/'/g, "%27").replace(/%20/g, " ").replace(/%3D/g, "=").replace(/%2F/g, "/").replace(/%3A/g, ":")}`;
const aviso = "Gerado por scripts/fundo.mjs. Não edite à mão.";
const gravar = (arquivo, texto) => fs.writeFileSync(path.join(raiz, arquivo), texto);

// Embutido no CSS para a troca de tema já encontrar o outro fundo carregado.
gravar("src/app/fundo.css", `/* ${aviso} */\n:root,\nhtml[data-mode="light"] {\n  --fundo: url('${uri(claro)}');\n}\nhtml[data-mode="dark"] {\n  --fundo: url('${uri(escuro)}');\n}\n`);
gravar("desktop/app/fundo.mjs", `// ${aviso}\nexport const FUNDO_CLARO = ${JSON.stringify(uri(claro))};\nexport const FUNDO_ESCURO = ${JSON.stringify(uri(escuro))};\n`);
gravar("desktop/app/pagina/imagens/fundo-claro.svg", claro);
gravar("desktop/app/pagina/imagens/fundo-escuro.svg", escuro);
console.log("Fundo gravado no sistema, na tela de espera e na página.");
