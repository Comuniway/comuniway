'use client';

import { Suspense } from 'react';
import { LuHeart, LuMessageSquare, LuNewspaper } from 'react-icons/lu';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';

import { RoleBadge } from '@/entities/user';

import { membersListOptions } from '@/shared/api/generated/@tanstack/react-query.gen';
import { AppRouter } from '@/shared/config/app-router';
import {
  usePageNavigation,
  usePageNumber,
} from '@/shared/hooks/usePageNavigation';
import { formatCount } from '@/shared/lib/helpers/formatCount';
import { formatInt } from '@/shared/lib/helpers/formatInt';
import {
  Bone,
  Button,
  Container,
  Pagination,
  ProfileAvatar,
  SearchForm,
  searchTerm,
  Tile,
} from '@/shared/ui';

const limit = 18;
function LoadingMembers() {
  return (
    <div role='status' className='grid gap-4 md:grid-cols-2 xl:grid-cols-3'>
      <span className='sr-only'>Загрузка участников…</span>
      {[1, 2, 3, 4, 5, 6].map((key) => (
        <Bone key={key} className='h-40 rounded-2xl' />
      ))}
    </div>
  );
}

function Directory() {
  const params = useSearchParams();
  const q = searchTerm(params);
  const page = usePageNumber();
  const sortBy = params.get('sortBy') === 'active' ? 'active' : 'newest';
  const { data, isPending, isError, refetch } = useQuery(
    membersListOptions({ query: { q, page, limit, sortBy } }),
  );
  const nav = usePageNavigation(page, data?.total, limit);
  const sortLink = (order: string) => {
    const next = new URLSearchParams(params);
    next.delete('page');
    next.set('sortBy', order);
    return `${AppRouter.participants}?${next}`;
  };
  return (
    <>
      <SearchForm
        id='members-search'
        label='Поиск участников'
        placeholder='Имя или никнейм'
      />
      <div className='flex flex-wrap items-center gap-3'>
        <Button
          href={sortLink('newest')}
          aria-current={sortBy === 'newest' ? 'page' : undefined}
          color={sortBy === 'newest' ? 'purple' : 'bordered'}
          size='sm'
        >
          Новые
        </Button>
        <Button
          href={sortLink('active')}
          aria-current={sortBy === 'active' ? 'page' : undefined}
          color={sortBy === 'active' ? 'purple' : 'bordered'}
          size='sm'
        >
          По активности
        </Button>
        {data && (
          <p role='status' className='text-gray-9e sm:ml-auto'>
            {formatCount(data.total, 'участник', 'участника', 'участников')}
          </p>
        )}
      </div>
      {isPending ? (
        <LoadingMembers />
      ) : isError || !data ? (
        <Tile role='alert'>
          Не удалось загрузить участников.{' '}
          <button
            className='text-pink-d5 hover:underline'
            type='button'
            onClick={() => void refetch()}
          >
            Повторить
          </button>
        </Tile>
      ) : !data.members.length ? (
        <Tile role='status'>
          {q
            ? 'По этому запросу участники не найдены.'
            : 'На форуме пока нет участников.'}
        </Tile>
      ) : (
        <ul
          aria-label='Участники форума'
          className='grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3'
        >
          {data.members.map(
            ({
              author,
              postsCount,
              commentsCount,
              likesReceived,
              contributions,
              description,
            }) => {
              const name = author.displayName || author.username;
              return (
                <li key={author.id}>
                  <Link
                    className='group block h-full rounded-2xl'
                    href={AppRouter.user.getRoute(String(author.id))}
                  >
                    <Tile className='group-hover:border-purple-86 flex h-full flex-col gap-4 transition-colors'>
                      <div className='flex items-center gap-3'>
                        <ProfileAvatar
                          authorName={name}
                          avatarUrl={author.avatarUrl}
                          width={60}
                          height={60}
                          className='size-15 shrink-0'
                        />
                        <div className='grid min-w-0 grid-cols-1 justify-items-start gap-1'>
                          <h2 className='group-hover:text-purple-86 max-w-full truncate text-lg font-semibold'>
                            {name}
                          </h2>
                          <p className='text-gray-9e max-w-full truncate text-sm'>
                            @{author.username}
                          </p>
                          <RoleBadge role={author.role} />
                        </div>
                      </div>
                      {sortBy === 'active' ? (
                        <p className='text-gray-9e text-sm'>
                          {formatCount(
                            contributions,
                            'публикация',
                            'публикации',
                            'публикаций',
                          )}{' '}
                          за 30 дней с учётом комментариев
                        </p>
                      ) : (
                        description && (
                          <p className='text-gray-9e line-clamp-2 text-sm wrap-anywhere'>
                            {description}
                          </p>
                        )
                      )}
                      <dl className='border-gray-9e/15 text-gray-9e mt-auto flex flex-wrap gap-5 border-t pt-4 text-sm'>
                        {(
                          [
                            [LuNewspaper, 'Посты', postsCount],
                            [LuMessageSquare, 'Комментарии', commentsCount],
                            [LuHeart, 'Получено лайков', likesReceived],
                          ] as const
                        ).map(([Icon, label, count]) => (
                          <div
                            key={label}
                            title={label}
                            className='flex items-center gap-2'
                          >
                            <dt>
                              <Icon aria-hidden />
                              <span className='sr-only'>{label}</span>
                            </dt>
                            <dd>{formatInt(count)}</dd>
                          </div>
                        ))}
                      </dl>
                    </Tile>
                  </Link>
                </li>
              );
            },
          )}
        </ul>
      )}
      <Pagination {...nav} label='Страницы участников' />
    </>
  );
}

export default function ParticipantsPage() {
  return (
    <Container className='grid min-w-0 grid-cols-1 gap-6 py-10 md:gap-8 md:py-14'>
      <h1 className='text-4xl font-semibold'>Участники</h1>
      <Suspense fallback={<LoadingMembers />}>
        <Directory />
      </Suspense>
    </Container>
  );
}
