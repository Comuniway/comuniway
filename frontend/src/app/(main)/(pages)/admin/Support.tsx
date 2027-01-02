import { useState } from 'react';
import { LuChevronRight } from 'react-icons/lu';
import { useQuery } from '@tanstack/react-query';

import { ListResults, SearchBox, useListSearch } from './AdminCollection';
import { pageSize, useAdminQueries } from './model';
import { type Notify } from './moderationModel';
import SupportStats from './SupportStats';
import SupportTemplates from './SupportTemplates';
import SupportThreadView, { TicketBadges } from './SupportThread';
import { accountDate, selectStyle, softButton } from './userModel';

import {
  supportCategories,
  supportPriorities,
  supportStatuses,
} from '@/entities/support';

import {
  adminSupportList,
  type AdminSupportListData,
  type StaffAccess,
  type SupportCategory,
} from '@/shared/api/generated';

interface Props {
  access: StaffAccess;
  view: 'support' | 'supportMine' | 'supportTemplates' | 'supportStats';
  notify: Notify;
  initialTicket?: number;
}

type Filter = Omit<
  NonNullable<AdminSupportListData['query']>,
  'page' | 'limit' | 'q'
>;
const rights: Record<SupportCategory, string> = {
  technical: 'supportTechnical',
  account: 'supportAccount',
  idea: 'supportIdea',
  other: 'supportOther',
  staff: '',
};

export default function Support(props: Props) {
  const { access, view, notify } = props;
  const owner = access.rank === 4;
  if (
    !owner &&
    (view === 'supportStats' ||
      !Object.values(rights).some(
        (right) => right && access.permissions.includes(right),
      ))
  )
    return <p role='alert'>Недостаточно прав.</p>;
  if (view === 'supportStats') return <SupportStats />;
  if (view === 'supportTemplates')
    return <SupportTemplates manage={owner} notify={notify} />;
  return <Queue key={view} {...props} />;
}

function Queue({ access, view, notify, initialTicket }: Props) {
  const owner = access.rank === 4;
  const mine = view === 'supportMine';
  const [selected, setSelected] = useState(mine ? undefined : initialTicket);
  const search = useListSearch();
  const [filter, setFilter] = useState<Filter>({});
  const { key, privateQuery } = useAdminQueries();
  const query = {
    ...filter,
    assigneeId: mine ? -1 : filter.assigneeId,
    page: search.page,
    limit: pageSize,
    q: search.query || undefined,
  };
  const list = useQuery({
    ...privateQuery,
    queryKey: [...key, 'support', query],
    enabled: !selected && !search.waiting,
    queryFn: async ({ signal }) =>
      (
        await adminSupportList({
          query,
          signal,
          cache: 'no-store',
          throwOnError: true,
        })
      ).data,
  });
  const update = (patch: Filter) => {
    search.setPage(1);
    setFilter({ ...filter, ...patch });
  };
  function open(id?: number) {
    setSelected(id);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
  if (selected)
    return (
      <SupportThreadView
        ticketId={selected}
        back={() => open()}
        owner={owner}
        notify={notify}
      />
    );
  const categories = Object.entries(supportCategories).filter(
    ([code]) =>
      owner ||
      (code !== 'staff' &&
        access.permissions.includes(rights[code as SupportCategory])),
  );
  return (
    <section
      aria-label={mine ? 'Мои обращения в поддержку' : 'Обращения в поддержку'}
      className='grid min-w-0 gap-4'
    >
      <div className='grid gap-3 md:grid-cols-[minmax(0,1fr)_auto_auto]'>
        <SearchBox
          search={search}
          placeholder='Номер, автор, тема или текст обращения'
        />
        <select
          aria-label='Категория обращения'
          className={selectStyle}
          value={filter.category ?? ''}
          onChange={(event) =>
            update({
              category: (event.target.value as Filter['category']) || undefined,
            })
          }
        >
          <option value=''>Все категории</option>
          {categories.map(([code, label]) => (
            <option key={code} value={code}>
              {label}
            </option>
          ))}
        </select>
        <select
          aria-label='Статус обращения'
          className={selectStyle}
          value={filter.status ?? ''}
          onChange={(event) =>
            update({
              status: (event.target.value as Filter['status']) || undefined,
            })
          }
        >
          <option value=''>Все статусы</option>
          {Object.entries(supportStatuses).map(([code, label]) => (
            <option key={code} value={code}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <div className='flex flex-wrap items-center gap-3 text-sm'>
        <select
          aria-label='Приоритет обращения'
          className={selectStyle}
          value={filter.priority ?? ''}
          onChange={(event) =>
            update({
              priority: (event.target.value as Filter['priority']) || undefined,
            })
          }
        >
          <option value=''>Любой приоритет</option>
          {Object.entries(supportPriorities).map(([code, label]) => (
            <option key={code} value={code}>
              {label}
            </option>
          ))}
        </select>
        {!mine && (
          <select
            aria-label='Ответственный'
            className={selectStyle}
            value={filter.assigneeId ?? ''}
            onChange={(event) =>
              update({
                assigneeId: event.target.value
                  ? Number(event.target.value)
                  : undefined,
              })
            }
          >
            <option value=''>Все ответственные</option>
            <option value='0'>Без ответственного</option>
            <option value='-1'>Назначено мне</option>
          </select>
        )}
        <label className='flex min-h-10 items-center gap-2'>
          <input
            type='checkbox'
            checked={!!filter.overdue}
            onChange={(event) =>
              update({ overdue: event.target.checked || undefined })
            }
            className='size-4 accent-violet-500'
          />
          Просроченные
        </label>
        {owner && (
          <label className='flex min-h-10 items-center gap-2'>
            <input
              type='checkbox'
              checked={!!filter.escalated}
              onChange={(event) =>
                update({ escalated: event.target.checked || undefined })
              }
              className='size-4 accent-violet-500'
            />
            Переданы администратору
          </label>
        )}
        {(Object.values(filter).some((value) => value !== undefined) ||
          search.term) && (
          <button
            type='button'
            className={softButton}
            onClick={() => {
              setFilter({});
              search.setTerm('');
              search.setPage(1);
            }}
          >
            Сбросить фильтры
          </button>
        )}
      </div>
      <ListResults
        search={search}
        total={list.data?.total}
        error={list.error}
        retry={() => void list.refetch()}
      >
        <ul className='bg-dark-1b divide-y divide-white/10 overflow-hidden rounded-2xl border border-white/10'>
          {list.data?.items.map((ticket) => (
            <li key={ticket.id}>
              <button
                type='button'
                className='grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 p-4 text-left text-sm hover:bg-white/[0.03] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-violet-400 sm:p-5 lg:grid-cols-[minmax(0,1fr)_240px_auto]'
                onClick={() => open(ticket.id)}
              >
                <span className='grid min-w-0 gap-2 wrap-anywhere'>
                  <span className='text-slate-400'>
                    №{ticket.id} · {supportCategories[ticket.category]} · @
                    {ticket.requester}
                  </span>
                  <span className='text-base font-semibold'>
                    {ticket.subject}
                  </span>
                  <TicketBadges ticket={ticket} />
                </span>
                <span className='col-span-2 grid gap-1 wrap-anywhere text-slate-300 lg:col-span-1'>
                  <span>
                    {ticket.assignee
                      ? 'Ответственный @' + ticket.assignee
                      : 'Без ответственного'}
                  </span>
                  <span className='text-xs text-slate-400'>
                    Обновлено {accountDate(ticket.updatedAt)}
                  </span>
                </span>
                <LuChevronRight
                  aria-hidden
                  size={19}
                  className='col-start-2 row-start-1 text-slate-400 lg:col-auto lg:row-auto'
                />
              </button>
            </li>
          ))}
        </ul>
      </ListResults>
    </section>
  );
}
