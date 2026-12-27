'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';

import { createClient } from '@/lib/supabase/client';
import { MIN_PASSWORD_LENGTH } from '@/lib/auth/password';
import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useTranslations } from 'next-intl';
import { Field, SettingsPanel } from './settings-ui';

const MIN_PASSWORD = MIN_PASSWORD_LENGTH;

export function PasswordForm() {
  const t = useTranslations('Settings.profile');
  const { profile } = useAuth();
  const supabase = createClient();

  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile?.email) {
      toast.error(t('cannotChangeNoEmail'));
      return;
    }
    if (next.length < MIN_PASSWORD) {
      setConfirmError(t('passwordTooShort', { min: MIN_PASSWORD }));
      return;
    }
    if (next !== confirm) {
      setConfirmError(t('passwordMismatch'));
      return;
    }
    setConfirmError(null);
    setSaving(true);

    try {
      // Supabase doesn't expose a "verify password without issuing a
      // session" API, so we re-authenticate with the provided current
      // password. If it matches, the session refreshes silently; if it
      // doesn't, we abort before calling updateUser.
      const { error: signInError } = await supabase.auth.signInWithPassword({
        email: profile.email,
        password: current,
      });
      if (signInError) {
        toast.error(t('currentPasswordIncorrect'));
        return;
      }

      const { error: updateError } = await supabase.auth.updateUser({
        password: next,
        // O serviço de login confere de novo a senha atual: uma sessão aberta
        // esquecida em outro computador não basta para trocar a senha.
        current_password: current,
      } as { password: string });
      if (updateError) {
        toast.error(t('passwordUpdateFailed', { message: updateError.message }));
        return;
      }

      setCurrent('');
      setNext('');
      setConfirm('');
      toast.success(t('passwordUpdated'));
    } catch (err) {
      const msg = err instanceof Error ? err.message : t('unknownError');
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <SettingsPanel
      title={t('passwordTitle')}
      description={t('passwordDesc', { min: MIN_PASSWORD })}
    >
      <form onSubmit={onSubmit} className="grid gap-4">
        <Field label={t('currentPassword')} htmlFor="current-password">
          <Input
            id="current-password"
            type="password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
            autoComplete="current-password"
            disabled={saving}
            required
          />
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('newPassword')} htmlFor="new-password">
            <Input
              id="new-password"
              type="password"
              value={next}
              onChange={(e) => setNext(e.target.value)}
              autoComplete="new-password"
              minLength={MIN_PASSWORD}
              disabled={saving}
              required
            />
          </Field>
          <Field label={t('confirmPassword')} htmlFor="confirm-password">
            <Input
              id="confirm-password"
              type="password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              autoComplete="new-password"
              minLength={MIN_PASSWORD}
              aria-invalid={confirmError !== null}
              aria-describedby={confirmError ? 'confirm-password-error' : undefined}
              disabled={saving}
              required
            />
          </Field>
        </div>

        {confirmError && (
          <p
            id="confirm-password-error"
            role="alert"
            className="text-xs text-destructive"
          >
            {confirmError}
          </p>
        )}

        <div className="flex sm:justify-end">
          <Button
            type="submit"
            disabled={saving || !current || !next || !confirm}
            className="max-sm:w-full"
          >
            {saving ? (
              <>
                <Loader2 className="size-4 animate-spin" />
                {t('updating')}
              </>
            ) : (
              t('updatePassword')
            )}
          </Button>
        </div>
      </form>
    </SettingsPanel>
  );
}
