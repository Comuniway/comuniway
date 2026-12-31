'use client';

import { type ChangeEvent, useEffect, useRef, useState } from 'react';
import { LuImagePlus, LuX } from 'react-icons/lu';
import Image from 'next/image';

import { supportImageUpload } from '@/shared/api/generated';
import { apiBaseUrl } from '@/shared/api/setup';
import { useSiteSettings } from '@/shared/config/site-settings';

const imageUrl = (id: number) =>
  apiBaseUrl.replace(/\/$/, '') + '/api/support/images/' + id;
const valid = new Set(['image/jpeg', 'image/webp', 'image/gif', 'image/png']);

export function SupportAttachments({
  ids,
  remove,
}: {
  ids: number[];
  remove?: (id: number) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [selected, setSelected] = useState<number>();
  if (!ids.length) return null;
  return (
    <div className='flex flex-wrap gap-3'>
      {ids.map((id, i) => (
        <div key={id} className='relative'>
          <button
            type='button'
            className='relative block h-20 w-24 overflow-hidden rounded-xl border border-white/15 bg-black/30 hover:border-violet-400'
            onClick={() => {
              setSelected(id);
              dialog.current?.showModal();
            }}
          >
            <Image
              unoptimized
              fill
              src={imageUrl(id)}
              alt={'Открыть вложение ' + (i + 1)}
              className='object-cover'
            />
          </button>
          {remove && (
            <button
              type='button'
              aria-label={'Убрать вложение ' + (i + 1)}
              onClick={() => remove(id)}
              className='absolute -top-2 -right-2 grid size-8 place-items-center rounded-full border border-white/20 bg-zinc-900 text-white hover:bg-rose-900'
            >
              <LuX aria-hidden />
            </button>
          )}
        </div>
      ))}
      <dialog
        ref={dialog}
        onClose={() => setSelected(undefined)}
        aria-label='Просмотр вложения'
        className='m-auto h-[88dvh] w-[94vw] rounded-xl bg-black/95 backdrop:bg-black/70'
      >
        {selected && ids.includes(selected) && (
          <Image
            unoptimized
            fill
            src={imageUrl(selected)}
            alt='Вложение к обращению'
            className='object-contain'
          />
        )}
        <button
          type='button'
          className='absolute top-3 right-3 grid size-11 place-items-center rounded-full bg-zinc-800 text-white'
          aria-label='Закрыть вложение'
          onClick={() => dialog.current?.close()}
        >
          <LuX size={20} aria-hidden />
        </button>
      </dialog>
    </div>
  );
}

type Props = {
  ids: number[];
  onChange: (ids: number[]) => void;
  disabled?: boolean;
  onBusyChange?: (busy: boolean) => void;
};

export function SupportImages({
  ids,
  onChange,
  disabled,
  onBusyChange,
}: Props) {
  const [error, setError] = useState('');
  const site = useSiteSettings();
  const [sending, setSending] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      pending.current?.abort();
    },
    [],
  );
  if (!site.images)
    return (
      <p className='text-sm text-slate-400'>
        Загрузка изображений временно отключена.
      </p>
    );
  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = '';
    if (!files.length || pending.current) return;
    if (ids.length + files.length > 3)
      return setError('К сообщению можно приложить до трёх изображений.');
    if (
      files.some(
        (file) =>
          !valid.has(file.type) ||
          !file.size ||
          file.size > site.uploadLimitMiB * 1024 * 1024,
      )
    )
      return setError(
        `Выберите JPG, PNG, GIF или WebP до ${site.uploadLimitMiB} МБ.`,
      );
    const request = new AbortController();
    pending.current = request;
    setError('');
    setSending(true);
    onBusyChange?.(true);
    const added = [...ids];
    try {
      for (const file of files) {
        const { data } = await supportImageUpload({
          body: { content: file },
          signal: request.signal,
          throwOnError: true,
        });
        added.push(data.id);
      }
    } catch (failure) {
      if (!request.signal.aborted)
        setError(
          failure &&
            typeof failure === 'object' &&
            'code' in failure &&
            failure.code === 'RateLimited'
            ? 'Достигнут лимит загрузок. Попробуйте позже.'
            : 'Не удалось прикрепить изображение. Проверьте формат и повторите попытку.',
        );
    } finally {
      pending.current = null;
      if (!request.signal.aborted) {
        if (added.length > ids.length) onChange(added);
        setSending(false);
        onBusyChange?.(false);
      }
    }
  }
  return (
    <div className='grid gap-3 text-sm'>
      <SupportAttachments
        ids={ids}
        remove={
          disabled || sending
            ? undefined
            : (id) => {
                onChange(ids.filter((value) => value !== id));
                setError('');
              }
        }
      />
      <div className='flex flex-wrap items-center gap-x-3 gap-y-1'>
        <label className='inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-xl border border-violet-300/30 px-3 text-violet-200 focus-within:ring-2 focus-within:ring-violet-400 hover:bg-violet-500/10 has-disabled:cursor-default has-disabled:opacity-60'>
          <LuImagePlus aria-hidden size={18} />
          {sending ? 'Загрузка…' : 'Прикрепить изображение'}
          <input
            className='sr-only'
            type='file'
            multiple
            accept='image/jpeg,image/png,image/webp,image/gif'
            disabled={disabled || sending || ids.length >= 3}
            onChange={upload}
          />
        </label>
        <span className='text-xs text-slate-400'>
          До 3 файлов по {site.uploadLimitMiB} МБ · JPG, PNG, GIF, WebP
        </span>
      </div>
      {error && (
        <p role='alert' className='text-rose-300'>
          {error}
        </p>
      )}
    </div>
  );
}
