import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import { SearchBox, useListSearch } from './AdminCollection';
import { AdminModal, inputStyle } from './AdminModal';
import { pageSize, useAdminQueries } from './model';
import { Capabilities, isGlobal, Scope } from './StaffAccess';
import { type DialogProps, StaffDialog } from './StaffDialog';
import { accountDate, softButton } from './userModel';

import { categoryLabel } from '@/entities/category';

import {
  type AdminCategory,
  adminUsersSearch,
  staffGrantPut,
  type StaffMember,
  type StaffRole,
} from '@/shared/api/generated';
import { ProfileAvatar } from '@/shared/ui';

export type Subject = Pick<StaffMember, 'userId' | 'name' | 'revision'> &
  Partial<StaffMember>;

export function StaffPicker({
  members,
  select,
  close,
}: {
  members: StaffMember[];
  select: (person: Subject) => void;
  close: () => void;
}) {
  const { key, privateQuery, viewerId } = useAdminQueries();
  const search = useListSearch();
  const results = useQuery({
    ...privateQuery,
    queryKey: [...key, 'staff-search', search.query],
    enabled: !!search.query && !search.waiting,
    queryFn: async ({ signal }) =>
      (
        await adminUsersSearch({
          signal,
          throwOnError: true,
          cache: 'no-store',
          body: { search: search.query },
          query: { page: 1, limit: pageSize },
        })
      ).data,
  });
  return (
    <AdminModal title='Добавить сотрудника' busy={false} close={close}>
      <SearchBox search={search} placeholder='Имя пользователя' />
      <div className='mt-4 grid gap-2 text-sm'>
        {search.waiting || results.isFetching ? (
          <p role='status'>Поиск…</p>
        ) : results.isError ? (
          <button
            type='button'
            className={softButton}
            onClick={() => void results.refetch()}
          >
            Повторить поиск
          </button>
        ) : (
          search.query &&
          results.data && (
            <>
              {!results.data.total && (
                <p role='status'>Пользователь не найден</p>
              )}
              {results.data.items.map((user) => {
                const member = members.find((item) => item.userId === user.id);
                const restricted =
                  user.role === 'superAdmin' ||
                  user.role === 'rude' ||
                  !!user.ban ||
                  viewerId === String(user.id);
                return (
                  <button
                    type='button'
                    key={user.id}
                    className='flex min-h-12 items-center gap-3 rounded-xl p-2 text-left enabled:hover:bg-white/5 disabled:opacity-60'
                    disabled={restricted || !!member?.roleId}
                    onClick={() =>
                      select(
                        member ?? {
                          userId: user.id,
                          name: user.username,
                          revision: 0,
                        },
                      )
                    }
                  >
                    <ProfileAvatar
                      width={36}
                      height={36}
                      authorName={user.username}
                      avatarUrl={user.avatarUrl}
                      className='size-9'
                    />
                    <span className='grow wrap-anywhere'>
                      @{user.username} · #{user.id}
                    </span>
                    <span className='text-right text-slate-400'>
                      {restricted
                        ? 'Недоступно'
                        : member?.roleId
                          ? 'Уже в команде'
                          : 'Выбрать'}
                    </span>
                  </button>
                );
              })}
              {results.data.total > pageSize && (
                <p className='text-slate-400'>
                  Показаны первые {pageSize} результатов. Уточните имя.
                </p>
              )}
            </>
          )
        )}
      </div>
    </AdminModal>
  );
}

function localTime(value?: string) {
  if (!value) return '';
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 19);
}

export function StaffGrantDialog({
  person,
  roles,
  categories,
  revoke,
  toggleSuspension,
  ...props
}: DialogProps & {
  person: Subject;
  roles: StaffRole[];
  categories: AdminCategory[];
  revoke?: boolean;
  toggleSuspension?: boolean;
}) {
  const [roleId, setRoleId] = useState(person.roleId ?? 0);
  const [global, setGlobal] = useState(person.allCategories ?? false);
  const [ids, setIds] = useState(person.categoryIds ?? []);
  const [until, setUntil] = useState(localTime(person.expiresAt));
  const [now] = useState(() => Date.now());
  const [suspended, setSuspended] = useState(
    toggleSuspension ? !person.suspended : (person.suspended ?? false),
  );
  const role = roles.find((item) => item.id === roleId);
  const expiry = until ? new Date(until) : undefined;
  const expired = !!expiry && !(expiry.getTime() > now);
  const forum = !!role?.permissions.includes('reports');
  const invalid = !role || expired || (forum && !global && !ids.length);
  const toggleLabel = suspended ? 'Приостановить' : 'Возобновить';
  return (
    <StaffDialog
      {...props}
      reasons={
        revoke
          ? [
              'Сотрудник решил покинуть команду по собственному желанию.',
              'Команда пересмотрела состав после длительного отсутствия сотрудника.',
            ]
          : toggleSuspension
            ? suspended
              ? [
                  'Сотрудник попросил о перерыве до возвращения в команду.',
                  'На время внутренней проверки полномочия нужно приостановить.',
                ]
              : [
                  'Сотрудник вернулся к работе.',
                  'Внутренняя проверка завершена.',
                ]
            : undefined
      }
      title={
        revoke
          ? 'Отозвать права'
          : toggleSuspension
            ? toggleLabel + ' доступ'
            : person.roleId
              ? 'Изменить доступ'
              : 'Назначить роль'
      }
      action={
        revoke
          ? 'Отозвать права'
          : toggleSuspension
            ? toggleLabel
            : 'Сохранить доступ'
      }
      success={
        revoke
          ? 'Права отозваны'
          : suspended
            ? 'Полномочия приостановлены'
            : 'Доступ сохранён'
      }
      disabled={
        !revoke && (invalid || (person.factorEnabled === false && !suspended))
      }
      confirm={(auth) =>
        staffGrantPut({
          throwOnError: true,
          body: {
            ...auth,
            userId: person.userId,
            revision: person.revision,
            roleId: revoke ? 0 : roleId,
            roleRevision: revoke ? 0 : (role?.revision ?? 0),
            allCategories: !revoke && forum && global,
            categoryIds: revoke || !forum || global ? [] : ids,
            expiresAt: revoke
              ? undefined
              : toggleSuspension
                ? person.expiresAt
                : expiry?.toISOString(),
            suspended: !revoke && suspended,
          },
        })
      }
    >
      <p className='font-semibold wrap-anywhere text-violet-200'>
        @{person.name} · #{person.userId}
      </p>
      {!revoke && (
        <p
          className={
            person.factorEnabled === false
              ? 'text-sm text-amber-200'
              : 'text-sm text-slate-300'
          }
        >
          {person.factorEnabled === false
            ? 'У сотрудника нет 2FA. Можно приостановить или отозвать доступ.'
            : 'Права доступны только после подключения 2FA в профиле сотрудника.'}
        </p>
      )}
      {revoke ? (
        <p>
          Пользователь сразу потеряет доступ к панели. Аккаунт и история решений
          сохранятся.
        </p>
      ) : toggleSuspension ? (
        <div className='grid gap-3'>
          <p>Роль · {person.roleName}</p>
          <p>
            {suspended
              ? 'До возобновления доступа сотрудник не сможет работать в панели. Профиль и публикации сохранятся.'
              : 'Сотрудник снова получит назначенные права. Срок и доступные разделы сохранятся.'}
          </p>
          {!suspended && role && (
            <Capabilities rights={role.permissions} global={global} />
          )}
          {invalid && (
            <p role='alert' className='text-rose-300'>
              Проверьте срок и доступные разделы в настройках сотрудника.
            </p>
          )}
          <p className='text-[#c1a1ff]'>
            Изменение сохранится в истории ролей.
          </p>
        </div>
      ) : (
        <>
          <label>
            Роль сотрудника
            <select
              className={inputStyle}
              value={roleId}
              required
              onChange={(event) => setRoleId(Number(event.target.value))}
            >
              <option value={0} disabled>
                Выберите роль
              </option>
              {roles.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          {forum && (
            <fieldset>
              <legend className='font-semibold'>Разделы форума</legend>
              <label className='flex min-h-10 items-center gap-2'>
                <input
                  type='checkbox'
                  checked={global}
                  onChange={(event) => setGlobal(event.target.checked)}
                  className='size-4 accent-violet-500'
                />
                Все разделы, включая новые
              </label>
              {!global && (
                <div className='grid max-h-40 overflow-auto rounded-xl border border-white/10 p-2'>
                  {categories.map((category) => (
                    <label
                      key={category.id}
                      className='flex min-h-9 items-center gap-2 px-1 wrap-anywhere'
                    >
                      <input
                        type='checkbox'
                        className='size-4 shrink-0 accent-violet-500'
                        checked={ids.includes(category.id)}
                        onChange={(event) =>
                          setIds(
                            event.target.checked
                              ? [...ids, category.id]
                              : ids.filter((id) => id !== category.id),
                          )
                        }
                      />
                      {categoryLabel(category.name)}
                    </label>
                  ))}
                </div>
              )}
            </fieldset>
          )}
          <label>
            Доступ до (местное время)
            <input
              type='datetime-local'
              step='any'
              className={inputStyle + ' scheme-dark'}
              value={until}
              onChange={(event) => setUntil(event.target.value)}
            />
            <span className='mt-1 block text-slate-400'>
              Оставьте поле пустым для бессрочного доступа.
            </span>
          </label>
          {expired && (
            <p role='alert' className='text-rose-300'>
              Срок истёк. Выберите будущую дату или очистите поле.
            </p>
          )}
          {!!person.roleId && (
            <label className='flex items-center gap-2'>
              <input
                type='checkbox'
                className='size-4 shrink-0 accent-violet-500'
                checked={suspended}
                onChange={(event) => setSuspended(event.target.checked)}
              />
              Приостановить полномочия без блокировки аккаунта
            </label>
          )}
          {role && (
            <div
              aria-live='polite'
              className='grid gap-2 rounded-xl bg-black/20 p-3 wrap-anywhere'
            >
              <h3 className='font-semibold'>Что будет доступно</h3>
              {suspended ? (
                <p>До возобновления полномочий доступа к панели не будет.</p>
              ) : forum && !global && !ids.length ? (
                <p>Выберите хотя бы один раздел.</p>
              ) : (
                !expired && (
                  <>
                    <p>
                      {forum ? (
                        <Scope
                          categories={categories}
                          ids={ids}
                          global={global}
                        />
                      ) : (
                        'Только поддержка'
                      )}{' '}
                      ·{' '}
                      {expiry
                        ? 'до ' + accountDate(expiry.toISOString())
                        : 'бессрочно'}
                    </p>
                    <Capabilities rights={role.permissions} global={global} />
                    {forum &&
                      role.permissions.some((code) =>
                        code.startsWith('support'),
                      ) && (
                        <p>
                          Категории поддержки действуют независимо от выбранных
                          разделов форума.
                        </p>
                      )}
                    {!global &&
                      role.permissions.some((code) =>
                        ['mute', 'banTemporary', 'banPermanent'].includes(code),
                      ) && (
                        <p className='text-amber-200'>
                          Сотрудник сможет разбирать жалобы только в выбранных
                          разделах. Мут и блокировка действуют на всём форуме.
                        </p>
                      )}
                    {!global && role.permissions.some(isGlobal) && (
                      <p className='text-amber-200'>
                        Для управления разделами и фильтрами нужен доступ ко
                        всем разделам.
                      </p>
                    )}
                  </>
                )
              )}
            </div>
          )}
        </>
      )}
    </StaffDialog>
  );
}
