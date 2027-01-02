import { useState } from 'react';

import { inputStyle } from './AdminModal';
import { primaryButton } from './moderationModel';
import { useSupportTemplates } from './SupportTemplates';
import { selectStyle, softButton } from './userModel';

import { SupportImages } from '@/features/support-images';

import type { SupportAction, SupportTicket } from '@/shared/api/generated';
import { cn } from '@/shared/lib/classNames';

interface Draft {
  body: string;
  ids: number[];
  revision?: number;
}
const empty: Draft = { body: '', ids: [] };

export default function SupportComposer({
  ticket,
  busy,
  uploading,
  setUploading,
  send,
}: {
  ticket: SupportTicket;
  busy: boolean;
  uploading: boolean;
  setUploading: (value: boolean) => void;
  send: (action: SupportAction, saved: () => void) => void;
}) {
  const templates = useSupportTemplates();
  const [mode, setMode] = useState<'reply' | 'note'>('reply');
  // A note and its attachments must never prefill a public message.
  const [drafts, setDrafts] = useState({ reply: empty, note: empty });
  const resolved = ticket.status === 'resolved';
  const action = resolved ? 'note' : mode;
  const note = action === 'note';
  const draft = drafts[action];
  const stale = !!draft.revision && draft.revision !== ticket.revision;
  const locked = busy || uploading;
  function change(patch: Partial<Draft>) {
    setDrafts((previous) => {
      const current = previous[action];
      return {
        ...previous,
        [action]: {
          ...current,
          revision: current.revision ?? ticket.revision,
          ...patch,
        },
      };
    });
  }
  return (
    <form
      className={cn(
        'grid min-w-0 gap-3 rounded-xl border p-4 text-sm',
        note
          ? 'border-amber-300/30 bg-amber-400/5'
          : 'border-violet-300/25 bg-violet-500/5',
      )}
      onSubmit={(event) => {
        event.preventDefault();
        if (locked || stale || !draft.body.trim()) return;
        send(
          {
            revision: ticket.revision,
            action,
            body: draft.body.trim(),
            imageIds: draft.ids,
          },
          () => setDrafts((previous) => ({ ...previous, [action]: empty })),
        );
      }}
    >
      {!resolved && (
        <div className='flex flex-wrap gap-2'>
          {(['reply', 'note'] as const).map((value) => (
            <button
              type='button'
              key={value}
              aria-pressed={value === action}
              className={cn(
                softButton,
                value === action && 'border-violet-400 bg-violet-400/15',
              )}
              onClick={() => setMode(value)}
              disabled={locked}
            >
              {value === 'reply' ? 'Ответ участнику' : 'Внутренняя заметка'}
            </button>
          ))}
        </div>
      )}
      {!note &&
        (templates.error ? (
          <button
            type='button'
            className={softButton}
            onClick={() => void templates.refetch()}
          >
            Повторить загрузку шаблонов
          </button>
        ) : (
          !!templates.data?.length && (
            <select
              className={selectStyle + ' min-w-0'}
              disabled={locked}
              aria-label='Вставить шаблон'
              value=''
              onChange={(event) => {
                const item = templates.data?.find(
                  (template) => template.id === Number(event.target.value),
                );
                if (item)
                  change({
                    body: draft.body
                      ? draft.body + '\n' + item.body
                      : item.body,
                  });
              }}
            >
              <option value='' disabled>
                Вставить шаблон
              </option>
              {templates.data.map((item) => (
                <option
                  key={item.id}
                  value={item.id}
                  disabled={
                    item.body.length +
                      draft.body.length +
                      (draft.body ? 1 : 0) >
                    4000
                  }
                >
                  {item.title}
                </option>
              ))}
            </select>
          )
        ))}
      <label>
        {note ? 'Текст внутренней заметки' : 'Текст ответа'}
        <textarea
          required
          rows={5}
          maxLength={4000}
          className={inputStyle}
          disabled={busy}
          value={draft.body}
          onChange={(event) => change({ body: event.target.value })}
        />
      </label>
      <p className={note ? 'text-amber-200' : 'text-slate-300'}>
        {note
          ? 'Текст и вложения увидят только сотрудники с доступом к обращению.'
          : 'Текст и вложения получит участник. Статус изменится на «Ждём ответа участника».'}
      </p>
      <SupportImages
        key={action}
        ids={draft.ids}
        onChange={(ids) => change({ ids })}
        disabled={busy}
        onBusyChange={setUploading}
      />
      {stale && (
        <div role='alert' className='grid gap-2 text-amber-200'>
          Обращение изменилось. Проверьте последние сообщения перед отправкой.
          <button
            type='button'
            className={softButton}
            disabled={locked}
            onClick={() => change({ revision: ticket.revision })}
          >
            Я проверил изменения
          </button>
        </div>
      )}
      <button
        className={primaryButton + ' justify-self-end'}
        type='submit'
        disabled={!draft.body.trim() || locked || stale}
      >
        {note ? 'Сохранить заметку' : 'Отправить ответ'}
      </button>
    </form>
  );
}
