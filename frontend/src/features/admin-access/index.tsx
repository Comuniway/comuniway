'use client';

import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useState,
} from 'react';
import { LuLockKeyhole } from 'react-icons/lu';

import { useViewerId } from '@/entities/session';
import { useUser } from '@/entities/user';

import type { StaffAccess } from '@/shared/api/generated';
import { useStaffAccess } from '@/shared/api/useStaffAccess';
import { canOpenAdmin, moderationAvailable } from '@/shared/config/admin';
import { AppRouter } from '@/shared/config/app-router';
import { Bone, Button, Container } from '@/shared/ui';

const StaffContext = createContext<StaffAccess | null>(null);
export const useAdminAccess = () => useContext(StaffContext);

export function AdminAccess({
  children,
  allowStaff = false,
}: {
  children: ReactNode;
  allowStaff?: boolean;
}) {
  const viewerId = useViewerId();
  const me = useUser({ enabled: !!viewerId });
  const allowedHost = moderationAvailable();
  const access = useStaffAccess(viewerId);
  const grant = access.data;
  const [now, setNow] = useState(Date.now);
  const expires = grant?.expiresAt ? Date.parse(grant.expiresAt) : Infinity;
  useEffect(() => {
    if (!Number.isFinite(expires) || expires <= now) return;
    const timer = window.setTimeout(
      () => setNow(Date.now()),
      Math.min(2147483647, Math.max(0, expires - Date.now())),
    );
    return () => window.clearTimeout(timer);
  }, [expires, now]);
  const failed = me.isError || access.isError;
  if (
    viewerId === undefined ||
    (viewerId && allowedHost && (me.isPending || access.isPending))
  ) {
    return (
      <Container className='mx-auto grid w-full max-w-[1440px] gap-6 py-12'>
        <span role='status' className='sr-only'>
          Проверяем права доступа…
        </span>
        <Bone className='h-12 w-2/3 max-w-96 rounded-xl' />
        <Bone className='h-72 rounded-2xl' />
      </Container>
    );
  }

  if (
    !viewerId ||
    !allowedHost ||
    failed ||
    me.user?.user.id !== viewerId ||
    !grant?.rank ||
    (!allowStaff && (grant.rank !== 4 || !canOpenAdmin(me.user.user.role))) ||
    now >= expires
  ) {
    return (
      <Container className='flex flex-col items-center gap-5 py-24 text-center'>
        <LuLockKeyhole aria-hidden className='text-pink-d5' size={36} />
        <h1 className='text-3xl font-semibold'>
          {viewerId ? 'Доступ ограничен' : 'Войдите в аккаунт'}
        </h1>
        <p className='text-slate-300'>
          {viewerId && failed
            ? 'Не удалось проверить права доступа.'
            : allowStaff
              ? 'Этот раздел доступен только главному администратору и назначенным сотрудникам.'
              : 'Этот раздел доступен только главному администратору.'}
        </p>
        {viewerId && allowedHost && allowStaff && !failed && (
          <div className='grid justify-items-center gap-2 text-sm text-slate-300'>
            <p>
              Если вам уже назначили служебные права, подключите 2FA в профиле и
              войдите с кодом приложения.
            </p>
            <Button href={AppRouter.profile.settings + '/#security'}>
              Проверить настройки 2FA
            </Button>
          </div>
        )}
        {!viewerId ? (
          <Button href={AppRouter.auth.login + '&from=admin'}>Войти</Button>
        ) : failed ? (
          <Button
            onClick={() => {
              void me.refetch();
              void access.refetch();
            }}
          >
            Повторить проверку
          </Button>
        ) : (
          <Button href={AppRouter.main}>На главную</Button>
        )}
      </Container>
    );
  }

  return (
    <StaffContext.Provider key={viewerId + JSON.stringify(grant)} value={grant}>
      {children}
    </StaffContext.Provider>
  );
}
