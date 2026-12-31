import { type FormEvent, useState } from 'react';
import { LuLockKeyhole } from 'react-icons/lu';

import { AdminModal, inputStyle } from './AdminModal';
import { errorCode, saveError } from './model';
import {
  type Notify,
  primaryButton,
  useModerationWrite,
} from './moderationModel';
import { accountDate, selectStyle, softButton } from './userModel';

import {
  adminDeskAction,
  adminDeskDeadlines,
  type DeskAction,
  type DeskAdmin,
  type DeskCase,
  type DeskDeadlines,
  type DeskPriority,
} from '@/shared/api/generated';

export const priorities = [
  ['critical', 'Критический'],
  ['high', 'Высокий'],
  ['medium', 'Средний'],
  ['low', 'Низкий'],
] as const satisfies readonly [DeskPriority, string][];

export function priorityName(value: DeskPriority) {
  return priorities.find(([key]) => key === value)?.[1];
}

export type DeskEdit =
  | { action: 'deadlines'; deadlines: DeskDeadlines }
  | { action: 'assign'; item: DeskCase; admins: DeskAdmin[] }
  | { action: 'priority'; item: DeskCase; deadlines: DeskDeadlines }
  | { action: 'note'; item: DeskCase };

const titles = {
  deadlines: 'Сроки рассмотрения',
  assign: 'Выбрать ответственного',
  priority: 'Изменить приоритет',
  note: 'Внутренний комментарий',
};
const success = {
  deadlines: 'Сроки рассмотрения сохранены',
  assign: 'Назначение обновлено',
  priority: 'Приоритет изменён',
  note: 'Комментарий добавлен',
};

function update(body: DeskAction | DeskDeadlines) {
  return 'action' in body
    ? adminDeskAction({ body, throwOnError: true })
    : adminDeskDeadlines({ body, throwOnError: true });
}

function DeadlineInputs({ deadlines }: { deadlines: DeskDeadlines }) {
  return (
    <>
      <p className='leading-6 text-slate-300'>
        Укажите срок в часах от поступления первого обращения. Изменения
        затронут и открытые карточки.
      </p>
      <div className='grid gap-3 sm:grid-cols-2'>
        {priorities.map(([key, label]) => (
          <label key={key} className='min-w-0 font-medium'>
            {label}
            <input
              type='number'
              name={key}
              defaultValue={deadlines[key]}
              min={1}
              max={720}
              step={1}
              required
              className={inputStyle}
            />
          </label>
        ))}
      </div>
      <p className='text-xs leading-5 text-slate-400'>
        От 1 до 720 часов. При просрочке появится отметка в очереди. Решение
        принимает администратор.
      </p>
    </>
  );
}

function ActionInputs({
  edit,
}: {
  edit: Exclude<DeskEdit, { action: 'deadlines' }>;
}) {
  const { item, action } = edit;
  const [priority, setPriority] = useState<DeskPriority | ''>('');
  const newDeadline =
    action === 'priority' && priority
      ? new Date(
          Date.parse(item.openedAt) + edit.deadlines[priority] * 3_600_000,
        ).toISOString()
      : undefined;
  return (
    <>
      <p className='line-clamp-3 rounded-xl bg-white/[0.04] p-3 font-medium wrap-anywhere text-violet-200'>
        {item.title} · @{item.author}
      </p>
      {action === 'assign' && (
        <label className='grid min-w-0 gap-2 font-medium'>
          Ответственный
          <select
            className={selectStyle + ' w-full min-w-0'}
            name='assignee'
            defaultValue=''
            required
          >
            <option value='' disabled>
              Выберите действие
            </option>
            {edit.admins
              .filter(
                (user) =>
                  user.id !== item.authorId && user.id !== item.assigneeId,
              )
              .map((user) => (
                <option key={user.id} value={user.id}>
                  @{user.name}
                </option>
              ))}
            {item.assigneeId && <option value='0'>Снять назначение</option>}
          </select>
        </label>
      )}
      {action === 'priority' && (
        <>
          <label className='grid min-w-0 gap-2 font-medium'>
            Новый приоритет
            <select
              className={selectStyle + ' w-full min-w-0'}
              name='priority'
              value={priority}
              onChange={(e) => setPriority(e.target.value as DeskPriority)}
              required
            >
              <option value='' disabled>
                Выберите приоритет
              </option>
              {priorities.map(([key, label]) => (
                <option key={key} value={key} disabled={key === item.priority}>
                  {label} · {edit.deadlines[key]} ч
                  {key === item.priority ? ' · текущий' : ''}
                </option>
              ))}
            </select>
          </label>
          <p className='text-slate-300'>
            Рекомендация · {priorityName(item.recommended)}. Приоритет, заданный
            вручную, действует до следующего ручного изменения или закрытия
            карточки.
          </p>
          <p aria-live='polite' className='text-violet-200'>
            {newDeadline ? (
              <time dateTime={newDeadline}>
                Новый срок · {accountDate(newDeadline)}
              </time>
            ) : (
              'Срок отсчитывается с момента поступления первого обращения.'
            )}
          </p>
        </>
      )}
      <label className='min-w-0 font-medium'>
        {action === 'note' ? 'Комментарий' : 'Комментарий (необязательно)'}
        <textarea
          className={inputStyle}
          name='note'
          rows={4}
          maxLength={1000}
          required={action === 'note'}
          aria-describedby='desk-note-help'
        />
      </label>
      <p
        id='desk-note-help'
        className='flex items-start gap-2 text-xs leading-5 text-slate-400'
      >
        <LuLockKeyhole aria-hidden className='mt-1 shrink-0' />
        Запись останется в истории и будет доступна только суперадминам.
      </p>
    </>
  );
}

export default function DeskDialog({
  edit,
  close,
  notify,
}: {
  edit: DeskEdit;
  close: () => void;
  notify: Notify;
}) {
  const [invalid, setInvalid] = useState('');
  const save = useModerationWrite(update);
  const stale = errorCode(save.error) === 'admin_state_changed';
  const busy = save.isPending;
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || stale) return;
    const data = new FormData(e.currentTarget);
    let body: DeskAction | DeskDeadlines;
    if (edit.action === 'deadlines') {
      const deadlines = { ...edit.deadlines };
      let previous = 0;
      for (const [key] of priorities) {
        const hours = Number(data.get(key));
        if (!Number.isInteger(hours) || hours < 1 || hours > 720)
          return setInvalid('Укажите целое число часов от 1 до 720.');
        if (hours < previous)
          return setInvalid(
            'Срок для более высокого приоритета не может быть длиннее срока для более низкого.',
          );
        deadlines[key] = hours;
        previous = hours;
      }
      if (priorities.every(([key]) => deadlines[key] === edit.deadlines[key])) {
        return setInvalid('Сроки не изменились.');
      }
      body = deadlines;
    } else {
      const { item, action } = edit;
      const note = String(data.get('note') ?? '').trim();
      if (action === 'note' && !note)
        return setInvalid('Введите текст комментария.');
      body = {
        caseKey: item.caseKey,
        revision: item.revision,
        action,
        note: note || undefined,
      };
      if (action === 'assign') {
        const selected = data.get('assignee');
        if (!selected) return setInvalid('Выберите ответственного.');
        body.assigneeId = Number(selected);
      }
      if (action === 'priority') {
        const selected = data.get('priority');
        if (!selected) return setInvalid('Выберите новый приоритет.');
        body.priority = selected as DeskPriority;
      }
    }
    save.mutate(body, {
      onSuccess: () => {
        close();
        notify(success[edit.action]);
      },
    });
  }
  return (
    <AdminModal title={titles[edit.action]} busy={busy} close={close}>
      <form
        className='grid min-w-0 gap-4 text-sm'
        onSubmit={submit}
        onChange={() => setInvalid('')}
      >
        <fieldset disabled={busy || stale} className='grid min-w-0 gap-4'>
          {edit.action === 'deadlines' ? (
            <DeadlineInputs deadlines={edit.deadlines} />
          ) : (
            <ActionInputs edit={edit} />
          )}
        </fieldset>
        {(invalid || save.error) && (
          <p role='alert' className='text-rose-300'>
            {invalid || saveError(save.error)}
          </p>
        )}
        <div className='flex flex-wrap justify-end gap-2'>
          <button
            data-cancel
            type='button'
            className={softButton}
            disabled={busy}
            onClick={close}
          >
            {stale ? 'Вернуться к списку' : 'Отмена'}
          </button>
          {!stale && (
            <button type='submit' className={primaryButton} disabled={busy}>
              {busy
                ? 'Сохранение…'
                : edit.action === 'note'
                  ? 'Добавить комментарий'
                  : 'Сохранить'}
            </button>
          )}
        </div>
      </form>
    </AdminModal>
  );
}
