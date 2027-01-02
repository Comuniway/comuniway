import { useId, useState } from 'react';
import {
  LuArrowRight,
  LuCalendarClock,
  LuClock3,
  LuHistory,
  LuMessageSquarePlus,
  LuUserRoundCheck,
} from 'react-icons/lu';
import { useQuery } from '@tanstack/react-query';

import { ListResults, SearchBox, useListSearch } from './AdminCollection';
import DeskDialog, {
  type DeskEdit,
  priorities,
  priorityName,
} from './DeskDialog';
import { pageSize, saveError, useAdminQueries } from './model';
import {
  card,
  type Notify,
  primaryButton,
  useModerationWrite,
} from './moderationModel';
import { accountDate, selectStyle, softButton } from './userModel';

import { categoryLabel } from '@/entities/category';

import {
  type AdminCategory,
  adminDeskAction,
  adminDeskGet,
  type AdminDeskGetData,
  type AdminDeskPage,
  type DeskAction,
  type DeskCase,
  type DeskEvent,
  type DeskSource,
} from '@/shared/api/generated';
import { cn } from '@/shared/lib/classNames';

type Query = NonNullable<AdminDeskGetData['query']>;
type Filters = Omit<Query, 'q' | 'page' | 'limit'>;
export type DeskFilter = Omit<Filters, 'status'> & {
  status?: Filters['status'] | 'mine' | 'assigned' | 'unassigned';
};
type Props = {
  categories: AdminCategory[];
  initial?: DeskFilter;
  openSource: (kind: DeskSource['source'], id: number) => void;
  notify: Notify;
};
function deskFilters({ status, ...filters }: DeskFilter): Filters {
  if (status === 'mine') return { ...filters, assigneeId: -1 };
  if (status === 'assigned') return { ...filters, status: 'reviewing' };
  if (status === 'unassigned') return { ...filters, assigneeId: 0 };
  return { ...filters, status };
}

const targetNames = {
  post: 'Пост',
  comment: 'Комментарий',
  profile: 'Профиль',
  media: 'Изображение',
  report: 'Активность отправителя жалобы',
  appeal: 'Апелляция',
};
const sourceNames = { report: 'Жалоба', signal: 'Сигнал', appeal: 'Апелляция' };
const priorityColor = {
  critical: 'bg-rose-400/15 text-rose-200',
  high: 'bg-orange-400/15 text-orange-200',
  medium: 'bg-yellow-400/10 text-yellow-200',
  low: 'bg-emerald-400/10 text-emerald-200',
};

function Sources({
  sources,
  open,
}: {
  sources: DeskSource[];
  open: Props['openSource'];
}) {
  const prefix = useId();
  function row(source: DeskSource) {
    const label = sourceNames[source.source] + ' №' + source.id;
    const description = prefix + source.source + source.id;
    return (
      <li key={source.source + source.id}>
        <button
          type='button'
          className='grid min-h-12 w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-3 py-2.5 text-left hover:bg-white/5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-violet-400 sm:grid-cols-[10rem_minmax(0,1fr)_auto]'
          aria-label={'Открыть · ' + label}
          aria-describedby={description}
          onClick={() => open(source.source, source.id)}
        >
          <span className='flex flex-col'>
            <span className='font-semibold text-violet-200'>{label}</span>
            <time className='text-xs text-slate-400' dateTime={source.at}>
              {accountDate(source.at)}
            </time>
          </span>
          <span
            id={description}
            className='col-start-1 row-start-2 line-clamp-2 text-slate-300 sm:col-start-2 sm:row-start-1'
          >
            {source.detail}
          </span>
          <LuArrowRight
            aria-hidden
            className='col-start-2 row-start-1 text-slate-400 sm:col-start-3'
          />
        </button>
      </li>
    );
  }
  return (
    <div className='min-w-0 rounded-xl bg-black/15'>
      <ul className='divide-y divide-white/10'>
        {sources.slice(0, 3).map(row)}
      </ul>
      {sources.length > 3 && (
        <details className='border-t border-white/10'>
          <summary className='cursor-pointer px-3 py-2.5 font-medium text-violet-200'>
            Другие основания · {sources.length - 3}
          </summary>
          <ul className='max-h-80 divide-y divide-white/10 overflow-y-auto'>
            {sources.slice(3).map(row)}
          </ul>
        </details>
      )}
    </div>
  );
}

const actionNames: Record<string, string> = {
  desk_priority: 'Изменение приоритета',
  desk_note: 'Внутренний комментарий',
  desk_assign: 'Назначение',
};
function History({ events }: { events: DeskEvent[] }) {
  return (
    <details>
      <summary className='cursor-pointer py-2 text-slate-300'>
        <LuHistory aria-hidden className='mr-2 inline' />
        История работы · {events.length}
      </summary>
      <ol className='mt-1 grid max-h-80 gap-3 overflow-y-auto border-l-2 border-violet-400/40 pl-4'>
        {events.map((event, index) => (
          <li key={event.at + index}>
            <p className='flex flex-wrap gap-x-2 text-xs text-slate-400'>
              <span className='text-violet-200'>
                {actionNames[event.action] ?? 'Изменение карточки'}
              </span>
              <span>@{event.actor}</span>
              <time dateTime={event.at}>{accountDate(event.at)}</time>
            </p>
            <p className='whitespace-pre-line'>{event.note}</p>
          </li>
        ))}
      </ol>
    </details>
  );
}

function CaseCard({
  item,
  admins,
  viewerId,
  deadlines,
  category,
  edit,
  openSource,
  notify,
}: Pick<Props, 'notify' | 'openSource'> &
  Pick<AdminDeskPage, 'admins' | 'viewerId' | 'deadlines'> & {
    item: DeskCase;
    category?: string;
    edit: (action: DeskEdit) => void;
  }) {
  const claim = useModerationWrite((body: DeskAction) =>
    adminDeskAction({ body, throwOnError: true }),
  );
  const mine = viewerId === item.assigneeId;
  const assigned = !!item.assigneeId;
  const busy = claim.isPending;
  const own = viewerId === item.authorId;
  return (
    <li
      className={cn(
        card,
        'text-sm leading-6 wrap-anywhere',
        item.overdue && 'border-rose-400/50',
      )}
    >
      <div className='grid min-w-0 gap-3 lg:grid-cols-[minmax(0,1fr)_auto]'>
        <div className='grid min-w-0 gap-1'>
          <div className='flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400'>
            <span
              className={cn(
                'rounded-lg px-2.5 py-1 font-semibold',
                priorityColor[item.priority],
              )}
            >
              {priorityName(item.priority)}
            </span>
            <span>
              {targetNames[item.kind]} №{item.targetId}
            </span>
            {category && <span>{category}</span>}
            <span>Оснований · {item.sources.length}</span>
          </div>
          <h3 className='line-clamp-2 text-lg font-semibold' title={item.title}>
            {item.title}
          </h3>
          <div className='flex flex-wrap gap-x-3 text-slate-400'>
            <span className='text-slate-200'>@{item.author}</span>
            <time dateTime={item.openedAt}>
              В очереди с {accountDate(item.openedAt)}
            </time>
          </div>
        </div>
        <div className='grid min-w-0 content-center gap-1 lg:justify-items-end'>
          <time
            dateTime={item.dueAt}
            className={cn(
              'inline-flex items-center gap-2 font-semibold',
              item.overdue ? 'text-rose-300' : 'text-slate-200',
            )}
          >
            <LuClock3 aria-hidden className='shrink-0' />
            {item.overdue ? 'Просрочено · ' : 'Рассмотреть до '}
            {accountDate(item.dueAt)}
          </time>
          <p className={mine ? 'text-emerald-200' : 'text-slate-300'}>
            {mine
              ? 'У вас в работе'
              : assigned
                ? 'В работе у @' + item.assignee
                : 'Без ответственного'}
          </p>
          {item.priority !== item.recommended && (
            <p className='text-xs text-slate-400'>
              Рекомендация · {priorityName(item.recommended)}
            </p>
          )}
        </div>
      </div>
      <Sources sources={item.sources} open={openSource} />
      {item.history.length > 0 && <History events={item.history} />}
      {own ? (
        <p className='text-amber-200'>
          Эту карточку должен рассмотреть другой суперадмин.
        </p>
      ) : (
        <div className='flex flex-wrap gap-2'>
          {!assigned && (
            <button
              type='button'
              className={primaryButton}
              disabled={busy}
              onClick={() =>
                claim.mutate(
                  {
                    caseKey: item.caseKey,
                    revision: item.revision,
                    action: 'assign',
                    assigneeId: viewerId,
                  },
                  { onSuccess: () => notify('Карточка у вас в работе') },
                )
              }
            >
              <LuUserRoundCheck aria-hidden />
              Взять в работу
            </button>
          )}
          {(assigned ||
            admins.some(
              (a) => a.id !== viewerId && a.id !== item.authorId,
            )) && (
            <button
              type='button'
              className={softButton}
              disabled={busy}
              onClick={() => edit({ action: 'assign', item, admins })}
            >
              {assigned ? 'Сменить ответственного' : 'Назначить'}
            </button>
          )}
          <button
            type='button'
            className={softButton}
            disabled={busy}
            onClick={() => edit({ action: 'priority', item, deadlines })}
          >
            Изменить приоритет
          </button>
          <button
            type='button'
            className={softButton}
            disabled={busy}
            onClick={() => edit({ action: 'note', item })}
          >
            <LuMessageSquarePlus aria-hidden />
            Комментировать
          </button>
        </div>
      )}
      {claim.error && (
        <p role='alert' className='text-rose-300'>
          {saveError(claim.error)}
        </p>
      )}
    </li>
  );
}

export default function Desk({
  categories,
  initial,
  notify,
  openSource,
}: Props) {
  const { key, privateQuery, viewerId } = useAdminQueries();
  const search = useListSearch();
  const [filter, setFilter] = useState<Filters>(() =>
    deskFilters(initial ?? {}),
  );
  const [edit, setEdit] = useState<DeskEdit | null>(null);
  const query: Query = {
    ...filter,
    page: search.page,
    limit: pageSize,
    q: search.query || undefined,
  };
  const list = useQuery({
    ...privateQuery,
    queryKey: [...key, 'desk', query],
    enabled: !!viewerId && !search.waiting,
    queryFn: async ({ signal }) =>
      (
        await adminDeskGet({
          query,
          signal,
          cache: 'no-store',
          throwOnError: true,
        })
      ).data,
  });
  const result = list.data;
  function change(values: Filters) {
    setFilter({ ...filter, ...values });
    search.setPage(1);
  }
  const admins = result?.admins ?? [];
  const active =
    !!search.term || Object.values(filter).some((value) => value !== undefined);
  const select = selectStyle + ' min-w-0 w-full';
  return (
    <section aria-label='Единая очередь' className='grid min-w-0 gap-4'>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <div>
          <h2 className='text-xl font-semibold'>Единая очередь</h2>
          <p className='mt-1 text-sm leading-6 text-slate-400'>
            В одной карточке собраны жалобы и сигналы по одному материалу.
            Откройте основание, чтобы принять решение.
          </p>
        </div>
        <button
          type='button'
          className={softButton}
          disabled={!result || list.isError}
          onClick={() =>
            result &&
            setEdit({ action: 'deadlines', deadlines: result.deadlines })
          }
        >
          <LuCalendarClock aria-hidden />
          Сроки рассмотрения
        </button>
      </div>
      {!filter.caseKey && (
        <div className='grid min-w-0 grid-cols-1 items-stretch gap-2 min-[410px]:grid-cols-2 md:grid-cols-3 2xl:grid-cols-[1.3fr_repeat(5,minmax(0,1fr))]'>
          <SearchBox
            search={search}
            placeholder='Автор или ID'
            label='Логин или ID автора'
          />
          <select
            aria-label='Тип обращения'
            className={select}
            value={filter.source ?? ''}
            onChange={(e) =>
              change({
                source: (e.target.value || undefined) as Filters['source'],
              })
            }
          >
            <option value=''>Все обращения</option>
            <option value='report'>Жалобы</option>
            <option value='media'>Жалобы на изображения</option>
            <option value='signal'>Сигналы фильтров</option>
            <option value='appeal'>Апелляции</option>
          </select>
          <select
            aria-label='Раздел форума'
            className={select}
            value={filter.categoryId ?? ''}
            onChange={(e) =>
              change({
                categoryId: e.target.value ? Number(e.target.value) : undefined,
              })
            }
          >
            <option value=''>Все разделы</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {categoryLabel(c.name)}
              </option>
            ))}
          </select>
          <select
            aria-label='Приоритет'
            className={select}
            value={filter.priority ?? ''}
            onChange={(e) =>
              change({
                priority: (e.target.value || undefined) as Filters['priority'],
              })
            }
          >
            <option value=''>Все приоритеты</option>
            {priorities.map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
          <select
            aria-label='Статус обращения'
            className={select}
            value={filter.status ?? ''}
            onChange={(e) =>
              change({
                status: (e.target.value || undefined) as Filters['status'],
              })
            }
          >
            <option value=''>Все открытые</option>
            <option value='new'>Новые</option>
            <option value='reviewing'>В работе</option>
            <option value='overdue'>Просроченные</option>
          </select>
          <select
            aria-label='По ответственному'
            className={select}
            value={filter.assigneeId ?? ''}
            onChange={(e) =>
              change({
                assigneeId: e.target.value ? Number(e.target.value) : undefined,
              })
            }
          >
            <option value=''>Все ответственные</option>
            <option value='-1'>Назначены мне</option>
            <option value='0'>Без ответственного</option>
            {filter.assigneeId !== undefined &&
              filter.assigneeId > 0 &&
              !admins.some(
                (user) =>
                  user.id === filter.assigneeId && user.id !== result?.viewerId,
              ) && (
                <option value={filter.assigneeId}>
                  {filter.assigneeId === result?.viewerId
                    ? 'Назначены мне'
                    : 'Администратор №' + filter.assigneeId}
                </option>
              )}
            {admins
              .filter((user) => user.id !== result?.viewerId)
              .map((user) => (
                <option key={user.id} value={user.id}>
                  @{user.name}
                </option>
              ))}
          </select>
        </div>
      )}
      <div className='flex flex-wrap items-center justify-between gap-2 text-sm text-slate-400'>
        <p role='status'>
          {filter.caseKey
            ? result?.total === 0
              ? 'Обращения больше нет в открытой очереди'
              : 'Выбрано одно обращение'
            : result && !search.waiting && !list.isError
              ? 'Карточек в очереди · ' + result.total
              : ''}
        </p>
        {active && (
          <button
            type='button'
            className='min-h-10 font-semibold text-violet-200 hover:text-violet-100'
            onClick={() => {
              search.setTerm('');
              search.setPage(1);
              setFilter({});
            }}
          >
            {filter.caseKey ? 'Показать всю очередь' : 'Сбросить фильтры'}
          </button>
        )}
      </div>
      <ListResults
        search={search}
        total={result?.total}
        error={list.error}
        retry={() => void list.refetch()}
      >
        <ol className='grid min-w-0 gap-4'>
          {result?.items.map((item) => {
            const section = categories.find((c) => c.id === item.categoryId);
            return (
              <CaseCard
                key={item.caseKey}
                item={item}
                category={section && categoryLabel(section.name)}
                admins={admins}
                viewerId={result.viewerId}
                deadlines={result.deadlines}
                edit={setEdit}
                openSource={openSource}
                notify={notify}
              />
            );
          })}
        </ol>
      </ListResults>
      {edit && (
        <DeskDialog edit={edit} close={() => setEdit(null)} notify={notify} />
      )}
    </section>
  );
}
