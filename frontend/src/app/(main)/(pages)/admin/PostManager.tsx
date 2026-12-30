import { type FormEvent, useRef, useState } from 'react';
import {
  LuExternalLink,
  LuFolderInput,
  LuLock,
  LuLockOpen,
  LuPin,
  LuPinOff,
} from 'react-icons/lu';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { ListResults, SearchBox, useListSearch } from './AdminCollection';
import { AdminModal, inputStyle } from './AdminModal';
import {
  errorCode,
  invalidateForum,
  pageSize,
  saveError,
  useAdminQueries,
} from './model';
import { accountDate, selectStyle, softButton } from './userModel';

import { categoryLabel } from '@/entities/category';
import { PostBadges } from '@/entities/post';

import {
  type AdminCategory,
  type AdminPost,
  type AdminPostEdit,
  adminPostEdit,
  adminPostsList,
} from '@/shared/api/generated';
import { AppRouter } from '@/shared/config/app-router';
import { cn } from '@/shared/lib/classNames';

const commands = {
  move: ['Перенести', 'Перенести пост', 'Пост перенесён', LuFolderInput],
  lock: [
    'Закрыть обсуждение',
    'Закрыть обсуждение',
    'Обсуждение закрыто',
    LuLock,
  ],
  unlock: [
    'Открыть обсуждение',
    'Открыть обсуждение',
    'Обсуждение открыто',
    LuLockOpen,
  ],
  pin: ['Закрепить', 'Закрепить пост', 'Пост закреплён', LuPin],
  unpin: ['Открепить', 'Открепить пост', 'Пост откреплён', LuPinOff],
} as const;
const effect = {
  move: 'Ссылка на пост, комментарии и реакции сохранятся.',
  lock: 'Читать обсуждение по-прежнему можно. Добавлять комментарии и ответы будет нельзя.',
  unlock: 'Участники снова смогут оставлять комментарии и ответы.',
  pin: 'Пост появится в начале ленты новых публикаций форума и своего раздела.',
  unpin: 'Пост вернётся на своё место в ленте по дате публикации.',
};
type Edit = { post: AdminPost; action: AdminPostEdit['action'] };

function PostDialog({
  edit,
  categories,
  close,
  changed,
}: {
  edit: Edit;
  categories: AdminCategory[];
  close: () => void;
  changed: (notice: string) => void;
}) {
  const { key } = useAdminQueries();
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [stale, setStale] = useState(false);
  const sending = useRef(false);
  const { action, post } = edit;
  const [, title, done] = commands[action];
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (stale || sending.current) return;
    const fields = new FormData(event.currentTarget);
    const note = String(fields.get('note') ?? '').trim();
    if (!note) return setError('Укажите причину решения.');
    const body: AdminPostEdit = { revision: post.revision, action, note };
    if (action === 'move') {
      if (!fields.get('dest')) return setError('Выберите раздел.');
      body.categoryId = Number(fields.get('dest'));
    }
    setError('');
    sending.current = true;
    setBusy(true);
    try {
      await adminPostEdit({
        path: { postId: post.id },
        body,
        throwOnError: true,
      });
      invalidateForum(client);
      await client.invalidateQueries({ queryKey: key });
      changed(done);
    } catch (e) {
      if (['admin_state_changed', 'admin_forbidden'].includes(errorCode(e))) {
        setStale(true);
        void client.invalidateQueries({ queryKey: key });
      }
      setError(saveError(e));
    } finally {
      setBusy(false);
      sending.current = false;
    }
  }
  return (
    <AdminModal title={title} busy={busy} close={close}>
      <form
        className='grid gap-5 text-sm'
        onSubmit={submit}
        onChange={() => {
          if (!stale) setError('');
        }}
      >
        <div className='grid gap-2'>
          <p className='font-semibold wrap-anywhere text-violet-200'>
            №{post.id} · {post.title}
          </p>
          <p className='leading-6 text-slate-300'>{effect[action]}</p>
        </div>
        {action === 'move' && (
          <label className='grid gap-2 font-medium'>
            Новый раздел
            <select
              name='dest'
              defaultValue=''
              disabled={busy || stale}
              className={cn(selectStyle, 'min-w-0')}
            >
              <option disabled value=''>
                Выберите раздел
              </option>
              {categories
                .filter((c) => c.id !== post.categoryId)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {categoryLabel(c.name)}
                  </option>
                ))}
            </select>
          </label>
        )}
        <label className='font-medium'>
          Причина решения
          <textarea
            rows={3}
            maxLength={1000}
            name='note'
            className={inputStyle}
            disabled={busy || stale}
          />
        </label>
        {error && (
          <p role='alert' className='text-rose-300'>
            {error}
          </p>
        )}
        <div className='flex flex-wrap-reverse justify-end gap-3'>
          <button
            className={softButton}
            type='button'
            onClick={close}
            disabled={busy}
          >
            {stale ? 'Вернуться к списку' : 'Отмена'}
          </button>
          {!stale && (
            <button
              type='submit'
              disabled={busy}
              className='bg-purple-67 min-h-11 rounded-xl px-5 font-semibold hover:bg-violet-600 disabled:opacity-60'
            >
              {busy ? 'Сохранение…' : title}
            </button>
          )}
        </div>
      </form>
    </AdminModal>
  );
}

export default function PostManager({
  categories,
}: {
  categories: AdminCategory[];
}) {
  const { key, privateQuery, viewerId } = useAdminQueries();
  const search = useListSearch();
  const [state, setState] = useState<'' | 'locked' | 'pinned'>('');
  const [category, setCategory] = useState('');
  const [edit, setEdit] = useState<Edit | null>(null);
  const [notice, setNotice] = useState('');
  const query = {
    q: search.query || undefined,
    state: state || undefined,
    categoryId: category === '' ? undefined : Number(category),
    page: search.page,
    limit: pageSize,
  };
  const list = useQuery({
    ...privateQuery,
    queryKey: [...key, 'moderated-posts', query],
    enabled: !!viewerId && !search.waiting,
    queryFn: async ({ signal }) =>
      (
        await adminPostsList({
          signal,
          throwOnError: true,
          cache: 'no-store',
          query,
        })
      ).data,
  });
  return (
    <section aria-label='Управление постами' className='grid min-w-0 gap-5'>
      <div className='grid min-w-0 grid-cols-2 gap-3 lg:grid-cols-[minmax(0,1fr)_230px_190px]'>
        <div className='col-span-2 grid min-w-0 lg:col-span-1'>
          <SearchBox
            search={search}
            placeholder='Название, автор или ID поста'
          />
        </div>
        <select
          aria-label='Раздел'
          className={cn(selectStyle, 'min-w-0')}
          value={category}
          onChange={(e) => {
            setCategory(e.target.value);
            search.setPage(1);
            setNotice('');
          }}
        >
          <option value=''>Все разделы</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {categoryLabel(c.name)}
            </option>
          ))}
        </select>
        <select
          aria-label='Состояние поста'
          className={cn(selectStyle, 'min-w-0')}
          value={state}
          onChange={(e) => {
            setState(e.target.value as typeof state);
            search.setPage(1);
            setNotice('');
          }}
        >
          <option value=''>Все посты</option>
          <option value='pinned'>Закреплённые</option>
          <option value='locked'>Закрытые</option>
        </select>
      </div>
      {notice && (
        <p role='status' className='text-sm text-emerald-300'>
          {notice}
        </p>
      )}
      <ListResults
        search={search}
        total={list.data?.total}
        error={list.error}
        retry={() => void list.refetch()}
      >
        <ul className='grid min-w-0 gap-3'>
          {list.data?.items.map((post) => {
            const actions: Edit['action'][] = [
              'move',
              post.pinned ? 'unpin' : 'pin',
              post.locked ? 'unlock' : 'lock',
            ];
            const section = categories.find((c) => c.id === post.categoryId);
            return (
              <li
                key={post.id}
                className='bg-dark-1b flex min-w-0 flex-wrap items-center justify-between gap-5 rounded-2xl border border-white/[0.08] p-5 sm:p-6'
              >
                <div className='grid min-w-0 flex-1 basis-96 gap-2 wrap-anywhere'>
                  <div className='flex flex-wrap items-center gap-2 text-xs'>
                    <span className='text-violet-200'>
                      {section
                        ? categoryLabel(section.name)
                        : 'Раздел №' + post.categoryId}
                    </span>
                    <PostBadges pinned={post.pinned} locked={post.locked} />
                  </div>
                  <h3 className='text-lg font-semibold'>
                    <Link
                      href={AppRouter.posts.getRoute(String(post.id))}
                      target='_blank'
                      rel='noopener noreferrer'
                      className='hover:text-violet-200'
                    >
                      {post.title}{' '}
                      <LuExternalLink
                        aria-hidden
                        className='inline size-4 text-slate-400'
                      />
                      <span className='sr-only'>Открыть в новой вкладке</span>
                    </Link>
                  </h3>
                  <p className='text-sm text-slate-400'>
                    №{post.id} · @{post.author} ·{' '}
                    <time dateTime={post.createdAt}>
                      {accountDate(post.createdAt)}
                    </time>
                  </p>
                </div>
                <div className='flex flex-wrap gap-2'>
                  {actions.map((action) => {
                    const [label, , , Icon] = commands[action];
                    return (
                      <button
                        key={action}
                        type='button'
                        disabled={action === 'move' && categories.length < 2}
                        onClick={() => {
                          setNotice('');
                          setEdit({ action, post });
                        }}
                        className={cn(softButton, 'grow px-3 sm:grow-0')}
                      >
                        <Icon size={16} aria-hidden />
                        {label}
                      </button>
                    );
                  })}
                </div>
              </li>
            );
          })}
        </ul>
      </ListResults>
      {edit && (
        <PostDialog
          edit={edit}
          categories={categories}
          close={() => setEdit(null)}
          changed={(message) => {
            setNotice(message);
            setEdit(null);
          }}
        />
      )}
    </section>
  );
}
