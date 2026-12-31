'use client';

import { type ReactNode, useEffect } from 'react';
import { LuWrench } from 'react-icons/lu';
import { usePathname } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';

import { useLogoutMutation, useViewerId } from '@/entities/session';
import { useUser } from '@/entities/user';

import { type SiteSettings, siteSettings } from '@/shared/api/generated';
import { moderationAvailable } from '@/shared/config/admin';
import { AppRouter } from '@/shared/config/app-router';
import {
  brandUrl,
  SiteContext,
  siteDefaults,
  siteSettingsKey,
} from '@/shared/config/site-settings';
import { Button } from '@/shared/ui';

function useSiteMetadata(site: SiteSettings, path: string, enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const title = document.title;
    const next = title.includes('Comuniway')
      ? title.replace('Comuniway', () => site.name)
      : title;
    document.title = next;
    const description = document.querySelector<HTMLMetaElement>(
      'meta[name="description"]',
    );
    const previous = description?.content;
    if (description) description.content = site.description;
    const icon = document.createElement('link');
    if (site.icon) {
      icon.rel = 'icon';
      icon.href = brandUrl(site.icon);
      document.head.appendChild(icon);
    }
    return () => {
      icon.remove();
      if (document.title === next) document.title = title;
      if (description && previous !== undefined) description.content = previous;
    };
  }, [site.name, site.description, site.icon, path, enabled]);
}

function Maintenance({
  children,
  site,
}: {
  children: ReactNode;
  site: SiteSettings;
}) {
  const viewerId = useViewerId();
  const logout = useLogoutMutation();
  const me = useUser({ enabled: !!viewerId });
  if (viewerId === undefined || (viewerId && me.isPending))
    return (
      <p role='status' className='m-auto py-16'>
        Проверяем доступ…
      </p>
    );
  if (viewerId && me.user?.user.role === 'superAdmin' && !me.isError)
    return (
      <>
        <aside className='bg-amber-400/10 px-4 py-2 text-center text-sm text-amber-200'>
          Технические работы. Сайт виден только главным администраторам.
        </aside>
        {children}
      </>
    );
  return (
    <main className='mx-auto flex min-h-screen max-w-xl flex-col items-center justify-center gap-6 p-6 text-center'>
      <LuWrench aria-hidden size={42} className='text-violet-300' />
      <p className='max-w-full break-words text-slate-400'>{site.name}</p>
      <h1 className='text-3xl font-semibold'>Технические работы</h1>
      <p className='max-w-full break-words whitespace-pre-wrap text-slate-300'>
        {site.maintenanceMessage}
      </p>
      <div className='flex flex-wrap justify-center gap-3'>
        <Button onClick={() => window.location.reload()}>Обновить</Button>
        {viewerId ? (
          <Button
            color='bordered'
            disabled={logout.isPending}
            onClick={() => logout.mutate({})}
          >
            Выйти из аккаунта
          </Button>
        ) : (
          <Button color='bordered' href={AppRouter.auth.login}>
            Вход для администрации
          </Button>
        )}
      </div>
    </main>
  );
}

export default function SiteProvider({ children }: { children: ReactNode }) {
  const path = usePathname();
  const enabled =
    moderationAvailable() && process.env.NEXT_PUBLIC_API_MODE !== 'mock';
  const query = useQuery({
    queryKey: siteSettingsKey,
    enabled,
    queryFn: async ({ signal }) =>
      (await siteSettings({ signal, cache: 'no-store', throwOnError: true }))
        .data,
    staleTime: 15000,
    refetchInterval: 60000,
    refetchOnWindowFocus: 'always',
    retry: 1,
  });
  const site = enabled && query.data ? query.data : siteDefaults;
  useSiteMetadata(site, path, enabled);
  return (
    <SiteContext.Provider value={site}>
      {site.maintenance && path.replace(/\/$/, '') !== AppRouter.auth.root ? (
        <Maintenance site={site}>{children}</Maintenance>
      ) : (
        children
      )}
    </SiteContext.Provider>
  );
}
