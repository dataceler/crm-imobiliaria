'use client';

import { useState, useSyncExternalStore } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { useBrowserNotifyPref } from '@/hooks/use-browser-notifications';
import {
  BROWSER_NOTIFY_CHANGE_EVENT,
  getNotificationPermission,
  writeBrowserNotifyPref,
  type BrowserNotifyPermission,
} from '@/lib/notifications/browser-notify';
import { SettingsPanelHead } from './settings-panel-head';
import { Notice, SettingRow, SettingsPanel } from './settings-ui';

// `Notification.permission` has no change event of its own. Re-read it
// whenever the tab regains focus (the user may have flipped the site
// setting in the browser UI) and whenever our own preference changes
// (right after requestPermission resolves).
function subscribePermission(onChange: () => void): () => void {
  window.addEventListener('focus', onChange);
  document.addEventListener('visibilitychange', onChange);
  window.addEventListener(BROWSER_NOTIFY_CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener('focus', onChange);
    document.removeEventListener('visibilitychange', onChange);
    window.removeEventListener(BROWSER_NOTIFY_CHANGE_EVENT, onChange);
  };
}

const serverPermission = (): BrowserNotifyPermission => 'unsupported';

/**
 * Estado dos avisos neste aparelho, para a visão geral mostrar sem abrir a
 * seção: a preferência só vale quando o navegador também permite.
 */
export function useBrowserNotifyState(): 'on' | 'off' | 'blocked' {
  const enabled = useBrowserNotifyPref();
  const permission = useSyncExternalStore(
    subscribePermission,
    getNotificationPermission,
    serverPermission,
  );
  if (permission === 'denied') return 'blocked';
  return enabled && permission === 'granted' ? 'on' : 'off';
}

/**
 * "Browser notifications" section — device-scoped opt-in for desktop
 * alerts about new customer messages (issue #516). Persistence is
 * localStorage; the browser's own permission grant is the real gate,
 * so the switch reads as off whenever that grant is missing.
 */
export function BrowserNotificationsCard() {
  const t = useTranslations('Settings.browserNotifications');
  const enabled = useBrowserNotifyPref();
  const permission = useSyncExternalStore(
    subscribePermission,
    getNotificationPermission,
    serverPermission,
  );
  const [requesting, setRequesting] = useState(false);

  const supported = permission !== 'unsupported';
  const checked = enabled && permission === 'granted';

  const onToggle = async (next: boolean) => {
    if (!next) {
      writeBrowserNotifyPref(false);
      return;
    }
    if (permission === 'granted') {
      writeBrowserNotifyPref(true);
      return;
    }
    if (permission === 'denied') {
      toast.error(t('statusDenied'), { description: t('deniedHint') });
      return;
    }
    setRequesting(true);
    try {
      const result = await Notification.requestPermission();
      // Also dispatches the change event, which refreshes `permission`.
      writeBrowserNotifyPref(result === 'granted');
      if (result === 'denied') {
        toast.error(t('permissionDeniedToast'), { description: t('deniedHint') });
      }
    } finally {
      setRequesting(false);
    }
  };

  const sendTest = () => {
    try {
      new Notification(t('testTitle'), {
        body: t('testBody'),
        icon: '/icon',
        tag: 'wacrm-test-notification',
      });
    } catch {
      toast.error(t('unsupported'));
    }
  };

  const statusKey =
    permission === 'granted'
      ? 'statusGranted'
      : permission === 'denied'
        ? 'statusDenied'
        : 'statusDefault';

  return (
    <section className="max-w-2xl">
      <SettingsPanelHead title={t('title')} description={t('description')} />
      <SettingsPanel>
        {!supported ? (
          <p className="text-sm text-muted-foreground">{t('unsupported')}</p>
        ) : (
          <div className="grid gap-4">
            <SettingRow
              className="py-0"
              title={t('toggleLabel')}
              description={t('toggleDesc')}
              control={
                <>
                  {requesting && (
                    <Loader2 className="size-4 animate-spin text-muted-foreground" />
                  )}
                  <Switch
                    checked={checked}
                    onCheckedChange={(next) => void onToggle(next)}
                    disabled={requesting || permission === 'denied'}
                    aria-label={t('toggleLabel')}
                  />
                </>
              }
            />

            {permission === 'denied' ? (
              <Notice tone="warn" title={t(statusKey)}>
                {t('deniedHint')}
              </Notice>
            ) : (
              <p className="text-xs text-muted-foreground">{t(statusKey)}</p>
            )}

            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={sendTest}
              disabled={!checked}
              className="justify-self-start"
            >
              {t('sendTest')}
            </Button>
          </div>
        )}
      </SettingsPanel>
    </section>
  );
}
