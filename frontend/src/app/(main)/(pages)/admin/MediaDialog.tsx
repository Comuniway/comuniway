import { type FormEvent, useState } from 'react';
import { LuArchiveRestore, LuEyeOff, LuUndo2 } from 'react-icons/lu';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';

import { AdminModal, inputStyle } from './AdminModal';
import MediaPreview, {
  canBlock,
  fileSize,
  formats,
  placementLabel,
  states,
} from './MediaPreview';
import { errorCode, saveError, useAdminQueries } from './model';
import { primaryButton, useModerationWrite } from './moderationModel';
import { MessageField } from './Templates';
import { accountDate, softButton } from './userModel';

import {
  adminMediaApply,
  type AdminMediaConfirmation,
  type AdminMediaItem,
  type AdminMediaPlan,
  adminMediaPreview,
  type AdminMediaSelection,
  adminReportRestore,
  type MediaPlacement,
} from '@/shared/api/generated';
import { AppRouter } from '@/shared/config/app-router';
import { cn } from '@/shared/lib/classNames';

type Restore = { action: 'restore'; place: MediaPlacement; reportId: number };
type Operation = AdminMediaSelection | Restore;
type Choice = { item: AdminMediaItem } | Operation;
type Props = {
  choice: Choice;
  close: () => void;
  change: (action: Operation) => void;
  done: (notice: string) => void;
};
type Outcome = Pick<Props, 'close' | 'done'>;
const labels = {
  hide: 'Скрыть изображение',
  block: 'Заблокировать файл',
  restore: 'Отменить скрытие',
  quarantine: 'Перенести в карантин',
  release: 'Вернуть из карантина',
  purge: 'Удалить навсегда',
};
const success = {
  hide: 'Изображение скрыто в выбранном месте.',
  block: 'Доступ к файлу закрыт.',
  restore: 'Скрытие отменено.',
  quarantine: 'Файлы перенесены в карантин.',
  release: 'Файлы возвращены из карантина.',
  purge: 'Файл удалён с диска.',
};

function Details({
  item,
  change,
  close,
}: { item: AdminMediaItem } & Pick<Props, 'change' | 'close'>) {
  const ids = [item.id];
  const canModerate = item.format !== 'other' && item.state !== 'quarantine';
  return (
    <AdminModal title={'Файл №' + item.id} busy={false} close={close}>
      <div className='grid min-w-0 gap-4 text-sm'>
        <MediaPreview id={item.id} other={item.format === 'other'} large />
        <div className='grid gap-1'>
          <p className='font-semibold'>
            {formats[item.format]} · {fileSize(item.bytes)} ·{' '}
            {states[item.state]}
          </p>
          <p className='text-xs text-slate-400'>{accountDate(item.storedAt)}</p>
          <code className='mt-1 text-xs wrap-anywhere text-slate-300'>
            {item.fileName}
          </code>
        </div>
        <div className='grid gap-1'>
          <h3 className='font-semibold'>Загрузки · {item.uploads}</h3>
          {item.uploaders.length ? (
            <ul className='leading-6 wrap-anywhere text-slate-300'>
              {item.uploaders.map((u) => (
                <li key={u.userId}>
                  @{u.name} · {u.uploads}
                </li>
              ))}
            </ul>
          ) : (
            <p className='text-slate-400'>
              Файл добавлен до начала учёта. Кто его загрузил, неизвестно.
            </p>
          )}
          {item.savedBytes > 0 && (
            <p className='text-emerald-300'>
              Сжатие сэкономило {fileSize(item.savedBytes)} при загрузке.
            </p>
          )}
        </div>
        <div className='grid min-w-0 gap-2'>
          <h3 className='font-semibold'>Где используется</h3>
          {item.drafts > 0 && (
            <p className='text-slate-300'>
              В черновиках · {item.drafts}. Содержимое доступно только авторам.
            </p>
          )}
          {!item.uses.length && !item.drafts && (
            <p className='text-slate-400'>
              На форуме и в черновиках ссылок нет.
            </p>
          )}
          {item.uses.map((place) => (
            <div
              key={place.id}
              className='bg-dark-0e grid min-w-0 gap-2 rounded-xl p-3 wrap-anywhere'
            >
              <p className='font-medium'>{placementLabel(place)}</p>
              {place.title && <p className='text-slate-300'>{place.title}</p>}
              {place.visible && (
                <Link
                  href={
                    place.kind === 'post'
                      ? AppRouter.posts.getRoute(String(place.subjectId))
                      : AppRouter.user.getRoute(String(place.authorId))
                  }
                  className='w-fit text-violet-300 hover:underline'
                  prefetch={false}
                  target='_blank'
                  rel='noopener noreferrer'
                >
                  {place.kind === 'post' ? 'Открыть пост' : 'Открыть профиль'}
                  <span className='sr-only'> в новой вкладке</span>
                </Link>
              )}
              <p className='text-xs text-slate-400'>
                {place.detached
                  ? 'Уже заменено или снято'
                  : place.hideId
                    ? 'Изображение скрыто'
                    : place.parentHidden
                      ? 'Материал скрыт'
                      : place.kind === 'comment'
                        ? 'Текстовая ссылка'
                        : 'Показывается на форуме'}
                {place.pending && ' · Есть жалоба'}
              </p>
              {place.hideId ? (
                <button
                  type='button'
                  className={softButton}
                  onClick={() =>
                    change({
                      action: 'restore',
                      place,
                      reportId: place.hideId!,
                    })
                  }
                >
                  <LuUndo2 size={16} aria-hidden />
                  Отменить скрытие
                </button>
              ) : (
                canModerate &&
                place.visible && (
                  <button
                    type='button'
                    className={softButton}
                    onClick={() =>
                      change({ action: 'hide', ids, linkId: place.id })
                    }
                  >
                    <LuEyeOff size={16} aria-hidden />
                    Скрыть здесь
                  </button>
                )
              )}
            </div>
          ))}
        </div>
        {canModerate && item.uses.some(canBlock) && (
          <button
            type='button'
            className={cn(softButton, 'text-rose-200')}
            onClick={() => change({ action: 'block', ids })}
          >
            Заблокировать файл везде
          </button>
        )}
        {item.canQuarantine && (
          <button
            type='button'
            className={primaryButton}
            onClick={() => change({ action: 'quarantine', ids })}
          >
            Перенести в карантин
          </button>
        )}
        {item.state === 'unused' && !item.canQuarantine && (
          <p className='text-slate-300'>
            Понадобятся полные сутки без новых загрузок и привязок.
          </p>
        )}
        {item.quarantinedAt && (
          <>
            <p className='leading-6 text-slate-300'>
              В карантине с {accountDate(item.quarantinedAt)}.{' '}
              {item.purgeAfter &&
                !item.canPurge &&
                'Удалить вручную можно с ' +
                  accountDate(item.purgeAfter) +
                  '. '}
              Автоматического удаления нет.
            </p>
            <button
              type='button'
              className={primaryButton}
              onClick={() => change({ action: 'release', ids })}
            >
              <LuArchiveRestore size={18} aria-hidden />
              Вернуть из карантина
            </button>
            {item.canPurge && (
              <button
                type='button'
                className={cn(softButton, 'text-rose-200')}
                onClick={() => change({ action: 'purge', ids })}
              >
                Удалить навсегда
              </button>
            )}
          </>
        )}
      </div>
    </AdminModal>
  );
}

function Consequences({ plan }: { plan: AdminMediaPlan | Restore }) {
  if (plan.action === 'restore')
    return (
      <p>
        {placementLabel(plan.place)}. Скрытие будет отменено только здесь. Новый
        аватар или обложка сохранятся. Если это единственная блокировка, прямая
        ссылка снова заработает.
      </p>
    );
  const { action, items } = plan;
  const targets = items[0].uses.filter((p) =>
    action === 'hide' ? p.id === plan.linkId : canBlock(p),
  );
  const shared =
    action === 'hide' &&
    items[0].uses.some((p) => p.visible && p.id !== plan.linkId);
  return (
    <div className='grid min-w-0 gap-3'>
      <p className='font-semibold text-violet-200'>
        Файлов {items.length} ·{' '}
        {fileSize(items.reduce((sum, f) => sum + f.bytes, 0))}
      </p>
      {action === 'hide' || action === 'block' ? (
        <>
          <MediaPreview id={items[0].id} />
          <p>
            {shared
              ? 'Другие размещения и прямая ссылка останутся доступны.'
              : 'Прямая ссылка перестанет работать. Уже сохранённые копии останутся у получателей.'}{' '}
            Жалобы по выбранным размещениям закроются. Авторы получат объяснение
            и смогут подать апелляцию.
          </p>
          <ul
            aria-label='Затронутые размещения'
            className='max-h-44 overflow-y-auto rounded-xl bg-black/20 px-3 py-2'
          >
            {targets.map((p) => (
              <li className='py-1 wrap-anywhere' key={p.id}>
                {placementLabel(p)} {p.title}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <>
          <p>
            {action === 'purge'
              ? 'Файл будет безвозвратно удалён с диска. Восстановить его через панель будет невозможно.'
              : action === 'release'
                ? 'Прямые ссылки снова станут доступны. Файлы останутся на диске.'
                : 'Все выбранные файлы без привязок. Прямые ссылки перестанут работать. Файлы сохранятся на диске до отдельного ручного решения. Удаление возможно только по одному через 30 дней.'}
          </p>
          <ul
            aria-label='Выбранные файлы'
            className='max-h-52 divide-y divide-white/10 overflow-y-auto rounded-xl bg-black/20 px-3'
          >
            {items.map((item) => (
              <li className='grid gap-1 py-2' key={item.id}>
                <span>
                  №{item.id} · {fileSize(item.bytes)}
                </span>
                <code className='text-xs wrap-anywhere text-slate-400'>
                  {item.fileName}
                </code>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className='text-xs text-slate-400'>
        Подтвердите до {accountDate(plan.expiresAt)}. Перед действием сервер
        повторно проверит привязки.
      </p>
    </div>
  );
}

function Confirm({
  plan,
  close,
  done,
}: { plan: AdminMediaPlan | Restore } & Outcome) {
  const [problem, setProblem] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const { action } = plan;
  const explain = action === 'hide' || action === 'block';
  const submit = useModerationWrite(async (values: FormData) => {
    const note = String(values.get('note') ?? '').trim();
    if (plan.action === 'restore') {
      await adminReportRestore({
        path: { reportId: plan.reportId },
        body: { note },
        throwOnError: true,
      });
      return;
    }
    const body: AdminMediaConfirmation = { token: plan.token, note };
    if (explain)
      body.publicReason = String(values.get('publicReason') ?? '').trim();
    if (action === 'purge') {
      body.password = String(values.get('password') ?? '');
      values.delete('password');
    }
    await adminMediaApply({ body, throwOnError: true });
  }, true);
  const stale = errorCode(submit.error) === 'admin_state_changed';
  const busy = submit.isPending;
  function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || stale || !confirmed) return;
    const values = new FormData(e.currentTarget);
    if (!String(values.get('note') ?? '').trim())
      return setProblem('Добавьте заметку для журнала.');
    if (explain && !String(values.get('publicReason') ?? '').trim())
      return setProblem('Объясните автору причину скрытия.');
    setProblem('');
    const password = e.currentTarget.elements.namedItem('password');
    if (password instanceof HTMLInputElement) password.value = '';
    submit.mutate(values, {
      onSuccess: () => done(success[action]),
      onError: () => setConfirmed(false),
    });
  }
  return (
    <AdminModal title={labels[action] + '?'} close={close} busy={busy}>
      <form
        className='grid min-w-0 gap-4 text-sm leading-6'
        onSubmit={send}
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
        <Consequences plan={plan} />
        {explain && (
          <div>
            <label className='font-medium' htmlFor='media-public-reason'>
              Объяснение для автора
            </label>
            <MessageField
              id='media-public-reason'
              name='publicReason'
              required
              disabled={busy}
              placeholder='Укажите нарушение без данных заявителя'
            />
          </div>
        )}
        <label className='font-medium'>
          Заметка для журнала
          <textarea
            className={inputStyle}
            rows={2}
            name='note'
            disabled={busy}
            required
            maxLength={1000}
            placeholder='Видна только администрации'
          />
        </label>
        {action === 'purge' && (
          <label className='font-medium'>
            Пароль администратора
            <input
              className={inputStyle}
              name='password'
              type='password'
              autoComplete='current-password'
              maxLength={256}
              disabled={busy}
              required
            />
          </label>
        )}
        <label className='flex items-start gap-2'>
          <input
            className='mt-1 size-4 shrink-0 accent-violet-500'
            name='confirm'
            type='checkbox'
            checked={confirmed}
            onChange={(e) => setConfirmed(e.currentTarget.checked)}
            disabled={busy || stale}
            required
          />
          {action === 'purge'
            ? 'Подтверждаю безвозвратное удаление файла'
            : 'Подтверждаю действие'}
        </label>
        {(problem || submit.error) && (
          <p role='alert' className='text-rose-200'>
            {problem ||
              (stale
                ? 'Файл изменился или время подтверждения истекло. Закройте окно и проверьте список заново.'
                : saveError(submit.error))}
          </p>
        )}
        <div className='flex flex-col-reverse gap-2 sm:flex-row sm:justify-end'>
          <button
            type='button'
            className={softButton}
            disabled={busy}
            onClick={close}
          >
            Отмена
          </button>
          <button
            type='submit'
            className={cn(
              primaryButton,
              action === 'purge' && 'bg-rose-700! enabled:hover:bg-rose-600!',
            )}
            disabled={!confirmed || busy || stale}
          >
            {busy ? 'Сохранение…' : labels[action]}
          </button>
        </div>
      </form>
    </AdminModal>
  );
}

function Preview({
  action,
  close,
  done,
}: Outcome & { action: AdminMediaSelection }) {
  const { viewerId } = useAdminQueries();
  const preview = useQuery({
    queryKey: ['media-preview', viewerId, action],
    meta: { viewerId },
    queryFn: async ({ signal }) =>
      (await adminMediaPreview({ body: action, signal, throwOnError: true }))
        .data,
    retry: false,
    gcTime: 0,
    staleTime: 'static',
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  if (preview.data)
    return <Confirm close={close} done={done} plan={preview.data} />;
  return (
    <AdminModal title='Проверка файлов' busy={false} close={close}>
      {preview.isError ? (
        <p role='alert' className='text-rose-200'>
          {errorCode(preview.error) === 'admin_state_changed'
            ? 'Список устарел. Обновите данные и выберите файлы заново.'
            : saveError(preview.error)}
        </p>
      ) : (
        <p role='status'>Проверяем размещения и доступность файлов…</p>
      )}
    </AdminModal>
  );
}

export default function MediaDialog({ choice, change, close, done }: Props) {
  if ('item' in choice)
    return <Details item={choice.item} change={change} close={close} />;
  if (choice.action === 'restore')
    return <Confirm close={close} done={done} plan={choice} />;
  return <Preview close={close} action={choice} done={done} />;
}

export type { Choice as MediaChoice };
