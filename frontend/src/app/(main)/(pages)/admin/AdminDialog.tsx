import { type FormEvent, useEffect, useRef, useState } from 'react';
import { LuX } from 'react-icons/lu';

import { type Command, type DialogAction } from './model';

import { cn } from '@/shared/lib/classNames';

const labels = {
  create: ['Новый раздел', 'Создать раздел'],
  edit: ['Редактирование раздела', 'Сохранить'],
  delete: ['Удалить раздел?', 'Удалить раздел'],
  dismiss: ['Отклонить жалобу?', 'Отклонить жалобу'],
  hide: ['Скрыть пост?', 'Скрыть пост'],
  restore: ['Восстановить пост?', 'Восстановить пост'],
};
const details = {
  dismiss: 'Пост останется на форуме. Решение сохранится в истории жалоб.',
  hide: 'Пост и комментарии станут недоступны на форуме. Все открытые жалобы на этот пост закроются. Пост можно будет восстановить.',
  restore:
    'Пост и комментарии снова появятся на форуме. Решение о скрытии останется в истории.',
};
const inputStyle =
  'bg-dark-0e focus:border-violet-400 focus:ring-2 focus:ring-violet-400/30 mt-2 w-full rounded-xl border border-white/15 px-3.5 py-3 text-base font-normal text-white outline-none';

interface Props {
  action: DialogAction;
  busy: boolean;
  error: string | null;
  close: () => void;
  submit: (cmd: Command) => void;
}

export default function AdminDialog({
  action,
  busy,
  error,
  close,
  submit,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [validation, setValidation] = useState('');
  const [title, confirm] = labels[action.kind];
  const danger = action.kind === 'delete' || action.kind === 'hide';

  useEffect(() => {
    const node = dialog.current!;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    node.showModal();
    node.querySelector<HTMLElement>('input,textarea,[data-cancel]')?.focus();
    return () => {
      node.close();
      document.body.style.overflow = overflow;
    };
  }, []);

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const value = (key: string) => String(form.get(key) ?? '').trim();
    if (action.kind === 'delete')
      return submit({ kind: 'delete', category: action.category });
    if ('report' in action) {
      const note = value('note');
      if (!note) return setValidation('Укажите причину решения.');
      submit({ kind: action.kind, reportId: action.report.id, note });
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
    <dialog
      ref={dialog}
      aria-labelledby='admin-dialog-title'
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) close();
      }}
      className='bg-dark-1b fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-lg overflow-y-auto rounded-2xl border border-white/10 p-5 text-white shadow-2xl backdrop:bg-black/65 backdrop:backdrop-blur-sm sm:p-7'
    >
      <div className='mb-5 flex items-center justify-between gap-3'>
        <h2
          id='admin-dialog-title'
          className='text-xl leading-tight font-bold sm:text-2xl'
        >
          {title}
        </h2>
        <button
          type='button'
          aria-label='Закрыть'
          className='grid size-9 shrink-0 place-items-center rounded-lg text-slate-400 hover:bg-white/5 hover:text-white'
          disabled={busy}
          onClick={close}
        >
          <LuX aria-hidden size={21} />
        </button>
      </div>
      <form
        onSubmit={save}
        onInput={() => setValidation('')}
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
                «{action.report.title}»
              </p>
              <p className='leading-6 text-slate-300'>{details[action.kind]}</p>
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
                До 1 000 символов. Запись видна только главному администратору.
              </span>
            </div>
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
            disabled={busy}
            className={cn(
              'min-h-11 flex-auto rounded-xl px-4 font-semibold transition-colors disabled:opacity-50 sm:flex-none',
              danger
                ? 'bg-rose-700 hover:bg-rose-600'
                : 'bg-purple-67 hover:bg-violet-600',
            )}
          >
            {busy ? 'Сохранение…' : confirm}
          </button>
        </div>
      </form>
    </dialog>
  );
}
