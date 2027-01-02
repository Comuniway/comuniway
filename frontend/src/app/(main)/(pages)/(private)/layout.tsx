'use client';

import { type ReactNode, Suspense } from 'react';
import { LuLockKeyhole } from 'react-icons/lu';
import { usePathname } from 'next/navigation';

import { useViewerId } from '@/entities/session';

import { AppRouter } from '@/shared/config/app-router';
import { Bone, Button, Container } from '@/shared/ui';

const routes: Record<string, [string, string]> = {
  [AppRouter.profile.posts]: ['Мои посты', 'my-posts'],
  [AppRouter.profile.messages]: ['Мои комментарии', 'messages'],
  [AppRouter.profile.moderation]: ['Модерация', 'moderation'],
  [AppRouter.profile.support]: ['Мои обращения', 'my-support'],
  [AppRouter.profile.settings]: ['Настройки профиля', 'settings'],
  [AppRouter.profile.notifications]: ['Уведомления', 'notifications'],
  [AppRouter.notification]: ['Уведомления', 'notifications'],
  [AppRouter.award]: ['Достижения', 'award'],
};

function LoadingAccount() {
  return (
    <Container className='grid gap-5 py-12'>
      <div role='status' className='sr-only'>
        Загрузка профиля…
      </div>
      <Bone className='h-52 rounded-2xl' />
      <Bone className='h-32 rounded-2xl' />
    </Container>
  );
}

export default function AccountLayout({ children }: { children: ReactNode }) {
  const viewerId = useViewerId();
  const path = usePathname().replace(/\/$/, '');
  if (path === AppRouter.favorites) return children;
  if (viewerId === undefined) return <LoadingAccount />;
  if (!viewerId) {
    const [label, from] = routes[path] ?? ['Профиль', ''];
    return (
      <Container className='flex flex-col items-center gap-5 py-24 text-center'>
        <LuLockKeyhole size={36} className='text-purple-86' aria-hidden />
        <h1 className='text-4xl font-semibold'>{label}</h1>
        <p className='text-gray-9e'>Войдите, чтобы открыть этот раздел.</p>
        <Button
          href={AppRouter.auth.login + (from ? `&from=${from}` : '')}
          color='purple'
          size='lg'
        >
          Войти
        </Button>
      </Container>
    );
  }
  return (
    <Suspense fallback={<LoadingAccount />}>
      <div key={viewerId}>{children}</div>
    </Suspense>
  );
}
