"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { AuthProvider, useAuth } from "@/hooks/use-auth";
import { useTotalUnread } from "@/hooks/use-total-unread";
import { useUnreadNotifications } from "@/hooks/use-unread-notifications";
import { Sidebar } from "@/components/layout/sidebar";
import { MobileNav } from "@/components/layout/mobile-nav";
import { SlidingPill } from "@/components/layout/sliding-pill";
import { BrandMark } from "@/components/layout/brand-mark";
import { AccountAccessAlert } from "@/components/layout/account-access-alert";
import { PresenceHeartbeat } from "@/components/presence/presence-heartbeat";
import { BrowserNotificationsListener } from "@/components/notifications/browser-notifications-listener";

// Auth-gated dashboard shell. Extracted from the layout so the layout
// itself can stay a server component and export metadata (noindex) —
// client components can't export Next's metadata object.

// Telas que ocupam a área inteira (a conversa aberta ao lado da lista) em vez
// de rolar dentro da coluna de leitura.
const FULL_BLEED = ["/inbox"];

// Os contadores do menu são lidos uma vez e descem para os dois menus (o do
// computador e o do celular): cada gancho abre um canal de tempo real, e o
// mesmo canal aberto duas vezes é erro.
function Navigation() {
  const totalUnread = useTotalUnread();
  const unreadNotifications = useUnreadNotifications();
  return (
    <>
      <Sidebar totalUnread={totalUnread} unreadNotifications={unreadNotifications} />
      <MobileNav totalUnread={totalUnread} unreadNotifications={unreadNotifications} />
    </>
  );
}

function DashboardShellInner({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const t = useTranslations("DashboardShell");

  useEffect(() => {
    if (!loading && !user) {
      router.push("/login");
    }
  }, [user, loading, router]);

  if (loading) {
    return (
      <div
        role="status"
        className="flex h-dvh flex-col items-center justify-center gap-4"
      >
        <BrandMark className="size-12 rounded-[14px]" />
        <p className="text-sm text-muted-foreground">{t("loading")}</p>
      </div>
    );
  }

  if (!user) return null;

  const fullBleed = FULL_BLEED.some(
    (path) => pathname === path || pathname.startsWith(`${path}/`),
  );

  return (
    <div className="flex h-dvh overflow-hidden">
      {/* Reports this tab's online/away presence once we know a user is
          signed in. Headless — renders nothing. */}
      <PresenceHeartbeat />
      {/* Desktop alerts for new customer messages (opt-in via Settings →
          Your profile). Headless — renders nothing. */}
      <BrowserNotificationsListener />
      <SlidingPill />
      <Navigation />
      <main
        id="conteudo"
        className="min-w-0 flex-1 overflow-y-auto pt-[calc(4.5rem+max(0.5rem,env(safe-area-inset-top)))] pb-[calc(5rem+max(0.5rem,env(safe-area-inset-bottom)))] lg:pt-0 lg:pb-0 lg:pl-[16.5rem]"
      >
        <div
          className={
            fullBleed
              ? "h-full px-2 pb-2 lg:p-3 lg:pl-0"
              : "mx-auto w-full max-w-[1360px] px-4 pb-10 pt-2 sm:px-6 lg:px-8 lg:pb-16 lg:pt-8"
          }
        >
          {/* Above every page: writes are being rejected and here's why.
              Renders nothing unless the account/role failed to resolve. */}
          <AccountAccessAlert />
          {children}
        </div>
      </main>
    </div>
  );
}

export function DashboardShell({ children }: { children: React.ReactNode }) {
  return (
    <AuthProvider>
      <DashboardShellInner>{children}</DashboardShellInner>
    </AuthProvider>
  );
}
