'use client';

import {
  IoBookmarkSharp,
  IoChatboxSharp,
  IoNotificationsSharp,
  IoSettingsSharp,
  IoShieldCheckmarkSharp,
} from 'react-icons/io5';
import Link from 'next/link';

import { NavigationItem } from '../model/navigation-item.types';

import {
  selectIsAuthenticated,
  type SessionSnapshot,
  useAuthStore,
  useViewerId,
} from '@/entities/session';
import { useUnreadCount, useUser } from '@/entities/user';

import { useStaffAccess } from '@/shared/api/useStaffAccess';
import { AppRouter } from '@/shared/config/app-router';
import { useMenuActions } from '@/shared/hooks/useMenu.selectors';
import { cn } from '@/shared/lib/classNames';
import { Button, ProfileAvatar } from '@/shared/ui';

const profileLinks = [
  {
    name: 'Уведомления',
    Icon: IoNotificationsSharp,
    href: AppRouter.notification,
  },
  {
    name: 'Мои комментарии',
    Icon: IoChatboxSharp,
    href: AppRouter.profile.messages,
  },
  {
    name: 'Избранное',
    Icon: IoBookmarkSharp,
    href: AppRouter.favorites,
  },

  {
    name: 'Настройки',
    Icon: IoSettingsSharp,
    href: AppRouter.profile.settings,
  },
] satisfies NavigationItem[];

const adminLink = {
  name: 'Управление форумом',
  Icon: IoShieldCheckmarkSharp,
  href: AppRouter.admin,
};

interface Props {
  className?: string;
  // снимок сессии: показываем его, пока /user/me не ответил
  fallbackUser?: SessionSnapshot | null;
}

export function ProfileActions({ className, fallbackUser }: Props) {
  const { setIsOpen } = useMenuActions();
  const isAuthenticated = useAuthStore(selectIsAuthenticated);
  const { user, isError } = useUser({ enabled: isAuthenticated });
  const access = useStaffAccess(isAuthenticated ? user?.user.id : null);
  const navigations =
    isAuthenticated && !isError && access.isSuccess && !!access.data.rank
      ? [...profileLinks, adminLink]
      : profileLinks;
  const userData = user?.user ?? fallbackUser;
  const unread = useUnreadCount(useViewerId()).data ?? 0;
  const label = (name: string, href: string) =>
    href === AppRouter.notification && unread
      ? `${name}, непрочитанных — ${unread}`
      : name;
  const counter = (href: string) =>
    href === AppRouter.notification && unread > 0 ? (
      <span
        aria-hidden
        className='bg-purple-67 text-light absolute -top-1.5 -right-1.5 min-w-4 rounded-full px-1 text-center text-xs font-medium'
      >
        {unread > 99 ? '99+' : unread}
      </span>
    ) : null;

  return (
    <nav className={cn(className)}>
      <div className='flex justify-between gap-x-1 xl:hidden'>
        {navigations.map(({ name, Icon, href }) => (
          <Button
            key={name.toLowerCase()}
            href={href}
            onClick={() => setIsOpen(false)}
            aria-label={label(name, href)}
            title={label(name, href)}
            color='ghost'
            className='border-gray-9e/10 relative flex aspect-square items-center justify-center rounded-[10px] border p-2.5'
          >
            {counter(href)}
            <Icon
              aria-hidden
              width={30}
              height={30}
              className='size-7.5 shrink-0'
            />
          </Button>
        ))}
      </div>
      <div className='hidden gap-x-4 xl:flex 2xl:gap-x-6'>
        {navigations
          .filter(({ href }) => href !== AppRouter.profile.settings)
          .map(({ name, Icon, href }) => (
            <Link
              className={cn(
                'hover:text-pink-d5 relative',
                href === AppRouter.admin && 'text-pink-d5',
              )}
              key={name.toLowerCase()}
              href={href}
              aria-label={label(name, href)}
              title={label(name, href)}
            >
              {counter(href)}
              <Icon
                aria-hidden
                width={30}
                height={30}
                title={name}
                className='min-h-7.5 min-w-7.5'
              />
            </Link>
          ))}
        <Link
          className='flex items-center gap-x-2.5'
          href={AppRouter.profile.root}
        >
          {/* data-session-* заполняет скрипт снимка сессии до гидрации
              (entities/session), поэтому расхождение с HTML ожидаемо */}
          <ProfileAvatar
            width={30}
            authorName={userData ? userData.name : 'Avatar'}
            avatarUrl={userData?.avatarUrl}
            data-session-avatar=''
            suppressHydrationWarning
          />
          <p
            className='max-w-24 truncate 2xl:max-w-32'
            data-session-name=''
            suppressHydrationWarning
          >
            {userData?.name ?? 'Профиль'}
          </p>
        </Link>
      </div>
    </nav>
  );
}
