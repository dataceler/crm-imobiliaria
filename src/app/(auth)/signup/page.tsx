"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth/password";
import { sha256Hex } from "@/lib/auth/sha256";
import { createClient } from "@/lib/supabase/client";
import { Button, buttonVariants } from "@/components/ui/button";
import { authErrorKey } from "@/components/auth/auth-error";
import { AuthField } from "@/components/auth/auth-field";
import { AuthNotice, AuthPanel, authLinkClass } from "@/components/auth/auth-panel";
import { cn } from "@/lib/utils";

// `useSearchParams` opts the component out of static prerendering
// unless wrapped in Suspense — same pattern as /login.
export default function SignupPage() {
  return (
    <Suspense fallback={null}>
      <SignupPageInner />
    </Suspense>
  );
}

function SignupPageInner() {
  const searchParams = useSearchParams();
  // When the user lands here from `/join/<token>` we carry the
  // invite token in the query so it survives the signup → email
  // verification → redirect round-trip. `emailRedirectTo` below
  // sends the verified user to /join/<token> so they land on the
  // redeem step instead of being dropped on /dashboard.
  const inviteToken = searchParams.get("invite");
  const t = useTranslations("SignupPage");
  const tErrors = useTranslations("LoginPage.errors");
  const loginHref = inviteToken
    ? `/login?invite=${encodeURIComponent(inviteToken)}`
    : "/login";

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const supabase = createClient();

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (password !== confirmPassword) {
      setError(t("passwordsMismatch"));
      return;
    }

    if (password.length < MIN_PASSWORD_LENGTH) {
      setError(t("passwordTooShort"));
      return;
    }

    setLoading(true);

    // Always name our own origin as the place the confirmation link
    // returns to. Previously this was left unset unless an invite was
    // involved, so Supabase fell back to its Site URL — which on a
    // freshly-created or self-hosted project is `http://localhost:3000`
    // (issue #595) — and even when the Site URL was right the link
    // landed on `/` with an unexchanged `?code=`, so the user had to
    // sign in again after verifying. /auth/callback exchanges the link
    // for a session and forwards to `next` (issue #592). Supabase still
    // has to allow this origin under Authentication → URL Configuration
    // → Redirect URLs; see docs/auth-emails.md.
    const next = inviteToken
      ? `/join/${encodeURIComponent(inviteToken)}`
      : "/dashboard";
    const emailRedirectTo = `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`;

    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: {
          full_name: fullName,
          // Onde o cadastro é só com convite, o banco confere este resumo antes
          // de criar a conta. O convite em si não sai daqui.
          ...(inviteToken ? { invite_hash: await sha256Hex(inviteToken) } : {}),
        },
        emailRedirectTo,
      },
    });

    if (error) {
      setError(tErrors(authErrorKey(error)));
      setLoading(false);
      return;
    }

    // CRM Imob: na instalação da própria imobiliária o cadastro não pede
    // confirmação por e-mail e já volta com a sessão aberta. Mandar a
    // pessoa "verificar o e-mail" seria esperar uma mensagem que não sai.
    if (data.session) {
      window.location.assign(next);
      return;
    }

    setSuccess(true);
    setLoading(false);
  };

  if (success) {
    return (
      <AuthPanel
        title={t("checkEmailTitle")}
        description={t.rich("checkEmailDesc", {
          email,
          strong: (chunks) => (
            <span className="font-medium text-foreground">{chunks}</span>
          ),
        })}
      >
        <Link
          href={loginHref}
          className={cn(buttonVariants({ size: "lg", variant: "secondary" }), "w-full")}
        >
          {t("backToSignIn")}
        </Link>
      </AuthPanel>
    );
  }

  return (
    <AuthPanel
      title={inviteToken ? t("titleJoin") : t("title")}
      description={inviteToken ? t("descJoin") : t("desc")}
      footer={
        <>
          {t("haveAccount")}{" "}
          <Link href={loginHref} className={authLinkClass}>
            {t("signIn")}
          </Link>
        </>
      }
    >
      <form onSubmit={handleSignup} className="flex flex-col gap-4">
        <AuthField
          id="fullName"
          type="text"
          autoComplete="name"
          label={t("fullNameLabel")}
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
          required
        />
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
        <AuthField
          id="password"
          type="password"
          autoComplete="new-password"
          label={t("passwordLabel")}
          hint={t("passwordPlaceholder")}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
        <AuthField
          id="confirmPassword"
          type="password"
          autoComplete="new-password"
          label={t("confirmPasswordLabel")}
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          required
        />

        {error ? <AuthNotice tone="error">{error}</AuthNotice> : null}

        <Button type="submit" size="lg" disabled={loading} className="mt-1 w-full">
          {loading ? t("creating") : t("submit")}
        </Button>
      </form>
    </AuthPanel>
  );
}
