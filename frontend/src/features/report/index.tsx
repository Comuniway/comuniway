'use client';

import { type FormEvent, useRef, useState } from 'react';
import { LuFlag, LuOctagonAlert } from 'react-icons/lu';
import Image from 'next/image';
import { useRouter } from 'next/navigation';

import { useViewerId } from '@/entities/session';

import {
  commentReport,
  type MediaComplaint,
  mediaReport,
  postReport,
  profileReport,
} from '@/shared/api/generated';
import { apiBaseUrl } from '@/shared/api/setup';
import { moderationAvailable } from '@/shared/config/admin';
import { isMediaUrl } from '@/shared/guards/isMediaUrl';
import { postLoginRoute } from '@/shared/lib/helpers/authReturn';
import { Button, FormDialog } from '@/shared/ui';

const subjects = {
  post: 'пост',
  comment: 'комментарий',
  profile: 'профиль',
  media: 'изображение',
};
const imageTitles = {
  avatar: 'аватар',
  banner: 'обложку',
  post: 'изображение',
};
type Props = {
  id: number;
  authorId?: number;
  className?: string;
} & (
  | {
      kind: Exclude<keyof typeof subjects, 'media'>;
      placement?: never;
      images?: never;
    }
  | { kind: 'media'; placement: MediaComplaint['kind']; images: string[] }
);

export function ImageReportButton({
  placement,
  id,
  authorId,
  urls,
  content = '',
}: {
  placement: MediaComplaint['kind'];
  id: number;
  authorId: number;
  urls: (string | undefined)[];
  content?: string;
}) {
  if (!moderationAvailable()) return null;
  const inline = Array.from(
    content.matchAll(
      /(?:^|[^\w./%~-])((?:https?:\/\/[^\s/"'<>]+)?\/storage\/media\/[\w-]{43}\.(?:webp|gif|png|jpe?g))\b/gi,
    ),
    (m) => m[1],
  );
  const images = new Set<string>();
  for (const candidate of [...urls, ...inline]) {
    if (!candidate) continue;
    const url = candidate.startsWith('/storage/media/')
      ? new URL(
          candidate,
          apiBaseUrl === '/' ? window.location.origin : apiBaseUrl,
        ).href
      : candidate;
    if (!isMediaUrl(url)) continue;
    const { origin, pathname } = new URL(url);
    if (/^\/storage\/media\/[\w-]{43}\.(?:webp|gif|png|jpe?g)$/i.test(pathname))
      images.add(origin + pathname);
  }
  if (!images.size) return null;
  return (
    <ReportButton
      key={[...images].join('|')}
      kind='media'
      placement={placement}
      id={id}
      authorId={authorId}
      images={[...images]}
    />
  );
}

export function ReportButton(props: Props) {
  const viewerId = useViewerId();
  if (
    props.kind !== 'post' &&
    (!moderationAvailable() || !viewerId || viewerId === String(props.authorId))
  )
    return null;
  return (
    <ReportControl
      {...props}
      viewerId={viewerId}
      key={[props.kind, props.id, viewerId].join('-')}
    />
  );
}

function ReportControl({
  kind,
  images,
  placement,
  id,
  className,
  viewerId,
}: Props & { viewerId: string | null | undefined }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const sending = useRef(false);
  const [picked, setPicked] = useState(images?.length === 1 ? images[0] : '');
  const title =
    'Пожаловаться на ' +
    (kind === 'media' ? imageTitles[placement] : subjects[kind]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      sending.current ||
      !viewerId ||
      !reason.trim() ||
      (images && !images.includes(picked))
    )
      return;
    const options = {
      body: { reason: reason.trim() },
      throwOnError: true as const,
    };
    sending.current = true;
    setBusy(true);
    setError('');
    try {
      if (kind === 'post')
        await postReport({ path: { postId: id }, ...options });
      else if (kind === 'comment')
        await commentReport({ path: { commentId: id }, ...options });
      else if (kind === 'media')
        await mediaReport({
          body: {
            ...options.body,
            subjectId: id,
            kind: placement,
            fileName: new URL(picked).pathname.split('/').pop()!,
          },
          throwOnError: true,
        });
      else await profileReport({ path: { userId: id }, ...options });
      setReason('');
      setSent(true);
      setOpen(false);
    } catch {
      setError(
        'Не удалось отправить жалобу. Обновите страницу и попробуйте ещё раз.',
      );
    } finally {
      setBusy(false);
      sending.current = false;
    }
  }
  return (
    <div className='flex min-w-0 flex-wrap items-center gap-2'>
      <button
        type='button'
        className={
          className ??
          'inline-flex min-h-9 items-center gap-1.5 text-sm font-medium text-slate-400 transition-colors hover:text-violet-300'
        }
        aria-haspopup='dialog'
        aria-label={kind === 'post' ? 'Пожаловаться' : title}
        disabled={viewerId === undefined || busy}
        onClick={() => {
          if (!viewerId) {
            router.push(postLoginRoute(id));
            return;
          }
          setError('');
          setSent(false);
          setOpen(true);
        }}
      >
        {kind === 'post' ? (
          <LuOctagonAlert size={24} aria-hidden />
        ) : (
          <LuFlag size={15} aria-hidden />
        )}
        {kind === 'profile' || kind === 'media' ? title : 'Пожаловаться'}
      </button>
      {sent && (
        <span role='status' className='text-sm text-emerald-300'>
          Жалоба отправлена.
        </span>
      )}
      {open && (
        <FormDialog title={title} busy={busy} close={() => setOpen(false)}>
          <form className='grid gap-y-4' onSubmit={submit}>
            {images && (
              <fieldset className='grid min-w-0 gap-2' disabled={busy}>
                <legend className='mb-2 text-sm text-slate-300'>
                  {images.length === 1
                    ? 'Изображение в жалобе'
                    : 'Выберите изображение'}
                </legend>
                <div
                  className={
                    images.length === 1
                      ? ''
                      : 'grid max-h-56 grid-cols-2 gap-2 overflow-y-auto p-1 sm:grid-cols-3'
                  }
                >
                  {images.map((url, i) => (
                    <label
                      key={url}
                      className='relative grid h-32 min-w-0 cursor-pointer place-items-center overflow-hidden rounded-xl border-2 border-white/10 bg-black/20 has-checked:border-violet-400 has-focus-visible:ring-2 has-focus-visible:ring-white'
                    >
                      <Image
                        unoptimized
                        fill
                        src={url}
                        className='object-contain'
                        alt={'Изображение ' + (i + 1)}
                      />
                      {images.length > 1 && (
                        <input
                          type='radio'
                          name='image'
                          required
                          className='absolute top-2 left-2 size-5 accent-violet-500'
                          aria-label={'Изображение ' + (i + 1)}
                          checked={picked === url}
                          onChange={() => setPicked(url)}
                        />
                      )}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            <label className='grid gap-2 font-medium'>
              Причина жалобы
              <textarea
                required
                maxLength={1000}
                rows={4}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                disabled={busy}
                className='bg-dark-0e border-gray-9e/30 focus:border-purple-86 rounded-xl border p-3 font-normal outline-none'
                placeholder='Опишите нарушение'
              />
            </label>
            <p className='text-sm leading-6 text-slate-400'>
              Жалобу увидит администрация форума. Повторная отправка обновит
              ваше открытое обращение.
            </p>
            {error && (
              <p role='alert' className='text-rose-300'>
                {error}
              </p>
            )}
            <div className='flex flex-wrap gap-3'>
              <Button
                type='submit'
                disabled={
                  !reason.trim() || busy || (kind === 'media' && !picked)
                }
                size='sm'
              >
                {busy ? 'Отправка…' : 'Отправить жалобу'}
              </Button>
              <Button
                type='button'
                disabled={busy}
                size='sm'
                color='bordered'
                onClick={() => setOpen(false)}
              >
                Отмена
              </Button>
            </div>
          </form>
        </FormDialog>
      )}
    </div>
  );
}
