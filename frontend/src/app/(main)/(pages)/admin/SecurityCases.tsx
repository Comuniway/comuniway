'use client';

import { type FormEvent, useRef, useState } from 'react';
import {
  LuArrowLeft,
  LuArrowRight,
  LuHistory,
  LuShieldAlert,
} from 'react-icons/lu';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import AdminPager from './AdminPager';
import { panel } from './AdminStatistics';
import { saveError, useAdminQueries } from './model';

import { eventLabel, timeLabel } from '@/entities/account-protection';

import {
  adminCaseGet,
  adminCaseSave,
  adminCasesList,
  type SecurityCase,
  type SecurityCaseChange,
  type SecurityEvent,
} from '@/shared/api/generated';
import { cn } from '@/shared/lib/classNames';

type State = SecurityCaseChange['state'];
type Risk = SecurityCaseChange['severity'];
const states: Record<State, string> = {
  new: 'Новый',
  investigating: 'Расследуется',
  closed: 'Закрыт',
  falsePositive: 'Ложное срабатывание',
};
const risks: Record<Risk, string> = {
  low: 'Низкий',
  medium: 'Средний',
  high: 'Высокий',
  critical: 'Критический',
};
const input =
  'min-h-11 w-full min-w-0 rounded-xl border border-white/10 bg-[#111421] px-3 text-sm text-white focus:border-violet-400';
const link =
  'inline-flex min-h-11 items-center gap-2 text-sm font-medium text-violet-200 hover:text-white';
const options = (values: Record<string, string>) =>
  Object.entries(values).map(([v, label]) => (
    <option key={v} value={v}>
      {label}
    </option>
  ));

function RiskLabel({ value }: { value: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-semibold',
        value === 'critical'
          ? 'bg-rose-400/10 text-rose-300'
          : value === 'high'
            ? 'bg-amber-400/10 text-amber-200'
            : 'bg-violet-400/10 text-violet-200',
      )}
    >
      <LuShieldAlert aria-hidden size={15} />
      {risks[value as Risk]} риск
    </span>
  );
}

function Evidence({ item }: { item: SecurityEvent }) {
  return (
    <div className='grid min-w-0 gap-1 text-sm wrap-anywhere'>
      <p className='font-semibold'>
        {eventLabel(item.kind)} {item.subject && '· @' + item.subject}
      </p>
      <p className='text-slate-400'>
        №{item.id} · <time dateTime={item.at}>{timeLabel(item.at)}</time>
        {item.actor && ' · инициатор @' + item.actor}
      </p>
      {(item.device || item.network) && (
        <p className='text-slate-300'>
          {[item.device, item.network].filter(Boolean).join(' · ')}
        </p>
      )}
      {item.operation && (
        <code className='text-xs text-slate-400'>{item.operation}</code>
      )}
    </div>
  );
}

type EditorProps = {
  source: SecurityEvent;
  item?: SecurityCase;
  owners: string[];
  saved: (id: number) => void;
  reload: () => void;
};
function CaseEditor({ source, item, owners, saved, reload }: EditorProps) {
  // Pin the reviewed version to the draft, even if a background refresh
  // discovers a concurrent change. The server verifies it on every write.
  const [revision] = useState(item?.revision ?? 0);
  const [state, setState] = useState<State>((item?.state as State) ?? 'new');
  const [severity, setSeverity] = useState<Risk>(
    (item?.severity as Risk) ??
      (source.level === 'high'
        ? 'high'
        : source.level === 'warning'
          ? 'medium'
          : 'low'),
  );
  const [assignee, setAssignee] = useState(item?.assignee ?? '');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const stale = (item?.revision ?? 0) !== revision;
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (stale || submitting.current || !note.trim()) return;
    submitting.current = true;
    setBusy(true);
    setError('');
    try {
      const { data } = await adminCaseSave({
        body: {
          id: item?.id ?? 0,
          eventId: source.id,
          revision,
          assignee,
          note: note.trim(),
          severity,
          state,
        },
        throwOnError: true,
      });
      saved(data.id);
    } catch (e) {
      if (
        e &&
        typeof e === 'object' &&
        'message' in e &&
        e.message === 'admin_state_changed'
      ) {
        setError(
          item
            ? 'Решение уже изменено. Обновите карточку перед повторным сохранением.'
            : 'Для этого события уже открыт инцидент. Вернитесь к списку.',
        );
      } else setError(saveError(e));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  return (
    <form
      onSubmit={submit}
      className={cn(panel, 'grid min-w-0 gap-4')}
      aria-label={item ? 'Решение по инциденту' : 'Новый инцидент'}
    >
      <h2 className='text-lg font-semibold'>
        {item ? 'Решение по инциденту' : 'Новый инцидент'}
      </h2>
      <Evidence item={source} />
      <fieldset disabled={busy || stale} className='grid min-w-0 gap-4 text-sm'>
        <div className='grid min-w-0 gap-3 md:grid-cols-2'>
          <label className='grid min-w-0 gap-1.5'>
            Уровень риска
            <select
              className={input}
              value={severity}
              onChange={(e) => setSeverity(e.target.value as Risk)}
            >
              {options(risks)}
            </select>
          </label>
          <label className='grid min-w-0 gap-1.5'>
            Статус инцидента
            <select
              className={input}
              disabled={!item}
              value={state}
              onChange={(e) => setState(e.target.value as State)}
            >
              {options(states)}
            </select>
          </label>
        </div>
        <label className='grid min-w-0 gap-1.5'>
          Ответственный
          <select
            className={input}
            required={state !== 'new'}
            value={assignee}
            onChange={(e) => setAssignee(e.target.value)}
          >
            <option value=''>Не назначен</option>
            {assignee && !owners.includes(assignee) && (
              <option disabled value={assignee}>
                @{assignee} · недоступен
              </option>
            )}
            {owners.map((owner) => (
              <option key={owner} value={owner}>
                @{owner}
              </option>
            ))}
          </select>
        </label>
        <label className='grid gap-1.5'>
          Комментарий к инциденту
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={4}
            maxLength={1000}
            required
            placeholder='Что произошло и что удалось проверить'
            className={cn(input, 'py-3')}
          />
        </label>
        <p className='text-slate-400'>
          Комментарий останется в истории. Не указывайте пароли и коды. Решение
          не меняет права участников и не запускает санкции.
        </p>
        <button
          disabled={!note.trim() || (!!assignee && !owners.includes(assignee))}
          type='submit'
          className='min-h-11 w-fit rounded-xl bg-violet-600 px-5 font-semibold text-white hover:bg-violet-500 disabled:opacity-50'
        >
          {busy
            ? 'Сохраняем…'
            : item
              ? 'Сохранить решение'
              : 'Создать инцидент'}
        </button>
      </fieldset>
      {(error || stale) && (
        <div role='alert' className='text-sm text-amber-200'>
          {stale
            ? 'Карточку изменили. Скопируйте свой комментарий перед обновлением.'
            : error}
          {item && (
            <button type='button' className={cn(link, 'ml-2')} onClick={reload}>
              Обновить карточку
            </button>
          )}
        </div>
      )}
    </form>
  );
}

function CaseView({
  id,
  owners,
  saved,
}: {
  id: number;
  owners: string[];
  saved: (id: number) => void;
}) {
  const [page, setPage] = useState(1);
  const [version, setVersion] = useState(0);
  const { key, privateQuery } = useAdminQueries();
  const detail = useQuery({
    ...privateQuery,
    queryKey: [...key, 'security-case', id, page],
    queryFn: async ({ signal }) =>
      (
        await adminCaseGet({
          path: { id },
          query: { page },
          signal,
          throwOnError: true,
          cache: 'no-store',
        })
      ).data,
  });
  if (detail.isError || detail.isPaused)
    return (
      <p role='alert' className={panel}>
        Не удалось загрузить инцидент.{' '}
        <button className={link} onClick={() => detail.refetch()}>
          Повторить
        </button>
      </p>
    );
  const data = detail.data;
  if (!data) return <p role='status'>Загружаем карточку…</p>;
  const source = data.events.find((x) => x.id === data.item.eventId);
  if (!source)
    return (
      <p role='alert' className={panel}>
        Исходное событие недоступно. Проверьте целостность журнала.
      </p>
    );
  return (
    <div className='grid min-w-0 items-start gap-4 min-[90rem]:grid-cols-2'>
      <div className='grid min-w-0 gap-4'>
        <CaseEditor
          key={version}
          item={data.item}
          source={source}
          owners={owners}
          saved={saved}
          reload={async () => {
            if ((await detail.refetch()).isSuccess) setVersion((v) => v + 1);
          }}
        />
        <section className={panel} aria-label='История решений'>
          <h3 className='text-lg font-semibold'>
            История решений · {data.totalNotes}
          </h3>
          <ol className='divide-y divide-white/10'>
            {data.history.map((h) => (
              <li
                key={h.revision}
                className='grid gap-2 py-4 text-sm wrap-anywhere'
              >
                <p className='flex flex-wrap items-center gap-2'>
                  <strong>{states[h.state as State]}</strong>
                  <RiskLabel value={h.severity} />
                </p>
                <p className='text-slate-400'>
                  @{h.actor} · {timeLabel(h.at)} ·{' '}
                  {h.assignee
                    ? 'назначен @' + h.assignee
                    : 'без ответственного'}
                </p>
                <p className='whitespace-pre-wrap'>{h.note}</p>
              </li>
            ))}
          </ol>
          <AdminPager
            page={page}
            pages={Math.ceil(data.totalNotes / 25)}
            navigate={setPage}
          />
        </section>
      </div>
      <section className={panel} aria-label='Хронология инцидента'>
        <h3 className='flex items-center gap-2 text-lg font-semibold'>
          <LuHistory aria-hidden className='text-violet-300' />
          Хронология · {data.events.length}
        </h3>
        <p className='mt-2 text-sm leading-6 text-slate-400'>
          До 50 ближайших событий этого аккаунта за 15 минут до и после
          исходного события, известных при открытии дела.
        </p>
        <ol className='mt-4 grid gap-2'>
          {data.events.map((x) => (
            <li
              className={cn(
                'rounded-xl border-l-2 p-3',
                x.id === source.id
                  ? 'border-violet-400 bg-violet-400/10'
                  : 'border-white/10 bg-[#111421]',
              )}
              key={x.id}
            >
              {x.id === source.id && (
                <p className='mb-2 text-xs font-semibold text-violet-200'>
                  Исходное событие
                </p>
              )}
              <Evidence item={x} />
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}

export default function SecurityCases({
  source,
  clear,
}: {
  source?: SecurityEvent;
  clear: () => void;
}) {
  const { key, privateQuery } = useAdminQueries();
  const client = useQueryClient();
  const [page, setPage] = useState(1);
  const [state, setState] = useState<State | 'all'>('all');
  const [severity, setSeverity] = useState<Risk | 'all'>('all');
  const [id, setId] = useState(0);
  const [savedVersion, setSavedVersion] = useState(0);
  const list = useQuery({
    ...privateQuery,
    queryKey: [...key, 'security-cases', page, state, severity],
    queryFn: async ({ signal }) =>
      (
        await adminCasesList({
          query: { page, state, severity },
          throwOnError: true,
          signal,
          cache: 'no-store',
        })
      ).data,
  });
  const data = list.data;
  const heading = useRef<HTMLHeadingElement>(null);
  function open(n: number) {
    clear();
    setId(n);
    heading.current?.focus();
  }
  function saved(n: number) {
    void client.invalidateQueries({ queryKey: [...key, 'security-cases'] });
    void client.invalidateQueries({ queryKey: [...key, 'security-case', n] });
    void client.invalidateQueries({ queryKey: [...key, 'security'] });
    setSavedVersion((v) => v + 1);
    open(n);
  }
  return (
    <section className='grid min-w-0 gap-4' aria-label='Инциденты безопасности'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <h2 ref={heading} tabIndex={-1} className='text-xl font-semibold'>
          {id ? 'Инцидент №' + id : 'Инциденты безопасности'}
        </h2>
        {(id > 0 || source) && (
          <button type='button' className={link} onClick={() => open(0)}>
            <LuArrowLeft aria-hidden /> К списку
          </button>
        )}
      </div>
      {list.isError || list.isPaused ? (
        <p role='alert' className={panel}>
          Не удалось загрузить список.{' '}
          <button className={link} onClick={() => list.refetch()}>
            Повторить
          </button>
        </p>
      ) : !data ? (
        <p role='status'>Загружаем инциденты…</p>
      ) : source ? (
        <CaseEditor
          source={source}
          owners={data.owners}
          saved={saved}
          reload={() => list.refetch()}
        />
      ) : id ? (
        <CaseView
          key={[id, savedVersion].join('-')}
          id={id}
          owners={data.owners}
          saved={saved}
        />
      ) : (
        <div className={cn(panel, 'grid gap-4')}>
          <div className='grid gap-3 sm:grid-cols-2'>
            <select
              aria-label='Фильтр по статусу'
              className={input}
              value={state}
              onChange={(e) => {
                setState(e.target.value as State | 'all');
                setPage(1);
              }}
            >
              <option value='all'>Все статусы</option>
              {options(states)}
            </select>
            <select
              aria-label='Фильтр по риску'
              className={input}
              value={severity}
              onChange={(e) => {
                setSeverity(e.target.value as Risk | 'all');
                setPage(1);
              }}
            >
              <option value='all'>Все уровни риска</option>
              {options(risks)}
            </select>
          </div>
          {data.cases.length ? (
            <ul className='divide-y divide-white/10'>
              {data.cases.map((c) => (
                <li key={c.id}>
                  <button
                    type='button'
                    onClick={() => open(c.id)}
                    className='flex w-full min-w-0 items-center gap-4 rounded-lg py-4 text-left hover:bg-white/5'
                  >
                    <span className='grid min-w-0 flex-1 gap-2'>
                      <span className='flex flex-wrap items-center gap-2'>
                        <RiskLabel value={c.severity} />
                        <span className='text-sm text-violet-200'>
                          {states[c.state as State]}
                        </span>
                      </span>
                      <strong className='wrap-anywhere'>
                        №{c.id} · {eventLabel(c.kind)}{' '}
                        {c.subject && '· @' + c.subject}
                      </strong>
                      <span className='text-sm wrap-anywhere text-slate-400'>
                        {timeLabel(c.updatedAt)} ·{' '}
                        {c.assignee
                          ? 'ответственный @' + c.assignee
                          : 'без ответственного'}
                      </span>
                    </span>
                    <LuArrowRight
                      aria-hidden
                      size={19}
                      className='shrink-0 text-violet-200'
                    />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className='py-6 text-sm leading-6 text-slate-300'>
              {state === 'all' && severity === 'all'
                ? 'Здесь пока нет инцидентов. Чтобы начать расследование, выберите событие в журнале на вкладке «Обзор».'
                : 'Инцидентов с такими параметрами нет.'}
            </p>
          )}
          <AdminPager
            page={page}
            pages={Math.ceil(data.total / 25)}
            navigate={setPage}
          />
        </div>
      )}
    </section>
  );
}
