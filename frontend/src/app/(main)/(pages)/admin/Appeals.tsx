import { type FormEvent, useState } from 'react';
import {
  LuChartColumn,
  LuFiles,
  LuInbox,
  LuLockKeyhole,
  LuUserRound,
} from 'react-icons/lu';
import { useQuery } from '@tanstack/react-query';

import { ListResults, SearchBox, useListSearch } from './AdminCollection';
import { AdminModal, inputStyle } from './AdminModal';
import MediaPreview from './MediaPreview';
import { errorCode, pageSize, saveError, useAdminQueries } from './model';
import {
  card,
  type Notify,
  primaryButton,
  useModerationWrite,
} from './moderationModel';
import ModerationStats from './ModerationStats';
import SanctionDuration, { parseDuration } from './SanctionDuration';
import Templates, { MessageField } from './Templates';
import { accountDate, selectStyle, softButton } from './userModel';

import {
  appealStatuses,
  decisionNames,
  DecisionSummary,
  StatusBadge,
} from '@/entities/appeal';

import {
  type AdminAppeal,
  adminAppealReview,
  adminAppealsList,
  type AdminAppealsListData,
  type AppealReview,
  type ModerationDecision,
} from '@/shared/api/generated';
import { cn } from '@/shared/lib/classNames';

type Filters = NonNullable<AdminAppealsListData['query']>;
type Props = {
  notify: Notify;
  showAuthor: (id: number) => void;
  sourceId?: number;
};
type Edit = { item: AdminAppeal; mode: 'note' | 'resolve' };
const sections = [
  ['queue', 'Обращения', LuInbox],
  ['templates', 'Шаблоны решений', LuFiles],
  ['stats', 'Статистика', LuChartColumn],
] as const;
const outcomes = {
  reverse: 'Решение отменено',
  shorten: 'Срок сокращён',
  uphold: 'Решение оставлено в силе',
} as const;

function reversal(d: ModerationDecision) {
  if (d.state !== 'active') return 'Признать решение ошибочным';
  return {
    warn: 'Отменить предупреждение',
    ban: 'Снять блокировку',
    mute: 'Снять мут',
    post: 'Восстановить пост',
    comment: 'Восстановить комментарий',
    media: 'Отменить скрытие изображения',
  }[d.kind];
}

function updateAppeal({
  item,
  body,
}: {
  item: AdminAppeal;
  body: Omit<AppealReview, 'revision'>;
}) {
  return adminAppealReview({
    path: { appealId: item.appeal.id },
    body: { ...body, revision: item.revision },
    throwOnError: true,
  });
}

function ReviewDialog({
  edit,
  close,
  notify,
}: {
  edit: Edit;
  close: () => void;
  notify: Notify;
}) {
  const { item, mode } = edit;
  const { decision: d, appeal } = item;
  const internal = mode === 'note';
  const [resolution, setResolution] = useState<
    NonNullable<typeof appeal.resolution> | ''
  >('');
  const [duration, setDuration] = useState('60');
  const [invalid, setInvalid] = useState('');
  const save = useModerationWrite(updateAppeal, !internal);
  const stale = errorCode(save.error) === 'admin_state_changed';
  const busy = save.isPending;
  const canShorten =
    (d.kind === 'mute' || d.kind === 'ban') && d.state === 'active';
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || stale) return;
    const fields = new FormData(e.currentTarget);
    const text = String(fields.get('text') ?? '').trim();
    if (!internal && !resolution) {
      setInvalid('Выберите решение.');
      return;
    }
    if (!text) {
      setInvalid(
        internal ? 'Введите заметку.' : 'Объясните решение участнику.',
      );
      return;
    }
    const body: Omit<AppealReview, 'revision'> = internal
      ? { action: 'note', note: text }
      : { action: resolution || 'uphold', reply: text };
    if (body.action === 'shorten') {
      const term = parseDuration(fields, duration, false);
      if (typeof term === 'string') {
        setInvalid(term);
        return;
      }
      if ('durationMinutes' in term)
        body.durationMinutes = term.durationMinutes;
    }
    save.mutate(
      { item, body },
      {
        onSuccess: () => {
          close();
          notify(
            internal
              ? 'Заметка сохранена'
              : 'Решение сохранено. Ответ отправлен участнику.',
          );
        },
      },
    );
  }
  return (
    <AdminModal
      title={internal ? 'Внутренняя заметка' : 'Решение по апелляции'}
      close={close}
      busy={busy}
    >
      <form
        className='grid min-w-0 gap-4 text-sm'
        onSubmit={submit}
        onChange={() => setInvalid('')}
      >
        <div className='grid min-w-0 gap-2 rounded-xl bg-white/[0.04] p-3 wrap-anywhere'>
          <p className='font-medium text-violet-200'>
            Апелляция №{appeal.id} · @{item.author}
          </p>
          <p className='max-h-32 overflow-auto leading-6 whitespace-pre-line'>
            {appeal.message}
          </p>
        </div>
        {internal ? (
          <div>
            <label className='font-medium' htmlFor='internal-note'>
              Заметка для суперадминов
            </label>
            <textarea
              id='internal-note'
              name='text'
              maxLength={1000}
              defaultValue={item.internalNote}
              className={inputStyle}
              rows={5}
              required
              disabled={busy || stale}
            />
            <p className='mt-1 text-xs leading-5 text-slate-400'>
              Заметка останется в журнале.{' '}
              {appeal.status === 'new' && 'Апелляция перейдёт на рассмотрение.'}
            </p>
          </div>
        ) : (
          <>
            <DecisionSummary decision={d} />
            <label className='grid min-w-0 gap-2 font-medium'>
              Результат рассмотрения
              <select
                className={selectStyle + ' w-full min-w-0'}
                disabled={busy || stale}
                value={resolution}
                required
                onChange={(e) =>
                  setResolution(e.target.value as typeof resolution)
                }
              >
                <option value='' disabled>
                  Выберите решение
                </option>
                <option value='reverse'>{reversal(d)}</option>
                {canShorten && <option value='shorten'>Сократить срок</option>}
                <option value='uphold'>Оставить решение в силе</option>
              </select>
            </label>
            {resolution === 'shorten' && (
              <div className='grid gap-2'>
                <SanctionDuration
                  action='mute'
                  busy={busy || stale}
                  duration={duration}
                  setDuration={setDuration}
                />
                <p className='text-xs leading-5 text-slate-400'>
                  Новый срок отсчитывается с момента сохранения и должен быть
                  меньше оставшегося.
                </p>
              </div>
            )}
            {resolution === 'reverse' && (
              <p className='text-sm leading-6 text-emerald-200'>
                {d.state !== 'active'
                  ? 'Ограничение или скрытие уже не действует. Остальные решения сохранятся.'
                  : d.kind === 'media'
                    ? 'Скрытие отменится только в этом месте. Если участник сменил изображение, новое останется в профиле.'
                    : d.kind === 'comment' || d.kind === 'post'
                      ? 'Восстановится только этот материал. Остальные скрытия и наказания сохранятся.'
                      : 'Отменится только это наказание. Другие ограничения и скрытые публикации сохранятся.'}
              </p>
            )}
            <div className='grid min-w-0'>
              <label htmlFor='appeal-reply' className='font-medium'>
                Ответ участнику
              </label>
              <MessageField
                name='text'
                id='appeal-reply'
                required
                rows={4}
                disabled={busy || stale}
                aria-describedby='appeal-reply-hint'
              />
              <p
                id='appeal-reply-hint'
                className='mt-1 text-xs leading-5 text-slate-400'
              >
                Укажите причину решения. Не раскрывайте личные данные и
                внутренние заметки.
              </p>
            </div>
          </>
        )}
        {(invalid || save.error) && (
          <p role='alert' className='text-rose-300'>
            {invalid || saveError(save.error)}
          </p>
        )}
        <div className='flex flex-wrap justify-end gap-2'>
          <button
            data-cancel
            type='button'
            disabled={busy}
            className={softButton}
            onClick={close}
          >
            {stale ? 'Закрыть' : 'Отмена'}
          </button>
          {!stale && (
            <button type='submit' disabled={busy} className={primaryButton}>
              {busy
                ? 'Сохранение…'
                : internal
                  ? 'Сохранить заметку'
                  : 'Сохранить и отправить'}
            </button>
          )}
        </div>
      </form>
    </AdminModal>
  );
}

function AppealCard({
  item,
  showAuthor,
  notify,
  edit,
  own,
}: Props & { item: AdminAppeal; edit: (edit: Edit) => void; own: boolean }) {
  const { appeal: a, decision: d } = item;
  const start = useModerationWrite(updateAppeal);
  return (
    <li className={card + ' text-sm leading-6 wrap-anywhere'}>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <div className='flex flex-wrap items-center gap-3'>
          <h3 className='text-lg font-semibold'>Апелляция №{a.id}</h3>
          <StatusBadge status={a.status} />
          <time dateTime={a.createdAt} className='text-slate-400'>
            {accountDate(a.createdAt)}
          </time>
        </div>
        <button
          type='button'
          className={softButton}
          onClick={() => showAuthor(item.authorId)}
        >
          <LuUserRound aria-hidden /> @{item.author} · История участника
        </button>
      </div>
      <div className='grid min-w-0 grid-cols-1 items-start gap-4 lg:grid-cols-2'>
        <div className='grid min-w-0 gap-2 border-l-2 border-violet-400/50 pl-4'>
          <strong className='text-violet-200'>Доводы участника</strong>
          <p className='whitespace-pre-line'>{a.message}</p>
        </div>
        <div className='grid min-w-0 gap-2 rounded-xl bg-black/15 p-4'>
          <DecisionSummary decision={d} />
          {item.mediaId && <MediaPreview id={item.mediaId} />}
          <p className='text-xs text-slate-400'>
            Решение принял @{item.decidedBy}
          </p>
          {item.privateReason && (
            <p className='whitespace-pre-line text-amber-100/85'>
              Внутренняя причина · {item.privateReason}
            </p>
          )}
        </div>
      </div>
      {item.internalNote && (
        <div className='grid gap-1 rounded-xl bg-amber-300/5 p-3'>
          <span className='flex items-center gap-2 font-medium text-amber-200'>
            <LuLockKeyhole aria-hidden /> Только для суперадминов
          </span>
          <p className='whitespace-pre-line'>{item.internalNote}</p>
        </div>
      )}
      {item.reviewer && (
        <p className='text-xs text-slate-400'>
          {a.resolvedAt ? 'Решение принял' : 'Рассматривает'} @{item.reviewer}
          {a.resolvedAt && ' · Завершено ' + accountDate(a.resolvedAt)}
        </p>
      )}
      {a.resolution ? (
        <div className='grid gap-1 border-t border-white/10 pt-3'>
          <strong className='text-violet-200'>
            {outcomes[a.resolution]}
            {a.shortenedUntil ? ' до ' + accountDate(a.shortenedUntil) : ''}
          </strong>
          <p className='whitespace-pre-line'>{a.reply}</p>
        </div>
      ) : own ? (
        <p className='text-amber-200'>
          Свою апелляцию должен рассмотреть другой суперадмин.
        </p>
      ) : (
        <div className='flex flex-wrap gap-2 border-t border-white/10 pt-4'>
          {a.status === 'new' && (
            <button
              type='button'
              className={softButton}
              disabled={start.isPending}
              onClick={() =>
                start.mutate(
                  { item, body: { action: 'review' } },
                  { onSuccess: () => notify('Апелляция на рассмотрении') },
                )
              }
            >
              Взять на рассмотрение
            </button>
          )}
          <button
            type='button'
            className={softButton}
            disabled={start.isPending}
            onClick={() => edit({ item, mode: 'note' })}
          >
            {item.internalNote ? 'Изменить заметку' : 'Добавить заметку'}
          </button>
          <button
            type='button'
            className={primaryButton + ' sm:ml-auto'}
            disabled={start.isPending}
            onClick={() => edit({ item, mode: 'resolve' })}
          >
            Принять решение
          </button>
        </div>
      )}
      {start.error && (
        <p role='alert' className='text-rose-300'>
          {saveError(start.error)}
        </p>
      )}
    </li>
  );
}

function Queue(props: Props) {
  const { key, privateQuery, viewerId } = useAdminQueries();
  const search = useListSearch();
  const [edit, setEdit] = useState<Edit | null>(null);
  const [status, setStatus] = useState<Filters['status']>('open');
  const [kind, setKind] = useState<Filters['kind']>();
  const query = {
    q: search.query || undefined,
    sourceId: props.sourceId,
    status,
    kind,
    limit: pageSize,
    page: search.page,
  };
  const list = useQuery({
    ...privateQuery,
    queryKey: [...key, 'appeals', query],
    enabled: !!viewerId && !search.waiting,
    queryFn: async ({ signal }) =>
      (
        await adminAppealsList({
          query,
          signal,
          cache: 'no-store',
          throwOnError: true,
        })
      ).data,
  });
  return (
    <section aria-label='Очередь апелляций' className='grid min-w-0 gap-4'>
      {!props.sourceId && (
        <div className='grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_auto_auto]'>
          <div className='min-w-0 sm:col-span-2 lg:col-span-1'>
            <SearchBox
              search={search}
              label='Логин, ID участника, № решения или апелляции'
              placeholder='Логин, ID или номер'
            />
          </div>
          <select
            aria-label='Статус апелляции'
            className={selectStyle + ' min-w-0'}
            value={status ?? ''}
            onChange={(e) => {
              setStatus((e.target.value || undefined) as Filters['status']);
              search.setPage(1);
            }}
          >
            <option value='open'>Все открытые</option>
            <option value=''>Все статусы</option>
            {Object.entries(appealStatuses).map(([v, label]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
          </select>
          <select
            aria-label='Вид решения'
            className={selectStyle + ' min-w-0'}
            value={kind ?? ''}
            onChange={(e) => {
              setKind((e.target.value || undefined) as Filters['kind']);
              search.setPage(1);
            }}
          >
            <option value=''>Все решения</option>
            {Object.entries(decisionNames).map(([v, label]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
          </select>
        </div>
      )}
      <ListResults
        search={search}
        total={list.data?.total}
        error={list.error}
        retry={() => void list.refetch()}
      >
        <ol className='grid min-w-0 gap-4'>
          {list.data?.items.map((item) => (
            <AppealCard
              {...props}
              key={item.appeal.id}
              item={item}
              edit={setEdit}
              own={String(item.authorId) === viewerId}
            />
          ))}
        </ol>
      </ListResults>
      {edit && (
        <ReviewDialog
          edit={edit}
          close={() => setEdit(null)}
          notify={props.notify}
        />
      )}
    </section>
  );
}

export default function Appeals(props: Props) {
  const [section, setSection] = useState<(typeof sections)[number][0]>('queue');
  return (
    <section aria-label='Апелляции' className='grid min-w-0 gap-5'>
      <nav
        aria-label='Разделы апелляций'
        className='bg-dark-1b grid w-full grid-cols-3 gap-1 rounded-xl p-1 sm:flex sm:w-fit'
      >
        {sections.map(([key, label, Icon]) => (
          <button
            type='button'
            aria-pressed={section === key}
            key={key}
            className={cn(
              'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg text-xs font-medium sm:px-3 sm:text-sm',
              key === section
                ? 'bg-violet-500/25 text-violet-100'
                : 'text-slate-400 hover:text-white',
            )}
            onClick={() => setSection(key)}
          >
            <Icon aria-hidden size={16} className='hidden sm:block' />
            {label}
          </button>
        ))}
      </nav>
      {section === 'queue' ? (
        <Queue {...props} />
      ) : section === 'templates' ? (
        <Templates notify={props.notify} />
      ) : (
        <ModerationStats />
      )}
    </section>
  );
}
