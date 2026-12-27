'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/use-auth';
import { SettingsPanel } from './settings-ui';

export function LeaveAccountCard({ memberCount }: { memberCount: number }) {
  const t = useTranslations('Settings.members');
  const router = useRouter();
  const { account, accountRole, isOwner, refreshProfile } = useAuth();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);

  if (!accountRole) return null;
  if (isOwner && memberCount <= 1) return null;

  const accountName = account?.name || t('thisAccount');

  async function handleLeave() {
    setLeaving(true);
    try {
      const res = await fetch('/api/account/leave', { method: 'POST' });
      if (!res.ok) {
        const payload = await res.json().catch(() => ({}));
        toast.error(payload.error || t('leaveFailed'));
        setLeaving(false);
        return;
      }
      toast.success(t('leftToast', { account: accountName }));
      await refreshProfile();
      router.replace('/dashboard');
      router.refresh();
    } catch (err) {
      console.error('[LeaveAccountCard] leave error:', err);
      toast.error(t('networkError'));
      setLeaving(false);
    }
  }

  return (
    <SettingsPanel
      title={t('leaveTitle')}
      description={isOwner ? t('ownerCannotLeave') : t('leaveDescription')}
    >
      <Button
        variant="destructive"
        disabled={isOwner || leaving}
        onClick={() => setConfirmOpen(true)}
      >
        {t('leaveBtn')}
      </Button>

      <AlertDialog
        open={confirmOpen}
        onOpenChange={(open) => {
          if (!leaving) setConfirmOpen(open);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t('leaveDialogTitle', { account: accountName })}
            </AlertDialogTitle>
            <AlertDialogDescription>{t('leaveDialogDesc')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={leaving}>{t('cancel')}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={handleLeave} disabled={leaving}>
              {leaving ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  {t('leaving')}
                </>
              ) : (
                t('leaveBtn')
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsPanel>
  );
}
