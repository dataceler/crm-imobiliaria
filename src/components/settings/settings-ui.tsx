import type { ReactNode } from 'react';
import { CircleAlert } from 'lucide-react';

import { cn } from '@/lib/utils';

/**
 * Peças de desenho que só as configurações usam. Tudo aqui segue o guia:
 * um painel de vidro por assunto, sub-bloco em `bg-card-2`, rótulo de 13 px
 * acima do campo e nenhuma cor fora dos tokens.
 */

/** Título dentro de painel. */
export const PANEL_TITLE = 'text-[1.0625rem] font-semibold tracking-[-0.012em] text-foreground';

/** Rótulo de campo: 13 px, cor secundária, acima do campo. */
export const FIELD_LABEL = 'block text-xs font-medium text-muted-foreground';

/** Texto de ajuda embaixo do campo. */
export const FIELD_HINT = 'text-xs text-muted-foreground';

/** Linha de lista dentro de um painel de vidro. */
export const LIST_ROW = 'flex min-h-14 items-center gap-4 px-5 py-3.5';

/**
 * Painel de vidro de um assunto: título, uma frase de ajuda e o conteúdo.
 * `flush` tira o respiro interno, para o painel que é só uma lista.
 */
export function SettingsPanel({
  title,
  description,
  aside,
  flush = false,
  className,
  children,
}: {
  title?: ReactNode;
  description?: ReactNode;
  /** Vai à direita do título: situação, contador, ação pequena. */
  aside?: ReactNode;
  flush?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  const hasHead = title || description || aside;
  return (
    <section
      className={cn(
        'glass overflow-hidden rounded-3xl',
        flush ? 'p-0' : 'p-5',
        className,
      )}
    >
      {hasHead ? (
        <div
          className={cn(
            'flex flex-wrap items-start justify-between gap-x-4 gap-y-2',
            flush ? 'px-5 pt-5 pb-3' : children ? 'mb-4' : '',
          )}
        >
          <div className="min-w-0 flex-1">
            {title ? <h3 className={PANEL_TITLE}>{title}</h3> : null}
            {description ? (
              <p className="mt-1 max-w-[62ch] text-sm text-muted-foreground">
                {description}
              </p>
            ) : null}
          </div>
          {aside ? <div className="shrink-0">{aside}</div> : null}
        </div>
      ) : null}
      {children}
    </section>
  );
}

/**
 * Linha de ajuste: o texto à esquerda, o controle (interruptor, campo curto)
 * à direita. Sem moldura: várias linhas seguidas se separam por linha fina.
 */
export function SettingRow({
  title,
  description,
  control,
  className,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  control: ReactNode;
  className?: string;
  /** Aviso extra embaixo da descrição. */
  children?: ReactNode;
}) {
  return (
    <div className={cn('flex items-center justify-between gap-4 py-3', className)}>
      <div className="min-w-0">
        <p className="text-sm font-medium text-foreground">{title}</p>
        {description ? (
          <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>
        ) : null}
        {children}
      </div>
      <div className="flex shrink-0 items-center gap-2">{control}</div>
    </div>
  );
}

/** Campo de formulário: rótulo em cima, campo, ajuda embaixo. */
export function Field({
  label,
  htmlFor,
  hint,
  className,
  children,
}: {
  label: ReactNode;
  htmlFor?: string;
  hint?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn('grid gap-1.5', className)}>
      <label htmlFor={htmlFor} className={FIELD_LABEL}>
        {label}
      </label>
      {children}
      {hint ? <p className={FIELD_HINT}>{hint}</p> : null}
    </div>
  );
}

type NoticeTone = 'warn' | 'error' | 'info';

const NOTICE_ICON: Record<NoticeTone, string> = {
  warn: 'text-status-warning',
  error: 'text-status-critical',
  info: 'text-muted-foreground',
};

/**
 * Aviso dentro de painel: um bloco discreto, com o ícone na cor do estado e
 * o texto na cor normal. Substitui as caixas âmbar e vermelhas.
 */
export function Notice({
  tone = 'info',
  title,
  className,
  children,
}: {
  tone?: NoticeTone;
  title?: ReactNode;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <div
      className={cn(
        'flex items-start gap-2.5 rounded-2xl bg-card-2 px-4 py-3 text-xs text-muted-foreground',
        className,
      )}
    >
      <CircleAlert
        aria-hidden
        strokeWidth={1.8}
        className={cn('mt-0.5 size-4 shrink-0', NOTICE_ICON[tone])}
      />
      <div className="min-w-0 flex-1">
        {title ? (
          <p className="text-sm font-medium text-foreground">{title}</p>
        ) : null}
        {children}
      </div>
    </div>
  );
}

/** Esqueleto de carregamento no formato de um painel com linhas. */
export function PanelSkeleton({
  rows = 3,
  className,
}: {
  rows?: number;
  className?: string;
}) {
  return (
    <div aria-hidden className={cn('glass space-y-3 rounded-3xl p-5', className)}>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-12 animate-pulse rounded-2xl bg-muted" />
      ))}
    </div>
  );
}

/** "Salvo", discreto, ao lado do botão depois que a mudança foi gravada. */
export function SavedMark({ show, label }: { show: boolean; label: string }) {
  return (
    <span
      role="status"
      className={cn(
        'text-xs text-muted-foreground transition-opacity duration-200',
        show ? 'opacity-100' : 'opacity-0',
      )}
    >
      {show ? label : ''}
    </span>
  );
}
