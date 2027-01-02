import { type FormEvent, type ReactNode, useRef, useState } from 'react';

import { AdminModal, inputStyle } from './AdminModal';
import { errorCode, saveError } from './model';
import { permissions } from './StaffAccess';
import { softButton } from './userModel';

import { type StaffRole, staffRolePut } from '@/shared/api/generated';

export interface DialogProps {
  close: () => void;
  saved: (message: string) => void;
  refresh: () => void;
}

interface Auth {
  password: string;
  reason: string;
}

export function StaffDialog({
  title,
  action,
  confirm,
  children,
  close,
  refresh,
  saved,
  disabled,
  success,
  reasons,
}: DialogProps & {
  title: string;
  action: string;
  success: string;
  confirm: (auth: Auth) => Promise<unknown>;
  children: ReactNode;
  disabled?: boolean;
  reasons?: readonly string[];
}) {
  const submitting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [stale, setStale] = useState(false);
  const [basis, setBasis] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || disabled || stale) return;
    const form = event.currentTarget;
    const reason = String(new FormData(form).get('reason') ?? '').trim();
    if (!reason) return setError('Укажите причину изменения.');
    const password = form.elements.namedItem('password');
    if (!(password instanceof HTMLInputElement) || !password.value) return;
    setError('');
    submitting.current = true;
    setBusy(true);
    try {
      // Reauthentication is local to this submission and never enters query caches.
      await confirm({ password: password.value, reason });
      saved(success);
    } catch (failure) {
      const code = errorCode(failure);
      if (
        [
          'admin_state_changed',
          'admin_forbidden',
          'admin_protected_account',
          'admin_restricted_role',
          'staff_mfa_required',
          'admin_user_not_found',
        ].includes(code)
      ) {
        setStale(true);
        refresh();
      }
      setError(
        code === 'admin_state_changed'
          ? 'Проверьте обновлённый список. Данные могли измениться, а название роли может быть занято.'
          : code === 'admin_restricted_role'
            ? 'Этому пользователю нельзя назначить права.'
            : saveError(failure),
      );
    } finally {
      password.value = '';
      submitting.current = false;
      setBusy(false);
    }
  }
  return (
    <AdminModal title={title} busy={busy} close={close}>
      <form
        onSubmit={submit}
        onChange={() => {
          if (!stale) setError('');
        }}
      >
        <fieldset
          disabled={busy || stale}
          className='grid min-w-0 gap-4 text-sm'
        >
          {children}
          {reasons && (
            <fieldset className='grid gap-3'>
              <legend className='mb-3 text-lg font-semibold'>Основание</legend>
              {reasons.map((option) => (
                <label
                  key={option}
                  className='flex items-center gap-3 rounded-xl border border-[#292d3f] bg-[#121521] p-4 text-base text-[#b7bbd0] has-checked:border-[#7651b9] has-checked:bg-[#282042]'
                >
                  <input
                    type='radio'
                    name='basis'
                    className='size-[18px] shrink-0 accent-violet-500'
                    checked={basis === option}
                    onChange={() => setBasis(option)}
                  />{' '}
                  {option}
                </label>
              ))}
            </fieldset>
          )}
          <label>
            Причина изменения
            <textarea
              name='reason'
              value={basis}
              onChange={(event) => setBasis(event.target.value)}
              className={inputStyle}
              rows={2}
              maxLength={1000}
              required
            />
          </label>
          <label>
            Ваш текущий пароль
            <input
              type='password'
              name='password'
              autoComplete='current-password'
              maxLength={256}
              className={inputStyle}
              required
            />
          </label>
          {error && (
            <p role='alert' className='text-rose-300'>
              {error}
            </p>
          )}
        </fieldset>
        <div className='mt-5 flex flex-wrap justify-end gap-2'>
          <button
            type='button'
            className={softButton}
            disabled={busy}
            onClick={close}
          >
            Отмена
          </button>
          <button
            type='submit'
            disabled={busy || stale || disabled}
            className={
              softButton + ' bg-violet-700 enabled:hover:bg-violet-600'
            }
          >
            {busy ? 'Сохранение…' : action}
          </button>
        </div>
      </form>
    </AdminModal>
  );
}

export function StaffRoleDialog({
  role,
  remove,
  count,
  ...props
}: DialogProps & { role?: StaffRole; remove?: boolean; count: number }) {
  const [name, setName] = useState(role?.name ?? '');
  const [rank, setRank] = useState(role?.rank ?? 1);
  const [rights, setRights] = useState(role?.permissions ?? ['reports']);
  const forum = rights.includes('reports');
  const available = (code: string, level: number) =>
    level <= rank &&
    (forum || code === 'reports' || code.startsWith('support'));
  const enabled = permissions
    .filter(
      ([code, , level]) => available(code, level) && rights.includes(code),
    )
    .map(([code]) => code);
  return (
    <StaffDialog
      {...props}
      title={remove ? 'Удалить роль' : role ? 'Изменить роль' : 'Создать роль'}
      action={remove ? 'Удалить роль' : 'Сохранить роль'}
      success={remove ? 'Роль удалена' : 'Роль сохранена'}
      disabled={name.trim().length < 2 || !enabled.length}
      confirm={(auth) =>
        staffRolePut({
          body: {
            ...auth,
            id: role?.id ?? 0,
            revision: role?.revision ?? 0,
            name: name.trim(),
            rank,
            permissions: enabled,
            remove: !!remove,
          },
          throwOnError: true,
        })
      }
    >
      {remove ? (
        <p className='wrap-anywhere'>
          Роль «{name}» будет удалена. Записи в истории сохранятся.
        </p>
      ) : (
        <>
          <label>
            Название роли
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              className={inputStyle}
              minLength={2}
              maxLength={60}
              required
            />
          </label>
          <label>
            Уровень полномочий
            <select
              value={rank}
              onChange={(event) => setRank(Number(event.target.value))}
              className={inputStyle}
            >
              <option value={1}>1 · Модератор</option>
              <option value={2}>2 · Старший модератор</option>
              <option value={3}>3 · Администратор</option>
            </select>
          </label>
          <p className='text-slate-400'>
            Нельзя наказывать сотрудников своего уровня и выше. При снижении
            уровня недоступные права снимаются.
          </p>
          <fieldset className='grid gap-1'>
            <legend className='mb-2 font-semibold'>Разрешённые действия</legend>
            {permissions.map(([code, label, level]) => (
              <label
                key={code}
                className='flex min-h-9 items-center gap-2 has-disabled:text-slate-400'
              >
                <input
                  type='checkbox'
                  className='size-4 accent-violet-500'
                  checked={enabled.includes(code)}
                  disabled={
                    !available(code, level) || (code === 'reports' && count > 0)
                  }
                  onChange={(event) =>
                    setRights(
                      event.target.checked
                        ? [...rights, code]
                        : rights.filter((item) => item !== code),
                    )
                  }
                />
                {label}
              </label>
            ))}
          </fieldset>
          {!enabled.length && (
            <p role='alert' className='text-amber-200'>
              Выберите хотя бы одно право.
            </p>
          )}
          <p className='text-slate-400'>
            {count > 0
              ? '«Разбор жалоб» можно изменить только у роли без назначений.'
              : 'Чтобы дать доступ только к поддержке, снимите «Разбор жалоб».'}{' '}
            Жалобы на сотрудников видны только главным администраторам.
          </p>
          {enabled.includes('filters') && (
            <p className='text-slate-400'>
              Фильтры работают только в режиме наблюдения. Автоматические
              блокировки отключены.
            </p>
          )}
          {count > 0 && (
            <p className='text-amber-200'>
              Изменения затронут всех, кому назначена роль. Назначений — {count}
              .
            </p>
          )}
        </>
      )}
    </StaffDialog>
  );
}
