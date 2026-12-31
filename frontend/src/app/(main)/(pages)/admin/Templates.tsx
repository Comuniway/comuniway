import { type ComponentProps, type FormEvent, useState } from 'react';
import { LuFileText, LuPlus } from 'react-icons/lu';
import { useQuery } from '@tanstack/react-query';

import { AdminModal, inputStyle } from './AdminModal';
import { errorCode, saveError, useAdminQueries } from './model';
import {
  card,
  type Notify,
  primaryButton,
  useModerationWrite,
} from './moderationModel';
import { selectStyle, softButton } from './userModel';

import {
  type AdminTemplate,
  adminTemplateCreate,
  adminTemplateDelete,
  adminTemplatesList,
  adminTemplateUpdate,
} from '@/shared/api/generated';
import { Bone } from '@/shared/ui';

function useTemplates(active = true) {
  const { key, privateQuery, viewerId } = useAdminQueries();
  return useQuery({
    ...privateQuery,
    enabled: !!viewerId && active,
    queryKey: [...key, 'decision-templates'],
    queryFn: async ({ signal }) =>
      (
        await adminTemplatesList({
          signal,
          cache: 'no-store',
          throwOnError: true,
        })
      ).data.items,
  });
}

type MessageProps = Omit<
  ComponentProps<'textarea'>,
  'value' | 'defaultValue' | 'onChange'
> & { templates?: boolean };

export function MessageField({ templates = true, ...props }: MessageProps) {
  const [text, setText] = useState('');
  const [pick, setPick] = useState(false);
  const list = useTemplates(templates && pick);
  return (
    <>
      <textarea
        rows={3}
        className={inputStyle}
        maxLength={1000}
        {...props}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      {templates && (
        <div className='mt-1 flex min-w-0 flex-wrap items-center gap-2 text-sm font-normal'>
          {!pick ? (
            <button
              type='button'
              className='inline-flex min-h-8 items-center gap-1 text-violet-300 hover:underline'
              disabled={props.disabled}
              onClick={() => setPick(true)}
            >
              <LuFileText size={15} aria-hidden />
              Вставить шаблон
            </button>
          ) : list.isError ? (
            <button
              type='button'
              className='text-rose-300 underline'
              onClick={() => void list.refetch()}
            >
              Загрузить шаблоны ещё раз
            </button>
          ) : !list.data ? (
            <span role='status'>Загрузка шаблонов…</span>
          ) : list.data.length ? (
            <select
              className={selectStyle + ' min-w-0 flex-1'}
              disabled={props.disabled}
              aria-label='Шаблон сообщения'
              value=''
              onChange={(e) => {
                const template = list.data.find(
                  (t) => t.id === Number(e.target.value),
                );
                if (template) {
                  setText(
                    [text.trimEnd(), template.body].filter(Boolean).join('\n'),
                  );
                  setPick(false);
                }
              }}
            >
              <option value='' disabled>
                Выберите шаблон
              </option>
              {list.data.map((t) => (
                <option
                  key={t.id}
                  value={t.id}
                  disabled={
                    text.trimEnd().length +
                      t.body.length +
                      (text.trim() ? 1 : 0) >
                    1000
                  }
                >
                  {t.name}
                </option>
              ))}
            </select>
          ) : (
            <span className='text-slate-400'>
              Создайте шаблон в разделе «Апелляции».
            </span>
          )}
          {pick && (
            <button
              className='min-h-9 px-2 text-slate-300'
              type='button'
              onClick={() => setPick(false)}
            >
              Свернуть
            </button>
          )}
        </div>
      )}
    </>
  );
}

export function VisibilityReason({ busy }: { busy: boolean }) {
  return (
    <div className='grid min-w-0'>
      <label htmlFor='public-reason' className='font-medium'>
        Объяснение для автора
      </label>
      <MessageField
        id='public-reason'
        name='publicReason'
        disabled={busy}
        rows={2}
        placeholder='Почему материал скрыт и как исправить нарушение'
        aria-describedby='public-hint'
      />
      <p id='public-hint' className='mt-1 text-xs leading-5 text-slate-400'>
        Это объяснение увидит автор каждой выбранной публикации. Не указывайте
        данные заявителя.
      </p>
    </div>
  );
}

type Edit =
  | { action: 'create' }
  | { action: 'edit' | 'delete'; item: AdminTemplate };

function TemplateDialog({
  edit,
  close,
  notify,
}: {
  edit: Edit;
  close: () => void;
  notify: Notify;
}) {
  const item = 'item' in edit ? edit.item : null;
  const deleting = edit.action === 'delete';
  const [invalid, setInvalid] = useState(false);
  const save = useModerationWrite(
    async (body: { name: string; body: string }) => {
      if (!item) {
        await adminTemplateCreate({ body, throwOnError: true });
        return;
      }
      const options = {
        path: { templateId: item.id },
        query: { revision: item.revision },
        throwOnError: true,
      };
      if (deleting) await adminTemplateDelete(options);
      else await adminTemplateUpdate({ ...options, body });
    },
  );
  const busy = save.isPending;
  const stale = errorCode(save.error) === 'admin_state_changed';
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || stale) return;
    const fields = new FormData(e.currentTarget);
    const name = String(fields.get('name') ?? '').trim();
    const body = String(fields.get('body') ?? '').trim();
    if (!deleting && (!name || !body)) {
      setInvalid(true);
      return;
    }
    save.mutate(
      { name, body },
      {
        onSuccess: () => {
          close();
          notify(deleting ? 'Шаблон удалён' : 'Шаблон сохранён');
        },
      },
    );
  }
  return (
    <AdminModal
      title={
        deleting ? 'Удалить шаблон?' : item ? 'Изменить шаблон' : 'Новый шаблон'
      }
      busy={busy}
      close={close}
    >
      <form
        className='grid min-w-0 gap-4 text-sm'
        onSubmit={submit}
        onChange={() => setInvalid(false)}
      >
        {deleting ? (
          <p className='leading-6 wrap-anywhere'>
            «{item?.name}» исчезнет из списка. Уже отправленные ответы
            сохранятся.
          </p>
        ) : (
          <>
            <label>
              Название шаблона
              <input
                name='name'
                maxLength={80}
                required
                className={inputStyle}
                defaultValue={item?.name}
                disabled={busy || stale}
              />
            </label>
            <label>
              Текст сообщения
              <textarea
                name='body'
                rows={6}
                maxLength={1000}
                required
                className={inputStyle}
                defaultValue={item?.body}
                disabled={busy || stale}
              />
            </label>
            <p className='text-xs leading-5 text-slate-400'>
              Шаблон доступен всем суперадминам. Не добавляйте личные данные или
              внутренние заметки.
            </p>
          </>
        )}
        {(invalid || save.error) && (
          <p role='alert' className='text-rose-300'>
            {invalid ? 'Заполните название и текст.' : saveError(save.error)}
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
            Отмена
          </button>
          {!stale && (
            <button
              type='submit'
              disabled={busy}
              className={
                deleting ? softButton + ' text-rose-300' : primaryButton
              }
            >
              {deleting ? 'Удалить шаблон' : 'Сохранить шаблон'}
            </button>
          )}
        </div>
      </form>
    </AdminModal>
  );
}

export default function Templates({ notify }: { notify: Notify }) {
  const list = useTemplates();
  const [edit, setEdit] = useState<Edit | null>(null);
  return (
    <section className='grid min-w-0 gap-4' aria-label='Шаблоны решений'>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <p className='max-w-xl text-sm leading-6 text-slate-400'>
          Сообщения для участников. Перед отправкой вы сможете дополнить текст
          или изменить его.
        </p>
        <button
          type='button'
          className={primaryButton}
          onClick={() => setEdit({ action: 'create' })}
        >
          <LuPlus aria-hidden />
          Создать шаблон
        </button>
      </div>
      {list.isError ? (
        <div role='alert' className={card}>
          Не удалось загрузить шаблоны.
          <button
            type='button'
            className={softButton}
            onClick={() => void list.refetch()}
          >
            Повторить
          </button>
        </div>
      ) : !list.data ? (
        <Bone className='h-36 rounded-2xl' />
      ) : !list.data.length ? (
        <p role='status' className={card}>
          Пока нет шаблонов.
        </p>
      ) : (
        <ul className='grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2'>
          {list.data.map((item) => (
            <li
              className={card + ' grid-rows-[auto_1fr_auto] wrap-anywhere'}
              key={item.id}
            >
              <h3 className='font-semibold'>{item.name}</h3>
              <p className='text-sm leading-6 whitespace-pre-line text-slate-300'>
                {item.body}
              </p>
              <div className='flex flex-wrap gap-2'>
                <button
                  type='button'
                  className={softButton}
                  aria-label={'Изменить шаблон «' + item.name + '»'}
                  onClick={() => setEdit({ action: 'edit', item })}
                >
                  Изменить
                </button>
                <button
                  type='button'
                  className={softButton + ' text-rose-300'}
                  aria-label={'Удалить шаблон «' + item.name + '»'}
                  onClick={() => setEdit({ action: 'delete', item })}
                >
                  Удалить
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {edit && (
        <TemplateDialog
          edit={edit}
          close={() => setEdit(null)}
          notify={notify}
        />
      )}
    </section>
  );
}
