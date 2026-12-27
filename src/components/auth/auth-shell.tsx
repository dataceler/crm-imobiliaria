import type { ReactNode } from "react";
import { useTranslations } from "next-intl";

import { BrandMark } from "@/components/layout/brand-mark";

/**
 * Moldura única das telas de entrada: entrar, criar conta, senha e convite.
 * No computador, a marca e o que muda para o dono à esquerda, o formulário à
 * direita. No celular, só a marca pequena em cima do formulário.
 *
 * O fundo é do `body`; aqui não entra cor de fundo.
 */
export function AuthShell({ children }: { children: ReactNode }) {
  const t = useTranslations("LoginPage.shell");
  return (
    <main className="mx-auto grid min-h-dvh w-full max-w-[1120px] content-center items-center gap-x-16 gap-y-6 px-4 py-8 sm:px-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,420px)] lg:px-8 lg:py-12">
      <div className="mx-auto w-full max-w-[420px] lg:mx-0 lg:max-w-[540px]">
        <div className="flex items-center gap-2.5 lg:gap-3">
          <BrandMark className="size-9 lg:size-11 lg:rounded-xl" />
          <span className="text-[1.0625rem] font-semibold tracking-[-0.012em] text-foreground lg:text-[1.1875rem]">
            CRM Imob
          </span>
        </div>
        <div className="hidden lg:block">
          <p className="mt-10 font-heading text-[2.5rem] font-semibold leading-[1.1] tracking-[-0.028em] text-balance text-primary">
            {t("headline")}
          </p>
          <p className="mt-5 max-w-[46ch] text-[1.0625rem] leading-[1.5] text-pretty text-muted-foreground">
            {t("body")}
          </p>
        </div>
      </div>
      <div className="mx-auto w-full max-w-[420px]">{children}</div>
    </main>
  );
}
