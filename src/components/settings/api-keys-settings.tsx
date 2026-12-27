'use client';

// ============================================================
// ApiKeysSettings — Settings → API keys
//
// Manage the credentials that authenticate the public REST API
// (`/api/v1/*`). Any member sees the roster (read-only); admin+ can
// mint and revoke (gated by <RequireRole min="admin"> here and the
// admin-only API routes + RLS on the server).
//
// One-time reveal: a freshly-minted key's plaintext is shown ONCE in
// the creation dialog. After it closes, only the prefix remains —
// the server stores just the hash. The UI states this explicitly so
// the absence of a "copy again" button reads as intentional, not a
// bug (same lesson as the invite-link flow).
// ============================================================

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Copy, Loader2, Plus } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { StatusChip } from '@/components/ui/status-chip';
import { EmptyState } from '@/components/shared/empty-state';
import { RequireRole } from '@/components/auth/require-role';
import { useAuth } from '@/hooks/use-auth';
import {
  API_SCOPES,
  SCOPE_DESCRIPTIONS,
  type ApiScope,
} from '@/lib/api-keys/scopes';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import { SettingsPanelHead } from './settings-panel-head';
import {
  Field,
  FIELD_HINT,
  FIELD_LABEL,
  LIST_ROW,
  PanelSkeleton,
  SettingsPanel,
} from './settings-ui';

interface ApiKey {
  id: string;
  name: string;
  key_prefix: string;
  scopes: string[];
  last_used_at: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

function fmtDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

/** Permissão `recurso:ação` → chave de texto (`recurso_ação`). */
const scopeKey = (scope: string) => `scopes.${scope.replace(':', '_')}`;

function keyStatus(k: ApiKey): 'active' | 'revoked' | 'expired' {
  if (k.revoked_at) return 'revoked';
  if (k.expires_at && new Date(k.expires_at).getTime() <= Date.now())
    return 'expired';
  return 'active';
}

export function ApiKeysSettings() {
  const { canEditSettings } = useAuth();
  const t = useTranslations('Settings.apiKeys');

  const [keys, setKeys] = useState<ApiKey[]>([]);
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [revoking, setRevoking] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/account/api-keys', { cache: 'no-store' });
      if (!res.ok) {
        const payload = await res.json().catch(() => ({}));
        toast.error(payload.error || t('loadFailed'));
        return;
      }
      const data = (await res.json()) as { keys: ApiKey[] };
      setKeys(data.keys);
    } catch (err) {
      console.error('[ApiKeysSettings] load error:', err);
      toast.error(t('networkError'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleRevoke(key: ApiKey) {
    setRevoking(key.id);
    try {
      const res = await fetch(`/api/account/api-keys/${key.id}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const payload = await res.json().catch(() => ({}));
        toast.error(payload.error || t('revokeFailed'));
        return;
      }
      toast.success(t('revokeSuccess', { name: key.name }));
      // Reflect the revoke locally without a refetch.
      setKeys((prev) =>
        prev.map((k) =>
          k.id === key.id ? { ...k, revoked_at: new Date().toISOString() } : k
        )
      );
    } catch (err) {
      console.error('[ApiKeysSettings] revoke error:', err);
      toast.error(t('networkError'));
    } finally {
      setRevoking(null);
    }
  }

  const scopeLabel = (scope: string) =>
    t.has(scopeKey(scope)) ? t(scopeKey(scope)) : scope;

  const head = (
    <SettingsPanelHead
      title={t('title')}
      description={t.rich('description', {
        apiCode: (chunks: React.ReactNode) => <code className="text-xs">{chunks}</code>,
        headerCode: (chunks: React.ReactNode) => <code className="text-xs">{chunks}</code>,
      })}
      action={
        <RequireRole min="admin">
          <Button onClick={() => setCreateOpen(true)}>
            <Plus className="size-4" strokeWidth={1.8} />
            {t('newApiKey')}
          </Button>
        </RequireRole>
      }
    />
  );

  if (loading) {
    return (
      <section className="max-w-3xl">
        {head}
        <PanelSkeleton rows={2} />
      </section>
    );
  }

  return (
    <section className="max-w-3xl">
      {head}

      <SettingsPanel flush>
        {keys.length === 0 ? (
          <EmptyState
            title={t('noApiKeys')}
            description={canEditSettings ? t('emptyHint') : t('askAdminHint')}
            action={
              <RequireRole min="admin">
                <Button variant="secondary" onClick={() => setCreateOpen(true)}>
                  {t('newApiKey')}
                </Button>
              </RequireRole>
            }
          />
        ) : (
          <ul className="divide-y divide-hairline">
            {keys.map((k) => {
              const status = keyStatus(k);
              return (
                <li key={k.id} className={cn(LIST_ROW, 'flex-wrap gap-y-3')}>
                  <div className="min-w-0 flex-1 basis-56">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span
                        className={cn(
                          'min-w-0 truncate text-sm font-medium',
                          status === 'active'
                            ? 'text-foreground'
                            : 'text-muted-foreground',
                        )}
                      >
                        {k.name}
                      </span>
                      {status === 'revoked' && (
                        <StatusChip>{t('revoked')}</StatusChip>
                      )}
                      {status === 'expired' && (
                        <StatusChip tone="error">{t('expired')}</StatusChip>
                      )}
                      <code className="text-xs text-muted-foreground">
                        {k.key_prefix}…
                      </code>
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {k.scopes.length === 0
                        ? t('noScopes')
                        : k.scopes.map(scopeLabel).join(' · ')}
                    </p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {t('created', { date: fmtDate(k.created_at) })}
                      {' · '}
                      {k.last_used_at
                        ? t('lastUsed', { date: fmtDate(k.last_used_at) })
                        : t('neverUsed')}
                      {k.expires_at && status !== 'expired'
                        ? ` · ${t('expires', { date: fmtDate(k.expires_at) })}`
                        : ''}
                    </p>
                  </div>

                  {status === 'active' && (
                    <RequireRole min="admin">
                      <Button
                        variant="destructive"
                        size="sm"
                        onClick={() => handleRevoke(k)}
                        disabled={revoking === k.id}
                        className="shrink-0"
                      >
                        {revoking === k.id && <Loader2 className="size-4 animate-spin" />}
                        {t('revoke')}
                      </Button>
                    </RequireRole>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </SettingsPanel>

      <CreateKeyDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreated={load}
      />
    </section>
  );
}

// ------------------------------------------------------------
// Create dialog — form → one-time plaintext reveal.
// ------------------------------------------------------------

function CreateKeyDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: () => void;
}) {
  const t = useTranslations('Settings.apiKeys');
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<ApiScope[]>([]);
  const [submitting, setSubmitting] = useState(false);
  // Once set, we switch from the form to the reveal view.
  const [createdKey, setCreatedKey] = useState<string | null>(null);

  function reset() {
    setName('');
    setScopes([]);
    setSubmitting(false);
    setCreatedKey(null);
  }

  function toggleScope(scope: ApiScope, checked: boolean) {
    setScopes((prev) =>
      checked ? [...prev, scope] : prev.filter((s) => s !== scope)
    );
  }

  async function handleCreate() {
    const trimmed = name.trim();
    if (!trimmed) {
      toast.error(t('nameRequired'));
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch('/api/account/api-keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: trimmed, scopes }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(payload.error || t('createError'));
        return;
      }
      setCreatedKey(payload.plaintext as string);
      onCreated();
    } catch (err) {
      console.error('[CreateKeyDialog] create error:', err);
      toast.error(t('networkError'));
    } finally {
      setSubmitting(false);
    }
  }

  async function copyKey() {
    if (!createdKey) return;
    try {
      await navigator.clipboard.writeText(createdKey);
      toast.success(t('copySuccess'));
    } catch {
      toast.error(t('copyFailed'));
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        {createdKey ? (
          <>
            <DialogHeader>
              <DialogTitle>{t('copyTitle')}</DialogTitle>
              <DialogDescription>{t('copyDesc')}</DialogDescription>
            </DialogHeader>

            <Field label={t('apiKeyLabel')} htmlFor="api-key-plaintext">
              <div className="flex gap-2">
                <Input
                  id="api-key-plaintext"
                  readOnly
                  value={createdKey}
                  className="min-w-0 flex-1"
                  onFocus={(e) => e.currentTarget.select()}
                />
                <Button type="button" onClick={copyKey} className="shrink-0">
                  <Copy className="size-4" strokeWidth={1.8} />
                  {t('copy')}
                </Button>
              </div>
            </Field>

            <DialogFooter>
              <Button
                variant="secondary"
                onClick={() => {
                  reset();
                  onOpenChange(false);
                }}
              >
                {t('done')}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{t('newKeyTitle')}</DialogTitle>
              <DialogDescription>{t('newKeyDesc')}</DialogDescription>
            </DialogHeader>

            <div className="grid gap-4">
              <Field label={t('nameLabel')} htmlFor="api-key-name">
                <Input
                  id="api-key-name"
                  value={name}
                  maxLength={80}
                  placeholder={t('namePlaceholder')}
                  onChange={(e) => setName(e.target.value)}
                />
              </Field>

              <div className="grid gap-1.5" role="group" aria-labelledby="api-key-scopes">
                <p id="api-key-scopes" className={FIELD_LABEL}>
                  {t('scopesLabel')}
                </p>
                <div className="divide-y divide-hairline rounded-2xl bg-card-2 px-4">
                  {API_SCOPES.map((scope) => (
                    <label
                      key={scope}
                      className="flex min-h-12 cursor-pointer items-center gap-3 py-2"
                    >
                      <Checkbox
                        checked={scopes.includes(scope)}
                        onCheckedChange={(checked) =>
                          toggleScope(scope, checked === true)
                        }
                      />
                      <span className="min-w-0">
                        <span className="block text-sm text-foreground">
                          {t.has(scopeKey(scope))
                            ? t(scopeKey(scope))
                            : SCOPE_DESCRIPTIONS[scope]}
                        </span>
                        <code className="block text-xs text-muted-foreground">{scope}</code>
                      </span>
                    </label>
                  ))}
                </div>
                <p className={FIELD_HINT}>
                  {t.rich('scopesHint', {
                    code: (chunks: React.ReactNode) => <code>{chunks}</code>,
                  })}
                </p>
              </div>
            </div>

            <DialogFooter>
              <Button
                variant="secondary"
                onClick={() => {
                  reset();
                  onOpenChange(false);
                }}
              >
                {t('cancel')}
              </Button>
              <Button onClick={handleCreate} disabled={submitting}>
                {submitting ? (
                  <>
                    <Loader2 className="size-4 animate-spin" />
                    {t('creating')}
                  </>
                ) : (
                  t('createKey')
                )}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
