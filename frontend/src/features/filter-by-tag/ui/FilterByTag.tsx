'use client';

import { useState } from 'react';
import { LuChevronDown, LuSearch } from 'react-icons/lu';
import { useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';

import { useTagFilter } from '../model/useTagFilter';

import { useViewerId } from '@/entities/session';

import { tagsList } from '@/shared/api/generated';
import { tagsListQueryKey } from '@/shared/api/generated/@tanstack/react-query.gen';
import { cn } from '@/shared/lib/classNames';
import { searchTerm } from '@/shared/ui';

const POPULAR_COUNT = 8;
const tagCounts = z.array(
  z.object({ name: z.string().min(1), postCount: z.int().nonnegative() }),
);

export function FilterByTag({
  favorites = false,
  authorId,
  guides,
}: {
  favorites?: boolean;
  authorId?: number;
  guides?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const [search, setSearch] = useState('');
  const params = useSearchParams();
  const category = params.get('category') || undefined;
  const { tags, toggle } = useTagFilter();
  const viewerId = useViewerId();
  const query = {
    category,
    favorites,
    authorId,
    type: guides ? ('Гайд' as const) : undefined,
    q: searchTerm(params),
  };
  const {
    data = [],
    isPending,
    isError,
    refetch,
  } = useQuery({
    queryKey: [...tagsListQueryKey({ query }), favorites ? viewerId : null],
    queryFn: async ({ signal }) => {
      const { data } = await tagsList({ query, signal, throwOnError: true });
      return tagCounts.parse(data);
    },
    enabled: !favorites || !!viewerId,
    meta: { viewerId: favorites ? viewerId : null },
  });

  if (isPending)
    return (
      <p role='status' className='text-gray-9e py-4 text-sm'>
        Загружаем теги…
      </p>
    );
  if (isError)
    return (
      <button
        className='text-pink-d5 py-3 text-left'
        type='button'
        onClick={() => void refetch()}
      >
        Загрузить теги повторно
      </button>
    );
  if (!data.length) return null;

  const canExpand = data.length > POPULAR_COUNT;
  const showAll = canExpand && expanded;
  const term = search.trim().toLowerCase().replace(/^#/, '');
  const visible = showAll
    ? data.filter((tag) => tag.name.includes(term))
    : data.slice(0, POPULAR_COUNT);

  return (
    <section
      aria-label='Фильтр по тегам'
      className='xl:border-gray-9e/10 xl:bg-dark-1b/50 grid min-w-0 grid-cols-1 gap-3 xl:rounded-[1.25rem] xl:border xl:px-4 xl:py-5'
    >
      <div className='flex items-center justify-between gap-2'>
        <h2 className='font-semibold xl:text-lg'>
          {favorites
            ? 'Теги избранного'
            : showAll
              ? 'Все теги'
              : 'Популярные теги'}
        </h2>
        {canExpand && (
          <button
            type='button'
            aria-expanded={showAll}
            aria-controls='post-tag-list'
            className='text-pink-d5 flex shrink-0 items-center gap-1 py-1 text-sm hover:underline'
            onClick={() => {
              setExpanded(!showAll);
              setSearch('');
            }}
          >
            {showAll ? 'Свернуть' : 'Все теги'}
            <LuChevronDown
              size={16}
              className={cn(showAll && 'rotate-180')}
              aria-hidden
            />
          </button>
        )}
      </div>
      {showAll && (
        <label className='border-gray-9e/20 focus-within:border-purple-86 flex items-center gap-2 rounded-lg border px-3 py-2'>
          <LuSearch size={16} className='text-gray-9e shrink-0' aria-hidden />
          <input
            type='search'
            aria-label='Поиск по тегам'
            placeholder='Найти тег'
            className='min-w-0 grow bg-transparent text-sm outline-none'
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
      )}
      <ul
        id='post-tag-list'
        className={cn(
          'custom-scrollbar flex gap-2 xl:grid xl:grid-cols-1 xl:gap-1',
          showAll
            ? 'max-h-80 flex-wrap overflow-y-auto pr-1'
            : 'overflow-x-auto pb-1 max-xl:*:shrink-0',
        )}
      >
        {visible.map(({ name, postCount }) => (
          <li key={name} className='max-w-full min-w-0'>
            <button
              type='button'
              onClick={() => toggle(name)}
              aria-pressed={tags.includes(name)}
              className='text-gray-9e border-gray-9e/15 hover:bg-purple-67/10 hover:text-pink-d5 aria-pressed:border-purple-67/50 aria-pressed:bg-purple-67/15 aria-pressed:text-pink-d5 flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-sm transition-colors xl:border-transparent xl:py-2'
            >
              <span className='truncate'>#{name}</span>
              <span className='shrink-0 tabular-nums'>{postCount}</span>
            </button>
          </li>
        ))}
      </ul>
      {!visible.length && (
        <p role='status' className='text-gray-9e text-sm'>
          Тег не найден
        </p>
      )}
    </section>
  );
}
