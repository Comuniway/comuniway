'use client';

import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';

import { useLogoutMutation } from '@/entities/session';

import { authChangePassword } from '@/shared/api/generated';
import { getErrorMessage } from '@/shared/lib/helpers/getErrorMessage';
import {
  passwordHint,
  passwordSchema,
} from '@/shared/lib/schemas/password.schema';
import { Button, FormField, Tile } from '@/shared/ui';

const schema = z
  .object({
    currentPassword: z.string().min(1, 'Введите текущий пароль'),
    newPassword: passwordSchema,
    code: z.string().optional(),
    confirmPassword: z.string().min(1, 'Повторите новый пароль'),
  })
  .refine(
    ({ currentPassword, newPassword }) => currentPassword !== newPassword,
    {
      message: 'Новый пароль должен отличаться от текущего',
      path: ['newPassword'],
    },
  )
  .refine(
    ({ newPassword, confirmPassword }) => newPassword === confirmPassword,
    {
      message: 'Пароли не совпадают',
      path: ['confirmPassword'],
    },
  );

type PasswordFields = z.infer<typeof schema>;

export default function AccountSecurity({
  disabled,
  username,
  enabled = false,
  onChange,
}: {
  enabled?: boolean;
  onChange?: () => void;
  disabled: boolean;
  username: string;
}) {
  const logout = useLogoutMutation();
  const [changed, setChanged] = useState(false);
  const {
    register,
    handleSubmit,
    reset,
    setError,
    clearErrors,
    formState: { errors, isSubmitting },
  } = useForm<PasswordFields>({
    resolver: zodResolver(schema),
    defaultValues: {
      currentPassword: '',
      newPassword: '',
      confirmPassword: '',
    },
  });
  const busy = disabled || isSubmitting || logout.isPending;

  async function changePassword({
    currentPassword,
    newPassword,
    code,
  }: PasswordFields) {
    if (busy) return;
    setChanged(false);
    // Credentials are submitted directly, outside the query cache.
    try {
      const { response, error } = await authChangePassword({
        body: {
          currentPassword,
          newPassword,
          ...(enabled ? { code: code?.trim() } : {}),
        },
        throwOnError: false,
      });
      if (response?.status === 204) {
        reset();
        setChanged(true);
        onChange?.();
        return;
      }
      if (
        error?.code === 'ErrorStringMessage' &&
        error.message === 'Incorrect current password'
      ) {
        setError('currentPassword', { message: 'Неверный текущий пароль.' });
        return;
      }
      setError('root', {
        message: error
          ? getErrorMessage(error)
          : 'Не удалось сменить пароль. Попробуйте ещё раз.',
      });
    } catch {
      setError('root', {
        message:
          'Нет связи с сервером. Проверьте подключение и повторите попытку.',
      });
    }
  }

  function signOut(all: boolean) {
    const message = all
      ? 'Выйти на всех устройствах, включая это? Для следующего входа понадобится пароль.'
      : 'Выйти из аккаунта на этом устройстве?';
    if (!busy && window.confirm(message)) logout.mutate({ all });
  }

  return (
    <>
      <Tile size='xl'>
        <form
          method='post'
          aria-label='Смена пароля'
          onSubmit={handleSubmit(changePassword)}
          onChange={() => {
            setChanged(false);
            clearErrors('root');
          }}
        >
          <fieldset
            disabled={busy}
            className='grid min-w-0 grid-cols-1 gap-5 md:grid-cols-2'
          >
            <legend className='mb-2 text-xl font-bold'>Смена пароля</legend>
            <p className='text-gray-9e md:col-span-2'>
              После смены пароля вы останетесь в аккаунте на этом устройстве. На
              остальных потребуется войти заново.
            </p>
            <input
              type='hidden'
              name='username'
              autoComplete='username'
              value={username}
            />
            <FormField
              id='current-password'
              className='md:col-span-2'
              label='Текущий пароль'
              type='password'
              autoComplete='current-password'
              {...register('currentPassword')}
              error={errors.currentPassword}
            />
            <FormField
              id='new-password'
              label='Новый пароль'
              type='password'
              autoComplete='new-password'
              {...register('newPassword')}
              helperText={passwordHint}
              error={errors.newPassword}
            />
            <FormField
              id='repeat-password'
              label='Повторите новый пароль'
              type='password'
              autoComplete='new-password'
              {...register('confirmPassword')}
              error={errors.confirmPassword}
            />
            {enabled && (
              <FormField
                id='password-otp'
                label='Код приложения или резервный код'
                autoComplete='one-time-code'
                maxLength={80}
                required
                {...register('code')}
              />
            )}
            <div className='flex flex-wrap items-center gap-4 md:col-span-2'>
              <Button
                type='submit'
                disabled={busy}
                color='purple'
                className='hover:bg-purple-86 hover:text-light'
              >
                {isSubmitting ? 'Сохраняем…' : 'Сменить пароль'}
              </Button>
              {changed && (
                <p role='status' className='text-green-81'>
                  Пароль изменён. Остальные сеансы завершены.
                </p>
              )}
              {errors.root?.message && (
                <p role='alert' className='text-red-ff'>
                  {errors.root.message}
                </p>
              )}
            </div>
          </fieldset>
        </form>
      </Tile>
      <Tile size='xl'>
        <h2 className='text-xl font-bold'>Сеансы</h2>
        <p className='text-gray-9e mt-2 mb-5'>
          Если вы забыли выйти на чужом устройстве, завершите все сеансы,
          включая текущий.
        </p>
        <div className='flex flex-wrap gap-3'>
          <Button
            type='button'
            color='bordered'
            disabled={busy}
            onClick={() => signOut(false)}
          >
            Выйти из аккаунта
          </Button>
          <Button
            type='button'
            color='red'
            disabled={busy}
            onClick={() => signOut(true)}
          >
            Выйти на всех устройствах
          </Button>
        </div>
        {logout.isPending && (
          <p role='status' className='text-gray-9e mt-2'>
            Завершаем сеансы…
          </p>
        )}
        {logout.isError && (
          <p role='alert' className='text-red-ff mt-2'>
            Не удалось выйти. Попробуйте ещё раз.
          </p>
        )}
      </Tile>
    </>
  );
}
