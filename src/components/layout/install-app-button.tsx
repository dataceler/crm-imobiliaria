"use client";

import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

// Evento do Chrome, do Edge e do Android que permite oferecer a instalação por
// um botão nosso. Não faz parte dos tipos padrão do navegador.
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    // Safari do iPhone e do iPad.
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function isIos(): boolean {
  if (typeof window === "undefined") return false;
  const ua = window.navigator.userAgent;
  return /iPad|iPhone|iPod/.test(ua) || (ua.includes("Mac") && "ontouchend" in document);
}

/**
 * Botão "Instalar aplicativo" do menu lateral.
 *
 * Aparece só quando há o que fazer: o navegador ofereceu a instalação
 * (Chrome, Edge, Android) ou a pessoa está no iPhone ou iPad, onde a
 * instalação é pelo menu Compartilhar e o botão explica o caminho. Some
 * quando o CRM Imob já está aberto como aplicativo.
 */
export function InstallAppButton() {
  const t = useTranslations("Sidebar");
  const [promptEvent, setPromptEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const [showIosHint, setShowIosHint] = useState(false);

  useEffect(() => {
    if (isStandalone()) return;
    // Decidido depois de montar: no servidor não há navegador para perguntar.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setShowIosHint(isIos());

    const onPrompt = (event: Event) => {
      event.preventDefault();
      setPromptEvent(event as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setPromptEvent(null);
      setShowIosHint(false);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (!promptEvent && !showIosHint) return null;

  const handleClick = async () => {
    if (promptEvent) {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      if (choice.outcome === "accepted") setPromptEvent(null);
      return;
    }
    toast.info(t("installAppIosHint"), { duration: 10000 });
  };

  return (
    <li>
      <button
        type="button"
        onClick={handleClick}
        className="flex min-h-11 w-full items-center gap-3 rounded-[14px] px-3 text-left text-sm font-medium text-muted-foreground transition-colors duration-200 hover:bg-muted hover:text-foreground"
      >
        <Download className="size-[18px] shrink-0" strokeWidth={1.8} />
        {t("installApp")}
      </button>
    </li>
  );
}
