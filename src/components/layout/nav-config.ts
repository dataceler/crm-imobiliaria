import {
  Building2,
  CalendarClock,
  Bot,
  House,
  ListTodo,
  MessageSquare,
  Radio,
  Settings,
  SquareKanban,
  UserRoundPlus,
  Users,
  Workflow,
  Zap,
  type LucideIcon,
} from "lucide-react";

import { isDisabledModule } from "@/lib/product";

export interface NavItem {
  href: string;
  /** Chave em `Sidebar` nos arquivos de mensagens. */
  labelKey: string;
  icon: LucideIcon;
  /** Só para dono e administrador (a regra vale no banco e nas rotas). */
  managersOnly?: boolean;
}

// O menu segue o trabalho, não a lista de módulos: primeiro o que se faz todo
// dia (atender), depois o que se consulta (carteira), por fim os ajustes.
const GROUPS: NavItem[][] = [
  [
    { href: "/dashboard", labelKey: "dashboard", icon: House },
    { href: "/leads", labelKey: "leads", icon: UserRoundPlus },
    { href: "/inbox", labelKey: "inbox", icon: MessageSquare },
    { href: "/pipelines", labelKey: "pipelines", icon: SquareKanban },
    { href: "/visits", labelKey: "visits", icon: CalendarClock },
    { href: "/tasks", labelKey: "tasks", icon: ListTodo },
  ],
  [
    { href: "/properties", labelKey: "properties", icon: Building2 },
    { href: "/contacts", labelKey: "contacts", icon: Users },
  ],
  [
    { href: "/broadcasts", labelKey: "broadcasts", icon: Radio },
    { href: "/automations", labelKey: "automations", icon: Zap, managersOnly: true },
    { href: "/flows", labelKey: "flows", icon: Workflow },
    { href: "/agents", labelKey: "aiAgents", icon: Bot },
    { href: "/settings", labelKey: "settings", icon: Settings },
  ],
];

// Recorte do CRM Imob: módulo desligado não aparece no menu.
export const NAV_GROUPS: NavItem[][] = GROUPS.map((group) =>
  group.filter((item) => !isDisabledModule(item.href)),
).filter((group) => group.length > 0);

export const NAV_ITEMS: NavItem[] = NAV_GROUPS.flat();

/** Os quatro destinos fixos da barra de baixo do celular; o resto fica em "Mais". */
export const MOBILE_PRIMARY: NavItem[] = ["/dashboard", "/leads", "/inbox", "/visits"]
  .map((href) => NAV_ITEMS.find((item) => item.href === href))
  .filter((item): item is NavItem => Boolean(item));

export const MOBILE_MORE: NavItem[] = NAV_ITEMS.filter(
  (item) => !MOBILE_PRIMARY.includes(item),
);

/** Tira do menu o que a pessoa não pode usar. */
export function navFor<T extends NavItem>(items: T[], isManager: boolean): T[] {
  return isManager ? items : items.filter((item) => !item.managersOnly);
}

export function isNavActive(pathname: string, href: string): boolean {
  if (href === "/dashboard") return pathname === href;
  return pathname === href || pathname.startsWith(`${href}/`);
}
