"use client";

// ============================================================
// /reset-password — the form the password-reset email leads to.
//
// The emailed link lands on /auth/callback, which exchanges it for a
// session and 303s here. So on arrival the visitor either has a
// recovery session (show the form) or doesn't (the link was spent,
// expired, or opened in a browser without the PKCE verifier cookie —
// say so, with a way to request a new one). Bouncing to /login with
// no explanation was the locked-out experience issue #592 describes.
//
// Not gated by the middleware on purpose: the "expired" state must be
// reachable signed-out, and a signed-in visitor must not be redirected
// away from the very page they need.
// ============================================================

import { useEffect, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth/password";
import { createClient } from "@/lib/supabase/client";
import { Button, buttonVariants } from "@/components/ui/button";
import { authErrorKey } from "@/components/auth/auth-error";
import { AuthField } from "@/components/auth/auth-field";
import {
  AuthNotice,
  AuthPanel,
  AuthPanelSkeleton,
  authLinkClass,
} from "@/components/auth/auth-panel";
import { cn } from "@/lib/utils";

type Status = "checking" | "ready" | "expired" | "done";

export default function ResetPasswordPage() {
  const t = useTranslations("ResetPasswordPage");
  const tErrors = useTranslations("LoginPage.errors");
  const supabase = createClient();

  const [status, setStatus] = useState<Status>("checking");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    // The callback wrote the session cookies server-side; the browser
    // client reads them here. No user → the link didn't yield a session.
    supabase.auth.getUser().then(({ data: { user } }) => {
      if (!cancelled) setStatus(user ? "ready" : "expired");
    });
    return () => {
      cancelled = true;
    };
  }, [supabase]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (password !== confirmPassword) {
      setError(t("passwordsMismatch"));
      return;
    }
    // Same floor as /signup.
    if (password.length < MIN_PASSWORD_LENGTH) {
      setError(t("passwordTooShort"));
      return;
    }

    setSaving(true);
    const { error } = await supabase.auth.updateUser({ password });
    setSaving(false);

    if (error) {
      setError(tErrors(authErrorKey(error)));
      return;
    }
    setStatus("done");
  };

  if (status === "checking") {
    return <AuthPanelSkeleton label={t("checking")} />;
  }

  if (status === "expired") {
    return (
      <AuthPanel
        title={t("expiredTitle")}
        description={t("expiredDesc")}
        footer={
          <Link href="/login" className={authLinkClass}>
            {t("backToSignIn")}
          </Link>
        }
      >
        <Link
          href="/forgot-password"
          className={cn(buttonVariants({ size: "lg" }), "w-full")}
        >
          {t("requestNewLink")}
        </Link>
      </AuthPanel>
    );
  }

  if (status === "done") {
    return (
      <AuthPanel title={t("successTitle")} description={t("successDesc")}>
        <Button
          size="lg"
          className="w-full"
          onClick={() => {
            // Full-page navigation, like /login: the middleware
            // gating /dashboard must see the session cookies on a
            // fresh top-level request, which a soft router.push
            // can race (issue #365).
            // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- deliberate full reload so the auth cookies reach the middleware
            window.location.href = "/dashboard";
          }}
        >
          {t("continueToDashboard")}
        </Button>
      </AuthPanel>
    );
  }

  return (
    <AuthPanel title={t("title")} description={t("desc")}>
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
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

        <Button type="submit" size="lg" disabled={saving} className="mt-1 w-full">
          {saving ? t("saving") : t("submit")}
        </Button>
      </form>
    </AuthPanel>
  );
}
