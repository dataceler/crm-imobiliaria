'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import { toast } from 'sonner';
import { ChevronDown, Copy, ExternalLink, Eye, EyeOff, Loader2 } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { StatusChip } from '@/components/ui/status-chip';
import { Switch } from '@/components/ui/switch';
import { SettingsPanelHead } from './settings-panel-head';
import {
  Field,
  Notice,
  PANEL_TITLE,
  PanelSkeleton,
  SettingRow,
  SettingsPanel,
} from './settings-ui';
import type { WhatsAppConfig as WhatsAppConfigType } from '@/types';

const MASKED_TOKEN = '••••••••••••••••';
const CONFIG_COLUMNS =
  'id, user_id, phone_number_id, waba_id, status, connected_at, registered_at, subscribed_apps_at, last_registration_error, mirror_inbound_media';

type ConnectionStatus = 'connected' | 'disconnected' | 'unknown';
type ResetReason = 'token_corrupted' | 'meta_api_error' | null;

// Meta ids are decimal digit strings — mirrors the server-side check in
// POST /api/whatsapp/config so the obvious paste mistakes get a named
// field before a round-trip.
const META_ID_RE = /^\d+$/;

// `meta` object the config route attaches to every failed Meta call
// (issue #505): what a user quotes to Meta support.
type MetaErrorMeta = {
  code: number | null;
  subcode: number | null;
  fbtrace_id: string | null;
  step: string;
  field?: string | null;
  message?: string | null;
};
type MetaFailure = { message: string; meta: MetaErrorMeta | null };
type WabaSubscription = {
  checked: boolean;
  subscribed: boolean | null;
  app_id_match: boolean | null;
  error?: string;
};

export function WhatsAppConfig() {
  const t = useTranslations('Settings.whatsapp');
  const supabase = createClient();
  // After multi-user, whatsapp_config is one-row-per-account, not
  // one-row-per-user. We pull `accountId` straight off the auth
  // context and key every read off it — so a teammate who just
  // joined an account sees the inviter's saved config without
  // having to re-enter anything.
  const {
    user,
    accountId,
    loading: authLoading,
    profileLoading,
    canEditSettings,
  } = useAuth();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [showToken, setShowToken] = useState(false);
  const [config, setConfig] = useState<WhatsAppConfigType | null>(null);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('unknown');
  const [resetReason, setResetReason] = useState<ResetReason>(null);
  const [statusMessage, setStatusMessage] = useState<string>('');
  // Structured details of the last failed Meta call (health check or
  // save) — rendered as small muted text under the actionable message.
  const [statusMeta, setStatusMeta] = useState<MetaErrorMeta | null>(null);
  const [saveFailure, setSaveFailure] = useState<MetaFailure | null>(null);
  const [wabaSubscription, setWabaSubscription] = useState<WabaSubscription | null>(null);
  // Guards against re-hydrating the form when the load effect below
  // re-runs for reasons unrelated to actually switching accounts —
  // e.g. Supabase's onAuthStateChange fires a token refresh (new
  // `user` object, profileLoading flips true/false) when the browser
  // tab regains focus. Without this, that churn calls fetchConfig()
  // again and overwrites whatever the user typed but hadn't saved yet.
  const loadedAccountIdRef = useRef<string | null>(null);

  const [phoneNumberId, setPhoneNumberId] = useState('');
  const [wabaId, setWabaId] = useState('');
  const [accessToken, setAccessToken] = useState('');
  const [verifyToken, setVerifyToken] = useState('');
  const [pin, setPin] = useState('');
  const [tokenEdited, setTokenEdited] = useState(false);
  const [verifyEdited, setVerifyEdited] = useState(false);
  const [hasVerifyToken, setHasVerifyToken] = useState(false);

  // Inbound-media mirror (issue #466). Unlike everything else on this
  // page it is NOT part of handleSave: that path insists on re-entering
  // the access token so it can re-verify with Meta, which is a silly
  // toll to pay for flipping a boolean. The switch writes straight to
  // the row instead — RLS (migration 017) restricts whatsapp_config
  // UPDATE to admins, hence the canEditSettings gate below; without it
  // a viewer's toggle would match zero rows and appear to work.
  const [mirrorMedia, setMirrorMedia] = useState(true);
  const [savingMirror, setSavingMirror] = useState(false);

  // True once /register has succeeded on Meta's side (timestamp set
  // in the row). When false, the saved config is metadata-only and
  // Meta will silently drop every inbound event — that's the
  // multi-number bug that prompted this work.
  const isRegistered = Boolean(config?.registered_at);
  const lastRegistrationError = config?.last_registration_error ?? null;

  const [verifyingRegistration, setVerifyingRegistration] = useState(false);
  type RegistrationProbe = {
    live: boolean;
    checks: Record<string, boolean | null>;
    errors?: string[];
    last_registration_error?: string | null;
    registered_at?: string | null;
    subscribed_apps_at?: string | null;
  };
  const [registrationProbe, setRegistrationProbe] =
    useState<RegistrationProbe | null>(null);

  const webhookUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/api/whatsapp/webhook`
      : '';

  const fetchConfig = useCallback(async (acctId: string) => {
    setLoading(true);
    try {
      // Load form values from Supabase (shows what's in DB).
      // Switched from `user_id` (which would only match the row's
      // original author) to `account_id` so every member of the
      // account sees the same saved configuration. UNIQUE(account_id)
      // on the table guarantees the .maybeSingle() return type
      // remains accurate.
      const { data, error } = await supabase
        .from('whatsapp_config')
        .select(CONFIG_COLUMNS)
        .eq('account_id', acctId)
        .maybeSingle();

      if (error) {
        console.error('Failed to load config row:', error);
      }

      if (data) {
        setConfig(data);
        setPhoneNumberId(data.phone_number_id || '');
        setWabaId(data.waba_id || '');
        setAccessToken(MASKED_TOKEN);
        setVerifyEdited(false);
        setPin('');
        setTokenEdited(false);
        // Undefined on a row read before migration 039 — treat that as
        // on, matching the webhook's own default.
        setMirrorMedia(data.mirror_inbound_media !== false);
      } else {
        setConfig(null);
        setPhoneNumberId('');
        setWabaId('');
        setAccessToken('');
        setVerifyToken('');
        setHasVerifyToken(false);
        setPin('');
        setTokenEdited(false);
        setVerifyEdited(false);
        setMirrorMedia(true);
      }
      // Clear any stale probe result when reloading the row.
      setRegistrationProbe(null);

      // Then verify health via the API (decrypts token + pings Meta)
      if (data) {
        try {
          const res = await fetch('/api/whatsapp/config', { method: 'GET' });
          const payload = await res.json();
          const verifySaved = payload.has_verify_token === true;
          setHasVerifyToken(verifySaved);
          setVerifyToken(verifySaved ? MASKED_TOKEN : '');

          if (payload.connected) {
            setConnectionStatus('connected');
            setResetReason(null);
            setStatusMessage('');
            setStatusMeta(null);
            setWabaSubscription(payload.waba_subscription ?? null);
          } else {
            setConnectionStatus('disconnected');
            setResetReason(payload.needs_reset ? 'token_corrupted' : payload.reason === 'meta_api_error' ? 'meta_api_error' : null);
            setStatusMessage(payload.message || '');
            setStatusMeta(payload.meta ?? null);
            setWabaSubscription(null);
          }
        } catch (err) {
          console.error('Health check failed:', err);
          setConnectionStatus('disconnected');
        }
      } else {
        setConnectionStatus('disconnected');
        setResetReason(null);
        setStatusMessage('');
        setStatusMeta(null);
        setWabaSubscription(null);
      }
    } catch (err) {
      console.error('fetchConfig error:', err);
      toast.error(t('loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [supabase, t]);

  useEffect(() => {
    // Need both the auth session (`!authLoading`) AND the profile
    // (`!profileLoading`, which carries `accountId`). Without the
    // second guard, the effect would fire with `accountId === null`
    // for the first render window and bail without ever retrying
    // once the profile arrives.
    if (authLoading || profileLoading) return;
    if (!user || !accountId) {
      loadedAccountIdRef.current = null;
      setLoading(false);
      return;
    }
    if (loadedAccountIdRef.current === accountId) return;
    loadedAccountIdRef.current = accountId;
    fetchConfig(accountId);
  }, [authLoading, profileLoading, user?.id, accountId, fetchConfig]);

  async function handleToggleMirrorMedia(next: boolean) {
    if (!config || !accountId || savingMirror) return;
    // Optimistic — the switch should feel instant; a failure rolls it
    // back rather than leaving the UI ahead of the row.
    const previous = mirrorMedia;
    setMirrorMedia(next);
    setSavingMirror(true);
    try {
      const { error } = await supabase
        .from('whatsapp_config')
        .update({ mirror_inbound_media: next })
        .eq('account_id', accountId);
      if (error) throw new Error(error.message);
      setConfig({ ...config, mirror_inbound_media: next });
    } catch (error) {
      console.error('Failed to update media retention setting:', error);
      setMirrorMedia(previous);
      toast.error(t('mirrorInboundSaveFailed'));
    } finally {
      setSavingMirror(false);
    }
  }

  async function handleSave() {
    if (!phoneNumberId.trim()) {
      toast.error(t('phoneNumberIdRequired'));
      return;
    }
    if (!META_ID_RE.test(phoneNumberId.trim())) {
      toast.error(t('phoneNumberIdNotNumeric'));
      return;
    }
    if (wabaId.trim() && !META_ID_RE.test(wabaId.trim())) {
      toast.error(t('wabaIdNotNumeric'));
      return;
    }
    if (!config && (!accessToken.trim() || !tokenEdited)) {
      toast.error(t('accessTokenRequired'));
      return;
    }

    try {
      setSaving(true);

      // Always POST through the API — it verifies with Meta and encrypts
      // the access_token server-side with ENCRYPTION_KEY. Skipping this
      // and writing direct to Supabase stores the token in plaintext,
      // which then fails decryption on every subsequent health check.
      const payload: Record<string, unknown> = {
        phone_number_id: phoneNumberId.trim(),
        waba_id: wabaId.trim() || null,
        // Only sent when the user actually typed one. Left out otherwise
        // (undefined is dropped from the JSON body) so the server keeps the
        // stored token instead of nulling it — see resolveVerifyTokenForSave.
        ...(verifyEdited &&
        verifyToken.trim() &&
        verifyToken.trim() !== MASKED_TOKEN
          ? { verify_token: verifyToken.trim() }
          : {}),
        // Optional — only sent when the user filled it in. The server
        // requires it on first save or when changing numbers; for a
        // simple token rotation, leaving it blank skips re-register.
        pin: pin.trim() || null,
      };

      if (tokenEdited && accessToken !== MASKED_TOKEN && accessToken.trim()) {
        payload.access_token = accessToken.trim();
      } else if (config) {
        // Existing config — reuse stored encrypted token by decrypting on the
        // server. But our POST handler requires an access_token to verify
        // with Meta. If the user didn't change the token, we need to signal
        // that. Simplest: require token re-entry if they're updating.
        toast.error(t('reenterAccessToken'));
        setSaving(false);
        return;
      }

      const res = await fetch('/api/whatsapp/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await res.json();

      if (!res.ok) {
        // The route names the failing step and which field to check
        // (issue #505). Keep the details on screen — a toast is too
        // short-lived to copy a trace id out of.
        setSaveFailure({
          message: data.error || t('saveFailed'),
          meta: data.meta ?? null,
        });
        toast.error(data.error || t('saveFailed'), { duration: 10000 });
        setSaving(false);
        return;
      }
      setSaveFailure(null);

      // The route now returns a structured outcome:
      //   * registered=true   → number is live, events will flow
      //   * registered=false  → credentials saved but /register
      //                         failed; UI shows the specific error
      //                         and a retry path. registration_error
      //                         is human-readable from Meta.
      if (data.registered === false && data.registration_error) {
        setSaveFailure({
          message: t('savedButRegistrationFailed', { error: data.registration_error }),
          meta: data.meta ?? null,
        });
        toast.error(
          t('savedButRegistrationFailed', { error: data.registration_error }),
          { duration: 12000 },
        );
      } else if (data.registration_skipped) {
        // Credentials saved + verified, but /register was skipped
        // because no PIN was supplied (e.g. a Meta test number).
        // Don't claim the number is "Live" — point at the
        // Registration status banner instead.
        toast.success(
          t('savedRegistrationSkipped'),
          { duration: 10000 },
        );
        setPin('');
      } else {
        toast.success(
          data.phone_info?.verified_name
            ? t('liveWithName', { name: data.phone_info.verified_name })
            : t('connectedGeneric'),
        );
        // Clear the PIN so subsequent saves don't accidentally
        // re-register (which would void the active subscription if
        // the PIN became stale).
        setPin('');
      }

      if (accountId) await fetchConfig(accountId);
    } catch (err) {
      console.error('Save error:', err);
      toast.error(t('saveFailed'));
    } finally {
      setSaving(false);
    }
  }

  async function handleTestConnection() {
    try {
      setTesting(true);
      const res = await fetch('/api/whatsapp/config', { method: 'GET' });
      const payload = await res.json();

      if (payload.connected) {
        setConnectionStatus('connected');
        setResetReason(null);
        setStatusMessage('');
        setStatusMeta(null);
        setWabaSubscription(payload.waba_subscription ?? null);
        toast.success(
          payload.phone_info?.verified_name
            ? t('connectedTo', { name: payload.phone_info.verified_name })
            : t('apiConnectionOk')
        );
      } else {
        setConnectionStatus('disconnected');
        setResetReason(payload.needs_reset ? 'token_corrupted' : payload.reason === 'meta_api_error' ? 'meta_api_error' : null);
        setStatusMessage(payload.message || '');
        setStatusMeta(payload.meta ?? null);
        setWabaSubscription(null);
        toast.error(payload.message || t('apiConnectionFailed'), { duration: 10000 });
      }
    } catch (err) {
      console.error('Test connection error:', err);
      setConnectionStatus('disconnected');
      toast.error(t('connectionTestFailed'));
    } finally {
      setTesting(false);
    }
  }

  async function handleVerifyRegistration() {
    setVerifyingRegistration(true);
    setRegistrationProbe(null);
    try {
      const res = await fetch('/api/whatsapp/config/verify-registration', {
        method: 'GET',
      });
      const data = (await res.json()) as RegistrationProbe;
      setRegistrationProbe(data);
      if (data.live) {
        toast.success(t('fullyWired'));
      } else {
        toast.error(
          t('notFullyRegistered'),
          { duration: 8000 },
        );
      }
      if (accountId) await fetchConfig(accountId);
    } catch (err) {
      console.error('verify-registration failed:', err);
      toast.error(t('verifyEndpointUnreachable'));
    } finally {
      setVerifyingRegistration(false);
    }
  }

  async function handleReset() {
    if (!confirm(t('resetConfirm'))) {
      return;
    }

    try {
      setResetting(true);
      const res = await fetch('/api/whatsapp/config', { method: 'DELETE' });
      const data = await res.json();

      if (!res.ok) {
        toast.error(data.error || t('resetFailed'));
        return;
      }

      toast.success(t('resetDone'));
      setConfig(null);
      setPhoneNumberId('');
      setWabaId('');
      setAccessToken('');
      setVerifyToken('');
      setHasVerifyToken(false);
      setTokenEdited(false);
      setVerifyEdited(false);
      setConnectionStatus('disconnected');
      setResetReason(null);
      setStatusMessage('');
      setStatusMeta(null);
      setSaveFailure(null);
      setWabaSubscription(null);
    } catch (err) {
      console.error('Reset error:', err);
      toast.error(t('resetFailed'));
    } finally {
      setResetting(false);
    }
  }

  function handleCopyWebhookUrl() {
    navigator.clipboard.writeText(webhookUrl);
    toast.success(t('webhookCopied'));
  }

  if (loading) {
    return (
      <section className="max-w-3xl">
        <SettingsPanelHead title={t('title')} description={t('description')} />
        <div className="space-y-6">
          <PanelSkeleton rows={2} />
          <PanelSkeleton rows={4} />
        </div>
      </section>
    );
  }

  const showResetBanner = resetReason === 'token_corrupted';
  const connected = connectionStatus === 'connected';

  // Etapa, código e identificador da falha, em texto pequeno: é o que o
  // suporte da Meta pede (issue #505). O nome da etapa vem cru da rota.
  const renderMetaDetails = (meta: MetaErrorMeta) => (
    <div className="mt-2 space-y-0.5 text-xs break-words text-muted-foreground">
      <p>
        {t('metaErrorStep')}: <code>{meta.step}</code>
        {meta.code !== null && meta.code !== undefined && (
          <>
            {' · '}
            {t('metaErrorCode')}:{' '}
            <code>
              {meta.code}
              {meta.subcode !== null && meta.subcode !== undefined ? `/${meta.subcode}` : ''}
            </code>
          </>
        )}
        {meta.fbtrace_id && (
          <>
            {' · '}
            {t('metaErrorTrace')}: <code className="break-all">{meta.fbtrace_id}</code>
          </>
        )}
      </p>
      {meta.message && (
        <p>
          {t('metaErrorMessage')}: {meta.message}
        </p>
      )}
      <p>{t('metaErrorDetailsHint')}</p>
    </div>
  );

  const checkLabel = (key: string) =>
    t.has(`checks.${key}`) ? t(`checks.${key}`) : key;

  // Aberto para quem ainda vai conectar; recolhido para quem já conectou.
  const steps = (
    <details className="group glass rounded-3xl" open={!config}>
      <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 rounded-3xl px-5 py-4 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0">
          <span className={`block ${PANEL_TITLE}`}>{t('setupInstructions')}</span>
          <span className="mt-1 block text-sm text-muted-foreground">
            {t('setupInstructionsDesc')}
          </span>
        </span>
        <ChevronDown
          aria-hidden
          strokeWidth={1.8}
          className="size-[18px] shrink-0 text-muted-foreground group-open:rotate-180"
        />
      </summary>
      <div className="px-5 pb-5">
        <ol className="list-decimal space-y-4 pl-5 text-sm marker:font-medium marker:text-muted-foreground">
          <li className="pl-1">
            <p className="font-medium text-foreground">{t('step1')}</p>
            <ul className="mt-1 space-y-1 text-muted-foreground">
              <li>{t('step1_1')}</li>
              <li>{t('step1_2')}</li>
              <li>{t('step1_3')}</li>
              <li>{t('step1_4')}</li>
            </ul>
          </li>
          <li className="pl-1">
            <p className="font-medium text-foreground">{t('step2')}</p>
            <ul className="mt-1 space-y-1 text-muted-foreground">
              <li>{t('step2_1')}</li>
              <li>{t('step2_2')}</li>
              <li>{t('step2_3')}</li>
            </ul>
          </li>
          <li className="pl-1">
            <p className="font-medium text-foreground">{t('step3')}</p>
            <ul className="mt-1 space-y-1 text-muted-foreground">
              <li>{t('step3_1')}</li>
              <li dangerouslySetInnerHTML={{ __html: t.raw('step3_2') }} />
              <li dangerouslySetInnerHTML={{ __html: t.raw('step3_3') }} />
              <li dangerouslySetInnerHTML={{ __html: t.raw('step3_4') }} />
            </ul>
          </li>
          <li className="pl-1">
            <p className="font-medium text-foreground">{t('step4')}</p>
            <ul className="mt-1 space-y-1 text-muted-foreground">
              <li>{t('step4_1')}</li>
              <li>{t('step4_2')}</li>
              <li dangerouslySetInnerHTML={{ __html: t.raw('step4_3') }} />
              <li dangerouslySetInnerHTML={{ __html: t.raw('step4_4') }} />
              <li>{t('step4_5')}</li>
            </ul>
          </li>
        </ol>
        <a
          href="https://developers.facebook.com/docs/whatsapp/cloud-api/get-started"
          target="_blank"
          rel="noopener noreferrer"
          className="mt-3 inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-foreground underline underline-offset-3"
        >
          {t('metaDocs')}
          <ExternalLink aria-hidden className="size-4" strokeWidth={1.8} />
        </a>
      </div>
    </details>
  );

  return (
    <section className="max-w-3xl">
      <SettingsPanelHead title={t('title')} description={t('description')} />

      <div className="space-y-6">
        {/* A chave guardada não abre mais: só apagando e informando de novo. */}
        {showResetBanner && (
          <SettingsPanel
            title={t('tokenCorrupted')}
            description={statusMessage}
            aside={<StatusChip tone="error">{t('actionNeeded')}</StatusChip>}
          >
            <Button variant="destructive" onClick={handleReset} disabled={resetting}>
              {resetting ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  {t('resetting')}
                </>
              ) : (
                t('resetConfig')
              )}
            </Button>
          </SettingsPanel>
        )}

        {/* Situação. Credencial válida não basta: sem o registro do número a
            Meta não entrega mensagem. Por isso são duas linhas separadas. */}
        <SettingsPanel title={t('statusTitle')}>
          <div className="divide-y divide-hairline">
            <div className="pb-4 last:pb-0">
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                <p className="text-sm font-medium text-foreground">{t('statusAccess')}</p>
                <StatusChip tone={connected ? 'ok' : config ? 'error' : 'neutral'}>
                  {connected ? t('credentialsValid') : t('notConnected')}
                </StatusChip>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {connected
                  ? t('connectedDesc')
                  : (!showResetBanner && statusMessage) || t('notConnectedDesc')}
              </p>
              {connected &&
                wabaSubscription?.checked &&
                (wabaSubscription.subscribed === false ? (
                  <Notice tone="warn" className="mt-3">
                    {t('wabaNotSubscribed')}
                  </Notice>
                ) : (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {wabaSubscription.subscribed === true
                      ? t('wabaSubscribed')
                      : wabaSubscription.error}
                  </p>
                ))}
              {!connected && statusMeta && renderMetaDetails(statusMeta)}
            </div>

            {config && (
              <div className="py-4">
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                  <p className="text-sm font-medium text-foreground">
                    {t('statusReceiving')}
                  </p>
                  <StatusChip tone={isRegistered ? 'ok' : 'warn'}>
                    {isRegistered ? t('registered') : t('notRegistered')}
                  </StatusChip>
                </div>
                <p className="mt-1 text-xs break-words text-muted-foreground">
                  {isRegistered ? (
                    t('subscribedSince', {
                      date: config.registered_at
                        ? new Date(config.registered_at).toLocaleString()
                        : t('unknownDate'),
                    })
                  ) : lastRegistrationError ? (
                    <>
                      {t('lastAttemptFailed')}
                      <span className="text-foreground">
                        &quot;{lastRegistrationError}&quot;
                      </span>
                      . {t('retryHint')}
                    </>
                  ) : (
                    t('noRegistrationHint')
                  )}
                </p>

                {registrationProbe && (
                  <div className="mt-3 rounded-2xl bg-card-2 px-4 py-3 text-xs">
                    <p className="flex flex-wrap items-center gap-x-1.5 font-medium text-foreground">
                      {t('diagnosticLastRun')}
                      <StatusChip tone={registrationProbe.live ? 'ok' : 'warn'}>
                        {registrationProbe.live ? t('live') : t('notLive')}
                      </StatusChip>
                    </p>
                    <ul className="mt-2 space-y-1">
                      {Object.entries(registrationProbe.checks).map(([k, v]) => (
                        <li
                          key={k}
                          className="flex items-center justify-between gap-3 text-muted-foreground"
                        >
                          <span className="min-w-0">{checkLabel(k)}</span>
                          <StatusChip
                            tone={v === true ? 'ok' : v === false ? 'error' : 'neutral'}
                          >
                            {v === true
                              ? t('checkOk')
                              : v === false
                                ? t('checkFailed')
                                : t('checkSkipped')}
                          </StatusChip>
                        </li>
                      ))}
                    </ul>
                    {(registrationProbe.errors ?? []).length > 0 && (
                      <ul className="mt-2 space-y-1 break-words text-foreground">
                        {registrationProbe.errors?.map((e, i) => (
                          <li key={i}>{e}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            )}

            {config && (
              <div className="flex flex-wrap gap-2 pt-4">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={handleTestConnection}
                  disabled={testing}
                >
                  {testing ? (
                    <>
                      <Loader2 className="size-4 animate-spin" />
                      {t('testing')}
                    </>
                  ) : (
                    t('testConnection')
                  )}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={handleVerifyRegistration}
                  disabled={verifyingRegistration}
                >
                  {verifyingRegistration && <Loader2 className="size-4 animate-spin" />}
                  {t('verifyWithMeta')}
                </Button>
              </div>
            )}
          </div>
        </SettingsPanel>

        {!config && steps}

        {/* Dados da Meta */}
        <SettingsPanel
          title={t('apiCredentialsTitle')}
          description={t('apiCredentialsDesc')}
        >
          <div className="grid gap-4">
            <Field label={t('phoneNumberId')} htmlFor="wa-phone-number-id">
              <Input
                id="wa-phone-number-id"
                inputMode="numeric"
                placeholder={t('phoneNumberIdPlaceholder')}
                value={phoneNumberId}
                onChange={(e) => setPhoneNumberId(e.target.value)}
              />
            </Field>

            <Field label={t('wabaId')} htmlFor="wa-waba-id">
              <Input
                id="wa-waba-id"
                inputMode="numeric"
                placeholder={t('wabaIdPlaceholder')}
                value={wabaId}
                onChange={(e) => setWabaId(e.target.value)}
              />
            </Field>

            <Field
              label={t('accessToken')}
              htmlFor="wa-access-token"
              hint={config && !tokenEdited ? t('tokenHidden') : undefined}
            >
              <div className="relative">
                <Input
                  id="wa-access-token"
                  type={showToken ? 'text' : 'password'}
                  placeholder={t('accessTokenPlaceholder')}
                  value={accessToken}
                  onChange={(e) => {
                    setAccessToken(e.target.value);
                    setTokenEdited(true);
                  }}
                  onFocus={() => {
                    if (accessToken === MASKED_TOKEN) {
                      setAccessToken('');
                      setTokenEdited(true);
                    }
                  }}
                  className="pr-11"
                />
                <button
                  type="button"
                  onClick={() => setShowToken(!showToken)}
                  aria-label={showToken ? t('hideToken') : t('showToken')}
                  className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-[10px] text-muted-foreground transition-colors duration-200 hover:text-foreground"
                >
                  {showToken ? (
                    <EyeOff className="size-[18px]" strokeWidth={1.8} />
                  ) : (
                    <Eye className="size-[18px]" strokeWidth={1.8} />
                  )}
                </button>
              </div>
            </Field>

            <Field
              label={t('webhookVerifyToken')}
              htmlFor="wa-verify-token"
              hint={
                hasVerifyToken && !verifyEdited
                  ? t('webhookVerifyTokenSaved')
                  : t('webhookVerifyTokenHint')
              }
            >
              <Input
                id="wa-verify-token"
                placeholder={t('webhookVerifyTokenPlaceholder')}
                value={verifyToken}
                onChange={(e) => {
                  setVerifyToken(e.target.value);
                  setVerifyEdited(true);
                }}
                onFocus={() => {
                  if (verifyToken === MASKED_TOKEN) {
                    setVerifyToken('');
                    setVerifyEdited(true);
                  }
                }}
              />
            </Field>

            <Field
              label={`${t('twoStepPin')} ${t('optional')}`}
              htmlFor="wa-pin"
              hint={t('pinHint')}
            >
              <Input
                id="wa-pin"
                type="text"
                inputMode="numeric"
                maxLength={6}
                placeholder={t('pinPlaceholder')}
                value={pin}
                onChange={(e) =>
                  setPin(e.target.value.replace(/\D/g, '').slice(0, 6))
                }
                className="tabular-nums"
              />
            </Field>

            {/* A última tentativa falhou: por quê, em qual campo e o que
                levar ao suporte da Meta. Fica na tela porque o aviso some. */}
            {saveFailure && (
              <Notice tone="error" title={t('lastSaveFailed')}>
                <p className="mt-0.5 break-words">{saveFailure.message}</p>
                {saveFailure.meta && renderMetaDetails(saveFailure.meta)}
              </Notice>
            )}

            <div className="flex sm:justify-end">
              <Button onClick={handleSave} disabled={saving} className="max-sm:w-full">
                {saving ? (
                  <>
                    <Loader2 className="size-4 animate-spin" />
                    {t('saving')}
                  </>
                ) : (
                  t('saveConfig')
                )}
              </Button>
            </div>
          </div>
        </SettingsPanel>

        {/* Endereço que a Meta chama a cada mensagem */}
        <SettingsPanel title={t('webhookTitle')} description={t('webhookDesc')}>
          <Field label={t('webhookUrl')} htmlFor="wa-webhook-url">
            <div className="flex gap-2">
              <Input
                id="wa-webhook-url"
                readOnly
                value={webhookUrl}
                onFocus={(e) => e.currentTarget.select()}
                className="min-w-0 flex-1"
              />
              <Button
                variant="secondary"
                onClick={handleCopyWebhookUrl}
                className="shrink-0"
              >
                <Copy className="size-4" strokeWidth={1.8} />
                {t('copyAddress')}
              </Button>
            </div>
          </Field>
        </SettingsPanel>

        {/* Só faz sentido com um número conectado: manda no que o sistema
            faz com foto, áudio e documento que chega. */}
        {config && (
          <SettingsPanel title={t('mediaTitle')} description={t('mediaDesc')}>
            <SettingRow
              className="py-0"
              title={t('mirrorInbound')}
              description={t('mirrorInboundDesc')}
              control={
                <Switch
                  checked={mirrorMedia}
                  onCheckedChange={handleToggleMirrorMedia}
                  disabled={savingMirror || !canEditSettings}
                  aria-label={t('mirrorInbound')}
                />
              }
            >
              {!mirrorMedia && (
                <p className="mt-1 text-xs text-status-warning">
                  {t('mirrorInboundOffWarning')}
                </p>
              )}
            </SettingRow>
          </SettingsPanel>
        )}

        {config && steps}

        {config && !showResetBanner && (
          <SettingsPanel title={t('resetTitle')} description={t('resetDesc')}>
            <Button variant="destructive" onClick={handleReset} disabled={resetting}>
              {resetting ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  {t('resetting')}
                </>
              ) : (
                t('resetConfig')
              )}
            </Button>
          </SettingsPanel>
        )}
      </div>
    </section>
  );
}
