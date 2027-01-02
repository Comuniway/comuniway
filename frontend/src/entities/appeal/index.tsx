'use client';

import { useId, useState } from 'react';
import { LuScale, LuSend } from 'react-icons/lu';
import { useMutation, useQueryClient } from '@tanstack/react-query';

import {
  type AccountRestriction,
  type Appeal,
  type ModerationDecision,
  type ModerationKind,
  submitAppeal,
  submitBanAppeal,
} from '@/shared/api/generated';
import { myModerationQueryKey } from '@/shared/api/generated/@tanstack/react-query.gen';
import { cn } from '@/shared/lib/classNames';
import { restrictionTime } from '@/shared/lib/helpers/accountRestriction';

export const decisionNames: Record<ModerationKind, string> = {
  warn: 'Предупреждение',
  mute: 'Ограничение на публикации',
  ban: 'Блокировка аккаунта',
  post: 'Скрытие поста',
  comment: 'Скрытие комментария',
  media: 'Скрытие изображения',
};
export const appealStatuses: Record<Appeal['status'], string> = {
  new: 'Новая',
  reviewing: 'На рассмотрении',
  approved: 'Одобрена',
  rejected: 'Отклонена',
};

export const moderationDate = (date: string) =>
  new Date(date).toLocaleString('ru-RU', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });

export function StatusBadge({ status }: { status: Appeal['status'] }) {
  return (
    <span
      className={cn(
        'inline-flex w-fit items-center rounded-full px-3 py-1 text-xs font-medium',
        {
          new: 'bg-amber-300/10 text-amber-200',
          reviewing: 'bg-sky-300/10 text-sky-200',
          approved: 'bg-emerald-300/10 text-emerald-200',
          rejected: 'bg-rose-300/10 text-rose-200',
        }[status],
      )}
    >
      {appealStatuses[status]}
    </span>
  );
}

export function DecisionSummary({
  decision: d,
}: {
  decision: ModerationDecision;
}) {
  const term = d.kind === 'ban' || d.kind === 'mute';
  const restored =
    d.kind === 'post' || d.kind === 'comment' || d.kind === 'media';
  return (
    <div className='grid min-w-0 gap-2 text-sm leading-6 wrap-anywhere'>
      <div className='flex flex-wrap items-center gap-x-3 gap-y-1'>
        <span className='text-base font-semibold text-slate-100'>
          {decisionNames[d.kind]}
          {d.itemId && d.kind !== 'media' ? ' №' + d.itemId : ''}
        </span>
        <span
          className={d.state === 'active' ? 'text-amber-200' : 'text-slate-400'}
        >
          {d.state === 'expired'
            ? 'Срок истёк'
            : d.state === 'reversed'
              ? restored
                ? d.kind === 'media'
                  ? 'Скрытие отменено'
                  : 'Восстановлено'
                : 'Отменено'
              : term
                ? restrictionTime(d.expiresAt)
                : restored
                  ? 'Скрыто'
                  : 'Действует'}
        </span>
      </div>
      <p className='text-xs text-slate-400'>
        Решение №{d.id} ·{' '}
        <time dateTime={d.createdAt}>{moderationDate(d.createdAt)}</time>
      </p>
      {d.title && <p className='font-medium'>{d.title}</p>}
      {d.excerpt && (
        <details className='text-slate-300'>
          <summary className='w-fit cursor-pointer text-violet-300'>
            Фрагмент публикации
          </summary>
          <p className='mt-2 border-l-2 border-white/15 pl-3 whitespace-pre-line'>
            {d.excerpt}
          </p>
        </details>
      )}
      <p className='whitespace-pre-line text-slate-200'>{d.reason}</p>
      {term && d.expiresAt && d.originalExpiry !== d.expiresAt && (
        <p className='text-xs text-slate-400'>
          Первоначальный срок — {restrictionTime(d.originalExpiry)}
        </p>
      )}
    </div>
  );
}

function AppealHistory({ appeal }: { appeal: Appeal }) {
  return (
    <div className='grid gap-2 rounded-xl border border-white/10 bg-white/[0.03] p-4 text-sm leading-6 wrap-anywhere'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <strong>Апелляция №{appeal.id}</strong>
        <StatusBadge status={appeal.status} />
      </div>
      <time className='text-xs text-slate-400' dateTime={appeal.createdAt}>
        {moderationDate(appeal.createdAt)}
      </time>
      <p className='whitespace-pre-line text-slate-300'>{appeal.message}</p>
      {appeal.reply && (
        <div className='grid gap-1 border-t border-white/10 pt-2'>
          <p className='font-semibold text-violet-200'>
            Ответ администрации
            {appeal.resolvedAt && ' · ' + moderationDate(appeal.resolvedAt)}
          </p>
          <p className='whitespace-pre-line'>{appeal.reply}</p>
          {appeal.shortenedUntil && (
            <p>Срок сокращён {restrictionTime(appeal.shortenedUntil)}</p>
          )}
        </div>
      )}
    </div>
  );
}

type Target =
  | { decision: ModerationDecision; ban?: never }
  | { ban: AccountRestriction; decision?: never };

export function AppealForm({ decision, ban }: Target) {
  const id = useId();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState('');
  const send = useMutation({
    mutationFn: async (value: string) => {
      if (decision)
        return (
          await submitAppeal({
            body: {
              decisionId: decision.id,
              kind: decision.kind,
              message: value,
            },
            throwOnError: true,
          })
        ).data;
      if (!ban.appealToken) throw new Error('appeal_unavailable');
      return (
        await submitBanAppeal({
          body: { token: ban.appealToken, message: value },
          throwOnError: true,
        })
      ).data;
    },
    gcTime: 0,
    retry: false,
    networkMode: 'always',
    onSuccess: () => {
      setOpen(false);
      setMessage('');
      if (decision)
        void client.invalidateQueries({ queryKey: myModerationQueryKey() });
    },
  });
  const latest = decision?.latestAppeal ?? ban?.appeal;
  const appeal =
    latest && latest.id >= (send.data?.id ?? 0) ? latest : send.data;
  const allowed =
    (decision ? decision.state === 'active' : !!ban.appealToken) &&
    (!appeal || !!appeal.resolvedAt);
  const error = typeof send.error === 'object' ? send.error : null;
  const stale =
    error && 'message' in error && error.message === 'appeal_unavailable';
  const limited = error && 'code' in error && error.code === 'RateLimited';
  const duplicate = message.trim() === appeal?.message;
  if (!appeal && !allowed) return null;
  return (
    <div className='grid min-w-0 gap-3 text-sm'>
      {send.isSuccess && appeal?.status === 'new' && (
        <p role='status' className='text-emerald-200'>
          Апелляция отправлена.
        </p>
      )}
      {appeal && <AppealHistory appeal={appeal} />}
      {allowed &&
        (!open ? (
          <button
            type='button'
            onClick={() => setOpen(true)}
            className='inline-flex min-h-11 w-fit items-center gap-2 rounded-xl border border-violet-400/40 px-4 font-medium text-violet-200 hover:bg-violet-400/10'
          >
            <LuScale aria-hidden size={18} />
            {appeal ? 'Добавить новые доводы' : 'Обжаловать решение'}
          </button>
        ) : (
          <form
            className='grid min-w-0 gap-3'
            onSubmit={(e) => {
              e.preventDefault();
              if (message.trim() && !duplicate && !send.isPending)
                send.mutate(message.trim());
            }}
          >
            <label htmlFor={id} className='font-medium'>
              Почему решение стоит пересмотреть?
            </label>
            <textarea
              id={id}
              aria-describedby={id + '-hint'}
              className='bg-dark-0e min-h-28 w-full rounded-xl border border-white/20 p-3 text-base outline-none focus:border-violet-400'
              rows={4}
              maxLength={1000}
              required
              disabled={send.isPending}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
            />
            <p id={id + '-hint'} className='text-xs leading-5 text-slate-400'>
              До 1 000 символов. Не указывайте пароли и контактные данные.{' '}
              {ban && 'Форма доступна 15 минут после проверки пароля.'}
            </p>
            {duplicate && (
              <p role='alert'>
                Этот текст уже отправлен. Уточните, что изменилось.
              </p>
            )}
            {send.isError && (
              <p role='alert' className='text-rose-300'>
                {limited
                  ? 'Слишком много попыток. Попробуйте через минуту.'
                  : stale
                    ? ban
                      ? 'Форма устарела или такой текст уже отправлен. Подтвердите пароль ещё раз и проверьте статус.'
                      : 'Решение изменилось или такой текст уже отправлен. Обновите страницу и проверьте статус.'
                    : 'Не удалось отправить апелляцию. Попробуйте ещё раз.'}
              </p>
            )}
            <div className='flex flex-wrap gap-3'>
              <button
                className='bg-purple-67 inline-flex min-h-11 items-center gap-2 rounded-xl px-4 font-semibold text-white hover:bg-violet-600 disabled:opacity-50'
                disabled={send.isPending || !message.trim() || duplicate}
                type='submit'
              >
                <LuSend aria-hidden />
                {send.isPending ? 'Отправка…' : 'Отправить апелляцию'}
              </button>
              <button
                className='min-h-11 px-3 text-slate-300 hover:text-white'
                disabled={send.isPending}
                type='button'
                onClick={() => {
                  setOpen(false);
                  send.reset();
                }}
              >
                Отмена
              </button>
            </div>
          </form>
        ))}
      {ban && (
        <p className='text-xs leading-5 text-slate-400'>
          Чтобы проверить статус апелляции, снова введите логин и пароль. До
          снятия блокировки доступ к аккаунту закрыт.
        </p>
      )}
    </div>
  );
}
