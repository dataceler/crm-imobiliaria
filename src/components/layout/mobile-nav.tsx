"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Bell, Ellipsis, LogOut, User } from "lucide-react";

import { useAuth } from "@/hooks/use-auth";
import { useCan } from "@/hooks/use-can";
import { cn } from "@/lib/utils";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { BrandMark } from "@/components/layout/brand-mark";
import { InstallAppButton } from "@/components/layout/install-app-button";
import { ModeToggle } from "@/components/layout/mode-toggle";
import {
  MOBILE_MORE,
  MOBILE_PRIMARY,
  navFor,
  isNavActive,
} from "@/components/layout/nav-config";
import { NAV_ROW, NavCount, type NavCounts } from "@/components/layout/sidebar";

function Dot({ label }: { label: string }) {
  return (
    <span
      aria-label={label}
      className="absolute right-[calc(50%-18px)] top-1.5 size-2 rounded-full bg-azul ring-2 ring-[var(--window)]"
    />
  );
}

/**
 * Navegação do celular: uma barra de vidro no alto, com a imobiliária e os
 * avisos, e outra embaixo, com os quatro destinos de todo dia e "Mais", que
 * abre o resto numa folha. Some do computador, onde o menu é o lateral.
 */
export function MobileNav({ totalUnread, unreadNotifications }: NavCounts) {
  const t = useTranslations("Sidebar");
  const pathname = usePathname();
  const { profile, account, signOut } = useAuth();
  const isManager = useCan("edit-settings");
  const [moreOpen, setMoreOpen] = useState(false);

  // Escolhido o destino, a folha sai do caminho.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMoreOpen(false);
  }, [pathname]);

  const moreActive = MOBILE_MORE.some((item) => isNavActive(pathname, item.href));
  const initial =
    profile?.full_name?.charAt(0)?.toUpperCase() ??
    profile?.email?.charAt(0)?.toUpperCase() ??
    "U";

  return (
    <>
      <header className="glass-bar fixed inset-x-2 top-[max(0.5rem,env(safe-area-inset-top))] z-30 flex h-14 items-center gap-2 rounded-[20px] pl-2.5 pr-1.5 lg:hidden">
        <Link href="/dashboard" className="flex min-w-0 flex-1 items-center gap-2.5">
          <BrandMark className="size-9" />
          <span className="truncate text-[0.9375rem] font-semibold tracking-[-0.01em] text-foreground">
            {account?.name ?? t("title")}
          </span>
        </Link>
        <Link
          href="/notifications"
          aria-label={
            unreadNotifications > 0
              ? t("unreadNotifications", { count: unreadNotifications })
              : t("notifications")
          }
          className="relative flex size-11 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <Bell className="size-5" strokeWidth={1.8} />
          {unreadNotifications > 0 ? (
            <span
              aria-hidden
              className="absolute right-2 top-2 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[12px] font-semibold leading-none text-primary-foreground"
            >
              {unreadNotifications > 9 ? "9+" : unreadNotifications}
            </span>
          ) : null}
        </Link>
      </header>

      <nav
        aria-label={t("primaryNav")}
        data-pill-track
        data-pill-radius="18px"
        className="glass-bar fixed inset-x-2 bottom-[max(0.5rem,env(safe-area-inset-bottom))] z-30 grid h-16 grid-cols-5 items-stretch gap-0.5 rounded-[24px] p-1.5 lg:hidden"
      >
        {MOBILE_PRIMARY.map((item) => {
          const active = isNavActive(pathname, item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className="relative z-1 flex flex-col items-center justify-center gap-0.5 rounded-[18px] text-[12px] font-medium leading-none text-muted-foreground transition-colors duration-200 aria-[current=page]:font-semibold aria-[current=page]:text-foreground"
            >
              <item.icon className="size-[22px]" strokeWidth={1.8} />
              <span className="max-w-full truncate px-0.5">{t(item.labelKey)}</span>
              {item.href === "/inbox" && totalUnread > 0 ? (
                <Dot label={t("unreadConversations", { count: totalUnread })} />
              ) : null}
            </Link>
          );
        })}
        <button
          type="button"
          onClick={() => setMoreOpen(true)}
          aria-pressed={moreActive ? "true" : undefined}
          aria-expanded={moreOpen}
          className={cn(
            "relative z-1 flex flex-col items-center justify-center gap-0.5 rounded-[18px] text-[12px] font-medium leading-none text-muted-foreground transition-colors duration-200",
            moreActive && "font-semibold text-foreground",
          )}
        >
          <Ellipsis className="size-[22px]" strokeWidth={1.8} />
          <span>{t("more")}</span>
        </button>
      </nav>

      <Sheet open={moreOpen} onOpenChange={setMoreOpen}>
        <SheetContent
          side="bottom"
          showCloseButton={false}
          className="mx-2 mb-[max(0.5rem,env(safe-area-inset-bottom))] max-h-[82dvh] gap-0 overflow-y-auto rounded-[28px] border-0 p-3 lg:hidden"
        >
          <SheetHeader className="sr-only">
            <SheetTitle>{t("more")}</SheetTitle>
            <SheetDescription>{t("primaryNav")}</SheetDescription>
          </SheetHeader>

          <Link
            href="/settings?tab=profile"
            className="flex min-h-14 items-center gap-3 rounded-2xl px-2 py-2 transition-colors hover:bg-muted"
          >
            <Avatar className="size-10 shrink-0">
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
              <span className="block truncate text-base font-semibold leading-tight text-foreground">
                {profile?.full_name ?? t("defaultUser")}
              </span>
              <span className="block truncate text-xs text-muted-foreground">
                {profile?.email ?? ""}
              </span>
            </span>
            <User className="size-[18px] text-muted-foreground" strokeWidth={1.8} />
          </Link>

          <div className="mx-3 my-2 h-px bg-hairline" />

          <div className="flex flex-col gap-0.5">
            {navFor(MOBILE_MORE, isManager).map((item) => {
              const active = isNavActive(pathname, item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={cn(NAV_ROW, "min-h-12 text-base", active && "bg-muted")}
                >
                  <item.icon className="size-5 shrink-0" strokeWidth={1.8} />
                  <span className="truncate">{t(item.labelKey)}</span>
                  {item.href === "/inbox" ? (
                    <NavCount
                      count={totalUnread}
                      label={t("unreadConversations", { count: totalUnread })}
                    />
                  ) : null}
                </Link>
              );
            })}
          </div>

          <div className="mx-3 my-2 h-px bg-hairline" />

          <ul className="flex flex-col gap-0.5">
            <InstallAppButton />
            <li>
              <ModeToggle variant="row" className="min-h-12 text-base" />
            </li>
            <li>
              <button
                type="button"
                onClick={signOut}
                className={cn(NAV_ROW, "min-h-12 w-full text-base")}
              >
                <LogOut className="size-5 shrink-0" strokeWidth={1.8} />
                {t("menuSignOut")}
              </button>
            </li>
          </ul>
        </SheetContent>
      </Sheet>
    </>
  );
}
