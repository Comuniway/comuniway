'use client';

import { type FormEvent, useState } from 'react';
import { LuImagePlus } from 'react-icons/lu';
import Image from 'next/image';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';

import { ProfileLoader } from '../../../MemberOverview';
import AccountSection from '../../AccountSection';

import AccountSecurity from './AccountSecurity';

import { AccountProtection } from '@/features/account-security/AccountProtection';
import { useSecurityState } from '@/features/account-security/model';

import { useViewerId } from '@/entities/session';
import { invalidateMembers, useUser } from '@/entities/user';

import type {
  MemberProfile,
  ProfileUpdateRequest,
} from '@/shared/api/generated';
import {
  forumOverviewQueryKey,
  mediaUploadMutation,
  memberGetQueryKey,
  myNotificationsQueryKey,
  postsListQueryKey,
  profileUpdateMutation,
  userMeQueryKey,
} from '@/shared/api/generated/@tanstack/react-query.gen';
import { moderationAvailable } from '@/shared/config/admin';
import { AppRouter } from '@/shared/config/app-router';
import { useSiteSettings } from '@/shared/config/site-settings';
import { isApiUrl } from '@/shared/guards/isApiUrl.guard';
import { isMediaUrl } from '@/shared/guards/isMediaUrl';
import { cn } from '@/shared/lib/classNames';
import { Button, Tile } from '@/shared/ui';

const fields = (profile: MemberProfile): ProfileUpdateRequest => ({
  displayName: profile.author.displayName || profile.author.username,
  avatarUrl: profile.author.avatarUrl ?? '',
  bannerUrl: profile.bannerUrl,
  city: profile.city,
  country: profile.country,
  website: profile.website,
  description: profile.description,
});

const fieldClass =
  'bg-dark-0e border-gray-9e/30 focus:border-purple-86 mt-2 w-full min-w-0 rounded-xl border p-3 outline-none';
const photoFields = [
  ['avatarUrl', 'Аватар'],
  ['bannerUrl', 'Обложка'],
] as const;

function SettingsForm({ profile }: { profile: MemberProfile }) {
  const client = useQueryClient();
  const { user } = useUser();
  const security = useSecurityState(String(profile.author.id));
  const [values, setValues] = useState<ProfileUpdateRequest>(() => ({
    ...fields(profile),
    birthDate: user?.user.birthDate ?? '',
  }));
  const [photoError, setPhotoError] = useState('');
  const [validation, setValidation] = useState('');
  const site = useSiteSettings();
  const upload = useMutation(mediaUploadMutation());
  const save = useMutation({
    ...profileUpdateMutation(),
    onSuccess: async (saved) => {
      client.setQueryData(
        memberGetQueryKey({ path: { userId: saved.author.id } }),
        saved,
      );
      setValues((previous) => ({
        ...fields(saved),
        birthDate: previous.birthDate,
      }));
      invalidateMembers(client);
      for (const queryKey of [
        forumOverviewQueryKey(),
        postsListQueryKey(),
        myNotificationsQueryKey(),
      ]) {
        void client.invalidateQueries({ queryKey });
      }
      void client.invalidateQueries({ queryKey: [{ _id: 'postGet' }] });
      await client.invalidateQueries({ queryKey: userMeQueryKey() });
    },
  });
  const busy = save.isPending || upload.isPending;
  function change(key: keyof ProfileUpdateRequest, value: string) {
    if (save.isSuccess || save.isError) save.reset();
    setValidation('');
    setValues((previous) => ({ ...previous, [key]: value }));
  }
  async function uploadPhoto(field: 'avatarUrl' | 'bannerUrl', file: File) {
    if (busy) return;
    setPhotoError('');
    if (
      !['image/jpeg', 'image/webp', 'image/png', 'image/gif'].includes(
        file.type,
      ) ||
      !site.images ||
      file.size > site.uploadLimitMiB * 1024 * 1024
    ) {
      setPhotoError(
        `Выберите изображение JPG, PNG, GIF или WebP размером до ${site.uploadLimitMiB} МБ.`,
      );
      return;
    }
    try {
      const result = await upload.mutateAsync({ body: { content: file } });
      if (
        !result.url ||
        !isMediaUrl(result.url) ||
        !/\.(png|jpe?g|gif|webp)$/i.test(result.url)
      ) {
        setPhotoError(
          'Не удалось распознать изображение. Выберите другой файл.',
        );
        return;
      }
      change(field, result.url);
    } catch {
      setPhotoError('Не удалось загрузить изображение. Попробуйте ещё раз.');
    }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (!values.displayName.trim()) {
      setValidation('Укажите отображаемое имя.');
      return;
    }
    if (values.website && !/^https?:\/\//i.test(values.website.trim())) {
      setValidation('Адрес сайта должен начинаться с https:// или http://.');
      return;
    }
    setPhotoError('');
    setValidation('');
    save.mutate({ body: values });
  }
  const profileForm = (
    <form className='grid min-w-0 grid-cols-1 gap-5' onSubmit={submit}>
      <Tile size='xl'>
        <fieldset
          disabled={busy}
          className='grid min-w-0 grid-cols-1 gap-5 md:grid-cols-2'
        >
          <legend className='mb-2 text-xl font-bold'>Публичный профиль</legend>
          <p className='text-gray-9e mb-2 md:col-span-2'>
            Эти сведения будут видны всем участникам и гостям форума.
          </p>
          {photoFields.map(([key, label]) => (
            <div
              key={key}
              className='flex min-w-0 flex-wrap items-center gap-4'
            >
              <div
                className={cn(
                  'bg-dark-0e relative grid h-20 shrink-0 place-items-center overflow-hidden',
                  key === 'avatarUrl' ? 'w-20 rounded-full' : 'w-32 rounded-xl',
                )}
              >
                {isApiUrl(values[key]) ? (
                  <Image
                    fill
                    className='object-cover'
                    src={values[key]}
                    alt={label}
                  />
                ) : (
                  <LuImagePlus size={27} aria-hidden />
                )}
              </div>
              <div className='min-w-0'>
                <p className='mb-1 font-medium'>{label}</p>
                <div className='flex flex-wrap gap-3 text-sm'>
                  {site.images && (
                    <label className='text-purple-86 cursor-pointer rounded focus-within:outline-2 hover:underline'>
                      {values[key] ? 'Заменить' : 'Загрузить'}
                      <input
                        type='file'
                        className='sr-only'
                        aria-label={label}
                        accept='image/jpeg,image/png,image/webp,image/gif'
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          event.target.value = '';
                          if (file) void uploadPhoto(key, file);
                        }}
                      />
                    </label>
                  )}
                  {values[key] && (
                    <button
                      type='button'
                      className='text-gray-9e hover:underline'
                      aria-label={`Убрать изображение — ${label}`}
                      onClick={() => {
                        change(key, '');
                        setPhotoError('');
                      }}
                    >
                      Убрать
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
          <div className='text-gray-9e text-sm md:col-span-2'>
            {upload.isPending ? (
              <span role='status'>Загрузка изображения…</span>
            ) : site.images ? (
              `JPG, PNG, GIF или WebP до ${site.uploadLimitMiB} МБ. Изменения появятся в профиле после сохранения.`
            ) : (
              'Загрузка изображений временно отключена.'
            )}
            {photoError && (
              <p role='alert' className='text-red-ff mt-2'>
                {photoError}
              </p>
            )}
          </div>
          <label>
            Отображаемое имя
            <input
              required
              name='displayName'
              autoComplete='nickname'
              maxLength={64}
              className={fieldClass}
              value={values.displayName}
              onChange={(event) => change('displayName', event.target.value)}
            />
          </label>
          <label>
            Веб-сайт
            <input
              name='website'
              type='url'
              placeholder='https://example.com'
              maxLength={512}
              className={fieldClass}
              value={values.website}
              onChange={(event) => change('website', event.target.value)}
            />
          </label>
          <label>
            Страна
            <input
              name='country'
              autoComplete='country-name'
              maxLength={80}
              className={fieldClass}
              value={values.country}
              onChange={(event) => change('country', event.target.value)}
            />
          </label>
          <label>
            Город
            <input
              name='city'
              autoComplete='address-level2'
              maxLength={80}
              className={fieldClass}
              value={values.city}
              onChange={(event) => change('city', event.target.value)}
            />
          </label>
          <label className='md:col-span-2'>
            О себе
            <textarea
              name='description'
              rows={4}
              maxLength={500}
              className={fieldClass}
              value={values.description}
              onChange={(event) => change('description', event.target.value)}
            />
            <span className='text-gray-9e text-sm'>
              {values.description.length} из 500
            </span>
          </label>
        </fieldset>
      </Tile>
      <Tile size='xl'>
        <fieldset disabled={busy} className='grid min-w-0 gap-4'>
          <legend className='mb-2 text-xl font-bold'>Личные данные</legend>
          <p className='text-gray-9e'>Видны только вам.</p>
          {user?.user.email && (
            <div className='wrap-anywhere'>
              <p className='text-gray-9e text-sm'>Электронная почта</p>
              {user.user.email}
            </div>
          )}
          <label className='max-w-md'>
            Дата рождения (необязательно)
            <input
              type='date'
              name='birthDate'
              max={format(new Date(), 'yyyy-MM-dd')}
              className={fieldClass}
              value={values.birthDate ?? ''}
              onChange={(event) => change('birthDate', event.target.value)}
            />
          </label>
        </fieldset>
      </Tile>
      {(validation || save.isError) && (
        <p role='alert' className='text-red-ff'>
          {validation ||
            'Не удалось сохранить профиль. Проверьте данные и попробуйте ещё раз.'}
        </p>
      )}
      <div className='flex flex-wrap items-center gap-4'>
        <Button type='submit' disabled={busy} color='purple'>
          {save.isPending ? 'Сохранение…' : 'Сохранить'}
        </Button>
        <Button href={AppRouter.profile.root} color='bordered'>
          К профилю
        </Button>
        {save.isSuccess && (
          <p role='status' className='text-green-81'>
            Профиль сохранён
          </p>
        )}
      </div>
    </form>
  );
  return (
    <div className='grid min-w-0 grid-cols-1 gap-6'>
      {profileForm}
      {moderationAvailable() &&
        (security.data && user?.user.email ? (
          <AccountProtection
            id={profile.author.id}
            username={profile.author.username}
            email={user.user.email}
            state={security.data}
            refresh={() => void security.refetch()}
            disabled={busy}
          />
        ) : (
          <Tile size='xl'>
            {security.isError ? (
              <p role='alert'>
                Не удалось получить настройки безопасности.{' '}
                <button
                  className='text-violet-300 underline'
                  onClick={() => void security.refetch()}
                >
                  Повторить
                </button>
              </p>
            ) : (
              <p role='status'>Загружаем настройки безопасности…</p>
            )}
          </Tile>
        ))}
      <AccountSecurity
        disabled={busy}
        username={profile.author.username}
        enabled={security.data?.enabled}
        onChange={() => void security.refetch()}
      />
      {moderationAvailable() && (
        <Tile className='flex flex-wrap items-center justify-between gap-4'>
          <h2 className='text-xl font-semibold'>Поддержка</h2>
          <div className='flex flex-wrap gap-3'>
            <Button href={AppRouter.profile.support} color='bordered'>
              Мои обращения
            </Button>
            {site.support && (
              <Button href={AppRouter.support} color='purple'>
                Написать в поддержку
              </Button>
            )}
          </div>
        </Tile>
      )}
    </div>
  );
}

export default function SettingsPage() {
  const userId = useViewerId();
  return (
    <AccountSection title='Настройки профиля'>
      <ProfileLoader id={userId}>
        {(profile) => (
          <SettingsForm key={profile.author.id} profile={profile} />
        )}
      </ProfileLoader>
    </AccountSection>
  );
}
