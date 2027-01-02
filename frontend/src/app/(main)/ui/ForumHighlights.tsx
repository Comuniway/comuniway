'use client';

import { BsArrowRight, BsChatFill } from 'react-icons/bs';
import {
  LuCalendarDays,
  LuCode,
  LuMessageSquare,
  LuUsers,
} from 'react-icons/lu';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';

import LatestPosts from './LatestPosts';
import LoadError from './LoadError';

import { categoryLabel, categoryRoute } from '@/entities/category';
import { selectIsAuthenticated, useAuthStore } from '@/entities/session';

import type {
  ForumCategory,
  ForumMember,
  ForumOverview,
} from '@/shared/api/generated';
import { forumOverviewOptions } from '@/shared/api/generated/@tanstack/react-query.gen';
import { AppRouter } from '@/shared/config/app-router';
import { useSiteSettings } from '@/shared/config/site-settings';
import { cn } from '@/shared/lib/classNames';
import { formatCount } from '@/shared/lib/helpers/formatCount';
import { Button, ProfileAvatar, ViewAllLink } from '@/shared/ui';

const counts = (data: ForumOverview) => [
  { label: 'Участников', value: data.userCount, Icon: LuUsers },
  { label: 'Тем', value: data.postCount, Icon: BsChatFill },
  { label: 'Комментариев', value: data.commentCount, Icon: LuMessageSquare },
  {
    label: 'Новых тем за 7 дней',
    value: data.postsLastWeek,
    Icon: LuCalendarDays,
  },
];

const accents = ['bg-purple-67', 'bg-blue-3e', 'bg-green-39', 'bg-orange-ff'];

function Categories({ categories }: { categories: ForumCategory[] }) {
  return (
    <ul className='grid gap-4 sm:grid-cols-2 xl:grid-cols-[repeat(auto-fit,minmax(16rem,1fr))]'>
      {categories.map(({ id, name, description, postCount, commentCount }) => {
        const Icon = name === 'Программирование' ? LuCode : BsChatFill;
        return (
          <li key={id} className='min-w-0'>
            <Link
              href={categoryRoute(name)}
              className='bg-dark-1b/50 hover:bg-dark-1b group flex h-full flex-col rounded-xl p-6 transition-colors'
            >
              <div className='mb-4 flex items-center justify-between'>
                <span
                  className={cn(
                    'flex size-10 items-center justify-center rounded-full',
                    accents[id % accents.length],
                  )}
                >
                  <Icon size={20} aria-hidden />
                </span>
                <BsArrowRight
                  className='text-gray-9e group-hover:text-purple-86 transition-transform group-hover:translate-x-1'
                  size={20}
                  aria-hidden
                />
              </div>
              <h3 className='mb-3 flex-1 text-lg font-bold wrap-anywhere'>
                {categoryLabel(name)}
              </h3>
              {description && (
                <p className='mb-3 line-clamp-3 text-sm leading-5 wrap-anywhere text-slate-300'>
                  {description}
                </p>
              )}
              <div className='text-gray-9e flex flex-wrap gap-x-5 gap-y-1 text-sm'>
                <span>{formatCount(postCount, 'тема', 'темы', 'тем')}</span>
                <span>
                  {formatCount(
                    commentCount,
                    'комментарий',
                    'комментария',
                    'комментариев',
                  )}
                </span>
              </div>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function Member({ user }: { user: ForumMember }) {
  return (
    <li className='min-w-0'>
      <Link
        className='hover:text-purple-86 flex min-w-0 items-center gap-3'
        href={AppRouter.user.getRoute(String(user.id))}
      >
        <ProfileAvatar
          authorName={user.name}
          avatarUrl={user.avatarUrl}
          width={30}
          height={30}
          className='size-7.5 shrink-0'
        />
        <span className='truncate'>{user.name}</span>
        {user.contributions !== undefined && (
          <span className='text-gray-9e ml-auto shrink-0 text-sm'>
            {formatCount(
              user.contributions,
              'сообщение',
              'сообщения',
              'сообщений',
            )}
          </span>
        )}
      </Link>
    </li>
  );
}

function ForumSidebar({ data }: { data: ForumOverview }) {
  return (
    <aside
      className='bg-dark-1b/60 w-full shrink-0 divide-y divide-white/10 rounded-xl xl:w-101.25'
      aria-label='Статистика форума'
    >
      <div className='p-5'>
        <h3 className='mb-5 text-lg font-bold'>Статистика форума</h3>
        <ul className='grid gap-4'>
          {counts(data).map(({ label, value, Icon }) => (
            <li key={label} className='flex items-center gap-3'>
              <Icon size={16} className='text-gray-9e' aria-hidden />
              <span className='text-gray-9e'>{label}</span>
              <span className='ml-auto font-semibold tabular-nums'>
                {value.toLocaleString('ru-RU')}
              </span>
            </li>
          ))}
        </ul>
      </div>
      {data.newUsers.length > 0 && (
        <div className='p-5'>
          <h3 className='mb-4 text-lg font-bold'>
            <Link
              className='hover:text-purple-86'
              href={AppRouter.participants}
            >
              Новые участники
            </Link>
          </h3>
          <ul className='grid gap-3 sm:grid-cols-2 xl:grid-cols-1'>
            {data.newUsers.map((user) => (
              <Member key={user.id} user={user} />
            ))}
          </ul>
        </div>
      )}
      {data.activeUsers.length > 0 && (
        <div className='p-5'>
          <h3 className='mb-1 text-lg font-bold'>
            <Link
              className='hover:text-purple-86'
              href={`${AppRouter.participants}?sortBy=active`}
            >
              Активные участники
            </Link>
          </h3>
          <p className='text-gray-9e mb-4 text-sm'>
            Посты и комментарии за 30 дней
          </p>
          <ul className='grid gap-3'>
            {data.activeUsers.map((user) => (
              <Member key={user.id} user={user} />
            ))}
          </ul>
        </div>
      )}
    </aside>
  );
}

export function ForumHighlights() {
  const { data, isPending, refetch } = useQuery(forumOverviewOptions());
  return (
    <>
      <section aria-labelledby='sections-heading'>
        <div className='flex flex-wrap items-center justify-between gap-5 pt-4 pb-8'>
          <h2 id='sections-heading' className='text-xl font-bold lg:text-2xl'>
            {data?.postCount ? 'Популярные разделы' : 'Разделы форума'}
          </h2>
          <ViewAllLink href={AppRouter.posts.root} label='Все разделы' />
        </div>
        {isPending ? (
          <p role='status' className='text-gray-9e py-10'>
            Загружаем разделы…
          </p>
        ) : data ? (
          data.categories.length ? (
            <Categories categories={data.categories} />
          ) : (
            <p className='text-gray-9e'>Разделов пока нет.</p>
          )
        ) : (
          <LoadError
            message='Не удалось загрузить разделы и статистику.'
            retry={refetch}
          />
        )}
      </section>
      <section
        aria-labelledby='discussions-heading'
        className='mt-16 flex flex-col gap-6 xl:flex-row xl:items-start'
      >
        <LatestPosts />
        {data && <ForumSidebar data={data} />}
      </section>
    </>
  );
}

export function CommunityStats() {
  const { data } = useQuery(forumOverviewOptions());
  if (!data) return null;
  return (
    <section
      aria-labelledby='stats-heading'
      className='bg-gradient-purple-2 mt-16 flex flex-col gap-y-10 rounded-2xl px-5 py-12 md:px-12'
    >
      <h2
        id='stats-heading'
        className='text-center text-xl font-bold lg:text-4xl'
      >
        Наше сообщество в цифрах
      </h2>
      <ul className='grid grid-cols-2 gap-6 lg:grid-cols-4'>
        {counts(data).map(({ value, label }) => (
          <li key={label} className='flex flex-col items-center gap-3'>
            <span className='text-purple-86 text-3xl font-bold lg:text-5xl'>
              {value.toLocaleString('ru-RU')}
            </span>
            <span className='text-center sm:text-lg lg:text-xl'>{label}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function SiteName() {
  const site = useSiteSettings();
  return <>{site.name}</>;
}

export function HomeAction({ banner = false }: { banner?: boolean }) {
  const signedIn = useAuthStore(selectIsAuthenticated);
  const { posts, registration, name } = useSiteSettings();
  const browse = signedIn ? !posts : !registration;
  return (
    <>
      {banner && (
        <>
          <h2 id='cta-heading' className='mb-2 text-3xl font-bold lg:text-4xl'>
            {browse
              ? 'Что обсуждает сообщество?'
              : signedIn
                ? 'Есть чем поделиться?'
                : 'Готов стать частью ' + name + '?'}
          </h2>
          <p className='text-light mb-10'>
            {browse || !posts
              ? 'Читайте публикации участников и находите ответы на свои вопросы.'
              : 'Задайте вопрос, расскажите о своём опыте или начните обсуждение.'}
          </p>
        </>
      )}
      <Button
        href={
          browse
            ? AppRouter.posts.root
            : signedIn
              ? AppRouter.posts.new
              : AppRouter.auth.registration
        }
        size={banner ? 'md' : 'sm'}
        className='gap-x-3'
      >
        {browse
          ? 'Перейти на форум'
          : signedIn
            ? 'Создать пост'
            : banner
              ? 'Присоединиться'
              : 'Присоединиться к сообществу'}
        <BsArrowRight size={20} aria-hidden />
      </Button>
    </>
  );
}
