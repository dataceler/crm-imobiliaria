import { ImageResponse } from "next/og";
import { AppIconArt } from "@/lib/pwa/app-icon";

// Ícone da tela de início do iPhone e do iPad ("Adicionar à Tela de Início").
export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  return new ImageResponse(<AppIconArt size={180} />, { ...size });
}
