'use client';
import {
  type FormEvent,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { LuFingerprint, LuKeyRound } from 'react-icons/lu';

import { fieldClass, mainAction, minorAction, timeLabel } from './model';

import {
  authSecurityKeyApprove,
  authSecurityKeyAuthorize,
  authSecurityKeyCheck,
  authSecurityKeyFinish,
  authSecurityKeyLogin,
  authSecurityKeyOptions,
  authSecurityKeyRegister,
  authSecurityKeyRevoke,
  authSecurityKeyVerify,
  type SecurityKey,
} from '@/shared/api/generated';
import { AppRouter } from '@/shared/config/app-router';
import { securityMessage } from '@/shared/lib/helpers/securityMessage';

const subscribe = () => () => undefined;
function canUseKeys() {
  return !!(
    window.isSecureContext &&
    navigator.credentials &&
    typeof PublicKeyCredential !== 'undefined' &&
    typeof PublicKeyCredential.parseCreationOptionsFromJSON === 'function' &&
    typeof PublicKeyCredential.parseRequestOptionsFromJSON === 'function' &&
    typeof PublicKeyCredential.prototype.toJSON === 'function'
  );
}
export function useWebAuthn() {
  const available = useSyncExternalStore(
    subscribe,
    canUseKeys,
    () => undefined,
  );
  const pendingRef = useRef<AbortController | null>(null);
  useEffect(() => {
    const cancel = () => pendingRef.current?.abort();
    return cancel;
  }, []);
  return { available, pendingRef };
}

export function reason(error: unknown) {
  if (error instanceof DOMException) {
    if (error.name === 'InvalidStateError')
      return 'Этот ключ уже привязан. Выберите другое устройство.';
    if (error.name === 'NotAllowedError' || error.name === 'AbortError')
      return 'Подтверждение отменено или истекло. Попробуйте снова.';
    return 'Браузер не смог использовать этот ключ. Выберите другой или войдите с паролем и кодом.';
  }
  return securityMessage(error);
}
function serialize(cred: Credential | null) {
  if (!(cred instanceof PublicKeyCredential))
    throw new DOMException('', 'NotAllowedError');
  return JSON.stringify(cred.toJSON());
}

export async function approveAction(fingerprint: string, signal: AbortSignal) {
  const options = { signal, throwOnError: true as const };
  const challenge = await authSecurityKeyApprove({
    ...options,
    body: { fingerprint },
  });
  const publicKey = PublicKeyCredential.parseRequestOptionsFromJSON(
    JSON.parse(challenge.data.options),
  );
  const assertion = await navigator.credentials.get({ publicKey, signal });
  signal.throwIfAborted();
  const result = await authSecurityKeyAuthorize({
    ...options,
    body: { id: challenge.data.id, credential: serialize(assertion) },
  });
  signal.throwIfAborted();
  return result.data.token;
}

export function PasskeyLogin({
  disabled,
  remember,
}: {
  disabled: boolean;
  remember: () => boolean;
}) {
  const { available, pendingRef } = useWebAuthn();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function login() {
    if (disabled || pendingRef.current) return;
    const controller = new AbortController();
    pendingRef.current = controller;
    const opts = { throwOnError: true as const, signal: controller.signal };
    setBusy(true);
    setError('');
    try {
      const { data } = await authSecurityKeyOptions(opts);
      const publicKey = PublicKeyCredential.parseRequestOptionsFromJSON(
        JSON.parse(data.options),
      );
      const key = await navigator.credentials.get({
        publicKey,
        signal: opts.signal,
      });
      await authSecurityKeyLogin({
        ...opts,
        body: {
          id: data.id,
          credential: serialize(key),
          rememberMe: remember(),
        },
      });
      window.location.assign(AppRouter.admin + '/');
    } catch (e) {
      if (!opts.signal.aborted) setError(reason(e));
    } finally {
      pendingRef.current = null;
      setBusy(false);
    }
  }
  if (!available) return null;
  return (
    <div className='mt-3 grid gap-2'>
      <button
        type='button'
        disabled={disabled || busy}
        onClick={login}
        className={minorAction + ' flex items-center justify-center gap-2'}
      >
        <LuFingerprint aria-hidden size={19} />
        {busy ? 'Подтвердите на устройстве…' : 'Войти с ключом доступа'}
      </button>
      {error && (
        <p role='alert' className='text-sm text-rose-300'>
          {error}
        </p>
      )}
    </div>
  );
}

type Props = {
  keys: SecurityKey[];
  remaining: number;
  disabled: boolean;
  refresh: () => void;
};
export function Passkeys({ keys, remaining, disabled, refresh }: Props) {
  const { available, pendingRef } = useWebAuthn();
  const [edit, setEdit] = useState<SecurityKey | 'add'>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  function select(value?: SecurityKey | 'add') {
    setEdit(value);
    setError('');
    setNotice('');
  }
  async function verify(key: SecurityKey) {
    if (disabled || pendingRef.current) return;
    const controller = new AbortController();
    pendingRef.current = controller;
    const opts = { signal: controller.signal, throwOnError: true as const };
    setBusy(true);
    select();
    try {
      const { data } = await authSecurityKeyCheck({
        ...opts,
        body: { handle: key.handle },
      });
      const publicKey = PublicKeyCredential.parseRequestOptionsFromJSON(
        JSON.parse(data.options),
      );
      const assertion = await navigator.credentials.get({
        publicKey,
        signal: opts.signal,
      });
      await authSecurityKeyVerify({
        ...opts,
        body: { id: data.id, credential: serialize(assertion) },
      });
      setNotice('Ключ «' + key.label + '» работает. Новый сеанс не создан.');
      refresh();
    } catch (e) {
      if (!opts.signal.aborted) setError(reason(e));
    } finally {
      pendingRef.current = null;
      setBusy(false);
    }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || !edit || pendingRef.current) return;
    const form = event.currentTarget;
    const values = new FormData(form);
    const password = String(values.get('password') ?? '');
    const code = String(values.get('code') ?? '').trim();
    const label = String(values.get('label') ?? '').trim();
    if (!password || !code || (edit === 'add' && !label)) {
      setError('Заполните все поля.');
      return;
    }
    const controller = new AbortController();
    pendingRef.current = controller;
    const opts = { signal: controller.signal, throwOnError: true as const };
    setBusy(true);
    setError('');
    try {
      if (edit === 'add') {
        const { data } = await authSecurityKeyRegister({
          ...opts,
          body: { password, code },
        });
        const publicKey = PublicKeyCredential.parseCreationOptionsFromJSON(
          JSON.parse(data.options),
        );
        const key = await navigator.credentials.create({
          publicKey,
          signal: opts.signal,
        });
        await authSecurityKeyFinish({
          ...opts,
          body: { id: data.id, label, credential: serialize(key) },
        });
        setNotice(
          'Ключ добавлен. Нажмите «Проверить», чтобы убедиться, что он работает.',
        );
      } else {
        await authSecurityKeyRevoke({
          ...opts,
          body: { handle: edit.handle, password, code },
        });
        setNotice('Ключ отозван. Остальные сеансы завершены.');
      }
      form.reset();
      setEdit(undefined);
    } catch (e) {
      if (!opts.signal.aborted) setError(reason(e));
      const field = form.elements.namedItem('code');
      if (field instanceof HTMLInputElement) field.value = '';
    } finally {
      pendingRef.current = null;
      setBusy(false);
      if (!opts.signal.aborted) refresh();
    }
  }
  return (
    <section aria-label='Ключи доступа' className='grid min-w-0 gap-4'>
      <h2 className='flex items-center gap-2 text-xl font-bold'>
        <LuKeyRound aria-hidden className='text-violet-300' />
        Ключи доступа · {keys.length} из 10
      </h2>
      <p className='text-sm leading-6 text-slate-300'>
        Для входа на dev без пароля используйте Windows Hello, Face ID, Touch ID
        или аппаратный ключ с PIN-кодом. Для важных действий сохраните пароль и
        приложение 2FA.
      </p>
      {keys.length < 2 && (
        <p className='text-sm text-amber-200'>
          Добавьте запасной ключ на другом устройстве.{' '}
          {remaining < 3
            ? 'Обновите резервные коды.'
            : 'Проверьте, что резервные коды доступны без телефона.'}
        </p>
      )}
      {keys.length > 0 && (
        <ul className='divide-y divide-white/10'>
          {keys.map((k) => (
            <li
              key={k.handle}
              className='flex flex-wrap items-center justify-between gap-3 py-3'
            >
              <div className='grid min-w-0 gap-1'>
                <strong className='break-all'>{k.label}</strong>
                <span className='text-sm text-slate-400'>
                  Добавлен {timeLabel(k.createdAt)} ·{' '}
                  {k.usedAt
                    ? 'последнее использование ' + timeLabel(k.usedAt)
                    : 'ещё не использован'}
                </span>
              </div>
              <div className='flex flex-wrap gap-2'>
                {available && (
                  <button
                    type='button'
                    className={minorAction}
                    onClick={() => verify(k)}
                    disabled={disabled || busy || !!edit}
                    aria-label={'Проверить ключ ' + k.label}
                  >
                    Проверить
                  </button>
                )}
                <button
                  type='button'
                  className={minorAction}
                  onClick={() => select(k)}
                  disabled={disabled || busy}
                  aria-label={'Отозвать ключ ' + k.label}
                >
                  Отозвать
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {!edit && error && (
        <p role='alert' className='text-sm text-rose-300'>
          {error}
        </p>
      )}
      {!edit && available && keys.length < 10 && (
        <button
          type='button'
          className={minorAction + ' justify-self-start'}
          onClick={() => select('add')}
          disabled={disabled}
        >
          Добавить ключ доступа
        </button>
      )}
      {available === false && (
        <p className='text-sm text-slate-300'>
          Для добавления ключа откройте сайт в браузере с поддержкой WebAuthn и
          защищённым соединением.
        </p>
      )}
      {edit && (
        <form
          key={edit === 'add' ? edit : edit.handle}
          aria-label='Управление ключом'
          method='post'
          onSubmit={submit}
          className='max-w-xl'
        >
          <fieldset className='grid min-w-0 gap-4' disabled={disabled || busy}>
            {edit === 'add' ? (
              <label>
                Название ключа
                <input
                  className={fieldClass}
                  placeholder='Например, рабочий ноутбук'
                  name='label'
                  maxLength={64}
                  required
                />
              </label>
            ) : (
              <p className='text-sm break-words text-amber-200'>
                Отозвать ключ «{edit.label}» и завершить все остальные сеансы?
                Вход по паролю и коду останется доступен.
              </p>
            )}
            <label>
              Текущий пароль
              <input
                className={fieldClass}
                name='password'
                type='password'
                autoComplete='current-password'
                required
              />
            </label>
            <label>
              Код приложения или резервный код
              <input
                className={fieldClass}
                name='code'
                autoComplete='one-time-code'
                maxLength={80}
                required
              />
            </label>
            {error && (
              <p role='alert' className='text-sm text-rose-300'>
                {error}
              </p>
            )}
            <div className='flex flex-wrap gap-3'>
              <button className={mainAction} type='submit'>
                {busy
                  ? 'Проверяем…'
                  : edit === 'add'
                    ? 'Зарегистрировать ключ'
                    : 'Подтвердить отзыв'}
              </button>
              <button
                className={minorAction}
                type='button'
                onClick={() => select()}
              >
                Отмена
              </button>
            </div>
          </fieldset>
        </form>
      )}
      {notice && (
        <p role='status' className='text-sm text-emerald-300'>
          {notice}
        </p>
      )}
    </section>
  );
}
