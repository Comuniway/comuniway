'use client';

import { type FormEvent, useEffect, useRef, useState } from 'react';
import { LuKeyRound, LuShieldCheck } from 'react-icons/lu';
import Image from 'next/image';

import { fieldClass, mainAction, minorAction, timeLabel } from './model';

import {
  authSecurityActivate,
  authSecurityCodes,
  authSecurityConfirm,
  authSecurityDisable,
  authSecuritySetup,
  type SecurityCodeList,
  type SecurityEnrollment,
} from '@/shared/api/generated';
import { securityMessage } from '@/shared/lib/helpers/securityMessage';

const titles = {
  setup: 'Подключить приложение',
  confirm: 'Подтвердить доступ',
  codes: 'Создать новые коды',
  disable: 'Отключить 2FA',
};
export type FactorAction = keyof typeof titles;

export function FactorForm({
  action,
  enabled,
  onDone,
  onCancel,
}: {
  action: FactorAction;
  enabled: boolean;
  onDone: () => void;
  onCancel?: () => void;
}) {
  const [enrollment, setEnrollment] = useState<SecurityEnrollment>();
  const [codes, setCodes] = useState<SecurityCodeList>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const pass = useRef('');
  const title =
    action === 'setup' && enabled ? 'Заменить приложение' : titles[action];
  const second = !!enrollment || enabled;
  useEffect(() => {
    if (!enrollment) return;
    const timer = window.setTimeout(
      () => {
        pass.current = '';
        setEnrollment(undefined);
        setError('Срок настройки истёк. Подключите приложение заново.');
      },
      Math.max(
        0,
        Math.min(600000, Date.parse(enrollment.expiresAt) - Date.now()),
      ),
    );
    return () => window.clearTimeout(timer);
  }, [enrollment]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const values = new FormData(form);
    const password = enrollment
      ? pass.current
      : String(values.get('password') ?? '');
    const code = String(values.get('code') ?? '').trim();
    if (!password || (second && !code)) {
      setError('Заполните обязательные поля.');
      return;
    }
    setPending(true);
    setError('');
    const opts = {
      body: { password, code: code || undefined },
      throwOnError: true as const,
    };
    try {
      if (enrollment) {
        const { data } = await authSecurityActivate(opts);
        pass.current = '';
        form.reset();
        setEnrollment(undefined);
        setCodes(data);
        return;
      }
      if (action === 'setup') {
        const { data } = await authSecuritySetup(opts);
        pass.current = password;
        form.reset();
        setEnrollment(data);
        return;
      }
      if (action === 'codes') {
        const { data } = await authSecurityCodes(opts);
        form.reset();
        setCodes(data);
        return;
      }
      if (action === 'disable') await authSecurityDisable(opts);
      else await authSecurityConfirm(opts);
      form.reset();
      onDone();
    } catch (err) {
      setError(securityMessage(err));
      const input = form.elements.namedItem('code');
      if (input instanceof HTMLInputElement) {
        input.value = '';
        input.focus();
      }
    } finally {
      setPending(false);
    }
  }
  if (codes)
    return (
      <section aria-label='Резервные коды' className='grid min-w-0 gap-4'>
        <h2 className='flex items-center gap-2 text-lg font-bold'>
          <LuKeyRound aria-hidden />
          Сохраните резервные коды
        </h2>
        <p className='text-sm leading-6 text-slate-300'>
          {action === 'setup'
            ? 'Приложение подключено. Остальные сеансы завершены. '
            : ''}
          Коды видны один раз. Сохраните их в менеджере паролей отдельно от
          телефона. Один код подходит для одного подтверждения. Срок действия до{' '}
          {timeLabel(codes.expiresAt)}.
        </p>
        <ul className='grid min-w-0 gap-2 rounded-xl bg-[#10121e] p-3 font-mono text-sm select-all'>
          {codes.codes.map((code, i) => (
            <li className='break-all' key={i}>
              {code}
            </li>
          ))}
        </ul>
        <p className='text-sm text-slate-300'>
          {enabled || action === 'setup'
            ? 'Если потеряете телефон, при входе используйте пароль и один резервный код, а для замены приложения — ещё один. Для восстановления забытого пароля при включённой 2FA понадобится и приложение.'
            : 'Если забудете пароль, выберите восстановление на странице входа. Для смены пароля понадобится один резервный код.'}
        </p>
        <label className='flex items-start gap-3'>
          <input
            type='checkbox'
            className='mt-1 size-4 accent-violet-500'
            checked={saved}
            onChange={(e) => setSaved(e.target.checked)}
          />
          Я сохранил коды
        </label>
        <button
          type='button'
          className={mainAction}
          disabled={!saved}
          onClick={() => {
            setCodes(undefined);
            onDone();
          }}
        >
          Готово
        </button>
      </section>
    );
  return (
    <form method='post' aria-label={title} onSubmit={submit}>
      <fieldset disabled={pending} className='grid min-w-0 gap-4'>
        <legend className='mb-3 text-lg font-semibold'>
          {enrollment ? 'Отсканируйте QR-код' : title}
        </legend>
        {enrollment ? (
          <div className='grid min-w-0 gap-3'>
            <p className='text-sm leading-6 text-slate-300'>
              В Google Authenticator или другом приложении выберите добавление
              аккаунта. Подтвердите новый код до{' '}
              {timeLabel(enrollment.expiresAt)}. Никому не передавайте QR-код и
              ключ.
            </p>
            <div className='mx-auto max-w-full rounded-xl bg-white p-3'>
              <Image
                unoptimized
                src={'data:image/png;base64,' + enrollment.qr}
                alt='QR-код для привязки приложения'
                width={240}
                height={240}
                className='h-auto max-w-full'
              />
            </div>
            <details className='min-w-0 text-sm'>
              <summary className='cursor-pointer text-violet-200'>
                Ввести ключ вручную
              </summary>
              <code className='mt-2 block break-all select-all'>
                {enrollment.secret}
              </code>
              <span>По времени · 6 цифр · 30 секунд</span>
            </details>
          </div>
        ) : (
          <>
            {action === 'setup' && (
              <p className='text-sm leading-6 text-slate-300'>
                {enabled
                  ? 'Для замены подтвердите старое приложение или используйте резервный код. Прежняя привязка сохранится до подтверждения нового устройства.'
                  : 'Понадобится Google Authenticator или другое приложение с одноразовыми кодами.'}{' '}
                После подключения остальные сеансы завершатся и вы получите
                десять новых резервных кодов.
              </p>
            )}
            {action === 'codes' && (
              <p className='text-sm leading-6 text-amber-200'>
                Прежние коды перестанут действовать. Появятся десять новых
                одноразовых кодов для восстановления доступа.
              </p>
            )}
            {action === 'disable' && (
              <p className='text-sm leading-6 text-amber-200'>
                При следующем входе будет достаточно пароля. Остальные сеансы
                завершатся. Резервные коды перестанут действовать.
              </p>
            )}
            {action === 'confirm' && (
              <p className='text-sm leading-6 text-slate-300'>
                Подтверждение важных действий действует три минуты. После 15
                минут бездействия доступ к панели нужно подтвердить снова.
              </p>
            )}
            <label>
              Текущий пароль
              <input
                className={fieldClass}
                type='password'
                name='password'
                autoComplete='current-password'
                required
              />
            </label>
          </>
        )}
        {second && (
          <label key={enrollment ? 'activate' : 'prove'}>
            {enrollment
              ? 'Шесть цифр из нового приложения'
              : 'Код приложения или резервный код'}
            <input
              name='code'
              className={fieldClass}
              type='text'
              inputMode={enrollment ? 'numeric' : 'text'}
              autoComplete='one-time-code'
              pattern={enrollment ? '[0-9]{6}' : undefined}
              maxLength={enrollment ? 6 : 80}
              required
            />
          </label>
        )}
        {error && (
          <p role='alert' className='text-sm text-rose-300'>
            {error}
          </p>
        )}
        <div className='flex flex-wrap gap-2'>
          <button
            className={mainAction + ' inline-flex items-center gap-2'}
            type='submit'
          >
            <LuShieldCheck aria-hidden />
            {pending
              ? 'Проверяем…'
              : enrollment
                ? 'Подтвердить код'
                : action === 'setup'
                  ? 'Получить QR-код'
                  : title}
          </button>
          {(onCancel || enrollment) && (
            <button
              type='button'
              className={minorAction}
              onClick={() => {
                pass.current = '';
                setError('');
                setEnrollment(undefined);
                onCancel?.();
              }}
            >
              Отмена
            </button>
          )}
        </div>
      </fieldset>
    </form>
  );
}
