'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';

import { ProfileHero } from '@/widgets/profile-hero';
import { ProfileChapterList, ProfileSidebar } from '@/widgets/profile-sidebar';
import { ProfileStats } from '@/widgets/profile-stats';

import { MemberPosts, ProfileDashboard } from '@/features/profile-dashboard';
import { ImageReportButton, ReportButton } from '@/features/report';

import { useMemberProfile } from '@/entities/user';

import type { MemberProfile } from '@/shared/api/generated';
import { AppRouter } from '@/shared/config/app-router';
import { formatInt } from '@/shared/lib/helpers/formatInt';
import { Bone, Container, Tile } from '@/shared/ui';

export function ProfileLoader({
  id,
  children,
}: {
  id: string | null | undefined;
  children: (profile: MemberProfile) => ReactNode;
}) {
  const profile = useMemberProfile(id);
  if (!id || !/^\d+$/.test(id) || Number(id) < 1 || Number(id) > 2147483647)
    return <p role='alert'>Участник не найден.</p>;
  if (profile.isPending)
    return (
      <div role='status' className='grid gap-y-4'>
        <span className='sr-only'>Загрузка профиля…</span>
        <Bone className='h-60 rounded-2xl' />
        <Bone className='h-28 rounded-2xl' />
      </div>
    );
  if (!profile.data) {
    const missing = profile.error?.message === 'Member not found';
    return (
      <Tile role='alert' className='flex flex-wrap gap-3'>
        {missing ? 'Участник не найден.' : 'Не удалось загрузить профиль.'}
        {missing ? (
          <Link
            className='text-purple-86 hover:underline'
            href={AppRouter.participants}
          >
            К участникам
          </Link>
        ) : (
          <button
            className='text-pink-d5 hover:underline'
            type='button'
            onClick={() => void profile.refetch()}
          >
            Повторить
          </button>
        )}
      </Tile>
    );
  }
  return children(profile.data);
}

function PublicStats({ profile }: { profile: MemberProfile }) {
  const stats = [
    ['Ранг', profile.author.rank],
    ['Посты', profile.postsCount],
    ['Комментарии', profile.commentsCount],
    ['Получено лайков', profile.likesReceived],
  ] as const;
  return (
    <Tile>
      <dl className='grid grid-cols-2 gap-4 text-center md:grid-cols-4'>
        {stats.map(([label, count]) => (
          <div key={label} className='flex flex-col-reverse gap-1'>
            <dt className='text-gray-9e text-sm'>{label}</dt>
            <dd className='text-2xl font-bold'>{formatInt(count)}</dd>
          </div>
        ))}
      </dl>
    </Tile>
  );
}

export function MemberOverview({
  id,
  own = false,
}: {
  id: string | null | undefined;
  own?: boolean;
}) {
  return (
    <Container className='grid min-w-0 grid-cols-1 gap-y-7 py-9 lg:gap-y-10 lg:py-12'>
      <ProfileLoader id={id}>
        {(profile) => (
          <>
            <div className='grid min-w-0 gap-2'>
              <ProfileHero profile={profile} own={own} />
              {!own && (
                <div className='flex flex-wrap justify-end gap-x-5 gap-y-1'>
                  <ImageReportButton
                    placement='avatar'
                    id={profile.author.id}
                    authorId={profile.author.id}
                    urls={[profile.author.avatarUrl]}
                  />
                  <ImageReportButton
                    placement='banner'
                    id={profile.author.id}
                    authorId={profile.author.id}
                    urls={[profile.bannerUrl]}
                  />
                  <ReportButton
                    kind='profile'
                    id={profile.author.id}
                    authorId={profile.author.id}
                  />
                </div>
              )}
            </div>
            {own ? (
              <ProfileStats rank={profile.author.rank} />
            ) : (
              <PublicStats profile={profile} />
            )}
            <section className='grid min-w-0 grid-cols-1 gap-5 xl:grid-cols-[minmax(18rem,25rem)_minmax(0,1fr)]'>
              <ProfileSidebar profile={profile} own={own} />
              {own && <ProfileChapterList className='xl:hidden' />}
              {own ? (
                <ProfileDashboard userId={String(profile.author.id)} />
              ) : (
                <MemberPosts authorId={profile.author.id} />
              )}
            </section>
          </>
        )}
      </ProfileLoader>
    </Container>
  );
}
