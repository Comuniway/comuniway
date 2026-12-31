import { type FormEvent, useState } from 'react';

import { AdminModal, inputStyle } from './AdminModal';
import { type Command, type DialogAction, reportLabel } from './model';
import { takePassword } from './SanctionDuration';
import { VisibilityReason } from './Templates';
import useReportSanction from './useReportSanction';

import { cn } from '@/shared/lib/classNames';

const labels = {
  create: ['Новый раздел', 'Создать раздел'],
  edit: ['Редактирование раздела', 'Сохранить'],
  delete: ['Удалить раздел?', 'Удалить раздел'],
  resolve: ['Подтвердить жалобу?', 'Подтвердить жалобу'],
  dismiss: ['Отклонить жалобу?', 'Отклонить жалобу'],
  hide: ['Скрыть пост?', 'Скрыть пост'],
  restore: ['Восстановить пост?', 'Восстановить пост'],
};
const details = {
  resolve:
    'Жалоба будет закрыта без скрытия материала. Можно сразу вынести решение по аккаунту.',
  dismiss: 'Жалоба будет закрыта. Решение сохранится в истории жалоб.',
  hide: 'Пост и комментарии станут недоступны на форуме. Все открытые жалобы на этот пост закроются. Пост можно будет восстановить.',
  restore:
    'Пост и его открытые комментарии снова появятся на форуме. Решение о скрытии останется в истории.',
};
interface Props {
  action: DialogAction;
  busy: boolean;
  error: string | null;
  stale: boolean;
  close: () => void;
  submit: (cmd: Command) => void;
}

export default function AdminDialog({
  action,
  busy,
  error,
  stale,
  close,
  submit,
}: Props) {
  const [validation, setValidation] = useState('');

  const report = 'report' in action ? action.report : undefined;
  const sanction = useReportSanction(
    action.kind === 'hide' || action.kind === 'resolve' ? report : undefined,
    busy,
  );
  const comment = report?.kind === 'comment';
  const media = report?.kind === 'media';
  const [title, confirm] =
    media && action.kind === 'hide'
      ? ['Скрыть изображение?', 'Скрыть изображение']
      : media && action.kind === 'restore'
        ? ['Отменить скрытие изображения?', 'Отменить скрытие']
        : comment && action.kind === 'hide'
          ? ['Скрыть комментарий?', 'Скрыть комментарий']
          : comment && action.kind === 'restore'
            ? ['Восстановить комментарий?', 'Восстановить комментарий']
            : labels[action.kind];
  const description =
    media && action.kind === 'hide'
      ? 'Скроется только выбранное изображение. Если файл используется в других открытых материалах, прямая ссылка останется доступна. Связанные жалобы закроются.'
      : media && action.kind === 'restore'
        ? 'Отменится только это скрытие. Если участник сменил изображение, в профиле останется новое.'
        : comment && action.kind === 'hide'
          ? 'Комментарий будет скрыт, связанные жалобы закроются. Ответы других участников сохранятся.'
          : comment && action.kind === 'restore'
            ? report?.postHidden
              ? 'Комментарий станет виден после восстановления поста.'
              : 'Комментарий снова появится в обсуждении.'
            : 'report' in action
              ? details[action.kind]
              : '';

  const danger = action.kind === 'delete' || action.kind === 'hide';

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || stale) return;
    const form = new FormData(event.currentTarget);
    const value = (key: string) => String(form.get(key) ?? '').trim();
    if (action.kind === 'delete')
      return submit({ kind: 'delete', category: action.category });
    if ('report' in action) {
      const note = value('note');
      if (!note) return setValidation('Укажите причину решения.');
      if (action.kind === 'hide' && !value('publicReason'))
        return setValidation('Объясните автору причину скрытия.');
      const penalty = sanction.parse(form);
      if (typeof penalty === 'string') return setValidation(penalty);
      submit({
        kind: action.kind,
        reportId: action.report.id,
        note,
        publicReason: value('publicReason') || undefined,
        sanction: penalty,
        takePassword: takePassword(event.currentTarget),
      });
      return;
    }
    const name = value('name');
    if (!name) return setValidation('Введите название раздела.');
    const body = { name, description: value('description') };
    if (action.kind === 'edit')
      submit({ kind: 'edit', category: action.category, body });
    else submit({ kind: 'create', body });
  }

  return (
    <AdminModal title={title} busy={busy} close={close}>
      <form
        onSubmit={save}
        onChange={() => setValidation('')}
        className='grid gap-5 text-sm'
      >
        {action.kind === 'delete' ? (
          <p className='leading-6 wrap-anywhere text-slate-300'>
            Раздел «{action.category.name}» будет удалён с форума. Отменить
            удаление нельзя.
          </p>
        ) : 'report' in action ? (
          <>
            <div className='grid gap-2'>
              <p className='font-semibold wrap-anywhere'>
                {reportLabel(action.report)} · @{action.report.author}
                <br />«{action.report.title}»
              </p>
              <p className='leading-6 text-slate-300'>{description}</p>
            </div>
            <div className='font-medium'>
              <label htmlFor='admin-note'>Причина решения</label>
              <textarea
                id='admin-note'
                name='note'
                className={inputStyle}
                rows={4}
                maxLength={1000}
                required
                disabled={busy}
                aria-describedby='note-help'
              />
              <span
                id='note-help'
                className='mt-1 block text-xs leading-5 font-normal text-slate-400'
              >
                До 1 000 символов. Запись видна только суперадминам.
              </span>
            </div>
            {action.kind === 'hide' && (
              <VisibilityReason busy={busy || stale} />
            )}
            {sanction.fields}
          </>
        ) : (
          <>
            <label className='font-medium'>
              Название раздела
              <input
                name='name'
                className={inputStyle}
                defaultValue={
                  action.kind === 'edit' ? action.category.name : ''
                }
                maxLength={80}
                required
                disabled={busy}
                autoComplete='off'
              />
            </label>
            <div className='font-medium'>
              <label htmlFor='admin-description'>Описание</label>{' '}
              <span className='font-normal text-slate-400'>
                (необязательно)
              </span>
              <textarea
                id='admin-description'
                name='description'
                className={inputStyle}
                rows={4}
                defaultValue={
                  action.kind === 'edit' ? action.category.description : ''
                }
                maxLength={300}
                disabled={busy}
                aria-describedby='description-help'
              />
              <span
                id='description-help'
                className='mt-1 block text-xs leading-5 font-normal text-slate-400'
              >
                До 300 символов. Описание увидят посетители форума.
              </span>
            </div>
          </>
        )}
        {(validation || error) && (
          <p role='alert' className='leading-5 text-rose-300'>
            {validation || error}
          </p>
        )}
        <div className='flex flex-wrap-reverse justify-end gap-3'>
          <button
            type='button'
            data-cancel=''
            disabled={busy}
            className='min-h-11 flex-1 rounded-xl border border-white/15 px-4 font-medium hover:bg-white/5 sm:flex-none'
            onClick={close}
          >
            Отмена
          </button>
          <button
            type='submit'
            disabled={busy || stale || sanction.blocked}
            className={cn(
              'min-h-11 flex-auto rounded-xl px-4 font-semibold transition-colors disabled:opacity-50 sm:flex-none',
              danger
                ? 'bg-rose-700 hover:bg-rose-600'
                : 'bg-purple-67 hover:bg-violet-600',
            )}
          >
            {busy
              ? 'Сохранение…'
              : sanction.selected
                ? 'Подтвердить оба действия'
                : confirm}
          </button>
        </div>
      </form>
    </AdminModal>
  );
}
