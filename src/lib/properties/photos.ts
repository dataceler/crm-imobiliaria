// Fotos do imóvel: limites e preparo do arquivo antes do envio.

export const PHOTO_BUCKET = "property-photos";
export const MAX_PHOTOS_PER_PROPERTY = 30;
/** Lado maior da foto gravada. Foto de celular chega com o triplo disso. */
export const PHOTO_MAX_SIDE = 1920;
export const PHOTO_URL_TTL_SECONDS = 3600;

/** Caminho do arquivo no balde: <conta>/<imóvel>/<arquivo>. */
export function photoPath(accountId: string, propertyId: string, fileId: string): string {
  return `${accountId}/${propertyId}/${fileId}.jpg`;
}

/** Medidas finais mantendo a proporção, sem ampliar foto pequena. */
export function fitWithin(
  width: number,
  height: number,
  maxSide: number,
): { width: number; height: number } {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/**
 * Reduz a foto no navegador e devolve um JPEG. Deixa a instalação da
 * imobiliária guardando arquivos de centenas de KB em vez de vários MB.
 * Lança erro quando o navegador não consegue ler o formato.
 */
export async function preparePhoto(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const size = fitWithin(bitmap.width, bitmap.height, PHOTO_MAX_SIDE);
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("canvas unavailable");
  context.drawImage(bitmap, 0, 0, size.width, size.height);
  bitmap.close();
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("encode failed"))),
      "image/jpeg",
      0.85,
    );
  });
}
