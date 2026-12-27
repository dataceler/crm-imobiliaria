import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * Tela ou lista vazia: diz o que vai aparecer ali e oferece o próximo passo.
 * Sem ícone decorativo e sem borda tracejada: uma frase e um botão bastam.
 */
export function EmptyState({
  title,
  description,
  action,
  className,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-1.5 px-6 py-12 text-center",
        className,
      )}
    >
      <p className="text-[1.0625rem] font-semibold tracking-[-0.012em] text-foreground">
        {title}
      </p>
      {description ? (
        <p className="max-w-[46ch] text-sm text-muted-foreground">{description}</p>
      ) : null}
      {action ? <div className="mt-3 flex flex-wrap justify-center gap-2">{action}</div> : null}
    </div>
  );
}
