import { useState } from 'react';
import {
  LuArchive,
  LuChartColumn,
  LuFolderSearch,
  LuImages,
  LuSlidersHorizontal,
} from 'react-icons/lu';
import { useQuery } from '@tanstack/react-query';

import { ListResults, SearchBox, useListSearch } from './AdminCollection';
import MediaDialog, { type MediaChoice } from './MediaDialog';
import MediaPreview, {
  fileSize,
  formats,
  places,
  states,
} from './MediaPreview';
import { MediaStats, MediaSummary } from './MediaStats';
import { useAdminQueries } from './model';
import { type Notify, primaryButton } from './moderationModel';
import { accountDate, selectStyle, softButton } from './userModel';

import {
  type AdminMediaItem,
  adminMediaList,
  type AdminMediaListData,
  adminMediaStats,
} from '@/shared/api/generated';
import { cn } from '@/shared/lib/classNames';
import { Bone } from '@/shared/ui';

const views = [
  { id: 'library', label: 'Все файлы', Icon: LuImages },
  { id: 'cleanup', label: 'Очистка', Icon: LuFolderSearch },
  { id: 'quarantine', label: 'Карантин', Icon: LuArchive },
  { id: 'stats', label: 'Статистика', Icon: LuChartColumn },
] as const;
type View = (typeof views)[number]['id'];
type Query = NonNullable<AdminMediaListData['query']>;
const filterTitles = {
  ...states,
  hidden: 'Есть скрытые размещения',
  duplicates: 'Повторные загрузки',
};
const limit = 12;
const maxSelected = 50;

function boundary(day: string, next = false) {
  if (!day) return;
  const date = new Date(day + 'T00:00:00');
  if (!Number.isFinite(date.getTime())) return;
  if (next) date.setDate(date.getDate() + 1);
  return date.toISOString();
}

const initial = {
  state: '',
  kind: '',
  format: '',
  since: '',
  until: '',
  min: '',
  max: '',
  largest: false,
};
type Filters = typeof initial;
function fields(filters: Filters, view: View): Query {
  const bytes = (kb: string) =>
    kb === '' ? undefined : Math.round(Number(kb) * 1024);
  return {
    state:
      view === 'library'
        ? (filters.state as Query['state']) || undefined
        : view === 'stats'
          ? undefined
          : view,
    kind: (filters.kind as Query['kind']) || undefined,
    format: (filters.format as Query['format']) || undefined,
    since: boundary(filters.since),
    until: boundary(filters.until, true),
    minBytes: bytes(filters.min),
    maxBytes: bytes(filters.max),
    largest: filters.largest || undefined,
  };
}

function FiltersBar({
  view,
  filters,
  update,
  search,
  reset,
}: {
  view: View;
  filters: Filters;
  update: (values: Partial<Filters>) => void;
  search: ReturnType<typeof useListSearch>;
  reset: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const hasRange = !!(
    filters.since ||
    filters.until ||
    filters.min ||
    filters.max
  );
  const rangeOptions = [
    { key: 'since', type: 'date', label: 'Добавлен с' },
    { key: 'until', type: 'date', label: 'По дату включительно' },
    { key: 'min', type: 'number', label: 'Размер от, КБ' },
    { key: 'max', type: 'number', label: 'Размер до, КБ' },
  ] as const;
  const select = cn(selectStyle, 'min-w-0 w-full');
  return (
    <div className='grid gap-3'>
      <div className='flex flex-col gap-2 sm:flex-row'>
        <SearchBox search={search} placeholder='Участник, имя файла или ID' />
        <button
          type='button'
          className={cn(softButton, hasRange && 'text-violet-200')}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <LuSlidersHorizontal size={17} aria-hidden />
          Дата и размер{hasRange ? ' · выбрано' : ''}
        </button>
        {(search.term ||
          Object.keys(filters).some(
            (key) => filters[key as keyof Filters],
          )) && (
          <button type='button' className={softButton} onClick={reset}>
            Сбросить
          </button>
        )}
      </div>
      <div
        className={cn(
          'grid grid-cols-1 gap-2 min-[490px]:grid-cols-2',
          view === 'library' && 'lg:grid-cols-4',
        )}
      >
        {view === 'library' && (
          <>
            <select
              className={select}
              aria-label='Статус файла'
              value={filters.state}
              onChange={(e) => update({ state: e.target.value })}
            >
              <option value=''>Все статусы</option>
              {Object.entries(filterTitles).map(([v, label]) => (
                <option key={v} value={v}>
                  {label}
                </option>
              ))}
            </select>
            <select
              className={select}
              aria-label='Место использования'
              value={filters.kind}
              onChange={(e) => update({ kind: e.target.value })}
            >
              <option value=''>Любое размещение</option>
              {Object.entries({ ...places, draft: 'Черновик' }).map(
                ([v, label]) => (
                  <option key={v} value={v}>
                    {label}
                  </option>
                ),
              )}
            </select>
          </>
        )}
        <select
          className={select}
          aria-label='Формат файла'
          value={filters.format}
          onChange={(e) => update({ format: e.target.value })}
        >
          <option value=''>Все форматы</option>
          {Object.entries(formats).map(([v, label]) => (
            <option key={v} value={v}>
              {label}
            </option>
          ))}
        </select>
        <select
          className={select}
          aria-label='Сортировка файлов'
          value={filters.largest ? 'size' : 'date'}
          onChange={(e) => update({ largest: e.target.value === 'size' })}
        >
          <option value='date'>Сначала новые</option>
          <option value='size'>Сначала крупные</option>
        </select>
      </div>
      {expanded && (
        <div className='grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-4'>
          {rangeOptions.map(({ key, type, label }) => (
            <label
              key={key}
              className='grid min-w-0 gap-2 text-sm text-slate-300'
            >
              {label}
              <input
                type={type}
                className={select}
                min={type === 'number' ? 0 : undefined}
                step={type === 'number' ? 'any' : undefined}
                value={filters[key]}
                onChange={(e) => update({ [key]: e.target.value })}
              />
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

function FileCard({
  item,
  open,
  choose,
  selected,
  disabled,
}: {
  item: AdminMediaItem;
  open: () => void;
  choose?: () => void;
  selected: boolean;
  disabled: boolean;
}) {
  const first = item.uses[0];
  return (
    <article
      className={cn(
        'bg-dark-1b flex min-w-0 flex-col overflow-hidden rounded-2xl border',
        selected
          ? 'border-violet-400'
          : 'border-white/10 hover:border-white/30',
      )}
    >
      <button
        type='button'
        className='grid min-w-0 flex-1 content-start gap-3 p-3 text-left outline-offset-[-3px]'
        aria-label={'Открыть файл №' + item.id}
        onClick={open}
      >
        <MediaPreview id={item.id} other={item.format === 'other'} />
        <div className='grid min-w-0 gap-2 px-1 pb-1 text-sm'>
          <p className='flex flex-wrap items-baseline justify-between gap-1'>
            <span className='font-semibold'>
              {formats[item.format]} · {fileSize(item.bytes)}
            </span>
            <span className='text-xs text-slate-400'>№{item.id}</span>
          </p>
          <p className='truncate text-slate-300' title={item.fileName}>
            {item.uploaders.length
              ? '@' +
                item.uploaders[0].name +
                (item.uploaders.length > 1
                  ? ' и ещё ' + (item.uploaders.length - 1)
                  : '')
              : item.fileName}
          </p>
          <p className='text-xs leading-5 text-slate-400'>
            {accountDate(item.storedAt)}
          </p>
          <div className='flex flex-wrap gap-1.5 text-xs font-medium'>
            <span
              className={cn(
                'rounded-md px-2 py-1',
                item.state === 'blocked'
                  ? 'bg-rose-400/10 text-rose-200'
                  : item.state === 'quarantine'
                    ? 'bg-amber-400/10 text-amber-200'
                    : 'bg-violet-400/10 text-violet-200',
              )}
            >
              {states[item.state]}
            </span>
            {item.uploads > 1 && (
              <span className='rounded-md bg-white/5 px-2 py-1 text-slate-300'>
                Загрузок {item.uploads}
              </span>
            )}
            {item.uses.some((u) => u.pending) && (
              <span className='rounded-md bg-amber-400/10 px-2 py-1 text-amber-200'>
                Жалоба
              </span>
            )}
          </div>
          <p className='text-xs leading-5 text-slate-400'>
            {item.quarantinedAt
              ? 'В карантине с ' + accountDate(item.quarantinedAt)
              : first
                ? places[first.kind] +
                  (item.uses.length > 1
                    ? ' и ещё ' + (item.uses.length - 1)
                    : '') +
                  (item.drafts ? ' · Есть черновики' : '')
                : item.drafts
                  ? 'В черновиках · ' + item.drafts
                  : 'Привязок нет'}
          </p>
        </div>
      </button>
      {choose && (
        <label className='flex min-h-11 items-center gap-2 border-t border-white/10 px-4 text-sm'>
          <input
            type='checkbox'
            className='size-4 accent-violet-500'
            aria-label={'Выбрать файл №' + item.id}
            checked={selected}
            disabled={disabled}
            onChange={choose}
          />
          Выбрать
        </label>
      )}
    </article>
  );
}

export default function MediaLibrary({ notify }: { notify: Notify }) {
  const { privateQuery, key } = useAdminQueries();
  const [view, setView] = useState<View>('library');
  const [filters, setFilters] = useState<Filters>(initial);
  const [choice, choose] = useState<MediaChoice>();
  const [selected, setSelected] = useState<number[]>([]);
  const filter = useListSearch();
  const query: Query = {
    ...fields(filters, view),
    q: filter.query || undefined,
    page: filter.page,
    limit,
  };
  const invalid =
    !!(query.since && query.until && query.since >= query.until) ||
    (query.minBytes ?? 0) > (query.maxBytes ?? Infinity) ||
    [query.minBytes, query.maxBytes].some(
      (v) => v !== undefined && (!Number.isSafeInteger(v) || v < 0),
    );
  const summary = useQuery({
    ...privateQuery,
    queryKey: [...key, 'media-stats'],
    queryFn: async ({ signal }) =>
      (await adminMediaStats({ signal, throwOnError: true, cache: 'no-store' }))
        .data,
  });
  const list = useQuery({
    ...privateQuery,
    queryKey: [...key, 'media-files', query],
    queryFn: async ({ signal }) =>
      (
        await adminMediaList({
          query,
          signal,
          throwOnError: true,
          cache: 'no-store',
        })
      ).data,
    enabled: view !== 'stats' && !invalid && !filter.waiting,
  });
  const reset = (next: View, term = '') => {
    setView(next);
    setFilters(initial);
    setSelected([]);
    filter.setTerm(term);
    filter.setPage(1);
  };
  const clear = () => {
    setSelected([]);
    filter.setPage(1);
  };
  const bulk = view === 'cleanup' || view === 'quarantine';
  const action = view === 'cleanup' ? 'quarantine' : 'release';
  const rows = list.data?.items ?? [];
  const allHere = rows.length > 0 && rows.every((f) => selected.includes(f.id));
  const merged = [...new Set([...selected, ...rows.map((f) => f.id)])];
  const toggle = (id: number) =>
    setSelected((ids) =>
      ids.includes(id) ? ids.filter((i) => i !== id) : [...ids, id],
    );
  return (
    <section aria-label='Медиафайлы' className='grid min-w-0 gap-5'>
      {summary.isError ? (
        <div
          role='alert'
          className='flex flex-wrap items-center justify-between gap-2 text-sm'
        >
          Не удалось загрузить статистику хранилища.
          <button
            className={softButton}
            type='button'
            onClick={() => void summary.refetch()}
          >
            Повторить
          </button>
        </div>
      ) : summary.data ? (
        <MediaSummary data={summary.data} />
      ) : (
        <Bone className='h-40 rounded-2xl' />
      )}
      <nav
        aria-label='Библиотека файлов'
        className='grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-4'
      >
        {views.map(({ id, Icon, label }) => (
          <button
            type='button'
            key={id}
            aria-pressed={id === view}
            className={cn(
              softButton,
              'px-2!',
              view === id &&
                'border-violet-400/40 bg-violet-500/15 text-violet-200',
            )}
            onClick={() => {
              if (view !== id) reset(id);
            }}
          >
            <Icon size={16} aria-hidden />
            {label}
          </button>
        ))}
      </nav>
      {view === 'stats' ? (
        summary.data && (
          <MediaStats
            data={summary.data}
            byUser={(name) => reset('library', '@' + name)}
          />
        )
      ) : (
        <>
          {bulk && (
            <p className='text-sm leading-6 text-slate-300'>
              {view === 'cleanup'
                ? 'Здесь только файлы без привязок более суток. Черновики, скрытые материалы и открытые жалобы защищены. Можно выбрать до 50 файлов и проверить список перед переносом.'
                : 'Файлы остаются на диске и недоступны по прямой ссылке. Через 30 дней администратор может удалить файл вручную из его карточки. Автоматического удаления нет.'}
            </p>
          )}
          <FiltersBar
            view={view}
            filters={filters}
            update={(values) => {
              clear();
              setFilters({ ...filters, ...values });
            }}
            search={{
              ...filter,
              setTerm: (term) => {
                setSelected([]);
                filter.setTerm(term);
              },
            }}
            reset={() => reset(view)}
          />
          {invalid ? (
            <p role='alert' className='text-rose-200'>
              Проверьте диапазон дат и размеров. Начало должно быть не больше
              конца, а размер не может быть отрицательным.
            </p>
          ) : (
            <ListResults
              search={filter}
              perPage={limit}
              total={list.data?.total}
              error={list.error}
              retry={() => void list.refetch()}
            >
              <div className='flex flex-wrap items-center gap-2 text-sm'>
                <span className='mr-auto text-slate-300' role='status'>
                  Найдено {list.data?.total}
                  {bulk
                    ? ' · Выбрано ' + selected.length + ' из ' + maxSelected
                    : ''}
                </span>
                {bulk && (
                  <>
                    <button
                      className={softButton}
                      type='button'
                      disabled={!allHere && merged.length > maxSelected}
                      onClick={() =>
                        setSelected(
                          allHere
                            ? selected.filter(
                                (id) => !rows.some((r) => r.id === id),
                              )
                            : merged,
                        )
                      }
                    >
                      {allHere ? 'Снять со страницы' : 'Выбрать страницу'}
                    </button>
                    {!!selected.length && (
                      <button
                        type='button'
                        className={softButton}
                        onClick={() => setSelected([])}
                      >
                        Снять выбор
                      </button>
                    )}
                    <button
                      type='button'
                      className={primaryButton}
                      disabled={!selected.length || list.isFetching}
                      onClick={() => choose({ action, ids: selected })}
                    >
                      {view === 'cleanup'
                        ? 'Проверить перед переносом'
                        : 'Проверить перед возвратом'}
                    </button>
                  </>
                )}
              </div>
              <div className='grid min-w-0 grid-cols-1 gap-4 min-[540px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4'>
                {rows.map((item) => (
                  <FileCard
                    key={item.id}
                    item={item}
                    selected={selected.includes(item.id)}
                    disabled={
                      !selected.includes(item.id) &&
                      selected.length >= maxSelected
                    }
                    open={() => choose({ item })}
                    choose={bulk ? () => toggle(item.id) : undefined}
                  />
                ))}
              </div>
            </ListResults>
          )}
        </>
      )}
      {choice && (
        <MediaDialog
          choice={choice}
          change={choose}
          close={() => choose(undefined)}
          done={(notice) => {
            choose(undefined);
            clear();
            notify(notice);
          }}
        />
      )}
    </section>
  );
}
