"use client";

import { useEffect, useRef, useState } from "react";
import { Search, X } from "lucide-react";

import { formatBrazilianPhone } from '@/lib/leads/phone-br';
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { createClient } from "@/lib/supabase/client";
import type { Contact } from "@/types";

export type PickedContact = Pick<Contact, "id" | "name" | "phone">;

interface ContactPickerProps {
  value: PickedContact | null;
  onChange: (contact: PickedContact | null) => void;
  disabled?: boolean;
  /** Rótulo lido pelo leitor de tela (o `<Label>` visível fica com quem usa). */
  ariaLabel: string;
  placeholder: string;
  emptyText: string;
  removeLabel: string;
}

/** Tira o que quebraria o filtro `or(...)` do PostgREST. */
function sanitizeSearch(term: string): string {
  return term.replace(/[,()%*\\]/g, " ").trim();
}

/**
 * Escolha de um contato da conta por nome ou telefone. A busca espera a
 * pessoa parar de digitar e descarta a resposta de uma busca antiga.
 */
export function ContactPicker({
  value,
  onChange,
  disabled,
  ariaLabel,
  placeholder,
  emptyText,
  removeLabel,
}: ContactPickerProps) {
  const supabase = createClient();
  const [search, setSearch] = useState("");
  const [results, setResults] = useState<PickedContact[]>([]);
  const [searching, setSearching] = useState(false);
  const seq = useRef(0);

  const term = sanitizeSearch(search);

  useEffect(() => {
    if (value || term.length < 2) return;
    const current = ++seq.current;
    const timer = setTimeout(async () => {
      setSearching(true);
      const { data } = await supabase
        .from("contacts")
        .select("id, name, phone")
        .or(`name.ilike.%${term}%,phone.ilike.%${term}%`)
        .order("name")
        .limit(8);
      if (current !== seq.current) return;
      setResults((data ?? []) as PickedContact[]);
      setSearching(false);
    }, 250);
    return () => clearTimeout(timer);
    // O cliente do Supabase é estável durante a vida do componente.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [term, value]);

  if (value) {
    return (
      <div className="flex h-10 items-center gap-2 rounded-[10px] bg-muted pl-3 pr-0.5 text-sm text-foreground [@media(pointer:coarse)]:h-11">
        <span className="min-w-0 flex-1 truncate font-medium">
          {value.name || value.phone}
          {value.name && value.phone ? (
            <span className="font-normal tabular-nums text-muted-foreground">
              {" "}
              · {formatBrazilianPhone(value.phone)}
            </span>
          ) : null}
        </span>
        {!disabled && (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={() => {
              onChange(null);
              setSearch("");
            }}
            aria-label={removeLabel}
            title={removeLabel}
            className="text-muted-foreground hover:text-foreground"
          >
            <X strokeWidth={1.8} />
          </Button>
        )}
      </div>
    );
  }

  return (
    <>
      <div className="relative">
        <Search
          aria-hidden
          strokeWidth={1.8}
          className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          aria-label={ariaLabel}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={placeholder}
          disabled={disabled}
          className="pl-9"
        />
      </div>
      {term.length >= 2 && (
        <div className="max-h-64 overflow-y-auto rounded-2xl bg-card-2 p-1.5">
          {searching && results.length === 0 ? (
            <div aria-hidden className="grid gap-1.5">
              <div className="h-9 animate-pulse rounded-[10px] bg-muted" />
              <div className="h-9 animate-pulse rounded-[10px] bg-muted" />
            </div>
          ) : results.length === 0 ? (
            <p className="px-2.5 py-2 text-sm text-muted-foreground">{emptyText}</p>
          ) : (
            results.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => {
                  onChange(c);
                  setSearch("");
                }}
                className="flex min-h-10 w-full items-center justify-between gap-3 rounded-[10px] px-2.5 py-1.5 text-left text-sm transition-colors duration-200 hover:bg-muted [@media(pointer:coarse)]:min-h-11"
              >
                <span className="min-w-0 truncate font-medium text-foreground">
                  {c.name || c.phone}
                </span>
                {c.name ? (
                  <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                    {formatBrazilianPhone(c.phone)}
                  </span>
                ) : null}
              </button>
            ))
          )}
        </div>
      )}
    </>
  );
}
