"use client";

import { useState, type ComponentProps, type ReactNode } from "react";
import { Eye, EyeOff } from "lucide-react";
import { useTranslations } from "next-intl";

import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

type AuthFieldProps = Omit<ComponentProps<"input">, "id"> & {
  id: string;
  label: ReactNode;
  /** Regra que a pessoa precisa saber antes de digitar. */
  hint?: string;
};

/**
 * Campo das telas de entrada: rótulo acima, 44 px de altura. Em
 * `type="password"` ganha o botão de mostrar e esconder a senha.
 */
export function AuthField({ id, label, hint, type, className, ...props }: AuthFieldProps) {
  const t = useTranslations("LoginPage");
  const [visible, setVisible] = useState(false);
  const isPassword = type === "password";
  const Icon = visible ? EyeOff : Eye;

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-xs font-medium text-muted-foreground">
        {label}
      </label>
      <div className="relative">
        <Input
          id={id}
          type={isPassword && visible ? "text" : type}
          aria-describedby={hint ? `${id}-hint` : undefined}
          className={cn("h-11", isPassword && "pr-12", className)}
          {...props}
        />
        {isPassword ? (
          <button
            type="button"
            onClick={() => setVisible((v) => !v)}
            aria-label={visible ? t("hidePassword") : t("showPassword")}
            aria-controls={id}
            className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-[10px] text-muted-foreground transition-colors duration-200 hover:text-foreground focus-visible:-outline-offset-2"
          >
            <Icon className="size-[18px]" strokeWidth={1.8} />
          </button>
        ) : null}
      </div>
      {hint ? (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
