import { type FormEvent, useEffect, useRef, useState } from 'react';
import {
  LuArrowLeft,
  LuCheck,
  LuChevronRight,
  LuSearch,
  LuUsers,
  LuX,
} from 'react-icons/lu';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import AdminPager from './AdminPager';
import { errorCode, invalidateForum, pageSize, useAdminQueries } from './model';
import UserActionDialog from './UserActionDialog';
import { AccountRole, AccountStatus, UserDetails } from './UserDetails';
import {
  accountDate,
  type AccountDialog,
  actionDone,
  roles,
  selectStyle,
  softButton,
  states,
} from './userModel';

import {
  type AdminUser,
  adminUserGet,
  type AdminUserSearch,
  adminUsersSearch,
  type UserRole,
} from '@/shared/api/generated';
import { userMeQueryKey } from '@/shared/api/generated/@tanstack/react-query.gen';
import { cn } from '@/shared/lib/classNames';
import { Bone, ProfileAvatar } from '@/shared/ui';

function UserList({
  users,
  select,
  viewerId,
}: {
  users: AdminUser[];
  select: (id: number) => void;
  viewerId: string | null | undefined;
}) {
  const grid =
    'grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-3 px-4 sm:px-6 lg:grid-cols-[minmax(0,1fr)_150px_168px_188px_20px]';
  return (
    <div className='bg-dark-1b min-w-0 overflow-hidden rounded-2xl border border-white/[0.08]'>
      <div
        aria-hidden
        className={cn(
          grid,
          'hidden bg-white/[0.025] py-4 text-sm text-slate-400 lg:grid',
        )}
      >
        <span>Пользователь</span>
        <span>Роль</span>
        <span>Состояние</span>
        <span>Последняя активность</span>
      </div>
      <ul className='divide-y divide-white/[0.08] lg:border-t lg:border-white/[0.08]'>
        {users.map((user) => {
          const name = user.displayName || user.username;
          return (
            <li key={user.id}>
              <button
                type='button'
                className={cn(
                  grid,
                  'group w-full py-4 text-left transition-colors hover:bg-white/[0.035] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-violet-400 sm:py-5',
                )}
                aria-label={'Открыть карточку @' + user.username}
                aria-describedby={`account-${user.id} status-${user.id} activity-${user.id}`}
                onClick={() => select(user.id)}
              >
                <span className='flex min-w-0 items-center gap-3'>
                  <ProfileAvatar
                    authorName={name}
                    avatarUrl={user.avatarUrl}
                    width={48}
                    height={48}
                    className='size-11 shrink-0 sm:size-12'
                  />
                  <span
                    id={`account-${user.id}`}
                    className='grid min-w-0 gap-1'
                  >
                    <span className='flex min-w-0 items-center gap-2'>
                      <span className='truncate font-semibold group-hover:text-violet-200'>
                        {name}
                      </span>
                      {viewerId === String(user.id) && (
                        <span className='rounded-md bg-violet-400/10 px-1.5 py-0.5 text-xs text-violet-200'>
                          Вы
                        </span>
                      )}
                    </span>
                    <span className='truncate text-xs text-slate-400 sm:text-sm'>
                      @{user.username} · #{user.id}
                    </span>
                    <span className='truncate text-xs text-slate-300 sm:text-sm'>
                      {user.email}
                    </span>
                  </span>
                </span>
                <span
                  id={`status-${user.id}`}
                  className='col-span-2 flex flex-wrap items-center gap-2 lg:col-span-1 lg:contents'
                >
                  <span className='flex'>
                    <AccountRole user={user} />
                  </span>
                  <AccountStatus user={user} />
                </span>
                <span
                  id={`activity-${user.id}`}
                  className='col-span-2 text-xs text-slate-400 sm:text-sm lg:col-span-1'
                >
                  <span className='lg:sr-only'>Последняя активность </span>
                  <time dateTime={user.lastActivity}>
                    {accountDate(user.lastActivity)}
                  </time>
                </span>
                <LuChevronRight
                  size={19}
                  aria-hidden
                  className='col-start-2 row-start-1 text-slate-400 group-hover:text-violet-200 lg:col-auto lg:row-auto'
                />
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export default function Users({
  initialUserId,
  returnToReports,
  returnLabel = 'К жалобам',
}: {
  initialUserId?: number;
  returnToReports?: () => void;
  returnLabel?: string;
}) {
  const { key, privateQuery, viewerId } = useAdminQueries();
  const client = useQueryClient();
  const [selected, setSelected] = useState(initialUserId);
  const [term, setTerm] = useState('');
  const [filters, setFilters] = useState<AdminUserSearch>({});
  const [page, setPage] = useState(1);
  const [historyPage, setHistoryPage] = useState(1);
  const [dialog, setDialog] = useState<AccountDialog | null>(null);
  const [notice, setNotice] = useState('');
  const search = useRef<HTMLInputElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const waiting = term.trim() !== (filters.search ?? '');

  useEffect(() => {
    if (!waiting) return;
    const id = window.setTimeout(() => {
      setFilters((prev) => ({ ...prev, search: term.trim() || undefined }));
      setPage(1);
    }, 300);
    return () => window.clearTimeout(id);
  }, [term, waiting]);

  useEffect(() => {
    if (selected) back.current?.focus({ preventScroll: true });
  }, [selected]);

  const list = useQuery({
    ...privateQuery,
    staleTime: 0,
    queryKey: [...key, 'users', 'search', filters, page],
    enabled: !!viewerId && !selected && !waiting,
    queryFn: async ({ signal }) =>
      (
        await adminUsersSearch({
          signal,
          throwOnError: true,
          cache: 'no-store',
          body: filters,
          query: { page, limit: pageSize },
        })
      ).data,
  });
  const info = useQuery({
    ...privateQuery,
    staleTime: 0,
    queryKey: [...key, 'users', 'detail', selected, historyPage],
    enabled: !!viewerId && !!selected,
    queryFn: async ({ signal }) =>
      (
        await adminUserGet({
          signal,
          cache: 'no-store',
          throwOnError: true,
          path: { userId: selected! },
          query: { page: historyPage, limit: pageSize },
        })
      ).data,
  });
  const current = selected ? info : list;
  const denied = errorCode(current.error) === 'admin_forbidden';
  useEffect(() => {
    if (denied) void client.invalidateQueries({ queryKey: userMeQueryKey() });
  }, [client, denied]);

  const refresh = () => client.invalidateQueries({ queryKey: key });
  function filter(changes: AdminUserSearch) {
    setFilters((prev) => ({
      ...prev,
      search: term.trim() || undefined,
      ...changes,
    }));
    setPage(1);
  }
  function submitSearch(e: FormEvent) {
    e.preventDefault();
    filter({});
  }
  function reset() {
    setTerm('');
    setFilters({});
    setPage(1);
    search.current?.focus();
  }
  function top() {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
  function show(id: number) {
    setSelected(id);
    setHistoryPage(1);
    setNotice('');
    top();
  }
  function showList() {
    setSelected(undefined);
    setNotice('');
    top();
    window.requestAnimationFrame(() =>
      search.current?.focus({ preventScroll: true }),
    );
  }
  async function saved() {
    if (!dialog) return;
    const { action } = dialog;
    if (action === 'role') invalidateForum(client);
    setHistoryPage(1);
    setNotice(actionDone[action]);
    setDialog(null);
    await refresh();
  }
  const total = list.data?.total ?? 0;
  const filtered = Boolean(filters.search || filters.status || filters.role);
  return (
    <section
      aria-label='Управление пользователями'
      className='grid min-w-0 gap-5'
    >
      {selected ? (
        <div className='flex flex-wrap items-center gap-x-6 gap-y-2'>
          <button
            type='button'
            ref={back}
            className='flex min-h-10 items-center gap-2 text-sm text-violet-300 hover:text-violet-200'
            onClick={showList}
          >
            <LuArrowLeft size={17} aria-hidden />К списку пользователей
          </button>
          {returnToReports && (
            <button
              type='button'
              className='min-h-10 text-sm text-slate-300 hover:text-white'
              onClick={returnToReports}
            >
              {returnLabel}
            </button>
          )}
        </div>
      ) : (
        <form
          role='search'
          aria-label='Поиск пользователей'
          className='grid min-w-0 grid-cols-2 gap-3 lg:grid-cols-[1fr_200px_210px]'
          onSubmit={submitSearch}
        >
          <div className='bg-dark-1b col-span-2 flex min-h-12 min-w-0 items-center gap-3 rounded-xl border border-white/10 pr-1 pl-4 text-slate-400 focus-within:border-violet-400 lg:col-span-1'>
            <LuSearch aria-hidden className='size-5 shrink-0' />
            <input
              ref={search}
              type='text'
              autoComplete='off'
              spellCheck={false}
              aria-label='Поиск по имени, ID или почте'
              placeholder='Имя, ID или почта'
              maxLength={320}
              value={term}
              onChange={(e) => setTerm(e.target.value)}
              className='min-w-0 flex-1 text-base text-white outline-none placeholder:text-slate-400'
            />
            {term && (
              <button
                type='button'
                aria-label='Очистить поиск'
                className='grid size-10 shrink-0 place-items-center rounded-lg hover:bg-white/5 hover:text-white'
                onClick={() => {
                  setTerm('');
                  filter({ search: undefined });
                  search.current?.focus();
                }}
              >
                <LuX size={17} aria-hidden />
              </button>
            )}
          </div>
          <select
            aria-label='Роль'
            className={cn(selectStyle, 'bg-dark-1b min-w-0 px-2 sm:px-3')}
            value={filters.role ?? ''}
            onChange={(e) =>
              filter({
                role: (e.target.value || undefined) as UserRole | undefined,
              })
            }
          >
            <option value=''>Все роли</option>
            {Object.entries(roles).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
          <select
            aria-label='Состояние'
            className={cn(selectStyle, 'bg-dark-1b min-w-0 px-2 sm:px-3')}
            value={filters.status ?? ''}
            onChange={(e) =>
              filter({
                status: (e.target.value ||
                  undefined) as AdminUserSearch['status'],
              })
            }
          >
            <option value=''>Все состояния</option>
            {Object.entries(states).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </form>
      )}
      {denied ? (
        <p role='alert'>У вас нет прав на управление пользователями.</p>
      ) : current.isError ? (
        <div className='bg-dark-1b grid justify-items-center gap-4 rounded-2xl p-8'>
          <p role='alert'>
            {errorCode(current.error) === 'admin_user_not_found'
              ? 'Пользователь не найден.'
              : 'Не удалось загрузить данные. Попробуйте ещё раз.'}
          </p>
          <button
            type='button'
            className={softButton}
            onClick={() => void current.refetch()}
          >
            Повторить
          </button>
        </div>
      ) : current.isPending || (!selected && waiting) ? (
        <div role='status' className='grid gap-3'>
          <span className='sr-only'>Загрузка пользователей…</span>
          <Bone className='h-24 rounded-2xl' />
          <Bone className='h-24 rounded-2xl' />
        </div>
      ) : selected && info.data ? (
        <>
          {notice && (
            <p
              role='status'
              className='flex items-center gap-2 rounded-xl border border-emerald-500/20 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200'
            >
              <LuCheck size={18} aria-hidden />
              {notice}
            </p>
          )}
          <UserDetails
            self={String(selected) === viewerId}
            data={info.data}
            open={(action) => {
              setNotice('');
              setDialog(action);
            }}
            page={historyPage}
            pages={Math.ceil(info.data.total / pageSize)}
            navigate={setHistoryPage}
          />
          {dialog && (
            <UserActionDialog
              {...dialog}
              close={() => setDialog(null)}
              saved={saved}
              refresh={() => void refresh()}
            />
          )}
        </>
      ) : (
        !selected &&
        list.data && (
          <>
            {filtered && (
              <div className='flex items-center justify-between gap-2 text-sm'>
                <p role='status' className='text-slate-400'>
                  Найдено пользователей — {total}
                </p>
                <button
                  type='button'
                  onClick={reset}
                  className='min-h-9 text-violet-300 hover:text-violet-200'
                >
                  Сбросить фильтры
                </button>
              </div>
            )}
            {list.data.items.length > 0 ? (
              <UserList
                users={list.data.items}
                viewerId={viewerId}
                select={show}
              />
            ) : (
              <div className='bg-dark-1b grid justify-items-center gap-3 rounded-2xl border border-white/[0.08] px-4 py-16 text-center'>
                <LuUsers size={32} className='text-violet-300' aria-hidden />
                <h2 className='text-xl font-semibold'>
                  {page === 1
                    ? 'Пользователи не найдены'
                    : 'На этой странице больше нет пользователей'}
                </h2>
                {page > 1 ? (
                  <button
                    type='button'
                    className={softButton}
                    onClick={() => setPage(1)}
                  >
                    В начало списка
                  </button>
                ) : (
                  <p className='text-sm text-slate-400'>
                    Попробуйте другое имя или измените фильтры.
                  </p>
                )}
              </div>
            )}
            <AdminPager
              page={page}
              pages={Math.ceil(total / pageSize)}
              navigate={(n) => {
                setPage(n);
                top();
              }}
            />
          </>
        )
      )}
    </section>
  );
}
