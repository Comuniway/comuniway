import { type FormEvent, useRef, useState } from 'react';
import { LuCircleAlert } from 'react-icons/lu';

import { AdminModal, inputStyle } from './AdminModal';
import { errorCode, saveError } from './model';
import SanctionDuration, { parseDuration } from './SanctionDuration';
import { MessageField } from './Templates';
import {
  type AccountDialog,
  assignableRoles,
  roles,
  selectStyle,
  softButton,
} from './userModel';

import {
  adminUserAct,
  type AdminUserActionInputWritable,
  type AdminUserActionKind,
  type AssignableRole,
} from '@/shared/api/generated';
import { cn } from '@/shared/lib/classNames';

const actions: Record<AdminUserActionKind, [string, string, string]> = {
  warn: [
    'Предупреждение',
    'Отправить предупреждение',
    'Пользователь получит уведомление. Доступ к форуму сохранится.',
  ],
  mute: [
    'Ограничить публикации',
    'Назначить мут',
    'Участник сможет читать форум и сохранять черновики, но не сможет публиковать посты и комментарии.',
  ],
  ban: [
    'Заблокировать аккаунт',
    'Заблокировать',
    'Все сеансы завершатся. Вход в аккаунт будет недоступен. Публикации останутся на форуме.',
  ],
  unmute: [
    'Снять мут',
    'Снять мут',
    'Ограничение на публикации будет снято досрочно.',
  ],
  unban: [
    'Разблокировать аккаунт',
    'Разблокировать',
    'Пользователь снова сможет войти в аккаунт. Прежние сеансы не восстановятся.',
  ],
  logout: [
    'Завершить все сеансы',
    'Завершить сеансы',
    'Пользователь выйдет из аккаунта на всех устройствах и сможет войти снова.',
  ],
  role: [
    'Изменить роль',
    'Изменить роль',
    'После смены роли все сеансы пользователя завершатся. Доступ к админке останется только у суперадминов.',
  ],
};
interface Props extends AccountDialog {
  close: () => void;
  saved: () => Promise<void>;
  refresh: () => void;
}

export default function UserActionDialog({
  account,
  action,
  close,
  saved,
  refresh,
}: Props) {
  const [title, confirm, description] = actions[action];
  const [duration, setDuration] = useState('1440');
  const [error, setError] = useState('');
  const [stale, setStale] = useState(false);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const timed = action === 'mute' || action === 'ban';
  const notice = action !== 'logout' && action !== 'role';

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || stale) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const reason = String(fields.get('reason') ?? '').trim();
    if (!reason) return setError('Укажите причину решения.');
    const body: AdminUserActionInputWritable = {
      action,
      reason,
      revision: account.revision,
      expectedRole: account.role,
    };
    if (timed) {
      const time = parseDuration(fields, duration, action === 'ban');
      if (typeof time === 'string') return setError(time);
      Object.assign(body, time);
    }
    if (action === 'unmute') body.restrictionId = account.mute?.id;
    if (action === 'unban') body.restrictionId = account.ban?.id;
    if (action === 'role') {
      body.newRole = String(fields.get('role') ?? '') as AssignableRole;
      if (!assignableRoles.includes(body.newRole))
        return setError('Выберите новую роль.');
    }
    if (action === 'role' || body.permanent) {
      body.currentPassword = String(fields.get('password') ?? '');
      if (!body.currentPassword)
        return setError('Введите свой пароль для подтверждения.');
    }
    setError('');
    submitting.current = true;
    setBusy(true);
    try {
      // Keep the reauthentication password out of query keys and mutation caches.
      await adminUserAct({
        path: { userId: account.id },
        body,
        throwOnError: true,
      });
      await saved();
    } catch (failure) {
      const code = errorCode(failure);
      if (
        [
          'admin_state_changed',
          'admin_protected_account',
          'admin_forbidden',
          'admin_user_not_found',
          'admin_restricted_role',
        ].includes(code)
      ) {
        setStale(true);
        refresh();
      }
      const password = form.querySelector('input[type=password]');
      if (password instanceof HTMLInputElement) password.value = '';
      setError(saveError(failure));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <AdminModal title={title} busy={busy} close={close}>
      <form
        onSubmit={submit}
        className='grid gap-5'
        onChange={() => {
          if (!stale) setError('');
        }}
      >
        <div className='grid gap-2'>
          <p className='font-semibold wrap-anywhere text-violet-200'>
            @{account.username}{' '}
            <span className='font-normal text-slate-400'>#{account.id}</span>
          </p>
          <p className='text-sm leading-6 text-slate-300'>
            {description}
            {action === 'unban' &&
              account.mute &&
              ' Действующий мут сохранится.'}
            {action === 'unmute' &&
              account.ban &&
              ' Блокировка аккаунта сохранится.'}
          </p>
        </div>
        {timed && (
          <SanctionDuration
            action={action}
            duration={duration}
            setDuration={setDuration}
            busy={busy}
          />
        )}
        {action === 'role' && (
          <label className='grid gap-2 text-sm font-medium'>
            Новая роль
            <select
              name='role'
              className={selectStyle}
              defaultValue=''
              disabled={busy}
            >
              <option value='' disabled>
                Выберите роль
              </option>
              {assignableRoles
                .filter((role) => role !== account.role)
                .map((role) => (
                  <option
                    key={role}
                    value={role}
                    disabled={
                      role === 'moderator' &&
                      Boolean(account.mute || account.ban)
                    }
                  >
                    {roles[role]}
                  </option>
                ))}
            </select>
            {(account.mute || account.ban) && (
              <span className='text-xs font-normal text-slate-400'>
                Перед назначением модератора нужно снять ограничения.
              </span>
            )}
          </label>
        )}
        <div>
          <label htmlFor='action-reason' className='text-sm font-medium'>
            Причина решения
          </label>
          <MessageField
            templates={notice}
            id='action-reason'
            maxLength={1000}
            name='reason'
            disabled={busy || stale}
            rows={3}
            className={cn(inputStyle, 'min-h-24 resize-y')}
            aria-describedby='reason-info'
          />
          <p id='reason-info' className='mt-1 text-xs leading-5 text-slate-400'>
            {notice
              ? 'Участник увидит причину. Не указывайте данные автора жалобы.'
              : 'Эту запись увидят только суперадмины.'}
          </p>
        </div>
        {action === 'role' && (
          <label className='text-sm font-medium'>
            Ваш пароль
            <input
              type='password'
              name='password'
              autoComplete='current-password'
              maxLength={256}
              disabled={busy || stale}
              className={inputStyle}
            />
          </label>
        )}
        {error && (
          <p role='alert' className='flex gap-2 text-sm text-rose-300'>
            <LuCircleAlert aria-hidden className='size-5 shrink-0' />
            {error}
          </p>
        )}
        <div className='flex flex-wrap-reverse justify-end gap-3'>
          <button
            type='button'
            className={cn(softButton, 'grow sm:grow-0')}
            disabled={busy}
            onClick={close}
          >
            {stale ? 'Вернуться к профилю' : 'Отмена'}
          </button>
          {!stale && (
            <button
              type='submit'
              disabled={busy}
              className={cn(
                'min-h-11 grow rounded-xl px-5 text-sm font-semibold text-white disabled:opacity-60 sm:grow-0',
                action === 'ban'
                  ? 'bg-rose-700 hover:bg-rose-600'
                  : 'bg-purple-67 hover:bg-violet-600',
              )}
            >
              {busy ? 'Сохранение…' : confirm}
            </button>
          )}
        </div>
      </form>
    </AdminModal>
  );
}
