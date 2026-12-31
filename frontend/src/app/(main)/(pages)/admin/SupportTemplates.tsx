import { type FormEvent, useState } from 'react';
import { LuPlus } from 'react-icons/lu';
import { useQuery } from '@tanstack/react-query';

import { AdminModal, inputStyle } from './AdminModal';
import { errorCode, saveError, useAdminQueries } from './model';
import {
  card,
  type Notify,
  primaryButton,
  useModerationWrite,
} from './moderationModel';
import { softButton } from './userModel';

import {
  type SupportTemplate,
  supportTemplates,
  supportTemplateSave,
} from '@/shared/api/generated';

export function useSupportTemplates() {
  const { key, privateQuery } = useAdminQueries();
  return useQuery({
    ...privateQuery,
    queryKey: [...key, 'support-templates'],
    queryFn: async ({ signal }) =>
      (
        await supportTemplates({
          signal,
          throwOnError: true,
          cache: 'no-store',
        })
      ).data.items,
  });
}

type Edit = { template: SupportTemplate; remove?: boolean };

function TemplateDialog({
  template,
  remove,
  close,
  notify,
}: Edit & { close: () => void; notify: Notify }) {
  const save = useModerationWrite(async (body: SupportTemplate) =>
    supportTemplateSave({ body: { ...body, remove }, throwOnError: true }),
  );
  const stale = errorCode(save.error) === 'admin_state_changed';
  const [invalid, setInvalid] = useState(false);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (stale || save.isPending) return;
    const fields = new FormData(event.currentTarget);
    const title = String(fields.get('title') ?? template.title).trim();
    const body = String(fields.get('body') ?? template.body).trim();
    if (!title || !body) {
      setInvalid(true);
      return;
    }
    save.mutate(
      { ...template, title, body },
      {
        onSuccess: () => {
          close();
          notify(remove ? 'Шаблон удалён' : 'Шаблон сохранён');
        },
      },
    );
  }
  return (
    <AdminModal
      title={
        remove
          ? 'Удалить шаблон'
          : template.id
            ? 'Изменить шаблон'
            : 'Новый шаблон'
      }
      close={close}
      busy={save.isPending}
    >
      <form
        onSubmit={submit}
        onChange={() => setInvalid(false)}
        className='grid gap-4 text-sm'
      >
        {remove ? (
          <p className='wrap-anywhere'>
            Удалить шаблон «{template.title}»? Отправленные ответы сохранятся.
          </p>
        ) : (
          <>
            <label>
              Название шаблона
              <input
                name='title'
                required
                maxLength={100}
                defaultValue={template.title}
                pattern='.*\S.*'
                className={inputStyle}
              />
            </label>
            <label>
              Текст ответа
              <textarea
                name='body'
                required
                maxLength={4000}
                defaultValue={template.body}
                rows={7}
                className={inputStyle}
              />
            </label>
          </>
        )}
        {invalid && (
          <p role='alert' className='text-rose-200'>
            Заполните название и текст шаблона.
          </p>
        )}
        {save.error && (
          <p role='alert' className='text-rose-200'>
            {saveError(save.error)}
          </p>
        )}
        <div className='flex flex-wrap justify-end gap-2'>
          <button
            type='button'
            data-cancel
            onClick={close}
            disabled={save.isPending}
            className={softButton}
          >
            Отмена
          </button>
          <button
            type='submit'
            disabled={save.isPending || stale}
            className={primaryButton}
          >
            {remove ? 'Удалить' : 'Сохранить шаблон'}
          </button>
        </div>
      </form>
    </AdminModal>
  );
}

export default function SupportTemplates({
  manage,
  notify,
}: {
  manage: boolean;
  notify: Notify;
}) {
  const list = useSupportTemplates();
  const [dialog, setDialog] = useState<Edit>();
  if (list.error)
    return (
      <p role='alert'>
        Не удалось загрузить шаблоны.{' '}
        <button
          type='button'
          className={softButton}
          onClick={() => void list.refetch()}
        >
          Повторить
        </button>
      </p>
    );
  if (!list.data) return <p role='status'>Загрузка шаблонов…</p>;
  return (
    <section aria-label='Шаблоны поддержки' className='grid gap-4'>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <p className='text-sm text-slate-300'>
          Вставьте шаблон в ответ на обращение и отредактируйте текст перед
          отправкой.
        </p>
        {manage && (
          <button
            type='button'
            className={primaryButton}
            onClick={() =>
              setDialog({
                template: { id: 0, revision: 0, title: '', body: '' },
              })
            }
          >
            <LuPlus aria-hidden />
            Создать шаблон
          </button>
        )}
      </div>
      {!list.data.length && (
        <p role='status' className={card}>
          Пока нет шаблонов ответов.
        </p>
      )}
      <div className='grid gap-4 lg:grid-cols-2'>
        {list.data.map((template) => (
          <article
            key={template.id}
            className={card + ' content-start wrap-anywhere'}
          >
            <h2 className='text-lg font-semibold'>{template.title}</h2>
            <p className='max-h-64 overflow-auto text-sm whitespace-pre-wrap text-slate-300'>
              {template.body}
            </p>
            {manage && (
              <div className='flex flex-wrap gap-2'>
                <button
                  type='button'
                  className={softButton}
                  onClick={() => setDialog({ template })}
                  aria-label={'Изменить шаблон ' + template.title}
                >
                  Изменить
                </button>
                <button
                  type='button'
                  className={softButton + ' text-rose-200'}
                  onClick={() => setDialog({ template, remove: true })}
                  aria-label={'Удалить шаблон ' + template.title}
                >
                  Удалить
                </button>
              </div>
            )}
          </article>
        ))}
      </div>
      {dialog && (
        <TemplateDialog
          {...dialog}
          close={() => setDialog(undefined)}
          notify={notify}
        />
      )}
    </section>
  );
}
