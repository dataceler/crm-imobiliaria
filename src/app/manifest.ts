import type { MetadataRoute } from "next";
import { PRODUCT_DESCRIPTION, PRODUCT_NAME } from "@/lib/product";
import { APP_ICON_BACKGROUND } from "@/lib/pwa/app-icon";

// Manifesto do aplicativo instalável. Com ele o navegador oferece "Instalar"
// no computador e "Adicionar à tela de início" no celular, e o CRM Imob abre
// em janela própria, sem a barra do navegador.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: PRODUCT_NAME,
    short_name: PRODUCT_NAME,
    description: PRODUCT_DESCRIPTION,
    lang: "pt-BR",
    id: "/",
    start_url: "/dashboard",
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: APP_ICON_BACKGROUND,
    theme_color: APP_ICON_BACKGROUND,
    categories: ["business", "productivity"],
    icons: [
      { src: "/app-icon/192", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/app-icon/512", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/app-icon/512", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "Caixa de entrada", url: "/inbox" },
      { name: "Funil", url: "/pipelines" },
      { name: "Contatos", url: "/contacts" },
    ],
  };
}
