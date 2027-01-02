import { type FormEvent, useRef, useState } from 'react';
import { LuArrowLeft, LuRefreshCw, LuStar } from 'react-icons/lu';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';

import { TicketInfo, TicketTime } from './TicketInfo';

import { SupportAttachments, SupportImages } from '@/features/support-images';

import { supportError, supportField } from '@/entities/support';

import {
  supportAction,
  supportGet,
  type SupportTicket,
} from '@/shared/api/generated';
import { AppRouter } from '@/shared/config/app-router';
import { useSiteSettings } from '@/shared/config/site-settings';
import { cn } from '@/shared/lib/classNames';
import { Bone, Button, Tile } from '@/shared/ui';

function TicketActions({
  ticket,
  refresh,
}: {
  ticket: SupportTicket;
  refresh: () => Promise<unknown>;
}) {
  const closed = ticket.status === 'resolved' || ticket.status === 'closed';
  const [images, setImages] = useState<number[]>([]);
  const [uploading, setUploading] = useState(false);
  const [body, setBody] = useState('');
  const [rating, setRating] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  async function send(
    event: FormEvent<HTMLFormElement>,
    action: 'reply' | 'reopen' | 'rate',
  ) {
    event.preventDefault();
    if (locked.current || uploading) return;
    const rate = action === 'rate';
    if (!rate && !body.trim()) return setError('Напишите сообщение.');
    if (rate && !rating) return setError('Выберите оценку от 1 до 5.');
    locked.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await supportAction({
        path: { ticketId: ticket.id },
        body: {
          revision: ticket.revision,
          action,
          ...(rate ? { rating } : { body: body.trim(), imageIds: images }),
        },
        throwOnError: true,
      });
      if (!rate) {
        setBody('');
        setImages([]);
      }
      await refresh();
      setNotice(
        rate
          ? 'Спасибо за оценку!'
          : action === 'reopen'
            ? 'Обращение открыто снова.'
            : 'Ответ отправлен.',
      );
    } catch (failure) {
      setError(supportError(failure));
      if (
        failure &&
        typeof failure === 'object' &&
        'message' in failure &&
        failure.message === 'admin_state_changed'
      )
        await refresh();
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      {ticket.rating ? (
        <p className='flex items-center gap-2 text-sm text-amber-200'>
          <LuStar aria-hidden fill='currentColor' />
          Ваша оценка — {ticket.rating} из 5
        </p>
      ) : (
        closed && (
          <Tile>
            <form
              onSubmit={(event) => void send(event, 'rate')}
              className='flex flex-wrap items-end justify-between gap-4'
            >
              <fieldset className='grid gap-3' disabled={busy || uploading}>
                <legend className='mb-3 text-lg font-semibold'>
                  Как вам помогли?
                </legend>
                <div className='flex flex-wrap gap-2'>
                  {[1, 2, 3, 4, 5].map((score) => (
                    <label key={score} className='cursor-pointer'>
                      <input
                        type='radio'
                        name='rating'
                        aria-label={score + ' из 5'}
                        checked={rating === score}
                        onChange={() => setRating(score)}
                        className='peer sr-only'
                        value={score}
                      />
                      <span
                        className={cn(
                          'flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-xl border border-white/10 text-sm peer-checked:border-amber-300 peer-focus-visible:outline-2 peer-focus-visible:outline-violet-300 sm:px-3',
                          score <= rating
                            ? 'bg-amber-400/10 text-amber-200'
                            : 'text-slate-400',
                        )}
                      >
                        <LuStar
                          aria-hidden
                          fill={score <= rating ? 'currentColor' : 'none'}
                        />
                        {score}
                      </span>
                    </label>
                  ))}
                </div>
                <p className='text-xs text-slate-400'>
                  1 — плохо, 5 — отлично. Оценку можно отправить один раз.
                </p>
              </fieldset>
              <Button
                type='submit'
                color='bordered'
                disabled={!rating || busy || uploading}
              >
                Отправить оценку
              </Button>
            </form>
          </Tile>
        )
      )}
      {notice && (
        <p role='status' className='text-emerald-300'>
          {notice}
        </p>
      )}
      {error && (
        <p role='alert' className='text-rose-300'>
          {error}
        </p>
      )}
      <Tile>
        <form
          onSubmit={(event) => void send(event, closed ? 'reopen' : 'reply')}
        >
          <fieldset className='grid min-w-0 gap-4' disabled={busy}>
            <label className='text-lg font-semibold'>
              {closed ? 'Вопрос остался?' : 'Ваш ответ'}
              <textarea
                name='body'
                value={body}
                onChange={(event) => {
                  setBody(event.target.value);
                  setError('');
                  setNotice('');
                }}
                rows={4}
                className={supportField + ' text-base'}
                required
                maxLength={4000}
                placeholder={
                  closed
                    ? 'Расскажите, почему нужна дополнительная помощь.'
                    : 'Напишите сообщение команде поддержки.'
                }
              />
            </label>
            <SupportImages
              ids={images}
              onChange={setImages}
              disabled={busy}
              onBusyChange={setUploading}
            />
            <Button
              type='submit'
              disabled={busy || uploading}
              className='justify-self-end'
            >
              {closed ? 'Открыть обращение снова' : 'Отправить ответ'}
            </Button>
          </fieldset>
        </form>
      </Tile>
    </>
  );
}

export default function TicketConversation({
  viewerId,
  ticketId,
}: {
  viewerId: string;
  ticketId: number;
}) {
  const site = useSiteSettings();
  const thread = useQuery({
    queryKey: ['support', viewerId, 'thread', ticketId],
    meta: { viewerId },
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) =>
      (
        await supportGet({
          path: { ticketId },
          signal,
          throwOnError: true,
          cache: 'no-store',
        })
      ).data,
    refetchOnWindowFocus: 'always',
  });
  return (
    <>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <Link
          href={AppRouter.profile.support}
          className='flex min-h-11 items-center gap-2 text-violet-300 hover:underline'
        >
          <LuArrowLeft aria-hidden />
          Все обращения
        </Link>
        <Button
          color='bordered'
          type='button'
          disabled={thread.isFetching}
          className='gap-2'
          onClick={() => void thread.refetch()}
        >
          <LuRefreshCw aria-hidden />
          Обновить
        </Button>
      </div>
      {thread.isError ? (
        <Tile role='alert'>
          Не удалось открыть обращение. Проверьте доступ и обновите страницу.
        </Tile>
      ) : !thread.data ? (
        <Bone className='h-52 rounded-2xl' />
      ) : (
        <>
          <Tile className='grid min-w-0 gap-3'>
            <TicketInfo ticket={thread.data.ticket} />
          </Tile>
          <ol
            aria-label='Переписка с поддержкой'
            className='grid min-w-0 grid-cols-1 gap-4'
          >
            {thread.data.messages
              .filter((message) => !message.private)
              .map((message) => (
                <li
                  key={message.id}
                  className={cn('grid', !message.staff && 'justify-items-end')}
                >
                  <article
                    className={cn(
                      'grid w-full min-w-0 gap-3 rounded-2xl border p-4 sm:max-w-[88%] sm:p-5',
                      message.staff
                        ? 'bg-dark-1b border-white/10'
                        : 'border-violet-500/25 bg-violet-400/10',
                    )}
                  >
                    <div className='flex flex-wrap items-center justify-between gap-2'>
                      <h3 className='font-semibold text-violet-200'>
                        {message.staff ? 'Поддержка' : 'Вы'}
                      </h3>
                      <TicketTime at={message.createdAt} />
                    </div>
                    <p className='leading-7 wrap-anywhere whitespace-pre-wrap'>
                      {message.body}
                    </p>
                    {message.imageIds.length > 0 && (
                      <SupportAttachments ids={message.imageIds} />
                    )}
                  </article>
                </li>
              ))}
          </ol>
          {site.support ? (
            <TicketActions
              ticket={thread.data.ticket}
              refresh={thread.refetch}
            />
          ) : (
            <p>Приём сообщений временно приостановлен.</p>
          )}
        </>
      )}
    </>
  );
}
