'use client';
import { type FormEvent, useState } from 'react';

import { FactorForm } from '@/entities/account-protection';

import { authSecurityRecover } from '@/shared/api/generated';
import { securityMessage } from '@/shared/lib/helpers/securityMessage';
import {
  passwordHint,
  passwordSchema,
} from '@/shared/lib/schemas/password.schema';
import { Button, FormField } from '@/shared/ui';

export function RecoveryForm({ onBack }: { onBack: () => void }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [rescue, setRescue] = useState(false);
  if (rescue)
    return (
      <FactorForm
        enabled={false}
        action='rescue'
        onDone={onBack}
        onCancel={() => setRescue(false)}
      />
    );
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const get = (key: string) => String(data.get(key) ?? '');
    const login = get('login').trim();
    const next = get('newPassword');
    const parsed = passwordSchema.safeParse(next);
    if (!parsed.success) {
      setError(parsed.error.issues[0].message);
      return;
    }
    if (next !== get('again')) {
      setError('Пароли не совпадают');
      return;
    }
    setPending(true);
    setError('');
    try {
      await authSecurityRecover({
        body: {
          login: login.includes('@') ? login.toLowerCase() : login,
          recoveryCode: get('recoveryCode').trim(),
          code: get('code').trim() || undefined,
          newPassword: next,
        },
        throwOnError: true,
      });
      form.reset();
      setDone(true);
    } catch (err) {
      setError(securityMessage(err));
    } finally {
      setPending(false);
    }
  }
  return (
    <section aria-label='Восстановление доступа' className='grid gap-4'>
      <h2 className='text-xl font-bold'>Восстановление доступа</h2>
      {done ? (
        <p role='status' className='text-green-81'>
          Пароль изменён, прежние сеансы завершены. После входа создайте новые
          резервные коды. Привязанное приложение продолжит работать. Ключи
          доступа отозваны.
        </p>
      ) : (
        <form method='post' onSubmit={submit}>
          <fieldset className='grid gap-4' disabled={pending}>
            <p className='text-sm text-slate-300'>
              Нужен сохранённый заранее резервный код. Если подключена 2FA,
              потребуется и свежий код приложения. После смены пароля все
              сеансы, старые резервные коды и ключи доступа станут
              недействительными.
            </p>
            <FormField
              id='recovery-login'
              name='login'
              autoComplete='username'
              label='Имя пользователя или почта'
              required
            />
            <FormField
              id='recovery-code'
              name='recoveryCode'
              label='Резервный код'
              autoComplete='off'
              type='password'
              maxLength={80}
              required
            />
            <FormField
              id='recovery-otp'
              name='code'
              label='Код из приложения, если включена 2FA'
              inputMode='numeric'
              autoComplete='one-time-code'
              maxLength={6}
            />
            <FormField
              id='recovery-next'
              name='newPassword'
              label='Новый пароль'
              type='password'
              helperText={passwordHint}
              autoComplete='new-password'
              required
            />
            <FormField
              id='recovery-repeat'
              name='again'
              label='Повторите новый пароль'
              type='password'
              autoComplete='new-password'
              required
            />
            {error && (
              <p role='alert' className='text-red-ff'>
                {error}
              </p>
            )}
            <Button type='submit'>
              {pending ? 'Проверяем…' : 'Сменить пароль и завершить сеансы'}
            </Button>
          </fieldset>
        </form>
      )}
      {!done && (
        <button
          className='min-h-11 text-sm text-violet-200'
          type='button'
          disabled={pending}
          onClick={() => setRescue(true)}
        >
          Потеряны все устройства и коды главного администратора
        </button>
      )}
      <button
        type='button'
        className='min-h-11 text-violet-300'
        disabled={pending}
        onClick={onBack}
      >
        Вернуться ко входу
      </button>
    </section>
  );
}
