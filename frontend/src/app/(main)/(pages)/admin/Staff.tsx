import { useState } from 'react';
import {
  LuColumns3,
  LuHistory,
  LuLockKeyhole,
  LuShieldAlert,
  LuShieldCheck,
  LuUserPlus,
  LuUsers,
} from 'react-icons/lu';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { AdminTabs, AdminTitle } from './AdminTitle';
import { useAdminQueries } from './model';
import { StaffRoleDialog } from './StaffDialog';
import { StaffGrantDialog, StaffPicker, type Subject } from './StaffGrant';
import { StaffMatrix, StaffRules } from './StaffMatrix';
import { StaffDirectory, StaffHistory } from './StaffMembers';
import { accountDate, softButton } from './userModel';

import {
  type AdminCategory,
  getStaffQuality,
  type StaffRole,
  staffTeamGet,
} from '@/shared/api/generated';

type Dialog =
  | { kind: 'role'; role?: StaffRole; remove?: boolean; count: number }
  | { kind: 'pick' }
  | {
      kind: 'grant';
      person: Subject;
      revoke?: boolean;
      toggleSuspension?: boolean;
      roles: StaffRole[];
    };

interface Props {
  view: 'roles' | 'team';
  categories: AdminCategory[];
  notify: (message: string) => void;
}

const teamTabs = ['Команда', 'История ролей', 'Права модератора'] as const;
const roleTabs = ['Матрица прав', 'Участники', 'Правила доступа'] as const;
type Page = (typeof teamTabs | typeof roleTabs)[number];
const icons = {
  Команда: LuUsers,
  'История ролей': LuHistory,
  'Права модератора': LuShieldCheck,
  'Матрица прав': LuColumns3,
  Участники: LuUsers,
  'Правила доступа': LuLockKeyhole,
};
export default function Staff({ view, categories, notify }: Props) {
  const { key, privateQuery, viewerId } = useAdminQueries();
  const client = useQueryClient();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const rolesView = view === 'roles';
  const [page, setPage] = useState<Page>(
    rolesView ? 'Матрица прав' : 'Команда',
  );
  const [memberId, setMemberId] = useState<number>();
  const staff = useQuery({
    ...privateQuery,
    queryKey: [...key, 'staff'],
    queryFn: async ({ signal }) =>
      (await staffTeamGet({ signal, cache: 'no-store', throwOnError: true }))
        .data,
  });
  const quality = useQuery({
    ...privateQuery,
    queryKey: [...key, 'staff-quality'],
    enabled:
      page === 'Команда' || page === 'Участники' || page === 'Права модератора',
    queryFn: async ({ signal }) =>
      (await getStaffQuality({ signal, cache: 'no-store', throwOnError: true }))
        .data,
  });
  function close() {
    setDialog(null);
  }
  function refresh() {
    void client.invalidateQueries({ queryKey: key });
  }
  function saved(message: string) {
    close();
    notify(message);
    refresh();
  }
  if (staff.error)
    return (
      <div role='alert' className='grid justify-items-start gap-4'>
        Не удалось загрузить состав команды.
        <button type='button' className={softButton} onClick={refresh}>
          Повторить
        </button>
      </div>
    );
  if (!staff.data) return <p role='status'>Загрузка команды…</p>;
  const { roles, members, history } = staff.data;
  const dialogs = { close, saved, refresh };
  const showPicker = () => setDialog({ kind: 'pick' });
  const editGrant = (
    person: Subject,
    revoke = false,
    toggleSuspension = false,
  ) => setDialog({ kind: 'grant', person, revoke, toggleSuspension, roles });
  const editRole = (role?: StaffRole, remove = false) =>
    setDialog({
      kind: 'role',
      role,
      remove,
      count: role ? members.filter((m) => m.roleId === role.id).length : 0,
    });
  return (
    <section
      className='min-w-0 text-[#f8f9fe]'
      aria-label={rolesView ? 'Управление ролями' : 'Состав команды'}
    >
      <AdminTitle
        title={rolesView ? 'Роли и права доступа' : 'Управление модераторами'}
      >
        {rolesView && page !== 'Участники' ? undefined : (
          <button
            type='button'
            className='inline-flex min-h-[52px] items-center justify-center gap-3 rounded-[10px] bg-[#8632f4] px-5 font-semibold hover:bg-[#9247f7] sm:-my-0.5 sm:min-w-[301px]'
            onClick={showPicker}
          >
            <LuUserPlus aria-hidden size={18} />
            {rolesView ? 'Добавить сотрудника' : 'Назначить модератора'}
          </button>
        )}
      </AdminTitle>
      <AdminTabs<Page>
        items={rolesView ? roleTabs : teamTabs}
        value={page}
        onChange={setPage}
        icons={icons}
        counts={{ Команда: members.length }}
        label={rolesView ? 'Разделы прав доступа' : 'Разделы команды'}
      />
      {page === 'Матрица прав' && (
        <StaffMatrix
          roles={roles}
          members={members}
          edit={editRole}
          rules={() => setPage('Правила доступа')}
        />
      )}
      {page === 'Правила доступа' && (
        <StaffRules back={() => setPage('Матрица прав')} />
      )}
      {page === 'История ролей' && <StaffHistory items={history} />}
      {(page === 'Команда' ||
        page === 'Участники' ||
        page === 'Права модератора') && (
        <>
          {quality.error ? (
            <p
              role='alert'
              className='mb-4 flex flex-wrap items-center gap-3 text-amber-200'
            >
              Не удалось загрузить показатели и предупреждения.
              <button
                type='button'
                className={softButton}
                onClick={() => void quality.refetch()}
              >
                Повторить
              </button>
            </p>
          ) : !quality.data ? (
            <p role='status'>Загрузка показателей…</p>
          ) : (
            !!quality.data.alerts.length && (
              <aside className='mb-4 rounded-2xl border border-amber-300/25 bg-amber-400/5 p-5 text-amber-100'>
                <h2 className='flex items-center gap-2 font-semibold'>
                  <LuShieldAlert aria-hidden />
                  Требует внимания
                </h2>
                <ul className='mt-3 grid max-h-60 gap-2 overflow-auto text-sm'>
                  {quality.data.alerts.map(
                    ({ userId, message, createdAt }, index) => (
                      <li key={index}>
                        @
                        {members.find((member) => member.userId === userId)
                          ?.name ?? userId}{' '}
                        · {message} · {accountDate(createdAt)}
                      </li>
                    ),
                  )}
                </ul>
              </aside>
            )
          )}
          <StaffDirectory
            team={staff.data}
            metrics={quality.error ? undefined : quality.data?.items}
            viewerId={viewerId}
            memberId={memberId}
            select={setMemberId}
            categories={categories}
            edit={editGrant}
            access={page === 'Права модератора'}
            rolesView={rolesView}
            changePage={(access) =>
              setPage(
                access
                  ? 'Права модератора'
                  : rolesView
                    ? 'Участники'
                    : 'Команда',
              )
            }
          />
        </>
      )}
      {dialog?.kind === 'role' && <StaffRoleDialog {...dialogs} {...dialog} />}
      {dialog?.kind === 'pick' && (
        <StaffPicker
          members={members}
          select={(person) => editGrant(person)}
          close={close}
        />
      )}
      {dialog?.kind === 'grant' && (
        <StaffGrantDialog {...dialogs} {...dialog} categories={categories} />
      )}
    </section>
  );
}
