import { type FormEvent, useState } from 'react';
import { LuPencil, LuPlus } from 'react-icons/lu';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { AdminModal, inputStyle } from './AdminModal';
import {
  readAdminData,
  saveError,
  TemporaryAdminError,
  useAdminQueries,
} from './model';
import {
  card,
  type Notify,
  primaryButton,
  useModerationWrite,
} from './moderationModel';
import SiteDocEditor from './SiteDocEditor';
import { accountDate, softButton } from './userModel';

import { articleUrl, pageLinks, pageNames } from '@/entities/site-document';

import {
  adminSiteDocumentGet,
  adminSiteDocuments,
  adminSiteHelpCategorySave,
  type SiteDocumentDetail,
  type SiteHelpCategory,
  type SiteHelpCategoryChange,
} from '@/shared/api/generated';
import { Bone } from '@/shared/ui';

function Categories({
  items,
  notify,
}: {
  items: SiteHelpCategory[];
  notify: Notify;
}) {
  const [edit, setEdit] = useState<SiteHelpCategoryChange>();
  const save = useModerationWrite((body: SiteHelpCategoryChange) =>
    adminSiteHelpCategorySave({ body, throwOnError: true }),
  );
  function open(data?: SiteHelpCategoryChange) {
    save.reset();
    setEdit(data);
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (save.isPending || !edit || edit.name.trim().length < 2) return;
    save.mutate(
      { ...edit, name: edit.name.trim() },
      {
        onSuccess: () => {
          open();
          notify(edit.remove ? 'Категория удалена' : 'Категория сохранена');
        },
      },
    );
  }
  return (
    <div className={card}>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <h2 className='text-lg font-semibold'>Категории базы знаний</h2>
        <button
          type='button'
          className={softButton}
          onClick={() => open({ id: 0, revision: 0, name: '', remove: false })}
        >
          <LuPlus aria-hidden />
          Новая категория
        </button>
      </div>
      {!items.length ? (
        <p className='text-sm text-slate-400'>
          Создайте категорию для первой статьи.
        </p>
      ) : (
        <div className='flex flex-wrap gap-2'>
          {items.map((item) => (
            <div
              key={item.id}
              className='flex min-w-0 items-center gap-1 rounded-xl border border-white/10 px-2 text-sm'
            >
              <span className='px-1 wrap-anywhere'>{item.name}</span>
              <button
                type='button'
                className='min-h-10 shrink-0 px-2 text-violet-200 hover:underline'
                aria-label={'Изменить категорию ' + item.name}
                onClick={() => open({ ...item, remove: false })}
              >
                <LuPencil aria-hidden />
              </button>
              <button
                type='button'
                className='min-h-10 shrink-0 px-2 text-rose-200 hover:underline'
                aria-label={'Удалить категорию ' + item.name}
                onClick={() => open({ ...item, remove: true })}
              >
                Удалить
              </button>
            </div>
          ))}
        </div>
      )}
      {edit && (
        <AdminModal
          title={
            edit.remove
              ? 'Удалить категорию'
              : edit.id
                ? 'Изменить категорию'
                : 'Новая категория'
          }
          busy={save.isPending}
          close={() => open()}
        >
          <form onSubmit={submit} className='grid gap-4 text-sm'>
            {edit.remove ? (
              <p className='wrap-anywhere'>
                Удалить «{edit.name}»? Удаление доступно, только если категорию
                не использует ни одна версия статьи.
              </p>
            ) : (
              <label>
                Название категории
                <input
                  required
                  maxLength={70}
                  value={edit.name}
                  onChange={(event) =>
                    setEdit({ ...edit, name: event.target.value })
                  }
                  className={inputStyle}
                />
              </label>
            )}
            {save.error && (
              <p role='alert' className='text-rose-200'>
                {saveError(save.error)}
              </p>
            )}
            <div className='flex justify-end gap-2'>
              <button
                type='button'
                className={softButton}
                disabled={save.isPending}
                onClick={() => open()}
                data-cancel
              >
                Отмена
              </button>
              <button
                type='submit'
                className={primaryButton}
                disabled={save.isPending || edit.name.trim().length < 2}
              >
                {edit.remove ? 'Удалить' : 'Сохранить категорию'}
              </button>
            </div>
          </form>
        </AdminModal>
      )}
    </div>
  );
}

interface Props {
  help: boolean;
  notify: Notify;
  sourceTicketId?: number;
  closeSource?: () => void;
}

export default function SiteDocuments({
  help,
  notify,
  sourceTicketId,
  closeSource,
}: Props) {
  const { key, privateQuery } = useAdminQueries();
  const client = useQueryClient();
  const [id, setId] = useState<number | undefined>(
    sourceTicketId ? 0 : undefined,
  );
  const [search, setSearch] = useState('');
  const indexKey = [...key, 'site-documents'];
  const list = useQuery({
    ...privateQuery,
    queryKey: indexKey,
    queryFn: async ({ signal }) =>
      readAdminData(
        await adminSiteDocuments({
          signal,
          cache: 'no-store',
        }),
      ),
  });
  const selected = useQuery({
    ...privateQuery,
    queryKey: [...key, 'site-document', id],
    enabled: !!id,
    // The form owns its base revision until a save or an explicit reload.
    // The list keeps polling and can warn about a newer server revision.
    staleTime: 'static',
    refetchOnReconnect: false,
    refetchInterval: false,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) =>
      readAdminData(
        await adminSiteDocumentGet({
          path: { documentId: id! },
          cache: 'no-store',
          signal,
        }),
      ),
  });
  function back() {
    if (closeSource) closeSource();
    else setId(undefined);
  }
  function saved(result: SiteDocumentDetail) {
    client.setQueryData([...key, 'site-document', result.document.id], result);
    void client.invalidateQueries({ queryKey: indexKey });
    if (closeSource) closeSource();
    else setId(result.document.id);
  }
  const unavailable = [list, selected].some(
    (query) =>
      query.isError &&
      !(query.isRefetchError && query.error instanceof TemporaryAdminError),
  );
  const issue = (list.isError || unavailable) && (
    <div role='alert' className={card}>
      Не удалось загрузить документы.
      <button
        type='button'
        className={softButton}
        onClick={() => {
          if (list.isError) void list.refetch();
          if (id && unavailable && selected.isError) void selected.refetch();
        }}
      >
        Повторить
      </button>
      {id !== undefined && unavailable && (
        <button className={softButton} type='button' onClick={back}>
          Назад
        </button>
      )}
    </div>
  );
  if (unavailable) return issue;
  if (!list.data || (!!id && !selected.data))
    return <Bone className='h-60 rounded-2xl' />;
  const { categories, items } = list.data;
  if (id !== undefined)
    return (
      <>
        {issue}
        {help && !categories.length && (
          <Categories items={categories} notify={notify} />
        )}
        <SiteDocEditor
          key={String(id) + '-' + selected.data?.document.revision}
          detail={selected.data}
          newerVersion={
            !!selected.data &&
            (items.find((row) => row.id === id)?.revision ?? 0) >
              selected.data.document.revision
          }
          refreshing={selected.isRefetching}
          reloadFailed={selected.isRefetchError}
          reload={() => void selected.refetch()}
          categories={categories}
          sourceTicketId={sourceTicketId}
          back={back}
          notify={notify}
          saved={saved}
        />
      </>
    );
  const docs = items.filter(
    (item) =>
      (item.key === 'faq') === help &&
      (!help || item.title.toLowerCase().includes(search.trim().toLowerCase())),
  );
  return (
    <section
      aria-label={help ? 'Управление базой знаний' : 'Страницы сайта'}
      className='grid min-w-0 gap-4'
    >
      {issue}
      {help && (
        <>
          <Categories items={categories} notify={notify} />
          <div className='flex flex-wrap items-center gap-3'>
            <input
              className={inputStyle + ' mt-0 min-w-48 flex-1'}
              type='search'
              aria-label='Найти статью'
              placeholder='Поиск по названию статьи'
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            <button
              type='button'
              className={primaryButton}
              disabled={!categories.length}
              onClick={() => setId(0)}
            >
              <LuPlus aria-hidden />
              Создать статью
            </button>
          </div>
        </>
      )}
      {!docs.length && (
        <p role='status' className={card}>
          {search ? 'Статьи не найдены' : 'Статей пока нет.'}
        </p>
      )}
      <div className='grid min-w-0 gap-4 xl:grid-cols-2'>
        {docs.map((doc) => (
          <article
            key={doc.id}
            className={card + ' grid-rows-[auto_1fr_auto] wrap-anywhere'}
          >
            <p className='text-sm text-slate-400'>
              {doc.key === 'faq'
                ? categories.find((item) => item.id === doc.categoryId)?.name
                : pageNames[doc.key]}{' '}
              · {accountDate(doc.updatedAt)}
            </p>
            <div className='grid content-start gap-2'>
              <h2 className='text-xl font-semibold'>{doc.title}</h2>
              <div className='flex flex-wrap gap-2 text-sm'>
                <span
                  className={
                    doc.published ? 'text-emerald-200' : 'text-slate-400'
                  }
                >
                  {doc.published ? 'Опубликовано' : 'Не опубликовано'}
                </span>
                {!!doc.draftVersionId && (
                  <span className='text-amber-200'>Есть черновик</span>
                )}
                {doc.fromSupport && (
                  <span className='text-violet-300'>Из поддержки</span>
                )}
              </div>
              {help && doc.published && (
                <p className='text-sm text-slate-300'>
                  Помогло {doc.helpful} · Не помогло {doc.unhelpful}
                </p>
              )}
            </div>
            <div className='flex flex-wrap items-center gap-3'>
              <button
                type='button'
                aria-label={'Редактировать ' + doc.title}
                className={softButton}
                onClick={() => setId(doc.id)}
              >
                <LuPencil aria-hidden />
                Редактировать
              </button>
              {doc.published && (
                <Link
                  className='text-sm text-violet-200 hover:underline'
                  target='_blank'
                  rel='noopener noreferrer'
                  href={
                    doc.key === 'faq' ? articleUrl(doc.id) : pageLinks[doc.key]
                  }
                >
                  Открыть на сайте
                </Link>
              )}
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
