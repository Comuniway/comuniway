import { type FormEvent, useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import { AdminModal, inputStyle } from './AdminModal';
import { errorCode, saveError, useAdminQueries } from './model';
import {
  actionLabels,
  kinds,
  primaryButton,
  useModerationWrite,
} from './moderationModel';
import { takePassword } from './SanctionDuration';
import { VisibilityReason } from './Templates';
import useReportSanction from './useReportSanction';
import { accountDate, softButton } from './userModel';

import {
  adminBatchApply,
  adminBatchPreview,
  type AdminBatchResult,
  type AdminConfirmation,
  type AdminPreview,
  type AdminSelection,
} from '@/shared/api/generated';

type Props = {
  request: AdminSelection;
  close: () => void;
  done: (action: AdminSelection['action'], result: AdminBatchResult) => void;
};

function Confirm({
  data,
  request,
  close,
  done,
}: Props & { data: AdminPreview }) {
  const [note, setNote] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [problem, setProblem] = useState('');
  const apply = useModerationWrite(
    async ({ take, ...body }: AdminConfirmation & { take?: () => string }) =>
      (
        await adminBatchApply({
          body: { ...body, password: take?.() },
          throwOnError: true,
        })
      ).data,
    true,
  );
  const { items, action } = data;
  const sanction = useReportSanction(
    data.banAuthorId ? items[0] : undefined,
    apply.isPending,
    true,
  );
  const posts = items.filter((item) => item.kind === 'post').length;
  const reports = items.reduce((sum, item) => sum + (item.reports ?? 0), 0);
  const stale = errorCode(apply.error) === 'admin_state_changed';
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!confirmed || apply.isPending || !note.trim() || stale) return;
    const form = new FormData(e.currentTarget);
    const ban = sanction.parse(form);
    const publicReason =
      String(form.get('publicReason') ?? '').trim() || undefined;
    if (action === 'hide' && !publicReason) {
      setProblem('Объясните автору причину скрытия.');
      return;
    }
    if (typeof ban === 'string') {
      setProblem(ban);
      return;
    }
    apply.mutate(
      {
        token: data.token,
        note: note.trim(),
        publicReason,
        sanction: ban,
        take: takePassword(e.currentTarget),
      },
      { onSuccess: (result) => done(action, result) },
    );
  }
  return (
    <AdminModal
      title='Предпросмотр операции'
      busy={apply.isPending}
      close={close}
    >
      <form
        className='grid min-w-0 gap-4 text-sm'
        onSubmit={submit}
        onChange={(e) => {
          setProblem('');
          if (
            !(
              e.target instanceof HTMLInputElement &&
              e.target.name === 'confirm'
            )
          )
            setConfirmed(false);
        }}
      >
        <div className='grid gap-1'>
          <p className='text-base font-semibold text-violet-200'>
            {actionLabels[action]} · {items.length}
          </p>
          <p className='leading-6 text-slate-300'>
            {action === 'hide' ? (
              <>
                {posts === 0
                  ? 'Скроются только выбранные комментарии. Посты и остальные ответы сохранятся.'
                  : posts === items.length
                    ? 'Выбранные посты станут недоступны вместе с обсуждениями.'
                    : 'Постов в списке ' +
                      posts +
                      ', комментариев ' +
                      (items.length - posts) +
                      '. Обсуждения выбранных постов тоже станут недоступны.'}
                {reports > 0 &&
                  ' Связанных жалоб будет закрыто ' + reports + '.'}
              </>
            ) : action === 'restore' ? (
              <>
                Вернётся доступ к выбранным материалам.
                {items.some((item) => item.parentHidden) &&
                  ' В скрытой теме комментарии появятся после восстановления поста.'}
                {' Блокировки авторов и решения по жалобам сохранятся.'}
              </>
            ) : (
              'Жалобы перейдут в историю. Материалы и права пользователей не изменятся.'
            )}
            {request.signalId &&
              ' Сигнал №' + request.signalId + ' будет подтверждён.'}
          </p>
        </div>
        <ol
          aria-label='Записи для подтверждения'
          tabIndex={0}
          className='bg-dark-0e max-h-60 min-w-0 divide-y divide-white/10 overflow-y-auto rounded-xl border border-white/10 px-4'
        >
          {items.map((item) => (
            <li
              key={item.kind + item.id}
              className='grid min-w-0 gap-1 py-3 leading-5 wrap-anywhere'
            >
              <span className='text-xs text-slate-400'>
                {kinds[item.kind]} №{item.id} · @{item.author} ·{' '}
                {accountDate(item.createdAt)}
              </span>
              <strong className='font-semibold'>{item.title}</strong>
              <span className='whitespace-pre-line text-slate-300'>
                {item.excerpt}
              </span>
              {item.kind === 'post' && (
                <span className='text-xs text-slate-400'>
                  Комментариев в обсуждении {item.comments ?? 0}
                </span>
              )}
              {item.parentHidden && (
                <span className='text-xs text-amber-200'>
                  Родительский пост скрыт
                </span>
              )}
            </li>
          ))}
        </ol>
        <p className='text-xs leading-5 text-slate-400'>
          Предпросмотр действителен до {accountDate(data.expiresAt)}. При
          изменении записей потребуется новый просмотр.
        </p>
        <label className='font-medium'>
          Причина для журнала
          <textarea
            required
            value={note}
            maxLength={1000}
            rows={2}
            placeholder='Видно только администраторам'
            className={inputStyle}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
        {action === 'hide' && (
          <VisibilityReason busy={apply.isPending || stale} />
        )}
        {sanction.fields}
        <label className='flex items-start gap-3 leading-6'>
          <input
            type='checkbox'
            className='mt-1 size-5 shrink-0 accent-violet-500'
            required
            name='confirm'
            checked={confirmed}
            onChange={(e) => setConfirmed(e.target.checked)}
          />
          {sanction.selected
            ? 'Подтверждаю скрытие и блокировку автора'
            : 'Подтверждаю действие со всеми записями в списке'}
        </label>
        {(problem || apply.error) && (
          <p role='alert' className='text-rose-300'>
            {problem ||
              (stale
                ? 'Список изменился или время подтверждения истекло. Закройте окно и откройте новый предпросмотр.'
                : saveError(apply.error))}
          </p>
        )}
        <div className='flex flex-wrap justify-end gap-3'>
          <button
            type='button'
            className={softButton}
            disabled={apply.isPending}
            onClick={close}
          >
            Отмена
          </button>
          <button
            type='submit'
            className={primaryButton}
            disabled={
              stale ||
              !confirmed ||
              !note.trim() ||
              apply.isPending ||
              sanction.blocked
            }
          >
            {sanction.selected
              ? 'Скрыть и заблокировать'
              : actionLabels[action]}
          </button>
        </div>
      </form>
    </AdminModal>
  );
}

export default function BatchDialog(props: Props) {
  const { viewerId } = useAdminQueries();
  const preview = useQuery({
    // A list refresh must never issue a replacement confirmation token.
    queryKey: ['moderation-preview', viewerId, props.request],
    meta: { viewerId },
    queryFn: async ({ signal }) =>
      (
        await adminBatchPreview({
          signal,
          body: props.request,
          throwOnError: true,
        })
      ).data,
    retry: false,
    gcTime: 0,
    staleTime: 'static',
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  if (preview.data) return <Confirm {...props} data={preview.data} />;
  return (
    <AdminModal title='Предпросмотр операции' busy={false} close={props.close}>
      <div className='grid gap-4 text-sm'>
        {preview.isError ? (
          <p role='alert' className='text-rose-300'>
            {saveError(preview.error)}
          </p>
        ) : (
          <p role='status'>Проверяем выбранные записи…</p>
        )}
        <button type='button' className={softButton} onClick={props.close}>
          Закрыть
        </button>
      </div>
    </AdminModal>
  );
}
