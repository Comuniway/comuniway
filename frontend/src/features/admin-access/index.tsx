'use client';

import { Fragment, type ReactNode } from 'react';
import { LuLockKeyhole } from 'react-icons/lu';

import { useViewerId } from '@/entities/session';
import { useUser } from '@/entities/user';

import { canOpenAdmin } from '@/shared/config/admin';
import { AppRouter } from '@/shared/config/app-router';
import { Bone, Button, Container } from '@/shared/ui';

export function AdminAccess({ children }: { children: ReactNode }) {
  const viewerId = useViewerId();
  const me = useUser({ enabled: !!viewerId });
  if (viewerId === undefined || (viewerId && me.isPending)) {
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
    me.isError ||
    me.user?.user.id !== viewerId ||
    !canOpenAdmin(me.user.user.role)
  ) {
    return (
      <Container className='flex flex-col items-center gap-5 py-24 text-center'>
        <LuLockKeyhole aria-hidden className='text-pink-d5' size={36} />
        <h1 className='text-3xl font-semibold'>
          {viewerId ? 'Доступ ограничен' : 'Войдите в аккаунт'}
        </h1>
        <p className='text-slate-300'>
          {viewerId && me.isError
            ? 'Не удалось проверить права доступа.'
            : 'Этот раздел доступен только главному администратору.'}
        </p>
        {!viewerId ? (
          <Button href={AppRouter.auth.login + '&from=admin'}>Войти</Button>
        ) : me.isError ? (
          <Button onClick={() => void me.refetch()}>Повторить проверку</Button>
        ) : (
          <Button href={AppRouter.main}>На главную</Button>
        )}
      </Container>
    );
  }

  return <Fragment key={viewerId}>{children}</Fragment>;
}
