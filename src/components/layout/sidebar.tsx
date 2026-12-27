"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { Bell, LogOut, Settings, User } from "lucide-react";

import { useAuth } from "@/hooks/use-auth";
import { useCan } from "@/hooks/use-can";
import { cn } from "@/lib/utils";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { BrandMark } from "@/components/layout/brand-mark";
import { InstallAppButton } from "@/components/layout/install-app-button";
import { ModeToggle } from "@/components/layout/mode-toggle";
import { NAV_GROUPS, isNavActive, navFor } from "@/components/layout/nav-config";

export const NAV_ROW =
  "flex min-h-11 items-center gap-3 rounded-[14px] px-3 text-sm font-medium text-muted-foreground transition-colors duration-200 hover:bg-muted hover:text-foreground aria-[current=page]:font-semibold aria-[current=page]:text-foreground";

/** Contador ao lado de um item do menu. Some quando é zero. */
export function NavCount({ count, label }: { count: number; label: string }) {
  if (count <= 0) return null;
  return (
    <span
      aria-label={label}
      className="ml-auto flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[12px] font-semibold tabular-nums text-primary-foreground"
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}

/**
 * Menu do computador: flutuante, solto 12 px da borda, em vidro. O item ativo
 * é a pílula que desliza (components/layout/sliding-pill.tsx). No celular o
 * menu é outro: components/layout/mobile-nav.tsx.
 */
export interface NavCounts {
  /** Conversas com mensagem não lida. */
  totalUnread: number;
  /** Avisos não lidos. */
  unreadNotifications: number;
}

export function Sidebar({ totalUnread, unreadNotifications }: NavCounts) {
  const t = useTranslations("Sidebar");
  const pathname = usePathname();
  const { profile, account, signOut } = useAuth();
  const isManager = useCan("edit-settings");

  const initial =
    profile?.full_name?.charAt(0)?.toUpperCase() ??
    profile?.email?.charAt(0)?.toUpperCase() ??
    "U";
  const notificationsActive = isNavActive(pathname, "/notifications");

  return (
    <aside
      aria-label={t("primaryNav")}
      className="glass-float fixed inset-y-3 left-3 z-30 hidden w-60 flex-col rounded-[28px] px-3 py-4 lg:flex"
    >
      <Link
        href="/dashboard"
        className="flex items-center gap-3 rounded-2xl px-2 pb-4 pt-1"
      >
        <BrandMark className="size-9" />
        <span className="min-w-0">
          <span className="block truncate text-[0.9375rem] font-semibold leading-tight tracking-[-0.01em] text-foreground">
            {account?.name ?? t("title")}
          </span>
          {account?.name ? (
            <span className="block text-xs leading-tight text-muted-foreground">
              {t("title")}
            </span>
          ) : null}
        </span>
      </Link>

      <nav
        data-pill-track
        className="relative -mx-1 flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-1 [scrollbar-width:none]"
      >
        {NAV_GROUPS.flatMap((group, groupIndex) => [
          groupIndex > 0 ? (
            <span
              key={`sep-${groupIndex}`}
              aria-hidden
              className="mx-3 my-2 block h-px shrink-0 bg-hairline"
            />
          ) : null,
          ...navFor(group, isManager).map((item) => {
            const active = isNavActive(pathname, item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(NAV_ROW, "relative z-1 shrink-0")}
              >
                <item.icon className="size-[18px] shrink-0" strokeWidth={1.8} />
                <span className="truncate">{t(item.labelKey)}</span>
                {item.href === "/inbox" ? (
                  <NavCount
                    count={totalUnread}
                    label={t("unreadConversations", { count: totalUnread })}
                  />
                ) : null}
              </Link>
            );
          }),
        ])}
      </nav>

      <div className="mt-3 flex flex-col gap-0.5 border-t border-hairline pt-3">
        <ul className="contents">
          <InstallAppButton />
        </ul>
        <Link
          href="/notifications"
          aria-current={notificationsActive ? "page" : undefined}
          className={cn(NAV_ROW, notificationsActive && "bg-muted")}
        >
          <Bell className="size-[18px] shrink-0" strokeWidth={1.8} />
          <span className="truncate">{t("notifications")}</span>
          <NavCount
            count={unreadNotifications}
            label={t("unreadNotifications", { count: unreadNotifications })}
          />
        </Link>
        <ModeToggle variant="row" />

        <DropdownMenu>
          <DropdownMenuTrigger className="mt-1 flex min-h-12 w-full items-center gap-3 rounded-2xl px-2 py-1.5 text-left transition-colors duration-200 hover:bg-muted data-popup-open:bg-muted">
            <Avatar className="size-9 shrink-0">
              {profile?.avatar_url ? (
                <AvatarImage
                  src={profile.avatar_url}
                  alt={profile.full_name ?? t("defaultAvatar")}
                />
              ) : null}
              <AvatarFallback className="bg-primary text-sm font-semibold text-primary-foreground">
                {initial}
              </AvatarFallback>
            </Avatar>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold leading-tight text-foreground">
                {profile?.full_name ?? t("defaultUser")}
              </span>
              <span className="block truncate text-xs leading-snug text-muted-foreground">
                {profile?.email ?? ""}
              </span>
            </span>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="top" sideOffset={8} className="min-w-56">
            <DropdownMenuItem render={<Link href="/settings?tab=profile" />}>
              <User className="size-4" />
              {t("menuProfile")}
            </DropdownMenuItem>
            <DropdownMenuItem render={<Link href="/settings" />}>
              <Settings className="size-4" />
              {t("menuSettings")}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={signOut}>
              <LogOut className="size-4" />
              {t("menuSignOut")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </aside>
  );
}
