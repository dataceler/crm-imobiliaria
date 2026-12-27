'use client';

// ============================================================
// /join/[token] — invitation redemption landing page.
//
// Four UI states driven by:
//   - the peek result (server-validated invite payload), and
//   - whether the visitor is currently authenticated.
//
//   ┌──────────────────────┬───────────────┬─────────────────────────┐
//   │ peek                 │ auth          │ render                   │
//   ├──────────────────────┼───────────────┼─────────────────────────┤
//   │ loading              │ —             │ skeleton                 │
//   │ ok:false (any reason)│ —             │ friendly error + sign in │
//   │ ok:true              │ signed out    │ "Sign up" + "Sign in"    │
//   │ ok:true              │ signed in     │ "Accept" button → redeem │
//   └──────────────────────┴───────────────┴─────────────────────────┘
//
// We deliberately do NOT redeem automatically on page load — the
// invitee should confirm what account/role they're accepting.
// Auto-redeem would also race with the signup flow returning to
// this page after email verification.
// ============================================================

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { toast } from 'sonner';
import { useLocale, useTranslations } from 'next-intl';

import {
  AuthPanel,
  AuthPanelSkeleton,
  authLinkClass,
} from '@/components/auth/auth-panel';
import { Button, buttonVariants } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { createClient } from '@/lib/supabase/client';
import { signOutHere } from '@/lib/auth/sign-out';
import {
  RETRYABLE_PEEK_FAIL_REASONS,
  toPeekResult,
  type PeekFailReason,
  type PeekResult,
} from '@/lib/auth/peek-result';
import { cn } from '@/lib/utils';

// Message keys per peek failure reason — resolved through `t` inside
// the component (hooks can't run at module level). Snake_case reasons
// come from the API; the catalogue uses camelCase leaves.
const FAIL_KEY: Record<
  PeekFailReason,
  'notFound' | 'used' | 'expired' | 'rateLimited' | 'serverError'
> = {
  not_found: 'notFound',
  used: 'used',
  expired: 'expired',
  rate_limited: 'rateLimited',
  server_error: 'serverError',
};

// O servidor recusa o convite com um texto em inglês. Aqui ele vira a frase
// que a pessoa entende; motivo desconhecido devolve null.
type RefusalKey =
  | 'alreadyMember'
  | 'ownsTeam'
  | 'hasData'
  | 'conflictDefault'
  | 'fail.notFoundBody'
  | 'fail.usedBody'
  | 'fail.expiredBody';

function refusalKey(message: string | undefined): RefusalKey | null {
  if (!message) return null;
  if (/already a member/i.test(message)) return 'alreadyMember';
  if (/has other members/i.test(message)) return 'ownsTeam';
  if (/already contains data/i.test(message)) return 'hasData';
  if (/already in a shared account/i.test(message)) return 'conflictDefault';
  if (/invitation not found/i.test(message)) return 'fail.notFoundBody';
  if (/already been redeemed/i.test(message)) return 'fail.usedBody';
  if (/has expired/i.test(message)) return 'fail.expiredBody';
  return null;
}

export default function JoinPage() {
  const params = useParams<{ token: string }>();
  const token = params?.token;
  const t = useTranslations('JoinPage');
  // Role labels are shared with Settings → Members so the invite page
  // and the member list always agree on what a role is called.
  const tRoles = useTranslations('Settings.roles');
  const locale = useLocale();

  const [peek, setPeek] = useState<PeekResult | null>(null);
  // Local auth probe — the AuthProvider lives inside the (dashboard)
  // route group, so it doesn't reach this page. We hit Supabase
  // directly the same way `/login` and `/signup` do.
  const [authedUserId, setAuthedUserId] = useState<string | null | undefined>(
    undefined, // undefined = unknown / still loading; null = signed out
  );
  const [accepting, setAccepting] = useState(false);
  // `redeem_invitation` returns 409 when the caller's current account
  // has domain data, or they're already a member of a shared account.
  // A transient toast wasn't enough — the user has no actionable next
  // step. Surface a blocking modal that walks them through it.
  const [conflictMessage, setConflictMessage] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  // Extracted so the "Try again" button on the server_error card
  // can re-run the same logic without remounting the component.
  const loadPeekAndAuth = useCallback(async () => {
    if (!token) return;
    setPeek(null);
    setAuthedUserId(undefined);
    try {
      const [peekRes, authRes] = await Promise.all([
        fetch(`/api/invitations/${encodeURIComponent(token)}/peek`, {
          cache: 'no-store',
        }),
        createClient().auth.getUser(),
      ]);
      const peekBody = toPeekResult(
        peekRes.status,
        await peekRes.json().catch(() => null),
      );
      setPeek(peekBody);
      setAuthedUserId(authRes.data.user?.id ?? null);
    } catch (err) {
      console.error('[join] peek error:', err);
      setPeek({ ok: false, reason: 'server_error' });
      setAuthedUserId(null);
    }
  }, [token]);

  // Fetch peek + auth state on mount. The peek endpoint is
  // rate-limited per-IP (30/min) so double-mounting in React 19
  // strict mode dev is harmless. We also use the `cancelled` flag
  // to drop setState calls if the component unmounts mid-fetch.
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    (async () => {
      try {
        const [peekRes, authRes] = await Promise.all([
          fetch(`/api/invitations/${encodeURIComponent(token)}/peek`, {
            cache: 'no-store',
          }),
          createClient().auth.getUser(),
        ]);
        const peekBody = toPeekResult(
          peekRes.status,
          await peekRes.json().catch(() => null),
        );
        if (cancelled) return;
        setPeek(peekBody);
        setAuthedUserId(authRes.data.user?.id ?? null);
      } catch (err) {
        console.error('[join] peek error:', err);
        if (cancelled) return;
        setPeek({ ok: false, reason: 'server_error' });
        setAuthedUserId(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token]);

  const handleAccept = useCallback(async () => {
    if (!token) return;
    setAccepting(true);
    try {
      const res = await fetch(
        `/api/invitations/${encodeURIComponent(token)}/redeem`,
        { method: 'POST' },
      );
      if (!res.ok) {
        const payload = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        // 409 = caller already has data / is in another shared
        // account. The redeem RPC's error message is descriptive
        // enough to show directly; we open a modal so the user has
        // a clear next-action (sign out → use different email)
        // rather than a 3-second toast.
        const known = refusalKey(payload.error);
        const message = known ? t(known) : payload.error;
        if (res.status === 409) {
          setConflictMessage(message || t('conflictDefault'));
        } else {
          toast.error(message || t('acceptFailed'));
        }
        setAccepting(false);
        return;
      }
      toast.success(t('welcome'));
      // Full reload (not router.push) so AuthProvider re-fetches
      // the profile with the new account_id and account_role.
      window.location.href = '/dashboard';
    } catch (err) {
      console.error('[join] redeem error:', err);
      toast.error(t('serverUnreachable'));
      setAccepting(false);
    }
  }, [token, t]);

  const handleSignOutAndRetry = useCallback(async () => {
    setSigningOut(true);
    try {
      await signOutHere(createClient());
      // Hard reload so the new auth state propagates everywhere
      // (middleware, AuthProvider). Preserves the invite token in
      // the URL so the rebuilt page renders the signed-out CTA path.
      window.location.reload();
    } catch (err) {
      console.error('[join] sign-out error:', err);
      toast.error(t('signOutFailed'));
      setSigningOut(false);
    }
  }, [t]);

  // ----- Loading state (peek pending OR auth not yet resolved) -----
  if (peek === null || authedUserId === undefined) {
    return <AuthPanelSkeleton label={t('verifying')} />;
  }

  // ----- Peek failed -----
  if (!peek.ok) {
    const failKey = FAIL_KEY[peek.reason];
    const canRetry = RETRYABLE_PEEK_FAIL_REASONS.has(peek.reason);
    return (
      <AuthPanel
        title={t(`fail.${failKey}Title`)}
        description={t(`fail.${failKey}Body`)}
        footer={
          <Link href="/signup" className={authLinkClass}>
            {t('createNewAccount')}
          </Link>
        }
      >
        {/* For server_error the failure is transient — the network
            flapped or the peek endpoint hiccupped — so try-again is the
            primary action. The other reasons (not_found / used /
            expired) are terminal for this token: whoever already joined
            signs in. "Create account" stays as a quiet link, because a
            broker with a dead invite who creates an account ends up
            alone in an empty agency instead of in the team. */}
        {canRetry ? (
          <Button size="lg" onClick={loadPeekAndAuth} className="w-full">
            {t('tryAgain')}
          </Button>
        ) : (
          <Link
            href="/login"
            className={cn(buttonVariants({ size: 'lg' }), 'w-full')}
          >
            {t('signIn')}
          </Link>
        )}
      </AuthPanel>
    );
  }

  // ----- Peek OK -----
  const inviteTitle = t.rich('invitedTo', {
    name: peek.account_name,
    account: (chunks) => chunks,
  });
  const inviteDescription = t.rich('joinAs', {
    role: tRoles(peek.role),
    date: new Date(peek.expires_at).toLocaleDateString(locale, {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    }),
    badge: (chunks) => (
      <span className="font-medium text-foreground">{chunks}</span>
    ),
  });

  // ----- Authed: show Accept button -----
  if (authedUserId) {
    return (
      <>
        <AuthPanel title={inviteTitle} description={inviteDescription}>
          <Button
            size="lg"
            onClick={handleAccept}
            disabled={accepting}
            className="w-full"
          >
            {accepting ? t('accepting') : t('acceptInvitation')}
          </Button>
          <p className="mt-3 text-xs text-muted-foreground">
            {t('acceptNote', { name: peek.account_name })}
          </p>
        </AuthPanel>

        {/* Conflict modal — opens when the redeem endpoint returns 409
            (caller already in a shared account or has domain data).
            Blocks the flow until the user picks a recovery action so
            they aren't stuck retrying an inevitable failure. */}
        <Dialog
          open={conflictMessage !== null}
          onOpenChange={(open) => {
            if (!open) setConflictMessage(null);
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle className="pr-8 leading-snug">
                {t('conflictTitle', { name: peek.account_name })}
              </DialogTitle>
              <DialogDescription>{conflictMessage}</DialogDescription>
            </DialogHeader>
            <p className="text-sm text-muted-foreground">
              {t.rich('conflictBody', {
                name: peek.account_name,
                account: (chunks) => (
                  <span className="font-medium text-foreground">{chunks}</span>
                ),
              })}
            </p>
            <DialogFooter>
              <Button
                variant="secondary"
                onClick={() => setConflictMessage(null)}
              >
                {t('staySignedIn')}
              </Button>
              <Button onClick={handleSignOutAndRetry} disabled={signingOut}>
                {signingOut ? t('signingOut') : t('signOutSwitch')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </>
    );
  }

  // ----- Not authed: prompt to sign up or sign in -----
  return (
    <AuthPanel title={inviteTitle} description={inviteDescription}>
      <div className="flex flex-col gap-2">
        <Link
          href={`/signup?invite=${encodeURIComponent(token!)}`}
          className={cn(buttonVariants({ size: 'lg' }), 'w-full')}
        >
          {t('createAndJoin')}
        </Link>
        <Link
          href={`/login?invite=${encodeURIComponent(token!)}`}
          className={cn(
            buttonVariants({ size: 'lg', variant: 'secondary' }),
            'w-full',
          )}
        >
          {t('haveAccount')}
        </Link>
      </div>
    </AuthPanel>
  );
}
