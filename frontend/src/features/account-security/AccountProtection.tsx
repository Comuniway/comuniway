'use client';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { LuLaptop, LuShieldCheck, LuSmartphone } from 'react-icons/lu';
import { useQueryClient } from '@tanstack/react-query';

import { type FactorAction, FactorForm } from '@/entities/account-protection';
import {
  eventLabel,
  fieldClass,
  mainAction,
  minorAction,
  noticeKey,
  Passkeys,
  timeLabel,
} from '@/entities/account-protection';

import {
  type AccountSecurityState,
  authSecurityRevoke,
  userUpdate,
} from '@/shared/api/generated';
import { userMeQueryKey } from '@/shared/api/generated/@tanstack/react-query.gen';
import { securityMessage } from '@/shared/lib/helpers/securityMessage';
import { Tile } from '@/shared/ui';

interface Props {
  id: number;
  username: string;
  email: string;
  state: AccountSecurityState;
  refresh: () => void;
  disabled: boolean;
}
function EmailChange({ id, username, email, state, refresh, disabled }: Props) {
  const client = useQueryClient();
  const [edit, setEdit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [changed, setChanged] = useState(false);
  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || disabled) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const get = (key: string) => String(data.get(key) ?? '');
    const address = get('email').trim().toLowerCase();
    const repeat = get('again').trim().toLowerCase();
    if (address === email.toLowerCase()) {
      setError('Введите другой адрес.');
      return;
    }
    if (address !== repeat) {
      setError('Адреса не совпадают.');
      return;
    }
    setError('');
    setBusy(true);
    try {
      const { data: account } = await userUpdate({
        path: { userId: id },
        body: {
          name: username,
          email: address,
          confirmEmail: repeat,
          password: get('password'),
          code: get('code').trim() || undefined,
        },
        throwOnError: true,
      });
      form.reset();
      setChanged(true);
      setEdit(false);
      client.setQueryData(userMeQueryKey(), account);
      void client.invalidateQueries({ queryKey: userMeQueryKey() });
      refresh();
    } catch (err) {
      setError(securityMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className='mt-5 grid gap-3 border-t border-white/10 pt-5'>
      <h3 className='text-lg font-semibold'>Почта для входа</h3>
      <p className='break-all text-slate-300'>{email}</p>
      {changed && (
        <p role='status' className='text-emerald-300'>
          Адрес изменён.
        </p>
      )}
      {!edit ? (
        <button
          className={minorAction + ' justify-self-start'}
          type='button'
          disabled={disabled}
          onClick={() => {
            setChanged(false);
            setEdit(true);
          }}
        >
          Изменить почту
        </button>
      ) : (
        <form method='post' onSubmit={send} aria-label='Изменить почту'>
          <fieldset
            className='grid gap-4 sm:grid-cols-2'
            disabled={disabled || busy}
          >
            <p className='text-sm leading-6 text-slate-300 sm:col-span-2'>
              Проверьте адрес перед сохранением. Письмо для его подтверждения
              пока не отправляется.
            </p>
            <label>
              Новая почта
              <input
                type='email'
                autoComplete='email'
                name='email'
                className={fieldClass}
                required
              />
            </label>
            <label>
              Повторите адрес
              <input
                type='email'
                autoComplete='off'
                name='again'
                className={fieldClass}
                required
              />
            </label>
            <label>
              Текущий пароль
              <input
                name='password'
                type='password'
                autoComplete='current-password'
                className={fieldClass}
                required
              />
            </label>
            {state.enabled && (
              <label>
                Код приложения или резервный код
                <input
                  name='code'
                  autoComplete='one-time-code'
                  maxLength={80}
                  className={fieldClass}
                  required
                />
              </label>
            )}
            {error && (
              <p className='text-rose-300 sm:col-span-2' role='alert'>
                {error}
              </p>
            )}
            <div className='flex flex-wrap gap-3 sm:col-span-2'>
              <button type='submit' className={mainAction}>
                Подтвердить смену почты
              </button>
              <button
                type='button'
                className={minorAction}
                onClick={() => {
                  setEdit(false);
                  setError('');
                }}
              >
                Отмена
              </button>
            </div>
          </fieldset>
        </form>
      )}
    </div>
  );
}

export function AccountProtection(props: Props) {
  const { id, state, refresh, disabled } = props;
  const client = useQueryClient();
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    // The security section is mounted after the profile and device list load.
    if (window.location.hash === '#security')
      section.current?.scrollIntoView?.({ block: 'start' });
  }, []);
  const [action, setAction] = useState<FactorAction>();
  const [pending, setPending] = useState('');
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  function updated() {
    refresh();
    void client.invalidateQueries({ queryKey: noticeKey(String(id)) });
    void client.invalidateQueries({ queryKey: ['staff-access', String(id)] });
  }
  function done() {
    setAction(undefined);
    setFeedback(
      action === 'disable'
        ? 'Двухфакторная аутентификация отключена.'
        : 'Настройки безопасности обновлены.',
    );
    updated();
  }
  async function revoke(handle: string, device: string) {
    if (
      pending ||
      disabled ||
      !window.confirm(
        'Завершить сеанс на устройстве «' +
          (device || 'Неизвестное устройство') +
          '»?',
      )
    )
      return;
    setFeedback('');
    setError('');
    setPending(handle);
    try {
      await authSecurityRevoke({ body: { handle }, throwOnError: true });
      setFeedback('Сеанс на другом устройстве завершён.');
    } catch (err) {
      setError(securityMessage(err));
    } finally {
      updated();
      setPending('');
    }
  }
  const busy = disabled || !!pending;
  const [today] = useState(() => Date.now());
  const expiresSoon =
    !!state.codesExpireAt &&
    Date.parse(state.codesExpireAt) - today <= 30 * 86400000;
  return (
    <section
      ref={section}
      id='security'
      className='grid min-w-0 scroll-mt-24 gap-5'
    >
      <Tile size='xl'>
        <h2 className='flex items-center gap-2 text-xl font-bold'>
          <LuShieldCheck className='shrink-0 text-violet-300' aria-hidden />
          Двухфакторная аутентификация
        </h2>
        <div className='mt-3 flex flex-wrap items-center gap-3'>
          <span
            className={state.enabled ? 'text-emerald-300' : 'text-amber-200'}
          >
            {state.enabled ? 'Подключена' : 'Не подключена'}
          </span>
          {state.staffRequired && (
            <span
              className={
                state.enabled
                  ? 'text-sm text-slate-300'
                  : 'text-sm text-amber-200'
              }
            >
              {state.enabled
                ? 'Обязательна для работы в команде'
                : 'Подключите 2FA для доступа к рабочим разделам. Ваше назначение сохранено.'}
            </span>
          )}
          {state.mandatory && (
            <span className='text-sm text-slate-300'>
              Обязательна для главного администратора
            </span>
          )}
        </div>
        <p className='mt-3 text-sm leading-6 text-slate-300'>
          При входе с паролем и 2FA понадобится код из приложения. Резервные
          коды помогут вернуть доступ, если пароль забыт или телефон потерян.
        </p>
        <p className='mt-3 text-sm'>
          Действующих резервных кодов — {state.remaining}
          {state.codesExpireAt && ' · до ' + timeLabel(state.codesExpireAt)}
        </p>
        {expiresSoon && (
          <p role='status' className='mt-2 text-sm text-amber-200'>
            Срок резервных кодов истечёт в ближайшие 30 дней. Выпустите новые и
            сохраните их отдельно от телефона.
          </p>
        )}
        {state.remaining < 3 && (
          <p className='mt-2 text-sm text-amber-200'>
            Создайте и сохраните коды заранее. Без них самостоятельное
            восстановление может оказаться недоступно.
          </p>
        )}
        {action ? (
          <div className='mt-5 max-w-xl rounded-2xl bg-[#111420] p-4'>
            <FactorForm
              key={action}
              action={action}
              enabled={state.enabled}
              mandatory={state.mandatory}
              hasKey={!!state.keys?.length}
              inviteRequired={state.inviteRequired}
              onDone={done}
              onCancel={() => setAction(undefined)}
            />
          </div>
        ) : (
          <div className='mt-4 flex flex-wrap gap-3'>
            <button
              type='button'
              className={mainAction}
              disabled={busy}
              onClick={() => {
                setFeedback('');
                setAction('setup');
              }}
            >
              {state.enabled ? 'Заменить приложение' : 'Подключить 2FA'}
            </button>
            <button
              type='button'
              className={minorAction}
              disabled={busy}
              onClick={() => {
                setFeedback('');
                setAction('codes');
              }}
            >
              {state.remaining
                ? 'Обновить резервные коды'
                : 'Создать резервные коды'}
            </button>
            {state.enabled && !state.mandatory && !state.staffRequired && (
              <button
                type='button'
                className={minorAction}
                disabled={busy}
                onClick={() => {
                  setFeedback('');
                  setAction('disable');
                }}
              >
                Отключить 2FA
              </button>
            )}
          </div>
        )}
        {feedback && (
          <p role='status' className='mt-3 text-emerald-300'>
            {feedback}
          </p>
        )}
        <EmailChange {...props} disabled={busy || !!action} refresh={updated} />
      </Tile>
      {state.mandatory && state.enabled && !state.inviteRequired && (
        <Tile size='xl'>
          <Passkeys
            keys={state.keys ?? []}
            remaining={state.remaining}
            disabled={busy || !!action}
            refresh={updated}
          />
        </Tile>
      )}
      <Tile size='xl'>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <h2 className='text-xl font-bold'>
            Активные устройства · {state.sessions.length}
          </h2>
          <button
            type='button'
            className={minorAction}
            disabled={busy}
            onClick={refresh}
          >
            Обновить
          </button>
        </div>
        <p className='mt-2 text-sm text-slate-300'>
          Показаны примерная сеть и время последнего запроса. Узнать точное
          местоположение по ним нельзя.
        </p>
        <ul className='mt-4 divide-y divide-white/10'>
          {state.sessions.map((s) => {
            const Icon = /iPhone|iPad|Android/.test(s.device)
              ? LuSmartphone
              : LuLaptop;
            return (
              <li
                className='flex flex-wrap items-center gap-4 py-4'
                key={s.handle}
              >
                <Icon
                  className='shrink-0 text-violet-300'
                  size={24}
                  aria-hidden
                />
                <div className='min-w-0 flex-1 basis-60'>
                  <strong>{s.device || 'Устройство до обновления'}</strong>
                  {s.current && (
                    <span className='ml-2 text-sm text-emerald-300'>
                      Этот сеанс
                    </span>
                  )}
                  <p className='mt-1 text-sm break-words text-slate-300'>
                    {s.network || 'Сеть неизвестна'} · {timeLabel(s.seenAt)}
                  </p>
                  <p className='text-sm text-slate-400'>
                    Вход {timeLabel(s.createdAt)} · действует до{' '}
                    {timeLabel(s.expiresAt)}
                  </p>
                </div>
                {!s.current && (
                  <button
                    className={minorAction}
                    type='button'
                    disabled={busy}
                    onClick={() => revoke(s.handle, s.device)}
                  >
                    {pending === s.handle ? 'Завершаем…' : 'Завершить сеанс'}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
        {error && (
          <p role='alert' className='text-rose-300'>
            {error}
          </p>
        )}
        <details className='mt-4 border-t border-white/10 pt-4'>
          <summary className='cursor-pointer font-semibold text-violet-200'>
            История входов и изменений
          </summary>
          <ol className='mt-2 divide-y divide-white/10'>
            {state.events.map((e) => (
              <li
                key={e.id}
                className='flex flex-wrap justify-between gap-2 py-3 text-sm'
              >
                <div>
                  {eventLabel(e.kind)}
                  <p className='text-slate-400'>
                    {[e.device, e.network].filter(Boolean).join(' · ')}
                  </p>
                </div>
                <time dateTime={e.at}>{timeLabel(e.at)}</time>
              </li>
            ))}
            {!state.events.length && (
              <li className='py-4 text-slate-400'>Событий пока нет.</li>
            )}
          </ol>
        </details>
      </Tile>
    </section>
  );
}
