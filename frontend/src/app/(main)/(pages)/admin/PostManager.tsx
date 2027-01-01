import { type FormEvent, useRef, useState } from 'react';
import {
  LuArrowLeft,
  LuCircleCheck,
  LuExternalLink,
  LuEye,
  LuEyeOff,
  LuFiles,
  LuFlag,
  LuFolderInput,
  LuFolderOpen,
  LuHash,
  LuHistory,
  LuLock,
  LuLockOpen,
  LuMessageSquare,
  LuPin,
  LuPinOff,
} from 'react-icons/lu';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { ListResults, SearchBox, useListSearch } from './AdminCollection';
import { AdminModal, inputStyle } from './AdminModal';
import { AdminTabs, AdminTitle } from './AdminTitle';
import BatchDialog from './BatchDialog';
import ContentDirectory from './ContentDirectory';
import ContentHistory from './ContentHistory';
import {
  ActivityCounts,
  ContentFilters,
  ContentTable,
  MaterialMeta,
  MaterialStatus,
  type PostFilter,
  type Visibility,
} from './ContentTable';
import {
  errorCode,
  invalidateForum,
  saveError,
  type Tab,
  useAdminQueries,
} from './model';
import { selectStyle, softButton } from './userModel';

import { categoryLabel } from '@/entities/category';

import {
  type AdminCategory,
  type AdminPost,
  type AdminPostEdit,
  adminPostEdit,
  adminPostsList,
  type AdminSelection,
  type AdminTarget,
} from '@/shared/api/generated';
import { AppRouter } from '@/shared/config/app-router';
import { cn } from '@/shared/lib/classNames';
import { ProfileAvatar } from '@/shared/ui';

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

const sections = [
  'Посты',
  'Комментарии',
  'Категории',
  'Теги',
  'История действий',
] as const;
type Section = (typeof sections)[number];
const icons = {
  Посты: LuFiles,
  Комментарии: LuMessageSquare,
  Категории: LuFolderOpen,
  Теги: LuHash,
  'История действий': LuHistory,
};
const perPage = 6;
const actionStyle =
  'flex min-h-[76px] items-center gap-3 rounded-[11px] border border-[#292d3f] bg-[#121521] px-4 py-2 text-left font-semibold enabled:hover:border-[#7143b6] disabled:opacity-50';
const block =
  'min-w-0 overflow-hidden rounded-2xl border border-[#292d3f] bg-[#151925]';

function MaterialDetails({
  item,
  categories,
  back,
  edit,
  preview,
  history,
}: {
  item: AdminPost;
  categories: AdminCategory[];
  back: () => void;
  edit: (action: Edit['action']) => void;
  preview: (request: AdminSelection) => void;
  history: () => void;
}) {
  const comment = !!item.commentId;
  const id = item.commentId ?? item.id;
  const subject = comment ? 'комментарий' : 'пост';
  const category = categories.find((c) => c.id === item.categoryId);
  const actions: Edit['action'][] =
    comment || item.hidden
      ? []
      : [
          'move',
          item.pinned ? 'unpin' : 'pin',
          item.locked ? 'unlock' : 'lock',
        ];
  const target: AdminTarget = {
    kind: comment ? 'comment' : 'post',
    id,
    revision: item.revision,
  };
  return (
    <div>
      <button
        type='button'
        onClick={back}
        className='mb-3 inline-flex min-h-11 items-center gap-2 text-[17px] font-semibold text-[#c1a1ff] hover:text-white'
      >
        <LuArrowLeft size={19} aria-hidden />
        {comment ? 'Все комментарии' : 'Все посты'}
      </button>
      <div className='grid min-w-0 gap-5 xl:grid-cols-[minmax(0,952fr)_minmax(0,555fr)]'>
        <article className={block}>
          <div className='flex min-h-[100px] flex-wrap items-center gap-4 border-b border-[#292d3f] px-5 py-4 sm:px-7'>
            <ProfileAvatar
              authorName={item.author}
              avatarUrl={item.avatarUrl}
              width={46}
              height={46}
              className='size-[46px]'
            />
            <div className='min-w-0 grow'>
              <p className='text-[17px] font-semibold wrap-anywhere'>
                {item.author}
              </p>
              <MaterialMeta item={item} />
            </div>
            <MaterialStatus item={item} />
          </div>
          <div className='grid gap-5 border-b border-[#292d3f] px-5 py-6 sm:px-7'>
            <h2 className='text-[24px] leading-[38px] font-semibold wrap-anywhere'>
              {item.title}
            </h2>
            <p className='text-[17px] leading-[27px] wrap-anywhere whitespace-pre-wrap text-[#b7bbd0] xl:min-h-36'>
              {item.excerpt}
              {item.excerpt && Array.from(item.excerpt).length >= 2000
                ? '…'
                : ''}
            </p>
            <div className='flex flex-wrap gap-3 text-sm font-semibold text-[#c1a1ff]'>
              {category && (
                <span className='rounded-lg bg-[#c1a1ff]/10 px-3 py-1'>
                  {categoryLabel(category.name)}
                </span>
              )}
              {item.tags?.map((tag) => (
                <span
                  key={tag}
                  className='rounded-lg bg-[#c1a1ff]/10 px-3 py-1 wrap-anywhere'
                >
                  #{tag}
                </span>
              ))}
            </div>
            <ActivityCounts item={item} full />
            {!item.hidden && (
              <Link
                href={
                  AppRouter.posts.getRoute(String(item.id)) +
                  (comment ? '#comment-' + id : '')
                }
                target='_blank'
                rel='noopener noreferrer'
                className='inline-flex min-h-10 items-center gap-2 text-[#c1a1ff] hover:underline'
              >
                Открыть {subject} в новой вкладке{' '}
                <LuExternalLink aria-hidden size={16} />
              </Link>
            )}
          </div>
          {item.reportId && (
            <div className='m-5 grid gap-4 rounded-xl border border-[#292d3f] bg-[#101320] p-5 sm:m-7'>
              <h3 className='flex items-center gap-2 text-lg font-semibold'>
                <LuFlag aria-hidden className='text-[#f2b769]' />
                Жалоба № {item.reportId}
              </h3>
              <p className='wrap-anywhere whitespace-pre-wrap text-[#b7bbd0]'>
                {item.reportReason}
              </p>
            </div>
          )}
        </article>
        <div className={block}>
          <h2 className='border-b border-[#292d3f] px-6 py-5 text-[21px] font-semibold'>
            Действия с материалом
          </h2>
          <div className='grid gap-3 p-4 sm:p-6'>
            {item.reportId && !item.hidden && (
              <button
                type='button'
                className={actionStyle}
                onClick={() =>
                  preview({
                    action: 'dismiss',
                    targets: [
                      {
                        kind: 'report',
                        id: item.reportId!,
                        revision: item.reportId!,
                      },
                    ],
                  })
                }
              >
                <LuCircleCheck aria-hidden className='text-[#62dbaf]' />
                <span className='grid gap-1'>
                  Оставить доступным
                  <span className='text-sm font-medium text-[#a2a9c0]'>
                    Отклонить жалобу № {item.reportId}
                  </span>
                </span>
              </button>
            )}
            <button
              type='button'
              className={actionStyle}
              onClick={() =>
                preview({
                  action: item.hidden ? 'restore' : 'hide',
                  targets: [target],
                })
              }
            >
              {item.hidden ? (
                <LuEye aria-hidden className='text-[#62dbaf]' />
              ) : (
                <LuEyeOff aria-hidden className='text-[#fa829c]' />
              )}
              <span className='grid gap-1'>
                {item.hidden ? 'Восстановить' : 'Скрыть'} {subject}
                <span className='text-sm font-medium text-[#a2a9c0]'>
                  {item.hidden
                    ? 'Вернуть доступ к материалу'
                    : 'Указать причину и уведомить автора'}
                </span>
              </span>
            </button>
            {actions.map((action) => {
              const [label, , , Icon] = commands[action];
              return (
                <button
                  key={action}
                  type='button'
                  disabled={action === 'move' && categories.length < 2}
                  onClick={() => edit(action)}
                  className={actionStyle}
                >
                  <Icon size={18} aria-hidden className='text-[#c1a1ff]' />
                  {label}
                </button>
              );
            })}
            <button
              type='button'
              onClick={history}
              className='mt-4 flex min-h-[50px] items-center justify-center gap-2 rounded-[10px] border border-[#353a4c] bg-[#1c2130] font-semibold hover:border-[#7143b6]'
            >
              <LuHistory aria-hidden />
              Журнал действий
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function Materials({
  categories,
  comments,
  initialSearch,
  initialCategory,
  history,
}: {
  categories: AdminCategory[];
  comments: boolean;
  initialSearch?: string;
  initialCategory: string;
  history: () => void;
}) {
  const { key, privateQuery, viewerId } = useAdminQueries();
  const initialId =
    initialSearch && /^\d+$/.test(initialSearch)
      ? Number(initialSearch)
      : undefined;
  const search = useListSearch(initialId ? '#' + initialId : initialSearch);
  const [state, setState] = useState<PostFilter>('');
  const [category, setCategory] = useState(initialCategory);
  const [visibility, setVisibility] = useState<Visibility>('all');
  const [oldest, setOldest] = useState(false);
  const [selected, setSelected] = useState<number | undefined>(initialId);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [preview, setPreview] = useState<AdminSelection>();
  const [notice, setNotice] = useState('');
  function reset() {
    search.setPage(1);
    setSelected(undefined);
    setNotice('');
  }
  const query = {
    q: search.query || undefined,
    state: state || undefined,
    categoryId: category === '' ? undefined : Number(category),
    page: search.page,
    limit: perPage,
    kind: comments ? ('comment' as const) : ('post' as const),
    visibility,
    oldest,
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
  const selectedItem = list.data?.items.find(
    (i) => (i.commentId ?? i.id) === selected,
  );
  const showDetails = !!selectedItem && !list.error;
  const table = list.data && (
    <ContentTable
      data={list.data}
      categories={categories}
      comments={comments}
      open={(item) => {
        setSelected(item.commentId ?? item.id);
        setNotice('');
      }}
    />
  );
  function changed(message: string) {
    setNotice(message);
    setEdit(null);
    setPreview(undefined);
    setSelected(undefined);
  }
  return (
    <section
      aria-label={comments ? 'Управление комментариями' : 'Управление постами'}
      className='grid min-w-0 gap-5'
    >
      {!showDetails && (
        <div className='flex min-w-0 flex-wrap items-center gap-x-[18px] gap-y-3'>
          <div className='grid min-h-[52px] min-w-0 grow basis-[290px] 2xl:max-w-[467px] [&_input]:font-medium [&_input]:placeholder:text-[#a2a9c0] [&>div]:rounded-[11px] [&>div]:border-[#35394c] [&>div]:bg-[#101320]'>
            <SearchBox
              search={search}
              placeholder={
                comments
                  ? 'Текст комментария или автор'
                  : 'Заголовок, текст или тег'
              }
            />
          </div>
          <ContentFilters
            data={search.waiting ? undefined : list.data}
            visibility={visibility}
            select={(v) => {
              setVisibility(v);
              reset();
            }}
            oldest={oldest}
            sort={() => {
              setOldest(!oldest);
              reset();
            }}
            categories={categories}
            state={state}
            changeState={(s) => {
              setState(s);
              reset();
            }}
            category={category}
            changeCategory={(c) => {
              setCategory(c);
              reset();
            }}
          />
        </div>
      )}
      {notice && (
        <p role='status' className='text-sm text-emerald-300'>
          {notice}
        </p>
      )}
      {showDetails ? (
        <MaterialDetails
          item={selectedItem}
          categories={categories}
          back={() => {
            setSelected(undefined);
            if (initialId && search.term === '#' + initialId)
              search.setTerm('');
          }}
          history={history}
          edit={(action) => setEdit({ action, post: selectedItem })}
          preview={setPreview}
        />
      ) : list.data?.total === 0 &&
        !search.waiting &&
        !list.error &&
        search.page === 1 ? (
        table
      ) : (
        <ListResults
          search={search}
          perPage={perPage}
          total={list.data?.total}
          error={list.error}
          retry={() => void list.refetch()}
        >
          {table}
        </ListResults>
      )}
      {edit && (
        <PostDialog
          edit={edit}
          categories={categories}
          close={() => setEdit(null)}
          changed={changed}
        />
      )}
      {preview && (
        <BatchDialog
          request={preview}
          close={() => setPreview(undefined)}
          done={(action) =>
            changed(
              action === 'hide'
                ? 'Материал скрыт'
                : action === 'restore'
                  ? 'Материал восстановлен'
                  : 'Жалоба отклонена',
            )
          }
        />
      )}
    </section>
  );
}

export default function PostManager({
  categories,
  initialSearch,
  navigate,
}: {
  categories: AdminCategory[];
  initialSearch?: string;
  navigate: (tab: Tab) => void;
}) {
  const [tab, setTab] = useState<Section>('Посты');
  const [category, setCategory] = useState('');
  const [query, setQuery] = useState(initialSearch);
  function change(next: Section) {
    if (next === tab) return;
    setCategory('');
    setQuery('');
    setTab(next);
  }
  return (
    <div className='min-w-0 text-[#f8f9fe]'>
      <AdminTitle title='Управление контентом' />
      <AdminTabs
        items={sections}
        value={tab}
        onChange={change}
        icons={icons}
        label='Разделы контента'
      />
      {tab === 'Посты' || tab === 'Комментарии' ? (
        <Materials
          key={tab}
          categories={categories}
          initialCategory={category}
          initialSearch={query}
          comments={tab === 'Комментарии'}
          history={() => navigate('journal')}
        />
      ) : tab === 'История действий' ? (
        <ContentHistory />
      ) : (
        <ContentDirectory
          key={tab}
          categories={categories}
          tags={tab === 'Теги'}
          manage={() => navigate('categories')}
          browse={(entry) => {
            change('Посты');
            setCategory(String(entry.id));
          }}
        />
      )}
    </div>
  );
}
