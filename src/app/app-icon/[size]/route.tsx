import { ImageResponse } from "next/og";
import { AppIconArt } from "@/lib/pwa/app-icon";

// Ícones do aplicativo instalável, gerados sob demanda no tamanho pedido pelo
// manifesto (192 e 512). Só os tamanhos da lista são atendidos.
const ALLOWED_SIZES = new Set([192, 512]);

export async function GET(
  _request: Request,
  context: { params: Promise<{ size: string }> },
) {
  const { size: raw } = await context.params;
  const size = Number(raw);
  if (!ALLOWED_SIZES.has(size)) {
    return new Response("Not found", { status: 404 });
  }
  return new ImageResponse(<AppIconArt size={size} />, {
    width: size,
    height: size,
    headers: { "Cache-Control": "public, max-age=86400" },
  });
}
