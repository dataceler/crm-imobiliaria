"use client";

import { useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { createClient } from "@/lib/supabase/client";
import { Button, buttonVariants } from "@/components/ui/button";
import { authErrorKey } from "@/components/auth/auth-error";
import { AuthField } from "@/components/auth/auth-field";
import { AuthNotice, AuthPanel, authLinkClass } from "@/components/auth/auth-panel";
import { cn } from "@/lib/utils";

export default function ForgotPasswordPage() {
  const t = useTranslations("ForgotPasswordPage");
  const tErrors = useTranslations("LoginPage.errors");
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const supabase = createClient();

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    // The emailed link returns to /auth/callback, which exchanges it
    // for a recovery session and forwards to /reset-password (issue
    // #592). Supabase must allow this origin under Authentication →
    // URL Configuration → Redirect URLs, or it silently falls back to
    // its Site URL; see docs/auth-emails.md.
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent("/reset-password")}`,
    });

    if (error) {
      setError(tErrors(authErrorKey(error)));
      setLoading(false);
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
        <p className="mb-6 text-sm text-muted-foreground">{t("notArrived")}</p>
        <Link
          href="/login"
          className={cn(buttonVariants({ size: "lg", variant: "secondary" }), "w-full")}
        >
          {t("backToSignIn")}
        </Link>
      </AuthPanel>
    );
  }

  return (
    <AuthPanel
      title={t("title")}
      description={t("desc")}
      footer={
        <Link href="/login" className={authLinkClass}>
          {t("backToSignIn")}
        </Link>
      }
    >
      <form onSubmit={handleReset} className="flex flex-col gap-4">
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

        {error ? <AuthNotice tone="error">{error}</AuthNotice> : null}

        <Button type="submit" size="lg" disabled={loading} className="mt-1 w-full">
          {loading ? t("sending") : t("sendLink")}
        </Button>
      </form>
    </AuthPanel>
  );
}
