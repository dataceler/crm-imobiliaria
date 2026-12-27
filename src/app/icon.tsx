import { ImageResponse } from "next/og";
import { AppIconArt } from "@/lib/pwa/app-icon";

// Ícone da aba do navegador: a mesma marca do aplicativo instalável.
export const size = { width: 32, height: 32 };
export const contentType = "image/png";

export default function Icon() {
  return new ImageResponse(<AppIconArt size={32} />, { ...size });
}
