'use client';

import { RefObject, useEffect } from 'react';
import { LuPencilLine } from 'react-icons/lu';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { isNavLinkActive } from '../model/isNavLinkActive';
import { navLinks } from '../model/navLinks';

import { AuthSlot } from './AuthSlot';

import {
  selectIsAuthenticated,
  useAuthStore,
  useLogoutMutation,
} from '@/entities/session';
import { useUser } from '@/entities/user';

import { AppRouter } from '@/shared/config/app-router';
import { useSiteSettings } from '@/shared/config/site-settings';
import {
  useMenuActions,
  useMenuIsOpen,
} from '@/shared/hooks/useMenu.selectors';
import { cn } from '@/shared/lib/classNames';
import { Button, ProfileAvatar } from '@/shared/ui';

interface BurgerMenuProps {
  menuRef: RefObject<HTMLElement | null>;
}

export function BurgerMenu({ menuRef }: BurgerMenuProps) {
  const { posts } = useSiteSettings();
  const isOpen = useMenuIsOpen();
  const setIsOpen = useMenuActions().setIsOpen;
  const pathname = usePathname();
  const isAuthenticated = useAuthStore(selectIsAuthenticated);
  const { user } = useUser({ enabled: isAuthenticated });
  const userData = user?.user;
  const { mutate: logout } = useLogoutMutation();

  useEffect(() => {
    if (!isOpen) return;

    const bodyOverflow = document.body.style.overflow;

    document.body.style.overflow = 'hidden';

    return () => {
      document.body.style.overflow = bodyOverflow;
    };
  }, [isOpen]);

  return (
    <aside
      id='aside-menu'
      inert={!isOpen}
      ref={menuRef}
      className={cn(
        'fixed top-0 bottom-0 left-0 z-40',
        'bg-dark-1b flex min-h-0 w-screen max-w-full flex-col gap-y-5 overflow-y-auto px-2.5 py-18.5 duration-300 ease-in-out',
        !isOpen && '-translate-x-full',
        'sm:w-80',
        'xl:hidden',
      )}
    >
      {isAuthenticated && (
        <div className='border-gray-9e/10 rounded-[10px] border'>
          <Link
            className='border-gray-9e/10 flex w-full items-center justify-center gap-x-2.5 border-b p-2.5'
            href={AppRouter.profile.root}
            title={userData?.name ?? 'Профиль'}
            onClick={() => setIsOpen(false)}
          >
            <ProfileAvatar
              width={60}
              height={60}
              className='size-15 shrink-0'
              authorName={userData?.name ?? 'Профиль'}
              avatarUrl={userData?.avatarUrl}
            />
            <div className='min-w-0 p-2.5 wrap-anywhere'>
              <h2 className='text-[18px]'>{userData?.name ?? 'Профиль'}</h2>
              <p className='text-gray-9e text-sm'>
                {userData?.userTag ? `@${userData.userTag}` : ''}
              </p>
            </div>
          </Link>
          {posts && (
            <div className='p-2.5'>
              <Button
                href={AppRouter.posts.new}
                onClick={() => setIsOpen(false)}
                className='w-full gap-2'
                size='sm'
              >
                <LuPencilLine size={18} aria-hidden />
                Создать пост
              </Button>
            </div>
          )}
        </div>
      )}

      <nav className='flex flex-col gap-y-2.5'>
        {navLinks.map(({ label, href, Icon }) => {
          const isActive = isNavLinkActive(pathname, href);

          return (
            <Button
              key={label}
              href={href}
              aria-current={isActive ? 'page' : undefined}
              aria-disabled={isActive}
              onClick={(event) => {
                if (isActive) {
                  event.preventDefault();
                  return;
                }

                setIsOpen(false);
              }}
              color='ghost'
              className={cn(
                'text-gray-9e w-full justify-start gap-x-3',
                isActive && 'bg-purple-67 text-white',
              )}
            >
              <Icon
                className='size-5 shrink-0 text-current'
                aria-hidden='true'
              />
              {label}
            </Button>
          );
        })}
      </nav>
      <AuthSlot skeletonClassName='h-13 w-full rounded-[10px]' />
      {isAuthenticated && (
        <Button
          color='red'
          className='w-full'
          onClick={() => {
            if (window.confirm('Вы уверены, что хотите выйти?')) {
              setIsOpen(false);
              logout({});
            }
          }}
        >
          Выйти
        </Button>
      )}
    </aside>
  );
}
