'use client';

import { useState } from 'react';
import { SubmitHandler, useForm } from 'react-hook-form';
import { LuAtSign, LuLock } from 'react-icons/lu';
import { zodResolver } from '@hookform/resolvers/zod';

import {
  loginFormSchema,
  type LoginFormTypes,
} from '../model/login-form.schema';
import { useLogin } from '../model/useLogin';

import { RecoveryForm } from './RecoveryForm';

import { PasskeyLogin } from '@/entities/account-protection';
import { AppealForm } from '@/entities/appeal';

import { moderationAvailable } from '@/shared/config/admin';
import { getErrorMessage } from '@/shared/lib/helpers/getErrorMessage';
import { securityReason } from '@/shared/lib/helpers/securityMessage';
import { Button, Checkbox, ErrorMessage, FormField, Label } from '@/shared/ui';

const defaultValues = {
  login: '',
  password: '',
  rememberMe: false,
};

export function LoginForm() {
  const [recover, setRecover] = useState(false);
  const [prompt, setPrompt] = useState(false);
  const [code, setCode] = useState('');
  const {
    register,
    handleSubmit,
    getValues,
    reset,
    resetField,
    formState: { errors },
  } = useForm<LoginFormTypes>({
    resolver: zodResolver(loginFormSchema),
    defaultValues,
    mode: 'onSubmit',
    reValidateMode: 'onSubmit',
  });

  const {
    mutate: loginMutate,
    isPending,
    error: serverError,
    reset: clearLogin,
  } = useLogin();
  const ban =
    serverError &&
    typeof serverError === 'object' &&
    'kind' in serverError &&
    serverError.kind === 'ban'
      ? serverError
      : null;

  const onSubmit: SubmitHandler<LoginFormTypes> = (data) => {
    loginMutate(
      { body: code.trim() ? { ...data, code: code.trim() } : data },
      {
        onSuccess: () => {
          reset(defaultValues);
          setPrompt(false);
          setCode('');
        },
        onError: (error) => {
          if (['mfa_invalid', 'mfa_required'].includes(securityReason(error))) {
            setPrompt(true);
            setCode('');
          }
          if (
            typeof error === 'object' &&
            error &&
            'kind' in error &&
            error.kind === 'ban'
          )
            resetField('password');
        },
      },
    );
  };

  if (recover) return <RecoveryForm onBack={() => setRecover(false)} />;
  return (
    <>
      <form
        method='post'
        onChange={() => {
          if (ban) clearLogin();
        }}
        onSubmit={handleSubmit(onSubmit)}
        className='flex flex-col gap-y-7'
      >
        <section className='flex flex-col gap-y-5'>
          <FormField
            id='user-login-email'
            autoComplete='username'
            label='Имя пользователя или почта'
            placeholder='Введите имя/email'
            icon={<LuAtSign size={20} />}
            {...register('login')}
            error={errors.login}
            disabled={isPending}
          />
          <FormField
            id='user-login-password'
            autoComplete='current-password'
            label='Пароль'
            type='password'
            placeholder='Введите ваш пароль'
            icon={<LuLock size={20} />}
            {...register('password')}
            error={errors.password}
            disabled={isPending}
          />
          {prompt && (
            <FormField
              id='login-otp'
              label='Код приложения или резервный код'
              autoComplete='one-time-code'
              maxLength={80}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              disabled={isPending}
              required
            />
          )}
        </section>

        <section>
          <Label
            htmlFor='remember-login'
            className='flex items-center gap-x-2.5'
          >
            <Checkbox
              id='remember-login'
              aria-describedby='remember-login-hint'
              size={24}
              {...register('rememberMe')}
            />
            <p className='text-sm font-normal'>Запомнить меня</p>
          </Label>
        </section>

        <p className='text-gray-9e -mt-4 text-sm' id='remember-login-hint'>
          Выберите «Запомнить меня», чтобы остаться в аккаунте на 30 дней.
          Обычный сеанс действует до закрытия браузера, максимум 24 часа.
        </p>
        {serverError && (
          <ErrorMessage
            className='text-center wrap-anywhere'
            error={getErrorMessage(serverError)}
          />
        )}

        <Button type='submit' disabled={isPending} className='w-full'>
          {isPending ? 'Загрузка...' : 'Войти'}
        </Button>
      </form>
      {moderationAvailable() && (
        <PasskeyLogin
          disabled={isPending}
          remember={() => getValues('rememberMe') ?? false}
        />
      )}
      {moderationAvailable() && (
        <button
          type='button'
          disabled={isPending}
          className='mt-4 min-h-11 w-full text-violet-300'
          onClick={() => {
            clearLogin();
            reset(defaultValues);
            setCode('');
            setPrompt(false);
            setRecover(true);
          }}
        >
          Восстановить доступ по резервному коду
        </button>
      )}
      {ban && (ban.appealToken || ban.appeal) && (
        <section
          aria-label='Обжалование блокировки'
          className='mt-5 grid gap-3 border-t border-white/10 pt-5'
        >
          <AppealForm key={ban.appealToken ?? ban.appeal?.id} ban={ban} />
        </section>
      )}
    </>
  );
}
