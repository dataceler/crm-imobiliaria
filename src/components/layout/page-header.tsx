import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * Cabeça de página: o título grande, uma frase que diz para que a tela serve
 * e, à direita, a ação principal. No celular as ações descem para baixo do
 * título e ocupam a largura.
 */
export function PageHeader({
  title,
  description,
  actions,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <header
      className={cn(
        "mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between",
        className,
      )}
    >
      <div className="min-w-0">
        <h1 className="page-title">{title}</h1>
        {description ? <p className="page-lead">{description}</p> : null}
      </div>
      {actions ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2 [&>*]:max-sm:flex-1">
          {actions}
        </div>
      ) : null}
    </header>
  );
}
