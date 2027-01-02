import { useEffect, useRef, useState } from 'react';
import {
  LuArrowLeft,
  LuCheck,
  LuHistory,
  LuShieldAlert,
  LuShieldCheck,
  LuUsers,
} from 'react-icons/lu';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { AdminTabs, AdminTitle } from './AdminTitle';
import { errorCode, invalidateForum, pageSize, useAdminQueries } from './model';
import UserActionDialog from './UserActionDialog';
import { UserDetails, type UserView } from './UserDetails';
import { UserDirectory, usersPerPage } from './UserDirectory';
import UserJournal from './UserJournal';
import { type AccountDialog, actionDone, softButton } from './userModel';

import {
  adminUserGet,
  type AdminUserSearch,
  adminUsersSearch,
} from '@/shared/api/generated';
import { userMeQueryKey } from '@/shared/api/generated/@tanstack/react-query.gen';
import { cn } from '@/shared/lib/classNames';
import { Bone } from '@/shared/ui';

const sections = [
  'Пользователи',
  'Ограничения',
  'Команда',
  'История действий',
] as const;
type Section = (typeof sections)[number];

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
  const [section, setSection] = useState<Section>('Пользователи');
  const [selected, setSelected] = useState(initialUserId);
  const [view, setView] = useState<UserView>('card');
  const [term, setTerm] = useState(initialUserId ? '#' + initialUserId : '');
  const [filters, setFilters] = useState<AdminUserSearch>({
    search: term || undefined,
  });
  const [page, setPage] = useState(1);
  const [historyPage, setHistoryPage] = useState(1);
  const [dialog, setDialog] = useState<AccountDialog | null>(null);
  const [notice, setNotice] = useState('');
  const search = useRef<HTMLInputElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const waiting = term.trim() !== (filters.search ?? '');
  const journal = section === 'История действий';

  useEffect(() => {
    if (!waiting) return;
    const id = window.setTimeout(() => {
      setFilters((prev) => ({ ...prev, search: term.trim() || undefined }));
      setPage(1);
    }, 300);
    return () => window.clearTimeout(id);
  }, [term, waiting]);

  useEffect(() => {
    if (selected) back.current?.focus();
  }, [selected]);

  const list = useQuery({
    ...privateQuery,
    queryKey: [...key, 'users', 'search', filters, page, usersPerPage],
    enabled: !!viewerId && !journal && !waiting,
    queryFn: async ({ signal }) =>
      (
        await adminUsersSearch({
          signal,
          throwOnError: true,
          cache: 'no-store',
          body: { ...filters, withCounts: true },
          query: { page, limit: usersPerPage },
        })
      ).data,
  });
  const first = list.data?.items[0]?.id;
  const accountId = waiting || journal ? undefined : (selected ?? first);
  const info = useQuery({
    ...privateQuery,
    queryKey: [...key, 'users', 'detail', accountId, historyPage],
    enabled: !!viewerId && !!accountId,
    queryFn: async ({ signal }) =>
      (
        await adminUserGet({
          signal,
          cache: 'no-store',
          throwOnError: true,
          path: { userId: accountId! },
          query: { page: historyPage, limit: pageSize },
        })
      ).data,
  });
  const denied = [list.error, info.error].some(
    (e) => errorCode(e) === 'admin_forbidden',
  );
  useEffect(() => {
    if (denied) void client.invalidateQueries({ queryKey: userMeQueryKey() });
  }, [client, denied]);

  function changePage(next: number) {
    setView('card');
    setSelected(undefined);
    setPage(next);
    setHistoryPage(1);
    setNotice('');
  }
  function filter(changes: AdminUserSearch) {
    setFilters((prev) => ({
      ...prev,
      search: term.trim() || undefined,
      ...changes,
    }));
    changePage(1);
  }
  function changeSection(next: Section, target?: number) {
    const searchTerm = target ? '#' + target : '';
    setTerm(searchTerm);
    setSection(next);
    setFilters({
      search: searchTerm || undefined,
      scope:
        next === 'Ограничения'
          ? 'restricted'
          : next === 'Команда'
            ? 'team'
            : undefined,
    });
    changePage(1);
    setSelected(target);
  }
  function reset() {
    changeSection(section);
    search.current?.focus();
  }
  function show(id: number) {
    setSelected(id);
    setHistoryPage(1);
    setNotice('');
  }
  function showList() {
    setView('card');
    if (initialUserId && filters.search === '#' + initialUserId)
      changeSection('Пользователи');
    else changePage(page);
    window.requestAnimationFrame(() => search.current?.focus());
  }
  const refresh = () => client.invalidateQueries({ queryKey: key });
  async function saved() {
    if (!dialog) return;
    const { action } = dialog;
    if (action === 'role') invalidateForum(client);
    setHistoryPage(1);
    setNotice(actionDone[action]);
    setDialog(null);
    await refresh();
  }
  const counts = list.data?.counts;
  return (
    <section
      aria-label='Управление пользователями'
      className='@container/users min-w-0 text-[#f8f9fe]'
    >
      <AdminTitle title='Управление пользователями' />
      <AdminTabs
        items={sections}
        value={section}
        onChange={(value: Section) => changeSection(value)}
        icons={{
          Пользователи: LuUsers,
          Ограничения: LuShieldAlert,
          Команда: LuShieldCheck,
          'История действий': LuHistory,
        }}
        counts={{ Ограничения: counts?.restricted }}
      />
      {returnToReports && (
        <button
          type='button'
          className='mb-3 inline-flex min-h-10 items-center gap-2 text-[#c1a1ff] hover:text-white'
          onClick={returnToReports}
        >
          <LuArrowLeft aria-hidden />
          {returnLabel}
        </button>
      )}
      {denied ? (
        <p role='alert'>У вас нет прав на управление пользователями.</p>
      ) : journal ? (
        <UserJournal open={(id) => changeSection('Пользователи', id)} />
      ) : (
        <>
          {notice && (
            <p
              role='status'
              className='mb-3 flex items-center gap-2 rounded-xl border border-emerald-500/20 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200'
            >
              <LuCheck size={18} aria-hidden />
              {notice}
            </p>
          )}
          <div
            className={cn(
              'grid min-w-0 items-start gap-5',
              view === 'card' &&
                '@[1080px]/users:grid-cols-[minmax(0,864fr)_minmax(0,643fr)]',
            )}
          >
            {view === 'card' && (
              <div
                className={cn(
                  'min-w-0',
                  selected && 'hidden @[1080px]/users:block',
                )}
              >
                <UserDirectory
                  search={search}
                  term={term}
                  setTerm={(value) => {
                    setTerm(value);
                    changePage(1);
                  }}
                  filters={filters}
                  filter={filter}
                  reset={reset}
                  page={page}
                  changePage={changePage}
                  data={list.data}
                  loading={list.isPending || waiting}
                  selected={accountId}
                  select={show}
                  error={list.isError}
                  retry={() => void list.refetch()}
                />
              </div>
            )}
            <div
              className={cn(
                'min-w-0',
                !selected && 'hidden @[1080px]/users:block',
              )}
            >
              <button
                type='button'
                ref={back}
                className='mb-3 flex min-h-10 items-center gap-2 text-sm text-violet-300 hover:text-violet-200 @[1080px]/users:hidden'
                onClick={showList}
              >
                <LuArrowLeft size={17} aria-hidden />К списку пользователей
              </button>
              {!accountId && !waiting && !list.isPending ? (
                <p className='grid min-h-52 place-items-center rounded-2xl border border-[#292d3f] bg-[#151925] p-5 text-[#a2a9c0]'>
                  Выберите пользователя в списке
                </p>
              ) : info.isError ? (
                <div className='grid justify-items-center gap-4 rounded-2xl bg-[#151925] p-8'>
                  <p role='alert'>
                    {errorCode(info.error) === 'admin_user_not_found'
                      ? 'Пользователь не найден.'
                      : 'Не удалось загрузить данные. Попробуйте ещё раз.'}
                  </p>
                  <button
                    type='button'
                    className={softButton}
                    onClick={() => void info.refetch()}
                  >
                    Повторить
                  </button>
                </div>
              ) : info.data ? (
                <UserDetails
                  key={accountId}
                  self={String(accountId) === viewerId}
                  data={info.data}
                  view={view}
                  changeView={(next) => {
                    setSelected(accountId);
                    setView(next);
                    setHistoryPage(1);
                    setNotice('');
                    window.scrollTo({ top: 0, behavior: 'instant' });
                  }}
                  open={(action) => {
                    setNotice('');
                    setDialog(action);
                  }}
                  showList={showList}
                  page={historyPage}
                  pages={Math.ceil(info.data.total / pageSize)}
                  navigate={setHistoryPage}
                />
              ) : (
                <Bone className='h-[480px] rounded-2xl' />
              )}
            </div>
          </div>
          {dialog && (
            <UserActionDialog
              {...dialog}
              close={() => setDialog(null)}
              saved={saved}
              refresh={() => void refresh()}
            />
          )}
        </>
      )}
    </section>
  );
}
