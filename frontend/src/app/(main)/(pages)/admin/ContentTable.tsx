import {
  LuArrowDownWideNarrow,
  LuBookOpen,
  LuChevronRight,
  LuCircleHelp,
  LuEye,
  LuFiles,
  LuListFilter,
  LuLock,
  LuMessageCircle,
  LuMessageSquare,
  LuPin,
} from 'react-icons/lu';

import { categoryLabel } from '@/entities/category';

import type {
  AdminCategory,
  AdminPost,
  AdminPostPage,
} from '@/shared/api/generated';
import { cn } from '@/shared/lib/classNames';
import { ProfileAvatar } from '@/shared/ui';

const buckets = {
  all: 'Все',
  published: 'Опубликованные',
  review: 'На проверке',
  hidden: 'Скрытые',
} as const;
export type Visibility = keyof typeof buckets;
export type PostFilter = '' | 'pinned' | 'locked';

export function ContentFilters({
  data,
  visibility,
  select,
  oldest,
  sort,
  categories,
  category,
  changeCategory,
  state,
  changeState,
}: {
  data?: AdminPostPage;
  visibility: Visibility;
  select: (value: Visibility) => void;
  oldest: boolean;
  sort: () => void;
  categories: AdminCategory[];
  category: string;
  changeCategory: (value: string) => void;
  state: PostFilter;
  changeState: (s: PostFilter) => void;
}) {
  const total =
    data &&
    (data.published === undefined
      ? data.total
      : data.published + (data.review ?? 0) + (data.hidden ?? 0));
  const selected = category !== '' || state !== '';
  return (
    <>
      <div
        className='flex min-w-0 flex-wrap gap-2.5'
        role='group'
        aria-label='Видимость материала'
      >
        {(Object.keys(buckets) as Visibility[]).map((k) => (
          <button
            type='button'
            key={k}
            aria-pressed={visibility === k}
            onClick={() => select(k)}
            className='inline-flex min-h-11 items-center gap-2 rounded-[10px] border border-[#292d3f] bg-[#151925] px-3 text-sm font-semibold text-[#b7bbd0] hover:border-[#7641c7] aria-pressed:border-[#7641c7] aria-pressed:bg-[#2c2049] aria-pressed:text-[#c1a1ff] 2xl:min-h-[46px] 2xl:px-[15px] 2xl:text-[15px]'
          >
            {buckets[k]}
            <span className='min-w-4 text-sm tabular-nums'>
              {k === 'all' ? total : data?.[k]}
            </span>
          </button>
        ))}
      </div>
      <div className='flex min-w-0 items-center gap-2 sm:ml-auto'>
        <details className='group relative'>
          <summary
            className={cn(
              'grid size-11 cursor-pointer list-none place-content-center rounded-[10px] border border-[#292d3f] bg-[#151925] text-[#b7bbd0] group-open:border-[#7641c7] hover:border-[#7641c7] [&::-webkit-details-marker]:hidden',
              selected && 'border-[#7641c7] bg-[#2c2049] text-[#c1a1ff]',
            )}
            title='Дополнительные фильтры'
          >
            <LuListFilter aria-hidden size={19} />
            <span className='sr-only'>Дополнительные фильтры</span>
          </summary>
          <div className='absolute top-full left-0 z-10 mt-2 grid w-64 gap-3 rounded-xl border border-[#35394c] bg-[#151925] p-4 text-sm shadow-lg sm:right-0 sm:left-auto'>
            <label className='grid gap-1.5'>
              Раздел
              <select
                value={category}
                onChange={(e) => changeCategory(e.target.value)}
                className='min-h-11 min-w-0 rounded-lg bg-[#101320] px-2'
              >
                <option value=''>Все разделы</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {categoryLabel(c.name)}
                  </option>
                ))}
              </select>
            </label>
            <label className='grid gap-1.5'>
              Состояние поста
              <select
                value={state}
                onChange={(e) => changeState(e.target.value as PostFilter)}
                className='min-h-11 min-w-0 rounded-lg bg-[#101320] px-2'
              >
                <option value=''>Все посты</option>
                <option value='pinned'>Закреплённые</option>
                <option value='locked'>Закрытые</option>
              </select>
            </label>
            <button
              type='button'
              className='min-h-10 rounded-lg bg-[#2c2049] text-[#c1a1ff]'
              onClick={(event) => {
                const parent = event.currentTarget.closest('details');
                if (parent) {
                  parent.open = false;
                  parent.querySelector('summary')?.focus();
                }
              }}
            >
              Готово
            </button>
          </div>
        </details>
        <button
          type='button'
          onClick={sort}
          title={
            oldest
              ? 'Сортировать от новых к старым'
              : 'Сортировать от старых к новым'
          }
          aria-pressed={oldest}
          className='flex min-h-[50px] grow items-center gap-3 rounded-[10px] border border-[#292d3f] bg-[#151925] px-4 text-sm font-medium text-[#b7bbd0] hover:border-[#7641c7] 2xl:min-w-[225px] 2xl:text-base'
        >
          <LuArrowDownWideNarrow
            aria-hidden
            size={19}
            className={oldest ? 'rotate-180' : ''}
          />
          {oldest ? 'Сначала старые' : 'Сначала новые'}
        </button>
      </div>
    </>
  );
}

export function MaterialStatus({ item }: { item: AdminPost }) {
  return (
    <span
      className={cn(
        'inline-flex min-h-[30px] w-fit items-center gap-2 rounded-[9px] px-3 text-sm font-semibold before:size-1.5 before:rounded-full before:bg-current',
        item.hidden
          ? 'bg-[#fa829c]/10 text-[#fa829c]'
          : item.reportId
            ? 'bg-[#f2b769]/10 text-[#f2b769]'
            : 'bg-[#62dbaf]/10 text-[#62dbaf]',
      )}
    >
      {item.hidden ? 'Скрыто' : item.reportId ? 'На проверке' : 'Опубликовано'}
    </span>
  );
}
const formatter = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});
const number = new Intl.NumberFormat('ru-RU');
export function MaterialMeta({ item }: { item: AdminPost }) {
  return (
    <span className='block truncate text-sm leading-[25px] font-medium text-[#a2a9c0]'>
      {!item.commentId && item.postType && item.postType + ' · '}№{' '}
      {item.commentId ?? item.id} ·{' '}
      <time dateTime={item.createdAt}>
        {formatter.format(new Date(item.createdAt))}
      </time>
    </span>
  );
}
export function ActivityCounts({
  item,
  full = false,
}: {
  item: AdminPost;
  full?: boolean;
}) {
  return (
    <span
      className={cn(
        'flex flex-wrap items-center gap-x-4 gap-y-1 text-[15px] font-medium text-[#b7bbd0] 2xl:gap-x-8',
        full && 'md:gap-x-16',
      )}
    >
      <span className='inline-flex items-center gap-2'>
        <LuEye aria-hidden size={18} className='text-[#a2a9c0]' />
        <span className={full ? '' : 'sr-only'}>Просмотры поста</span>
        {item.views === undefined ? '—' : number.format(item.views)}
      </span>
      <span className='inline-flex items-center gap-2'>
        <LuMessageCircle aria-hidden size={17} className='text-[#a2a9c0]' />
        <span className={full ? '' : 'sr-only'}>Ответы на пост</span>
        {item.replies === undefined ? '—' : number.format(item.replies)}
      </span>
    </span>
  );
}
const grid =
  '@min-[66.25rem]:grid-cols-[minmax(0,528fr)_minmax(0,256fr)_minmax(0,251fr)_minmax(0,240fr)_minmax(150px,170fr)_32px] @min-[66.25rem]:items-center @min-[66.25rem]:gap-0 @min-[66.25rem]:px-6';
const badge = [
  'text-[#c1a1ff]',
  'text-[#79b5f7]',
  'text-[#62dbaf]',
  'text-[#f2b769]',
];

export function ContentTable({
  data,
  categories,
  comments,
  open,
}: {
  data: AdminPostPage;
  categories: AdminCategory[];
  comments: boolean;
  open: (item: AdminPost) => void;
}) {
  return (
    <div className='@container overflow-hidden rounded-2xl border border-[#292d3f] bg-[#151925]'>
      <div
        className={cn(
          grid,
          'hidden min-h-[65px] border-b border-[#292d3f] text-[15px] font-semibold text-[#a2a9c0] @min-[66.25rem]:grid',
        )}
      >
        <span>{comments ? 'Комментарий' : 'Пост'}</span>
        <span>Автор</span>
        <span>{comments ? 'Публикация' : 'Категория'}</span>
        <span>{comments ? 'Активность поста' : 'Просмотры и ответы'}</span>
        <span>Видимость</span>
      </div>
      <ul>
        {data.items.map((item) => {
          const c = categories.find((c) => c.id === item.categoryId);
          const Icon = comments
            ? LuMessageSquare
            : item.postType === 'Гайд'
              ? LuBookOpen
              : item.postType === 'Вопрос'
                ? LuCircleHelp
                : LuFiles;
          const title = comments ? item.excerpt : item.title;
          return (
            <li
              key={item.commentId ?? item.id}
              className='border-b border-[#292d3f]'
            >
              <button
                type='button'
                onClick={() => open(item)}
                className={cn(
                  grid,
                  'grid min-h-[102px] w-full grid-cols-1 items-center gap-3 p-4 text-left leading-6 text-[#f8f9fe] transition-colors hover:bg-[#221d35] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-violet-400 @min-[30.625rem]:grid-cols-2',
                )}
              >
                <span className='flex min-w-0 items-center gap-3 @min-[30.625rem]:col-span-2 @xl:gap-[19px] @min-[66.25rem]:col-auto @min-[66.25rem]:pr-4'>
                  <span
                    className={cn(
                      'grid shrink-0 place-items-center rounded-[10px] bg-[#c1a1ff]/10 text-[#c1a1ff]',
                      comments
                        ? 'size-[38px]'
                        : 'h-[50px] w-[58px] @xl:h-[58px] @xl:w-[78px]',
                    )}
                  >
                    <Icon size={comments ? 18 : 26} aria-hidden />
                  </span>
                  <span className='grid min-w-0 gap-1'>
                    <span className='flex min-w-0 items-center gap-1.5 text-[17px] leading-[29px] font-semibold'>
                      <span className='truncate'>{title}</span>
                      {item.pinned && (
                        <LuPin
                          className='shrink-0'
                          size={15}
                          aria-label='Пост закреплён'
                        />
                      )}
                      {item.locked && (
                        <LuLock
                          className='shrink-0'
                          size={15}
                          aria-label='Обсуждение закрыто'
                        />
                      )}
                    </span>
                    <MaterialMeta item={item} />
                  </span>
                </span>
                <span className='flex min-w-0 items-center gap-3 pr-3 font-medium'>
                  <ProfileAvatar
                    authorName={item.author}
                    avatarUrl={item.avatarUrl}
                    width={36}
                    height={36}
                    className='size-9 shrink-0'
                  />
                  <span className='truncate'>{item.author}</span>
                </span>
                <span className='flex min-w-0 items-center gap-3 text-[15px] font-medium text-[#b7bbd0] @min-[66.25rem]:pr-3'>
                  {!comments && (
                    <span
                      className={cn(
                        'size-2 shrink-0 rounded-full bg-current',
                        badge[item.categoryId % badge.length],
                      )}
                    />
                  )}
                  <span className='line-clamp-2 wrap-anywhere'>
                    {comments
                      ? item.title
                      : c
                        ? categoryLabel(c.name)
                        : 'Раздел №' + item.categoryId}
                  </span>
                </span>
                <ActivityCounts item={item} />
                <MaterialStatus item={item} />
                <LuChevronRight
                  size={17}
                  className='hidden justify-self-end text-[#a2a9c0] @min-[66.25rem]:block'
                  aria-hidden
                />
              </button>
            </li>
          );
        })}
      </ul>
      {data.total === 0 && (
        <div
          role='status'
          className='grid min-h-56 place-content-center justify-items-center gap-3 border-b border-[#292d3f] p-5 text-center text-[#a2a9c0]'
        >
          {comments ? (
            <LuMessageSquare size={28} aria-hidden />
          ) : (
            <LuFiles size={28} aria-hidden />
          )}
          <p className='text-lg font-semibold text-[#f8f9fe]'>
            {comments ? 'Комментарии не найдены' : 'Посты не найдены'}
          </p>
          <p className='text-sm'>Проверьте запрос и выбранные фильтры.</p>
        </div>
      )}
      <div className='flex min-h-[55px] flex-wrap items-center justify-between gap-2 px-6 py-3 text-[15px] font-medium text-[#a2a9c0]'>
        <span>
          Показано {data.items.length} из {data.total}
        </span>
        {data.total > 0 && (
          <span className='text-sm'>
            Выберите {comments ? 'комментарий' : 'пост'}, чтобы открыть
            материалы
          </span>
        )}
      </div>
    </div>
  );
}
