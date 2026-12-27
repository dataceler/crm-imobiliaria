"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { authErrorKey } from "@/components/auth/auth-error";
import { AuthField } from "@/components/auth/auth-field";
import { AuthNotice, AuthPanel, authLinkClass } from "@/components/auth/auth-panel";

// `useSearchParams` opts the component out of static prerendering
// unless it sits under a Suspense boundary. We split the form into
// a child component so the layout can prerender the chrome
// (brand, headline) while the form hydrates with the query
// string on the client.
export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginPageInner />
    </Suspense>
  );
}

function LoginPageInner() {
  const searchParams = useSearchParams();
  // Forwarded from `/join/<token>` when the visitor already has an
  // account. After a successful sign-in we send them to the join
  // page to accept rather than to /dashboard.
  const inviteToken = searchParams.get("invite");
  const t = useTranslations("LoginPage");
  // Set by /auth/callback when an emailed link (confirmation, password
  // reset) could not be turned into a session — see src/lib/auth/callback.ts.
  const linkError = searchParams.get("error");
  const linkErrorMessage =
    linkError === "link_expired"
      ? t("linkExpired")
      : linkError === "link_invalid"
        ? t("linkInvalid")
        : null;

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const supabase = createClient();

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    const { error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (error) {
      setError(t(`errors.${authErrorKey(error)}`));
      setLoading(false);
      return;
    }

    // Full-page navigation (not router.push) so the browser issues a
    // fresh top-level request that carries the just-written Supabase
    // auth cookies to the middleware gating /dashboard. A soft
    // client-side navigation can reach the protected route before the
    // server observes the new session, so the middleware bounces it
    // back to /login — which looks like the page "just refreshing"
    // instead of signing in (issue #365). Mirrors the deliberate full
    // reload the invite-accept flow already uses in join/[token].
    const destination = inviteToken
      ? `/join/${encodeURIComponent(inviteToken)}`
      : "/dashboard";
    window.location.href = destination;
  };

  return (
    <AuthPanel
      title={inviteToken ? t("titleAccept") : t("titleWelcome")}
      description={inviteToken ? t("descAccept") : t("descWelcome")}
      footer={
        <>
          {t("noAccount")}{" "}
          <Link
            href={
              inviteToken
                ? `/signup?invite=${encodeURIComponent(inviteToken)}`
                : "/signup"
            }
            className={authLinkClass}
          >
            {t("createAccount")}
          </Link>
        </>
      }
    >
      <form onSubmit={handleLogin} className="flex flex-col gap-4">
        {linkErrorMessage && !error ? (
          <AuthNotice tone="info">{linkErrorMessage}</AuthNotice>
        ) : null}

        <AuthField
          id="email"
          type="email"
          autoComplete="email"
          label={t("emailLabel")}
          placeholder={t("emailPlaceholder")}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />

        <div className="flex flex-col gap-2">
          <AuthField
            id="password"
            type="password"
            autoComplete="current-password"
            label={t("passwordLabel")}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
          {/* Below the input so Tab goes email -> password -> link. */}
          <Link href="/forgot-password" className={`self-start py-1 text-sm ${authLinkClass}`}>
            {t("forgotPassword")}
          </Link>
        </div>

        {error ? <AuthNotice tone="error">{error}</AuthNotice> : null}

        <Button type="submit" size="lg" disabled={loading} className="mt-1 w-full">
          {loading ? t("signingIn") : t("signIn")}
        </Button>
      </form>
    </AuthPanel>
  );
}
