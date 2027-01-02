import { type FormEvent, useState } from 'react';
import {
  LuCheck,
  LuExternalLink,
  LuEyeOff,
  LuUserRound,
  LuX,
} from 'react-icons/lu';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';

import { ListResults, useListSearch } from './AdminCollection';
import { AdminModal, inputStyle } from './AdminModal';
import { errorCode, pageSize, saveError, useAdminQueries } from './model';
import {
  card,
  forecasts,
  kinds,
  type Notify,
  type PreviewAction,
  primaryButton,
  ruleNames,
  selectTarget,
  useModerationWrite,
} from './moderationModel';
import { accountDate, selectStyle, softButton } from './userModel';

import { getCommentElementId } from '@/entities/comment';

import {
  type AdminItem,
  type AdminRuleCode,
  type AdminSignal,
  adminSignalReview,
  adminSignalsList,
  type AdminVerdict,
} from '@/shared/api/generated';
import { AppRouter } from '@/shared/config/app-router';
import { Bone } from '@/shared/ui';

const statuses = {
  pending: 'Ожидают проверки',
  confirmed: 'Подтверждённые',
  falsePositive: 'Ложные срабатывания',
};
type Decision = { signal: AdminSignal; status: AdminVerdict['status'] };

function Verdict({
  decision,
  close,
  notify,
}: {
  decision: Decision;
  close: () => void;
  notify: Notify;
}) {
  const { signal, status } = decision;
  const confirm = status === 'confirmed';
  const [note, setNote] = useState('');
  const save = useModerationWrite(async (body: AdminVerdict) =>
    adminSignalReview({
      body,
      path: { signalId: signal.id },
      throwOnError: true,
    }),
  );
  const stale = errorCode(save.error) === 'admin_state_changed';
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!note.trim() || stale || save.isPending) return;
    save.mutate(
      { note: note.trim(), status },
      {
        onSuccess: () => {
          close();
          notify(
            confirm ? 'Сигнал подтверждён' : 'Отмечено ложное срабатывание',
          );
        },
      },
    );
  }
  return (
    <AdminModal
      title={confirm ? 'Подтвердить сигнал?' : 'Отметить ложное срабатывание?'}
      busy={save.isPending}
      close={close}
    >
      <form className='grid min-w-0 gap-4 text-sm' onSubmit={submit}>
        <p className='font-semibold wrap-anywhere text-violet-200'>
          {kinds[signal.item.kind]} №{signal.item.id} · @{signal.item.author}
        </p>
        <p className='leading-6 text-slate-300'>
          Решение попадёт в журнал и статистику. Доступ к материалу и права
          автора не изменятся.
        </p>
        <label className='font-medium'>
          Причина решения
          <textarea
            required
            rows={3}
            maxLength={1000}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className={inputStyle}
            placeholder='Видно только администраторам'
          />
        </label>
        {save.error && (
          <p role='alert' className='text-rose-300'>
            {saveError(save.error)}
          </p>
        )}
        <div className='flex flex-wrap justify-end gap-3'>
          <button
            type='button'
            className={softButton}
            disabled={save.isPending}
            onClick={close}
          >
            Отмена
          </button>
          <button
            className={primaryButton}
            type='submit'
            disabled={save.isPending || !note.trim() || stale}
          >
            {confirm ? 'Подтвердить' : 'Отметить как ложное'}
          </button>
        </div>
      </form>
    </AdminModal>
  );
}

function SignalMaterial({ item }: { item: AdminItem }) {
  const link =
    item.postId &&
    item.kind !== 'report' &&
    item.available &&
    !item.hidden &&
    !item.parentHidden
      ? AppRouter.posts.getRoute(String(item.postId)) +
        (item.kind === 'comment'
          ? '#' + getCommentElementId(String(item.id))
          : '')
      : null;
  return (
    <div className='grid min-w-0 gap-2'>
      <h3 className='text-lg font-semibold wrap-anywhere'>
        {link ? (
          <Link
            href={link}
            target='_blank'
            rel='noopener noreferrer'
            className='hover:text-violet-300'
          >
            {item.title}{' '}
            <LuExternalLink
              aria-hidden
              size={16}
              className='inline-block text-violet-300'
            />
            <span className='sr-only'> (открыть в новой вкладке)</span>
          </Link>
        ) : (
          item.title
        )}
      </h3>
      {item.kind === 'report' && (
        <p className='text-sm text-slate-400'>
          {item.available
            ? 'Проверяется активность отправителя жалобы.'
            : 'Жалоба уже закрыта или обновлена.'}
        </p>
      )}
      {item.excerpt && (
        <p className='bg-dark-0e/60 max-h-56 overflow-y-auto rounded-xl p-4 text-sm leading-6 wrap-anywhere whitespace-pre-wrap text-slate-300'>
          {item.excerpt}
        </p>
      )}
    </div>
  );
}

export default function SignalQueue({
  showAuthor,
  preview,
  notify,
  sourceId,
}: {
  sourceId?: number;
  showAuthor: (id: number) => void;
  preview: PreviewAction;
  notify: Notify;
}) {
  const [decision, setDecision] = useState<Decision | null>(null);
  const [status, setStatus] = useState<AdminSignal['status']>('pending');
  const [kind, setKind] = useState<AdminItem['kind'] | ''>('');
  const [rule, setRule] = useState<AdminRuleCode | ''>('');
  const { key, privateQuery } = useAdminQueries();
  const search = useListSearch();
  const query = {
    sourceId,
    status,
    kind: kind || undefined,
    rule: rule || undefined,
    page: search.page,
    limit: pageSize,
  };
  const list = useQuery({
    ...privateQuery,
    queryKey: [...key, 'moderation-signals', query],
    queryFn: async ({ signal }) =>
      (
        await adminSignalsList({
          query,
          signal,
          throwOnError: true,
          cache: 'no-store',
        })
      ).data,
  });
  return (
    <section aria-label='Очередь сигналов' className='grid min-w-0 gap-4'>
      {!sourceId && (
        <div className='grid min-w-0 gap-3 md:grid-cols-3'>
          <select
            aria-label='Статус сигнала'
            className={selectStyle + ' min-w-0'}
            value={status}
            onChange={(e) => {
              setStatus(e.target.value as typeof status);
              search.setPage(1);
            }}
          >
            {Object.entries(statuses).map(([v, name]) => (
              <option key={v} value={v}>
                {name}
              </option>
            ))}
          </select>
          <select
            aria-label='Тип записи'
            className={selectStyle + ' min-w-0'}
            value={kind}
            onChange={(e) => {
              setKind(e.target.value as typeof kind);
              search.setPage(1);
            }}
          >
            <option value=''>Все типы записей</option>
            {Object.entries(kinds).map(([v, name]) => (
              <option key={v} value={v}>
                {name}
              </option>
            ))}
          </select>
          <select
            aria-label='Правило'
            className={selectStyle + ' min-w-0'}
            value={rule}
            onChange={(e) => {
              setRule(e.target.value as typeof rule);
              search.setPage(1);
            }}
          >
            <option value=''>Все правила</option>
            {Object.entries(ruleNames).map(([v, name]) => (
              <option key={v} value={v}>
                {name}
              </option>
            ))}
          </select>
        </div>
      )}
      {!list.data && !list.error ? (
        <Bone className='h-52 rounded-2xl' />
      ) : list.data?.total === 0 && !list.error && search.page === 1 ? (
        <div className={card + ' justify-items-center py-10 text-center'}>
          <span className='grid size-12 place-items-center rounded-full bg-emerald-500/10 text-emerald-300'>
            <LuCheck aria-hidden size={24} />
          </span>
          <p role='status' className='font-semibold'>
            {status === 'pending' && !kind && !rule
              ? 'Нет сигналов на проверке'
              : 'По этим условиям сигналов нет'}
          </p>
          <p className='max-w-lg text-sm leading-6 text-slate-400'>
            Здесь появятся записи, совпавшие с правилами после включения
            наблюдения.
          </p>
        </div>
      ) : (
        <ListResults
          search={search}
          total={list.data?.total}
          error={list.error}
          retry={() => void list.refetch()}
        >
          {list.data?.items.map((signal) => {
            const item = signal.item;
            return (
              <article key={signal.id} className={card}>
                <div className='flex flex-wrap items-center justify-between gap-2 text-sm text-slate-400'>
                  <span className='font-medium text-violet-200'>
                    {kinds[item.kind]} №{item.id} · @{item.author}
                    {item.hidden
                      ? ' · Скрыто'
                      : item.parentHidden
                        ? ' · Пост скрыт'
                        : ''}
                  </span>
                  <span>
                    Сигнал №{signal.id} · {accountDate(signal.detectedAt)} ·
                    Правила v{signal.policyVersion}
                  </span>
                </div>
                <SignalMaterial item={item} />
                <ul className='grid min-w-0 gap-2 text-sm'>
                  {signal.matches.map((m) => (
                    <li
                      key={m.code}
                      className='flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 px-4 py-3'
                    >
                      <div className='grid min-w-0 gap-1 wrap-anywhere'>
                        <strong className='font-semibold'>
                          {ruleNames[m.code]}
                        </strong>
                        <span className='text-slate-400'>{m.detail}</span>
                      </div>
                      <span className='rounded-lg bg-violet-400/10 px-2.5 py-1 text-xs text-violet-200'>
                        Прогноз · {forecasts[m.action]}
                      </span>
                    </li>
                  ))}
                </ul>
                {signal.review && (
                  <div className='grid gap-1 text-sm leading-6 text-slate-300'>
                    <span>
                      @{signal.review.actor} · {accountDate(signal.review.at)}
                    </span>
                    <p className='wrap-anywhere whitespace-pre-line'>
                      {signal.review.note}
                    </p>
                  </div>
                )}
                <div className='flex flex-wrap gap-2'>
                  <button
                    type='button'
                    className={softButton}
                    onClick={() => showAuthor(item.authorId)}
                  >
                    <LuUserRound aria-hidden />
                    Аккаунт автора
                  </button>
                  {signal.status === 'pending' && (
                    <>
                      <button
                        type='button'
                        className={softButton}
                        onClick={() =>
                          setDecision({ signal, status: 'falsePositive' })
                        }
                      >
                        <LuX aria-hidden />
                        Ложное срабатывание
                      </button>
                      <button
                        type='button'
                        className={primaryButton}
                        onClick={() =>
                          setDecision({ signal, status: 'confirmed' })
                        }
                      >
                        <LuCheck aria-hidden />
                        Подтвердить сигнал
                      </button>
                    </>
                  )}
                  {item.kind !== 'report' &&
                    item.available &&
                    !item.hidden &&
                    signal.status !== 'falsePositive' && (
                      <button
                        type='button'
                        className={softButton + ' text-rose-200'}
                        onClick={() =>
                          preview({
                            action: 'hide',
                            targets: [selectTarget(item)],
                            signalId:
                              signal.status === 'pending'
                                ? signal.id
                                : undefined,
                          })
                        }
                      >
                        <LuEyeOff aria-hidden />
                        {signal.status === 'pending'
                          ? 'Подтвердить и скрыть…'
                          : 'Скрыть материал…'}
                      </button>
                    )}
                </div>
              </article>
            );
          })}
        </ListResults>
      )}
      {decision && (
        <Verdict
          decision={decision}
          close={() => setDecision(null)}
          notify={notify}
        />
      )}
    </section>
  );
}
