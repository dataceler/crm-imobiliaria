import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/** Link no meio do texto, nas telas de entrada. */
export const authLinkClass =
  "font-medium text-foreground underline underline-offset-3 transition-colors duration-200 hover:text-muted-foreground";

/**
 * O painel das telas de entrada: título, uma frase, o conteúdo e, embaixo, o
 * caminho para a outra tela.
 */
export function AuthPanel({
  title,
  description,
  children,
  footer,
}: {
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <section className="glass rounded-3xl p-6 sm:p-8">
      <h1 className="font-heading text-2xl font-semibold leading-[1.2] tracking-[-0.02em] break-words text-foreground">
        {title}
      </h1>
      {description ? (
        <p className="mt-2 text-sm text-pretty break-words text-muted-foreground">{description}</p>
      ) : null}
      {children ? <div className="mt-6">{children}</div> : null}
      {footer ? <p className="mt-6 text-sm text-muted-foreground">{footer}</p> : null}
    </section>
  );
}

/** Aviso dentro do formulário. Erro interrompe o leitor de tela; aviso, não. */
export function AuthNotice({
  tone,
  children,
}: {
  tone: "error" | "info";
  children: ReactNode;
}) {
  return (
    <p
      role={tone === "error" ? "alert" : "status"}
      className={cn(
        "rounded-2xl px-4 py-3 text-sm",
        tone === "error" ? "bg-destructive/10 text-destructive" : "bg-muted text-foreground",
      )}
    >
      {children}
    </p>
  );
}

/** O painel enquanto a resposta não chega, no formato do que vai aparecer. */
export function AuthPanelSkeleton({ label }: { label: string }) {
  return (
    <section role="status" className="glass rounded-3xl p-6 sm:p-8">
      <span className="sr-only">{label}</span>
      <div aria-hidden className="animate-pulse space-y-3">
        <div className="h-7 w-3/4 rounded-2xl bg-muted" />
        <div className="h-5 w-full rounded-2xl bg-muted" />
        <div className="h-11 w-full rounded-full bg-muted !mt-6" />
        <div className="h-11 w-full rounded-full bg-muted" />
      </div>
    </section>
  );
}
