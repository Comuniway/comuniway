'use client';

import { useEffect, useRef } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';

import { usePostsList } from '../model/usePostsList';

import type { PostScope } from './PostsSection';
import { PostsListSkeleton } from './PostsSkeleton';

import { useTagFilter } from '@/features/filter-by-tag';
import { PostReactions } from '@/features/post-reactions';
import { readPostFilters } from '@/features/posts-filtration';

import { PostCard } from '@/entities/post';

import { cn } from '@/shared/lib/classNames';
import { formatCount } from '@/shared/lib/helpers/formatCount';
import { Pagination, searchTerm } from '@/shared/ui';

const tableGridClassName = cn(
  'flex flex-col *:not-first:text-center',
  'md:grid md:grid-cols-2 md:items-center',
  'lg:grid-cols-[45%_11.5rem_auto_auto]',
  '2xl:grid-cols-[52.5%_11.5rem_auto_auto]',
);

function pageUrl(path: string, search: URLSearchParams, page: number) {
  const params = new URLSearchParams(search);
  if (page === 1) params.delete('page');
  else params.set('page', String(page));
  return params.size ? `${path}?${params}` : path;
}

export function PostsList({ favorites = false, authorId, guides }: PostScope) {
  const results = useRef<HTMLElement>(null);
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { tags, toggle, clear } = useTagFilter();
  const requestedPage = Number(searchParams.get('page'));
  const page =
    Number.isSafeInteger(requestedPage) && requestedPage > 0
      ? requestedPage
      : 1;
  const q = searchTerm(searchParams);
  const category = searchParams.get('category') || undefined;
  const filters = favorites ? undefined : readPostFilters(searchParams);
  const { data, isPending, isError, refetch } = usePostsList(
    page,
    category,
    tags,
    { favorites, authorId, type: guides ? 'Гайд' : undefined, q },
    filters,
  );

  // Removing the final bookmark on a page can reduce the page count.
  useEffect(() => {
    if (!data || page <= data.totalPages) return;
    router.replace(pageUrl(pathname, searchParams, data.totalPages), {
      scroll: false,
    });
  }, [data, page, pathname, router, searchParams]);

  const loading = isPending || (!!data && page > data.totalPages);

  const handlePageChange = (nextPage: number) => {
    // Keep focus on the results while the old pagination is unmounted.
    results.current?.focus({ preventScroll: true });
    results.current?.scrollIntoView?.({ block: 'start', behavior: 'instant' });
    router.push(pageUrl(pathname, searchParams, nextPage), { scroll: false });
  };

  const renderBody = () => {
    if (isError || !data) {
      return (
        <div role='alert' className='text-gray-9e px-2.5 py-10 text-center'>
          Не удалось загрузить посты.{' '}
          <button
            type='button'
            className='text-pink-d5 hover:underline'
            onClick={() => void refetch()}
          >
            Повторить
          </button>
        </div>
      );
    }

    if (!data.posts.length) {
      return (
        <div role='status' className='text-gray-9e px-2.5 py-10 text-center'>
          {q ? (
            <p>По запросу «{q}» ничего не найдено.</p>
          ) : tags.length ? (
            <>
              <p>Постов со всеми выбранными тегами нет.</p>
              <button
                type='button'
                className='text-pink-d5 mt-3 hover:underline'
                onClick={clear}
              >
                Показать без тегов
              </button>
            </>
          ) : filters &&
            (filters.withoutComments || filters.period !== 'all') ? (
            <p>
              По выбранным фильтрам постов нет. Попробуйте изменить период или
              условия.
            </p>
          ) : favorites ? (
            <p>
              {category
                ? 'В этом разделе нет сохранённых постов.'
                : 'Нажмите на закладку у поста, чтобы добавить его в избранное.'}
            </p>
          ) : (
            <p>
              {category
                ? 'В этом разделе пока нет постов.'
                : authorId
                  ? 'Вы ещё не публиковали посты.'
                  : guides
                    ? 'Гайдов пока нет.'
                    : 'Постов пока нет.'}
            </p>
          )}
        </div>
      );
    }

    return (
      <ul aria-label={favorites ? 'Сохранённые посты' : 'Список постов'}>
        {data.posts.map((post) => (
          <li
            key={post.id}
            className={cn(
              'group relative px-2.5 py-5 transition',
              'not-last:border-b-gray-9e/10 not-last:border-b',
              'focus-within:ring focus-within:ring-white/80 focus-within:ring-inset',
            )}
          >
            <PostCard className={tableGridClassName} post={post}>
              <div className='flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1'>
                {post.stats && (
                  <PostReactions postId={post.id} stats={post.stats} compact />
                )}
                {post.tags.map((tag) => (
                  <button
                    type='button'
                    key={tag}
                    className='text-gray-9e hover:text-pink-d5 aria-pressed:text-pink-d5 max-w-full truncate py-1 text-sm hover:underline'
                    aria-pressed={tags.includes(tag)}
                    onClick={() => toggle(tag)}
                  >
                    #{tag}
                  </button>
                ))}
              </div>
            </PostCard>
          </li>
        ))}
      </ul>
    );
  };

  return (
    <section
      ref={results}
      aria-label={favorites ? 'Избранное' : 'Посты форума'}
      aria-busy={loading}
      tabIndex={-1}
      className='focus-visible:outline-purple-86 min-w-0 scroll-mt-24 rounded-[0.625rem] focus-visible:outline-2 focus-visible:outline-offset-2'
    >
      <span className='sr-only' role='status'>
        {data && !loading && data.totalPages > 1
          ? `Страница ${page} из ${data.totalPages}`
          : ''}
      </span>
      {loading ? (
        <PostsListSkeleton />
      ) : (
        <div className='border-gray-9e/10 bg-dark-1b/50 h-fit rounded-[0.625rem] border py-1.25'>
          <header
            className={cn(
              'text-gray-9e border-b-gray-9e/10 md:*:nth-child(2):inline border-b px-1.25 py-5 *:not-first:hidden md:*:nth-[n+2]:inline md:*:nth-[n+3]:hidden lg:*:nth-[n]:inline',
              tableGridClassName,
            )}
          >
            <span aria-live='polite'>
              {data
                ? formatCount(data.totalCount, 'пост', 'поста', 'постов')
                : 'Посты'}
            </span>
            <span>Категория</span>
            <span>Комментарии</span>
            <span>Просмотры</span>
          </header>
          {renderBody()}
        </div>
      )}
      {!loading && data && (
        <Pagination
          currentPage={page}
          totalPages={data.totalPages}
          onPageChange={handlePageChange}
        />
      )}
    </section>
  );
}
