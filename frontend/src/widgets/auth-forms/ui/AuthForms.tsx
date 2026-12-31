'use client';

import Image from 'next/image';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';

import { altAuthButtons } from '../model/altAuthButtons';

import { LoginForm, RegistrationForm } from '@/features/auth';

import { AppRouter } from '@/shared/config/app-router';
import { useSiteSettings } from '@/shared/config/site-settings';
import { authReturn } from '@/shared/lib/helpers/authReturn';
import { Button } from '@/shared/ui';

export function AuthForms() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const mode = searchParams.get('mode');
  const { suffix, route } = authReturn(searchParams.get('from'));
  const site = useSiteSettings();
  const closed = !site.registration || site.maintenance;
  const isLogin =
    closed || mode === 'login' || pathname === AppRouter.auth.login;

  return (
    <div className='bg-dark-0e border-purple-86/40 flex w-full flex-col gap-y-7 rounded-[10px] border px-4 py-8 lg:px-12.5 lg:py-10'>
      <header className='mx-auto flex max-w-82 flex-col gap-y-2.5 text-center'>
        <h2 className='text-4xl font-bold'>
          {isLogin ? 'Войти в аккаунт' : 'Создать аккаунт'}
        </h2>
        <p>
          Добро пожаловать в{' '}
          <span className='text-pink-d5 font-medium'>{site.name}!</span>
          🎉 Заполните форму, чтобы начать.
        </p>
      </header>

      {closed && (
        <p role='status'>
          Регистрация временно закрыта. Войдите в существующий аккаунт.
        </p>
      )}
      {isLogin && searchParams.get('registered') === '1' && (
        <p role='status'>
          Аккаунт создан. Войдите с указанными при регистрации данными.
        </p>
      )}
      {route === AppRouter.posts.new && (
        <p>После входа вы вернётесь к своему черновику.</p>
      )}
      {route === AppRouter.favorites && <p>После входа откроется избранное.</p>}
      {route.startsWith(AppRouter.posts.root + '/') &&
        route !== AppRouter.posts.new && (
          <p>После входа вы вернётесь к посту.</p>
        )}
      {isLogin ? <LoginForm /> : <RegistrationForm />}

      <div className='flex items-center gap-3'>
        <div className='border-gray-9e/30 flex-1 border-t' />
        <span className='text-gray-9e text-sm'>или продолжите с</span>
        <div className='border-gray-9e/30 flex-1 border-t' />
      </div>

      <section className='flex flex-wrap items-center justify-center gap-3'>
        {altAuthButtons.map(({ iconUrl, label }) => (
          <Button
            key={label}
            color='ghost'
            className='flex items-center justify-center gap-2'
          >
            <Image src={iconUrl} alt={label} width={24} />
            {label}
          </Button>
        ))}
      </section>

      {!closed && (
        <p className='text-center'>
          {isLogin ? (
            <>
              Нет аккаунта?{' '}
              <Link
                href={AppRouter.auth.registration + suffix}
                className='text-purple-86'
              >
                Создать аккаунт
              </Link>
            </>
          ) : (
            <>
              Уже есть аккаунт?{' '}
              <Link
                href={AppRouter.auth.login + suffix}
                className='text-purple-86'
              >
                Войти
              </Link>
            </>
          )}
        </p>
      )}
    </div>
  );
}
