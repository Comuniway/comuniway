import { useState } from 'react';
import { LuArrowLeft } from 'react-icons/lu';
import { useQuery } from '@tanstack/react-query';

import { inputStyle } from './AdminModal';
import { readAdminData, TemporaryAdminError, useAdminQueries } from './model';
import { card, type Notify, useModerationWrite } from './moderationModel';
import SiteDocuments from './SiteDocuments';
import SupportComposer from './SupportComposer';
import { accountDate, selectStyle, softButton } from './userModel';

import { SupportAttachments } from '@/features/support-images';

import {
  supportCategories,
  supportError,
  supportPriorities,
  supportStatuses,
} from '@/entities/support';

import {
  adminSupportAction,
  adminSupportGet,
  type SupportAction,
  type SupportThread,
  type SupportTicket,
} from '@/shared/api/generated';
import { cn } from '@/shared/lib/classNames';
import { Bone } from '@/shared/ui';

const eventNames: Record<string, string> = {
  create: 'Обращение создано',
  reply: 'Ответ',
  note: 'Внутренняя заметка',
  assign: 'Назначение',
  priority: 'Новый приоритет',
  escalate: 'Передано администратору',
  status: 'Новый статус',
  rate: 'Оценка',
  reopen: 'Открыто повторно',
};

export function TicketBadges({ ticket }: { ticket: SupportTicket }) {
  return (
    <span className='flex flex-wrap items-center gap-2 text-xs'>
      <span className='rounded-md bg-violet-500/15 px-2.5 py-1 text-violet-200'>
        {supportStatuses[ticket.status]}
      </span>
      <span
        className={cn(
          'rounded-md bg-white/5 px-2.5 py-1 text-slate-300',
          ticket.priority === 'urgent' && 'bg-rose-400/15 text-rose-200',
          ticket.priority === 'high' && 'bg-amber-400/10 text-amber-200',
        )}
      >
        {supportPriorities[ticket.priority]}
      </span>
      {ticket.escalated && (
        <span className='text-amber-200'>Передано администратору</span>
      )}
      {['new', 'working'].includes(ticket.status) && (
        <span className={ticket.overdue ? 'text-rose-200' : 'text-slate-400'}>
          {ticket.overdue ? 'Просрочено · ' : 'Срок до '}
          {accountDate(ticket.dueAt)}
        </span>
      )}
      {ticket.rating && (
        <span className='text-amber-200'>Оценка {ticket.rating} из 5</span>
      )}
    </span>
  );
}

interface Props {
  ticketId: number;
  back: () => void;
  owner: boolean;
  notify: Notify;
}

function Controls({
  thread,
  owner,
  send,
  busy,
}: {
  thread: SupportThread;
  owner: boolean;
  send: (action: SupportAction) => void;
  busy: boolean;
}) {
  const { ticket, reviewers } = thread;
  const { revision, status } = ticket;
  const resolved = status === 'resolved';
  const [next, setNext] = useState(status);
  const [priority, setPriority] = useState(ticket.priority);
  const [assigneeId, setAssignee] = useState(ticket.assigneeId ?? 0);
  const [reason, setReason] = useState('');
  return (
    <fieldset disabled={busy} className={card + ' text-sm'}>
      <legend className='sr-only'>Управление обращением</legend>
      {!resolved && (
        <>
          <div className='grid min-w-0 gap-2'>
            <label className='grid gap-2'>
              Ответственный
              <select
                className={selectStyle + ' min-w-0'}
                value={assigneeId}
                onChange={(event) => setAssignee(Number(event.target.value))}
              >
                <option value={0}>Не назначен</option>
                {!!ticket.assigneeId &&
                  !reviewers.some((item) => item.id === ticket.assigneeId) && (
                    <option disabled value={ticket.assigneeId}>
                      @{ticket.assignee} · недоступен
                    </option>
                  )}
                {reviewers.map((item) => (
                  <option key={item.id} value={item.id}>
                    @{item.name}
                  </option>
                ))}
              </select>
            </label>
            <button
              type='button'
              className={softButton}
              disabled={assigneeId === (ticket.assigneeId ?? 0)}
              onClick={() => send({ action: 'assign', assigneeId, revision })}
            >
              {assigneeId ? 'Назначить' : 'Снять назначение'}
            </button>
          </div>
          <div className='grid gap-2'>
            <label className='grid gap-2'>
              Приоритет
              <select
                className={selectStyle}
                value={priority}
                onChange={(event) =>
                  setPriority(event.target.value as typeof priority)
                }
              >
                {Object.entries(supportPriorities).map(([code, label]) => (
                  <option key={code} value={code}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <button
              type='button'
              className={softButton}
              disabled={priority === ticket.priority}
              onClick={() => send({ action: 'priority', priority, revision })}
            >
              Изменить приоритет
            </button>
          </div>
        </>
      )}
      <div className='grid gap-2'>
        <label className='grid gap-2'>
          Статус
          <select
            className={selectStyle}
            value={next}
            onChange={(event) => setNext(event.target.value as typeof next)}
          >
            {Object.entries(supportStatuses)
              .filter(
                ([code]) =>
                  code === status ||
                  (code !== 'new' &&
                    (!resolved ||
                      code === 'closed' ||
                      (code === 'working' && !ticket.rating))),
              )
              .map(([code, label]) => (
                <option key={code} value={code}>
                  {label}
                </option>
              ))}
          </select>
        </label>
        {next === 'closed' && (
          <p className='text-amber-200'>
            После закрытия только автор сможет возобновить обращение.
          </p>
        )}
        <button
          type='button'
          className={softButton}
          disabled={next === status}
          onClick={() => send({ action: 'status', status: next, revision })}
        >
          {next === 'closed' ? 'Закрыть обращение' : 'Изменить статус'}
        </button>
      </div>
      {!owner && !resolved && !ticket.escalated && (
        <details>
          <summary className='cursor-pointer py-2 text-violet-200'>
            Передать главному администратору
          </summary>
          <div className='grid gap-3'>
            <p className='text-slate-300'>
              Назначение будет снято. Обращение останется доступно только
              главным администраторам и автору.
            </p>
            <label>
              Причина передачи
              <textarea
                maxLength={4000}
                className={inputStyle}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </label>
            <button
              type='button'
              className={softButton}
              disabled={!reason.trim()}
              onClick={() =>
                send({ action: 'escalate', revision, body: reason.trim() })
              }
            >
              Передать обращение
            </button>
          </div>
        </details>
      )}
    </fieldset>
  );
}

export default function SupportThreadView({
  ticketId,
  back,
  owner,
  notify,
}: Props) {
  const { key, privateQuery } = useAdminQueries();
  const [uploading, setUploading] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const thread = useQuery({
    ...privateQuery,
    queryKey: [...key, 'support-thread', ticketId],
    queryFn: async ({ signal }) =>
      readAdminData(
        await adminSupportGet({
          path: { ticketId },
          cache: 'no-store',
          signal,
        }),
      ),
  });
  const save = useModerationWrite((body: SupportAction) =>
    adminSupportAction({ path: { ticketId }, body, throwOnError: true }),
  );
  const busy = save.isPending || uploading;
  function send(body: SupportAction, saved?: () => void) {
    if (busy) return;
    save.mutate(body, {
      onSuccess: () => {
        saved?.();
        if (body.action === 'escalate') back();
        notify(
          body.action === 'reply'
            ? 'Ответ отправлен'
            : body.action === 'note'
              ? 'Заметка сохранена'
              : body.action === 'escalate'
                ? 'Обращение передано главному администратору'
                : 'Обращение обновлено',
        );
      },
    });
  }
  const ticket = thread.data?.ticket;
  const canDraft =
    owner &&
    ticket &&
    (!thread.error ||
      (drafting && thread.error instanceof TemporaryAdminError)) &&
    !ticket.escalated &&
    ticket.category !== 'staff' &&
    !ticket.target &&
    ['resolved', 'closed'].includes(ticket.status);
  if (canDraft && drafting)
    return (
      <>
        {thread.isRefetchError && (
          <p role='alert' className='mb-4 text-amber-200'>
            Не удалось обновить обращение.{' '}
            <button
              type='button'
              onClick={() => void thread.refetch()}
              className='underline'
            >
              Повторить
            </button>
          </p>
        )}
        <SiteDocuments
          help
          notify={notify}
          sourceTicketId={ticket.id}
          closeSource={() => setDrafting(false)}
        />
      </>
    );
  return (
    <section className='grid min-w-0 gap-4' aria-label='Карточка обращения'>
      <button
        className={softButton + ' justify-self-start'}
        type='button'
        disabled={busy}
        onClick={back}
      >
        <LuArrowLeft aria-hidden />К списку обращений
      </button>
      {thread.error ? (
        <p role='alert'>
          Обращение недоступно.{' '}
          <button
            className={softButton}
            type='button'
            onClick={() => void thread.refetch()}
          >
            Повторить
          </button>
        </p>
      ) : !thread.data || !ticket ? (
        <Bone className='h-60 rounded-2xl' />
      ) : (
        <>
          <header className={card + ' wrap-anywhere'}>
            <p className='text-sm text-slate-400'>
              №{ticket.id} · {supportCategories[ticket.category]} · @
              {ticket.requester} · {accountDate(ticket.createdAt)}
            </p>
            <h2 className='text-xl font-semibold'>{ticket.subject}</h2>
            {ticket.target && <p>Жалоба на сотрудника · {ticket.target}</p>}
            <TicketBadges ticket={ticket} />
            {canDraft && (
              <button
                type='button'
                className={softButton + ' justify-self-start'}
                disabled={busy}
                onClick={() => setDrafting(true)}
              >
                Создать черновик статьи
              </button>
            )}
          </header>
          {save.error && (
            <p
              role='alert'
              className='sticky top-3 z-10 rounded-xl bg-rose-950 p-4 text-rose-100'
            >
              {supportError(save.error)}
            </p>
          )}
          <div className='grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]'>
            <div className={card}>
              <ol className='grid min-w-0 gap-3'>
                {thread.data.messages.map((message) => (
                  <li
                    key={message.id}
                    className={cn(
                      'grid min-w-0 gap-3 rounded-xl bg-white/[0.04] p-4 wrap-anywhere',
                      message.staff && 'bg-violet-400/10',
                      message.private &&
                        'border border-amber-400/25 bg-amber-400/5',
                    )}
                  >
                    <div className='flex flex-wrap items-center gap-2 text-xs text-slate-300'>
                      <span className='font-semibold text-white'>
                        @{message.author}
                      </span>
                      {message.private ? (
                        <span className='text-amber-200'>
                          Внутренняя заметка
                        </span>
                      ) : message.staff ? (
                        'Поддержка'
                      ) : (
                        'Участник'
                      )}
                      <time
                        dateTime={message.createdAt}
                        className='ml-auto text-slate-400'
                      >
                        {accountDate(message.createdAt)}
                      </time>
                    </div>
                    <p className='whitespace-pre-wrap'>{message.body}</p>
                    {!!message.imageIds.length && (
                      <SupportAttachments ids={message.imageIds} />
                    )}
                  </li>
                ))}
              </ol>
              {ticket.status === 'closed' ? (
                <p className='text-sm text-slate-400'>Обращение закрыто.</p>
              ) : (
                <SupportComposer
                  ticket={ticket}
                  busy={save.isPending}
                  uploading={uploading}
                  setUploading={setUploading}
                  send={send}
                />
              )}
            </div>
            <aside className='grid min-w-0 gap-4'>
              {ticket.status !== 'closed' && (
                <Controls
                  key={ticket.revision}
                  thread={thread.data}
                  busy={busy}
                  send={send}
                  owner={owner}
                />
              )}
              <div className={card + ' text-sm wrap-anywhere'}>
                <p>
                  {ticket.assignee
                    ? 'Ответственный @' + ticket.assignee
                    : 'Без ответственного'}
                </p>
                <details>
                  <summary className='cursor-pointer py-1 font-semibold'>
                    История обращения
                  </summary>
                  <ol className='max-h-96 divide-y divide-white/10 overflow-auto'>
                    {thread.data.events.map((item) => (
                      <li key={item.id} className='grid gap-1 py-3'>
                        <p>
                          {eventNames[item.action] ?? item.action} · @
                          {item.actor}
                        </p>
                        <time
                          className='text-xs text-slate-400'
                          dateTime={item.createdAt}
                        >
                          {accountDate(item.createdAt)}
                        </time>
                        {item.detail && (
                          <p className='text-slate-300'>{item.detail}</p>
                        )}
                      </li>
                    ))}
                  </ol>
                </details>
              </div>
            </aside>
          </div>
        </>
      )}
    </section>
  );
}
