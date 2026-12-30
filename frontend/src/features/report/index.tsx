'use client';

import { type FormEvent, useRef, useState } from 'react';
import { LuFlag, LuOctagonAlert } from 'react-icons/lu';
import { useRouter } from 'next/navigation';

import { useViewerId } from '@/entities/session';

import {
  commentReport,
  postReport,
  profileReport,
} from '@/shared/api/generated';
import { moderationAvailable } from '@/shared/config/admin';
import { postLoginRoute } from '@/shared/lib/helpers/authReturn';
import { Button, FormDialog } from '@/shared/ui';

const subjects = { post: 'пост', comment: 'комментарий', profile: 'профиль' };
type Props = {
  kind: keyof typeof subjects;
  id: number;
  authorId?: number;
  className?: string;
};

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
  const title = 'Пожаловаться на ' + subjects[kind];
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current || !viewerId || !reason.trim()) return;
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
        {kind === 'profile' ? title : 'Пожаловаться'}
      </button>
      {sent && (
        <span role='status' className='text-sm text-emerald-300'>
          Жалоба отправлена.
        </span>
      )}
      {open && (
        <FormDialog title={title} busy={busy} close={() => setOpen(false)}>
          <form className='grid gap-y-4' onSubmit={submit}>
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
              <Button type='submit' disabled={!reason.trim() || busy} size='sm'>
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
