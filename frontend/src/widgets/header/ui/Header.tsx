'use client';

import { RefObject, useEffect } from 'react';
import { LuSearch } from 'react-icons/lu';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { isNavLinkActive } from '../model/isNavLinkActive';
import { navLinks } from '../model/navLinks';

import { AuthSlot } from './AuthSlot';
import { Burger } from './Burger';

import logo from '@/shared/assets/images/logo.svg';
import { AppRouter } from '@/shared/config/app-router';
import { brandUrl, useSiteSettings } from '@/shared/config/site-settings';
import {
  useMenuActions,
  useMenuIsOpen,
} from '@/shared/hooks/useMenu.selectors';
import { useModal } from '@/shared/hooks/useModal';
import { cn } from '@/shared/lib/classNames';
import { Container, ScrollX } from '@/shared/ui';

interface HeaderProps {
  menuRef: RefObject<HTMLElement | null>;
  burgerRef: RefObject<HTMLButtonElement | null>;
}

export function Header(props: HeaderProps) {
  const { menuRef, burgerRef } = props;
  const site = useSiteSettings();
  const pathname = usePathname();

  const isOpen = useMenuIsOpen();
  const setIsOpen = useMenuActions().setIsOpen;

  const { modalOpen, setModalOpen } = useModal(menuRef, burgerRef, {
    autoClose: true,
    closeByEsc: true,
    initialState: isOpen,
  });

  const setMenuOpen = (value: boolean) => {
    setIsOpen(value);
    setModalOpen(value);
  };

  useEffect(() => {
    if (!modalOpen && isOpen) {
      setIsOpen(false);
    }

    if (!isOpen && modalOpen) {
      setModalOpen(false);
    }
  }, [modalOpen, isOpen, setIsOpen, setModalOpen]);

  return (
    <header className='bg-dark-0e sticky top-0 z-50 w-full py-2.5 after:absolute after:right-0 after:bottom-0 after:left-0 after:h-px after:bg-[linear-gradient(90deg,transparent,color-mix(in_srgb,var(--color-light)_15%,transparent),transparent)] after:content-[""]'>
      <Container className='flex items-center justify-between gap-x-5'>
        <h1 className='visually-hidden'>{site.name}</h1>
        <Link href={AppRouter.main} className='flex w-fit lg:shrink-0'>
          {!site.logo && site.name !== 'Comuniway' ? (
            <span className='max-w-36 truncate text-xl font-bold text-violet-300 md:max-w-56'>
              {site.name}
            </span>
          ) : (
            <Image
              unoptimized={!!site.logo}
              src={site.logo ? brandUrl(site.logo) : logo}
              alt={site.name}
              width={240}
              height={44}
              loading='eager'
              fetchPriority='high'
              className='max-h-11 min-w-18 object-contain object-left xl:max-2xl:w-48'
            />
          )}
        </Link>

        <ScrollX className='py-2'>
          <nav className='[&_a:hover]:text-purple-67 hidden shrink gap-x-4 font-medium xl:flex 2xl:gap-x-5 2xl:text-[18px] [&_a]:transition-colors'>
            {navLinks.map(({ label, href }) => {
              const isActive = isNavLinkActive(pathname, href);

              return (
                <Link
                  key={label}
                  href={href}
                  className={cn(
                    isActive && 'text-purple-67 cursor-not-allowed',
                  )}
                  onClick={(event) => {
                    if (isActive) {
                      event.preventDefault();
                    }
                  }}
                >
                  {label}
                </Link>
              );
            })}
          </nav>
        </ScrollX>

        <div className='flex shrink-0 items-center gap-x-6.25 xl:max-2xl:gap-x-4'>
          <Link
            href={`${AppRouter.posts.root}#post-search`}
            title='Поиск по форуму'
            aria-label='Поиск по форуму'
            className='hover:text-purple-86'
          >
            <LuSearch size={30} aria-hidden />
          </Link>
          <AuthSlot className='hidden xl:flex' skeletonClassName='h-10 w-56' />
          <Burger
            isOpen={isOpen}
            setIsOpen={setMenuOpen}
            ref={burgerRef}
            controls='aside-menu'
            className='justify-self-end xl:hidden'
          />
        </div>
      </Container>
    </header>
  );
}
