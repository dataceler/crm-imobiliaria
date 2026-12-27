import type { ReactNode } from 'react';
import { Check } from 'lucide-react';

import { cn } from '@/lib/utils';

/**
 * Etiqueta de contato: pílula neutra com um ponto na cor da etiqueta.
 * A cor é só o ponto, para vinte etiquetas numa lista não brigarem
 * com o nome do contato.
 */
export function TagPill({
  name,
  color,
  title,
  className,
  children,
}: {
  name: string;
  color?: string | null;
  title?: string;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <span
      title={title}
      className={cn(
        'inline-flex max-w-full items-center gap-1.5 rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-foreground',
        className,
      )}
    >
      {color ? (
        <span
          aria-hidden
          className="size-2 shrink-0 rounded-full"
          style={{ backgroundColor: color }}
        />
      ) : null}
      <span className="truncate">{name}</span>
      {children}
    </span>
  );
}

/**
 * Etiqueta que liga e desliga: usada na ficha e no formulário do contato.
 * Marcada, ganha o azul de seleção e um visto, para o estado não depender
 * só da cor.
 */
export function TagToggle({
  name,
  color,
  selected,
  disabled,
  onToggle,
}: {
  name: string;
  color?: string | null;
  selected: boolean;
  disabled?: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      disabled={disabled}
      onClick={onToggle}
      className={cn(
        'inline-flex min-h-9 max-w-full cursor-pointer items-center gap-1.5 rounded-full border px-3 text-sm font-medium transition-colors duration-200 disabled:cursor-not-allowed disabled:opacity-55 [@media(pointer:coarse)]:min-h-11',
        selected
          ? 'border-azul bg-azul-soft text-foreground'
          : 'border-transparent bg-muted text-muted-foreground hover:text-foreground',
      )}
    >
      {selected ? (
        <Check aria-hidden strokeWidth={1.8} className="size-4 shrink-0" />
      ) : color ? (
        <span
          aria-hidden
          className="size-2 shrink-0 rounded-full"
          style={{ backgroundColor: color }}
        />
      ) : null}
      <span className="truncate">{name}</span>
    </button>
  );
}
