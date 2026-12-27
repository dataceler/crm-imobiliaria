// Quais endereços o aplicativo abre, e onde.

/** É uma página do CRM deste computador? Compara a origem inteira, não o começo do texto. */
export function ehDoCrm(url, origem) {
  if (!origem) return false;
  try {
    return new URL(url).origin === new URL(origem).origin;
  } catch {
    return false;
  }
}

/** Pode ir para o navegador do computador? */
export function podeAbrirFora(url) {
  try {
    return ["https:", "http:", "mailto:", "tel:"].includes(new URL(url).protocol);
  } catch {
    return false;
  }
}
