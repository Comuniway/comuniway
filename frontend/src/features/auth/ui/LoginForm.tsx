'use client';

import { SubmitHandler, useForm } from 'react-hook-form';
import { LuAtSign, LuLock } from 'react-icons/lu';
import Link from 'next/link';
import { zodResolver } from '@hookform/resolvers/zod';

import {
  loginFormSchema,
  type LoginFormTypes,
} from '../model/login-form.schema';
import { useLogin } from '../model/useLogin';

import { AppealForm } from '@/entities/appeal';

import { AppRouter } from '@/shared/config/app-router';
import { getErrorMessage } from '@/shared/lib/helpers/getErrorMessage';
import { Button, Checkbox, ErrorMessage, FormField, Label } from '@/shared/ui';

const defaultValues = {
  login: '',
  password: '',
  rememberMe: false,
};

export function LoginForm() {
  const {
    register,
    handleSubmit,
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
      { body: data },
      {
        onSuccess: () => {
          reset(defaultValues);
        },
        onError: (error) => {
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
        </section>

        <section className='flex justify-between gap-x-2'>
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
          <Link
            href={AppRouter.recovery.password}
            className='text-purple-86 text-sm'
          >
            Забыли пароль?
          </Link>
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
