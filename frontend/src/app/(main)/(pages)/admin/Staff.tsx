import { useState } from 'react';
import { LuPlus, LuShieldAlert } from 'react-icons/lu';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { useAdminQueries } from './model';
import { Capabilities, Scope } from './StaffAccess';
import { StaffRoleDialog } from './StaffDialog';
import { StaffGrantDialog, StaffPicker, type Subject } from './StaffGrant';
import { accountDate, softButton } from './userModel';

import {
  type AdminCategory,
  getStaffQuality,
  type StaffEvent,
  type StaffMetrics,
  type StaffRole,
  type StaffTeam,
  staffTeamGet,
} from '@/shared/api/generated';
import { ProfileAvatar } from '@/shared/ui';

const card =
  'bg-dark-1b grid min-w-0 content-start gap-4 rounded-2xl border border-white/[0.08] p-5 wrap-anywhere sm:p-6';
const events: Record<string, string> = {
  createRole: 'Создание роли',
  editRole: 'Изменение роли',
  removeRole: 'Удаление роли',
  grant: 'Назначение',
  edit: 'Изменение доступа',
  suspend: 'Приостановка',
  resume: 'Возобновление',
  revoke: 'Отзыв прав',
};

function History({ items }: { items: StaffEvent[] }) {
  if (!items.length) return null;
  return (
    <details className='text-sm'>
      <summary className='cursor-pointer py-2 font-medium text-violet-200'>
        История изменений
      </summary>
      <ol className='max-h-80 divide-y divide-white/10 overflow-auto'>
        {items.map((item) => (
          <li key={item.id} className='grid gap-1 py-3'>
            <p className='font-semibold'>
              {events[item.action] ?? item.action} · {item.subject}
            </p>
            <p className='text-slate-400'>
              @{item.actor} · {accountDate(item.createdAt)}
            </p>
            {item.detail && <p className='text-slate-300'>{item.detail}</p>}
            <p>{item.reason}</p>
          </li>
        ))}
      </ol>
    </details>
  );
}

function Quality({ metrics }: { metrics: StaffMetrics }) {
  const ratio = metrics.appealed
    ? Math.round((metrics.reversed / metrics.appealed) * 100) +
      '% (' +
      metrics.reversed +
      ' из ' +
      metrics.appealed +
      ')'
    : 'Нет апелляций';
  return (
    <>
      <dl className='grid grid-cols-2 gap-3 rounded-xl bg-black/20 p-4 text-sm sm:grid-cols-3'>
        {[
          ['Разобрано жалоб', metrics.reviewed],
          [
            'Среднее время до решения',
            metrics.reviewed
              ? Math.round(metrics.averageMinutes) + ' мин'
              : '—',
          ],
          ['Просрочки', metrics.overdue],
          ['Наказания', metrics.sanctions],
          ['Отмены по апелляциям', ratio],
          ['Ошибочные скрытия', metrics.mistakenHides],
        ].map(([label, value]) => (
          <div key={label} className='flex flex-col gap-1'>
            <dt className='text-xs text-slate-400'>{label}</dt>
            <dd className='font-semibold'>{value}</dd>
          </div>
        ))}
      </dl>
      <p className='text-sm text-slate-400'>
        Последняя активность ·{' '}
        {metrics.lastActivity
          ? accountDate(metrics.lastActivity)
          : 'Нет решений'}
      </p>
    </>
  );
}

type Dialog =
  | { kind: 'role'; role?: StaffRole; remove?: boolean; count: number }
  | { kind: 'pick' }
  | { kind: 'grant'; person: Subject; revoke?: boolean; roles: StaffRole[] };

interface Props {
  view: 'roles' | 'team';
  categories: AdminCategory[];
  notify: (message: string) => void;
}

export default function Staff({ view, categories, notify }: Props) {
  const { key, privateQuery, viewerId } = useAdminQueries();
  const client = useQueryClient();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const rolesView = view === 'roles';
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
    enabled: !rolesView,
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
      <div role='alert' className={card}>
        Не удалось загрузить состав команды.
        <button type='button' className={softButton} onClick={refresh}>
          Повторить
        </button>
      </div>
    );
  if (!staff.data) return <p role='status'>Загрузка команды…</p>;
  const { roles, members, history }: StaffTeam = staff.data;
  const dialogs = { close, saved, refresh };
  const metricsById = new Map(
    quality.data?.items.map((item) => [item.userId, item]),
  );
  const showPicker = () => setDialog({ kind: 'pick' });
  const editGrant = (person: Subject, revoke = false) =>
    setDialog({ kind: 'grant', person, revoke, roles });
  return (
    <section
      className='grid min-w-0 gap-5'
      aria-label={rolesView ? 'Управление ролями' : 'Состав команды'}
    >
      <header className='flex flex-wrap items-center justify-between gap-4'>
        <p className='max-w-3xl text-sm text-slate-300'>
          {rolesView
            ? 'Только главный администратор может выдавать права и окончательно удалять медиафайлы. Эту роль нельзя назначить через панель.'
            : 'Права команды назначаются отдельно от роли на форуме. Приостановка доступа сохраняет аккаунт и историю решений.'}
        </p>
        <button
          type='button'
          className={softButton + ' border-violet-400/40 text-violet-100'}
          onClick={
            rolesView ? () => setDialog({ kind: 'role', count: 0 }) : showPicker
          }
        >
          <LuPlus aria-hidden />
          {rolesView ? 'Создать роль' : 'Добавить сотрудника'}
        </button>
      </header>
      {rolesView ? (
        <>
          <div className='grid gap-4 md:grid-cols-2 xl:grid-cols-3'>
            {roles.map((role) => {
              const count = members.filter(
                (member) => member.roleId === role.id,
              ).length;
              return (
                <article key={role.id} className={card}>
                  <div>
                    <p className='mb-2 text-sm text-slate-400'>
                      Уровень {role.rank} ·{' '}
                      {role.preset ? 'Встроенная' : 'Своя роль'} · Назначений{' '}
                      {count}
                    </p>
                    <h2 className='text-xl font-semibold'>{role.name}</h2>
                  </div>
                  <Capabilities rights={role.permissions} />
                  <div className='flex flex-wrap gap-2'>
                    <button
                      type='button'
                      className={softButton}
                      aria-label={'Изменить роль ' + role.name}
                      onClick={() => setDialog({ kind: 'role', role, count })}
                    >
                      Изменить
                    </button>
                    {!role.preset && !count && (
                      <button
                        type='button'
                        className={softButton + ' text-rose-200'}
                        aria-label={'Удалить роль ' + role.name}
                        onClick={() =>
                          setDialog({ kind: 'role', role, remove: true, count })
                        }
                      >
                        Удалить
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
          <History
            items={history.filter((item) => item.action.endsWith('Role'))}
          />
        </>
      ) : (
        <>
          <details className='text-sm text-slate-300'>
            <summary className='cursor-pointer text-violet-200'>
              Как считаются показатели
            </summary>
            <p className='mt-2 max-w-3xl leading-relaxed'>
              Учитываются закрытые жалобы за всё время. Просрочка засчитывается,
              только если для жалобы был записан срок решения. Доля отмен
              показывает, сколько решений полностью отменено по итогам
              рассмотренных апелляций. Каждое отменённое скрытие учитывается
              один раз.
            </p>
          </details>
          {quality.error ? (
            <p
              role='alert'
              className='flex flex-wrap items-center gap-3 text-amber-200'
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
              <aside className='rounded-2xl border border-amber-300/25 bg-amber-400/5 p-5 text-amber-100'>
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
          <div className='grid gap-4 xl:grid-cols-2'>
            {members.map((member) => {
              const owner = member.rank === 4;
              const metrics = metricsById.get(member.userId);
              const status = member.active
                ? 'Активен'
                : member.suspended
                  ? 'Приостановлен'
                  : !member.roleId
                    ? 'Права отозваны'
                    : 'Нет доступа';
              return (
                <article key={member.userId} className={card}>
                  <header className='flex flex-wrap items-center gap-3'>
                    <ProfileAvatar
                      authorName={member.name}
                      avatarUrl={member.avatarUrl}
                      width={48}
                      height={48}
                      className='size-12'
                    />
                    <div className='min-w-0 flex-1'>
                      <h2 className='font-semibold'>@{member.name}</h2>
                      <p className='text-sm text-slate-300'>
                        {owner ? 'Главный администратор' : member.roleName}
                      </p>
                    </div>
                    <span
                      className={
                        'rounded-lg px-2.5 py-1 text-xs ' +
                        (member.active
                          ? 'bg-emerald-500/10 text-emerald-200'
                          : 'bg-white/5 text-slate-300')
                      }
                    >
                      {status}
                    </span>
                  </header>
                  {owner ? (
                    <p className='text-sm text-violet-200'>
                      Все права во всех разделах
                    </p>
                  ) : (
                    !!member.roleId && (
                      <>
                        <div className='grid gap-1 text-sm'>
                          <p>
                            {member.permissions.includes('reports') ? (
                              <Scope
                                categories={categories}
                                ids={member.categoryIds}
                                global={member.allCategories}
                              />
                            ) : (
                              'Только поддержка'
                            )}{' '}
                            ·{' '}
                            {member.expiresAt
                              ? 'до ' + accountDate(member.expiresAt)
                              : 'бессрочно'}
                          </p>
                          {member.grantedAt && (
                            <p className='text-slate-400'>
                              Права выдал @{member.grantedBy} ·{' '}
                              {accountDate(member.grantedAt)}
                            </p>
                          )}
                        </div>
                        {member.active && (
                          <Capabilities
                            rights={member.permissions}
                            global={member.allCategories}
                          />
                        )}
                      </>
                    )
                  )}
                  {metrics &&
                    !quality.error &&
                    (owner ||
                      !member.roleId ||
                      member.permissions.includes('reports')) && (
                      <Quality metrics={metrics} />
                    )}
                  {!owner && String(member.userId) !== viewerId && (
                    <div className='flex flex-wrap gap-2'>
                      <button
                        type='button'
                        className={softButton}
                        onClick={() => editGrant(member)}
                      >
                        {member.roleId ? 'Изменить доступ' : 'Назначить роль'}
                        <span className='sr-only'> для @{member.name}</span>
                      </button>
                      {!!member.roleId && (
                        <button
                          type='button'
                          className={softButton + ' text-rose-200'}
                          onClick={() => editGrant(member, true)}
                        >
                          Отозвать права
                          <span className='sr-only'> у @{member.name}</span>
                        </button>
                      )}
                    </div>
                  )}
                  <History
                    items={history.filter(
                      (item) =>
                        item.userId === member.userId &&
                        !item.action.endsWith('Role'),
                    )}
                  />
                </article>
              );
            })}
          </div>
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
