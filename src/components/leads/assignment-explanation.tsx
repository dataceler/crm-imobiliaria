"use client";

import { useTranslations } from "next-intl";

import {
  explainContext,
  explainReason,
  type AssignmentForExplain,
} from "@/lib/leads/explain";

interface AssignmentExplanationProps {
  assignment: AssignmentForExplain;
  /** Nome de exibição de um usuário da conta, ou null se não está mais nela. */
  nameOf: (userId: string) => string | null;
  className?: string;
}

/** "Por que este lead caiu comigo", em frases. */
export function AssignmentExplanation({
  assignment,
  nameOf,
  className,
}: AssignmentExplanationProps) {
  const t = useTranslations("Leads.explain");
  const reason = explainReason(assignment, nameOf);
  const context = explainContext(assignment, nameOf);

  return (
    <div className={className}>
      <p className="text-sm text-foreground">{t(reason.key, reason.values)}</p>
      {context.length > 0 && (
        <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
          {context.map((line, index) => (
            <li key={`${line.key}-${index}`}>{t(line.key, line.values)}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
