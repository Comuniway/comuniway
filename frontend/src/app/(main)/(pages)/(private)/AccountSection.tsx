import type { ReactNode } from 'react';
import { LuChevronLeft } from 'react-icons/lu';
import Link from 'next/link';

import { AppRouter } from '@/shared/config/app-router';
import { Container } from '@/shared/ui';

export default function AccountSection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <Container className='grid min-w-0 grid-cols-1 gap-6 py-10 md:gap-9 md:py-14'>
      <Link
        className='text-purple-86 flex w-fit items-center gap-1 hover:underline'
        href={AppRouter.profile.root}
      >
        <LuChevronLeft aria-hidden /> Мой профиль
      </Link>
      <h1 className='text-3xl font-semibold sm:text-4xl'>{title}</h1>
      {children}
    </Container>
  );
}
