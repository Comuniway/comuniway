import { useState } from 'react';
import {
  LuChevronRight,
  LuEye,
  LuFiles,
  LuFolderOpen,
  LuHash,
} from 'react-icons/lu';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';

import { useAdminQueries } from './model';

import { categoryLabel } from '@/entities/category';

import { type AdminCategory, tagsList } from '@/shared/api/generated';
import { cn } from '@/shared/lib/classNames';

type Entry = {
  name: string;
  postCount: number;
  description?: string;
  id?: number;
};

export default function ContentDirectory({
  categories,
  tags,
  browse,
  manage,
}: {
  categories: AdminCategory[];
  tags: boolean;
  browse: (entry: Entry) => void;
  manage: () => void;
}) {
  const { privateQuery, key, viewerId } = useAdminQueries();
  const list = useQuery({
    ...privateQuery,
    queryKey: [...key, 'content-tags'],
    enabled: tags && !!viewerId,
    queryFn: async ({ signal }) =>
      (await tagsList({ signal, cache: 'no-store', throwOnError: true })).data,
  });
  const [name, setName] = useState('');
  const items: Entry[] = tags ? (list.data ?? []) : categories;
  const current = items.find((c) => c.name === name) ?? items[0];
  const Icon = tags ? LuHash : LuFolderOpen;
  const label = (c: Entry) => (tags ? '#' + c.name : categoryLabel(c.name));
  const panel =
    'min-w-0 overflow-hidden rounded-2xl border border-[#292d3f] bg-[#151925]';
  const title =
    'flex min-h-[78px] flex-wrap items-center justify-between gap-2 border-b border-[#292d3f] px-5 py-3 text-[21px] font-semibold sm:px-[26px]';
  if (tags && list.isError)
    return (
      <div role='alert'>
        Не удалось загрузить теги.{' '}
        <button
          className='text-[#c1a1ff]'
          type='button'
          onClick={() => void list.refetch()}
        >
          Повторить
        </button>
      </div>
    );
  if (tags && list.isPending) return <p role='status'>Загрузка тегов…</p>;
  if (!current)
    return (
      <p role='status' className={cn(panel, 'p-8 text-center text-[#b7bbd0]')}>
        Пока нет тегов в опубликованных постах
      </p>
    );
  return (
    <div className='grid min-w-0 gap-5 xl:grid-cols-[minmax(0,641fr)_minmax(0,866fr)]'>
      <div className={panel}>
        <h2 className={title}>
          {tags ? 'Основные теги' : 'Категории'}
          {!tags && (
            <button
              type='button'
              className='min-h-11 rounded-[10px] bg-[#8632f4] px-5 text-[15px] hover:bg-violet-600'
              onClick={manage}
            >
              Управление разделами
            </button>
          )}
        </h2>
        <ul className='grid max-h-80 gap-3 overflow-y-auto p-4 xl:max-h-[700px] xl:py-6'>
          {items.map((c) => (
            <li className='min-w-0' key={c.name}>
              <button
                type='button'
                aria-pressed={c === current}
                onClick={() => setName(c.name)}
                className='flex min-h-[101px] w-full items-center gap-4 rounded-xl border border-[#292d3f] bg-[#121521] px-4 text-left hover:border-[#7143b6] aria-pressed:border-[#7143b6] aria-pressed:bg-[#281f42]'
              >
                <span className='grid size-[50px] shrink-0 place-items-center rounded-[10px] bg-[#c1a1ff]/10 text-[#c1a1ff]'>
                  <Icon size={20} aria-hidden />
                </span>
                <span className='grid min-w-0 grow gap-1'>
                  <span className='truncate text-lg font-semibold'>
                    {label(c)}
                  </span>
                  <span className='text-[15px] text-[#a2a9c0]'>
                    Постов {c.postCount}
                  </span>
                </span>
                <LuChevronRight
                  size={17}
                  aria-hidden
                  className='shrink-0 text-[#b7bbd0]'
                />
              </button>
            </li>
          ))}
        </ul>
      </div>
      <div className={panel}>
        <h2 className={title}>
          {tags ? 'Информация о теге' : 'Настройки категории'}
        </h2>
        <div className='grid gap-6 p-5 sm:p-[27px]'>
          <div className='flex items-center gap-4'>
            <span className='grid size-14 shrink-0 place-items-center rounded-xl bg-[#c1a1ff]/10 text-[#c1a1ff]'>
              <Icon size={22} aria-hidden />
            </span>
            <div className='min-w-0'>
              <h3 className='text-[23px] font-semibold wrap-anywhere'>
                {label(current)}
              </h3>
              <span className='text-[15px] text-[#a2a9c0]'>
                Постов {current.postCount}
              </span>
            </div>
          </div>
          {!tags && (
            <div className='grid gap-3'>
              <h4 className='font-semibold text-[#a2a9c0]'>Описание</h4>
              <p className='min-h-[99px] rounded-[10px] border border-[#292d3f] bg-[#0e1019] p-4 leading-[25px] wrap-anywhere text-[#b7bbd0]'>
                {current.description || 'Описание не добавлено'}
              </p>
            </div>
          )}
          <p className='flex items-start gap-3 text-[15px] text-[#b7bbd0]'>
            <LuEye className='mt-0.5 shrink-0' size={18} aria-hidden />
            {tags
              ? 'Количество учитывает опубликованные посты.'
              : 'Раздел доступен при создании поста.'}
          </p>
          <div className='grid gap-3 border-t border-[#292d3f] pt-6'>
            {tags ? (
              <Link
                target='_blank'
                rel='noopener noreferrer'
                href={'/posts?tags=' + encodeURIComponent(current.name)}
                className='flex min-h-[76px] items-center gap-3 rounded-xl border border-[#292d3f] bg-[#121521] px-4 font-semibold hover:border-[#7143b6]'
              >
                <LuFiles size={19} aria-hidden className='text-[#c1a1ff]' />
                Смотреть посты с тегом
                <LuChevronRight className='ml-auto' aria-hidden />
              </Link>
            ) : (
              <button
                type='button'
                onClick={() => browse(current)}
                className='flex min-h-[76px] items-center gap-3 rounded-xl border border-[#292d3f] bg-[#121521] px-4 font-semibold hover:border-[#7143b6]'
              >
                <LuFiles size={19} aria-hidden className='text-[#c1a1ff]' />
                Смотреть посты
                <LuChevronRight className='ml-auto' aria-hidden />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
