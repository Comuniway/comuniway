import { useEffect, useRef, useState } from 'react';
import { LuListChecks, LuUndo2, LuUserRound } from 'react-icons/lu';
import { useQuery } from '@tanstack/react-query';

import { ListResults, SearchBox, useListSearch } from './AdminCollection';
import { pageSize, useAdminQueries } from './model';
import {
  actionLabels,
  card,
  kinds,
  type PreviewAction,
  primaryButton,
  selectTarget,
} from './moderationModel';
import { accountDate, selectStyle, softButton } from './userModel';

import {
  type AdminItem,
  adminItemsList,
  type AdminSelection,
} from '@/shared/api/generated';
import { cn } from '@/shared/lib/classNames';

const sameItem = (x: AdminItem, y: AdminItem) =>
  x.kind === y.kind && x.id === y.id;
const periods = [
  [1, 'час'],
  [6, '6 часов'],
  [24, 'сутки'],
  [72, '3 дня'],
  [168, '7 дней'],
  [720, '30 дней'],
] as const;

function SelectItems({
  action,
  preview,
}: {
  action: AdminSelection['action'];
  preview: PreviewAction;
}) {
  const search = useListSearch();
  const { key, privateQuery } = useAdminQueries();
  const [kind, setKind] = useState<AdminItem['kind'] | ''>('');
  const [selected, setSelected] = useState<AdminItem[]>([]);
  const [author, setAuthor] = useState<AdminItem | null>(null);
  const [hours, setHours] = useState(24);
  const periodField = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    if (author) periodField.current?.focus();
  }, [author]);
  const query = {
    action,
    kind: kind || undefined,
    q: search.query || undefined,
    page: search.page,
    limit: pageSize,
  };
  const list = useQuery({
    ...privateQuery,
    queryKey: [...key, 'moderation-items', query],
    enabled: !search.waiting,
    queryFn: async ({ signal }) =>
      (
        await adminItemsList({
          query,
          signal,
          throwOnError: true,
          cache: 'no-store',
        })
      ).data,
  });
  const page = list.data?.items ?? [];
  const checked = (item: AdminItem) => selected.some((x) => sameItem(x, item));
  const all = page.length > 0 && page.every(checked);
  function change(items: AdminItem[], on: boolean) {
    const others = selected.filter((x) => !items.some((y) => sameItem(x, y)));
    setSelected(on ? [...others, ...items] : others);
    setAuthor(null);
  }
  return (
    <div className='grid min-w-0 gap-4'>
      <div className='flex min-w-0 flex-col gap-3 sm:flex-row'>
        <SearchBox
          search={search}
          placeholder='Автор, номер или фрагмент текста'
        />
        {action !== 'dismiss' && (
          <select
            className={selectStyle}
            value={kind}
            aria-label='Тип материала'
            onChange={(e) => {
              setKind(e.target.value as typeof kind);
              search.setPage(1);
            }}
          >
            <option value=''>Посты и комментарии</option>
            <option value='post'>Посты</option>
            <option value='comment'>Комментарии</option>
          </select>
        )}
      </div>
      {author ? (
        <div className={card + ' border-violet-400/30'}>
          <div className='flex flex-wrap items-center justify-between gap-3'>
            <p className='text-sm font-semibold wrap-anywhere'>
              Все посты и комментарии @{author.author} за последние
            </p>
            <select
              className={selectStyle}
              ref={periodField}
              aria-label='Период публикаций автора'
              value={hours}
              onChange={(e) => setHours(Number(e.target.value))}
            >
              {periods.map(([n, name]) => (
                <option key={n} value={n}>
                  {name}
                </option>
              ))}
            </select>
          </div>
          <p className='text-sm text-slate-400'>
            В выборку попадут все разделы, независимо от текущего поиска и типа
            материала. Уже скрытые записи пропускаются.
          </p>
          <div className='flex flex-wrap gap-2'>
            <button
              type='button'
              className={primaryButton}
              onClick={() =>
                preview({ action: 'hide', authorId: author.authorId, hours })
              }
            >
              Просмотреть записи автора
            </button>
            <button
              type='button'
              className={softButton}
              onClick={() => setAuthor(null)}
            >
              Снять выбор автора
            </button>
          </div>
        </div>
      ) : (
        <div className='flex flex-wrap items-center justify-between gap-3'>
          <p role='status' className='text-sm text-slate-300'>
            Выбрано {selected.length} из 100 · Найдено {list.data?.total ?? '…'}
          </p>
          <div className='flex flex-wrap gap-2'>
            {selected.length > 0 && (
              <button
                type='button'
                className={softButton}
                onClick={() => setSelected([])}
              >
                Сбросить выбор
              </button>
            )}
            <button
              type='button'
              className={primaryButton}
              disabled={!selected.length}
              onClick={() =>
                preview({ action, targets: selected.map(selectTarget) })
              }
            >
              <LuListChecks aria-hidden />
              Предпросмотр
            </button>
          </div>
        </div>
      )}
      <ListResults
        search={search}
        total={list.data?.total}
        error={list.error}
        retry={() => void list.refetch()}
      >
        <div className='bg-dark-1b min-w-0 divide-y divide-white/10 rounded-2xl border border-white/[0.08]'>
          <label className='flex min-h-12 cursor-pointer items-center gap-3 px-4 text-sm text-slate-300 sm:px-6'>
            <input
              type='checkbox'
              className='size-5 accent-violet-500'
              checked={all}
              disabled={
                !all &&
                selected.length + page.filter((item) => !checked(item)).length >
                  100
              }
              onChange={(e) => change(page, e.target.checked)}
            />
            Выбрать всю страницу
          </label>
          {page.map((item) => (
            <div
              key={item.kind + item.id}
              className={cn(
                'grid min-w-0 gap-3 px-4 py-4 sm:px-6',
                checked(item) && 'bg-violet-400/[0.05]',
              )}
            >
              <label className='flex min-w-0 cursor-pointer items-start gap-3'>
                <input
                  type='checkbox'
                  className='mt-1 size-5 shrink-0 accent-violet-500'
                  aria-label={
                    'Выбрать ' + kinds[item.kind].toLowerCase() + ' №' + item.id
                  }
                  checked={checked(item)}
                  disabled={!checked(item) && selected.length === 100}
                  onChange={(e) => change([item], e.target.checked)}
                />
                <span className='grid min-w-0 flex-1 gap-1 text-sm leading-6 wrap-anywhere'>
                  <span className='flex flex-wrap justify-between gap-x-3 text-slate-400'>
                    <span>
                      {kinds[item.kind]} №{item.id} · @{item.author}
                      {item.parentHidden ? ' · Пост скрыт' : ''}
                    </span>
                    <time dateTime={item.createdAt}>
                      {accountDate(item.createdAt)}
                    </time>
                  </span>
                  <strong className='font-semibold'>{item.title}</strong>
                  <span className='line-clamp-3 whitespace-pre-line text-slate-300'>
                    {item.excerpt}
                  </span>
                </span>
              </label>
              {action === 'hide' && (
                <button
                  type='button'
                  className='flex min-h-10 items-center gap-2 pl-8 text-left text-sm wrap-anywhere text-violet-300 hover:text-violet-200'
                  onClick={() => {
                    setAuthor(item);
                    setSelected([]);
                  }}
                >
                  <LuUserRound aria-hidden />
                  Все записи @{item.author} за период…
                </button>
              )}
              {action === 'restore' && item.batchId && (
                <button
                  type='button'
                  className='flex min-h-10 items-center gap-2 pl-8 text-left text-sm text-violet-300'
                  onClick={() =>
                    preview({ action: 'restore', batchId: item.batchId })
                  }
                >
                  <LuUndo2 aria-hidden />
                  Восстановить операцию №{item.batchId}…
                </button>
              )}
            </div>
          ))}
        </div>
      </ListResults>
    </div>
  );
}

export default function BulkActions({ preview }: { preview: PreviewAction }) {
  const [action, setAction] = useState<AdminSelection['action']>('hide');
  return (
    <section aria-label='Выбор записей' className='grid min-w-0 gap-4'>
      <div className='grid items-center gap-3 md:grid-cols-[1fr_auto]'>
        <div className='grid gap-1'>
          <h3 className='text-lg font-semibold'>Массовые действия</h3>
          <p className='text-sm leading-6 text-slate-400'>
            Выберите до 100 записей. Перед подтверждением вы увидите полный
            список и последствия операции.
          </p>
        </div>
        <select
          aria-label='Действие с записями'
          className={selectStyle}
          value={action}
          onChange={(e) => setAction(e.target.value as typeof action)}
        >
          {Object.entries(actionLabels).map(([v, name]) => (
            <option key={v} value={v}>
              {name}
            </option>
          ))}
        </select>
      </div>
      <SelectItems key={action} action={action} preview={preview} />
    </section>
  );
}
