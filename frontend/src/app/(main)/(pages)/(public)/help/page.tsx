'use client';
import { Suspense, useState } from 'react';
import {
  LuArrowLeft,
  LuArrowUpRight,
  LuBookOpen,
  LuSearch,
} from 'react-icons/lu';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useMutation, useQuery } from '@tanstack/react-query';

import { useViewerId } from '@/entities/session';
import { articleUrl, DocumentContent } from '@/entities/site-document';

import {
  siteHelpGet,
  siteHelpList,
  siteHelpVote,
  type SitePublicDocument,
} from '@/shared/api/generated';
import { moderationAvailable } from '@/shared/config/admin';
import { AppRouter } from '@/shared/config/app-router';
import { useSiteSettings } from '@/shared/config/site-settings';
import { cn } from '@/shared/lib/classNames';
import { Bone, Button, Container, Tile } from '@/shared/ui';

const linkStyle = 'text-violet-300 hover:underline';
const button =
  'inline-flex min-h-11 items-center gap-2 rounded-xl border border-white/15 px-4 py-2 text-sm enabled:hover:bg-white/5 disabled:opacity-50';
const searchField =
  'bg-dark-0e min-h-12 min-w-0 rounded-xl border border-white/15 px-4 outline-none focus:border-violet-400';

function Vote({ item }: { item: SitePublicDocument }) {
  const viewerId = useViewerId();
  const vote = useMutation({
    retry: false,
    gcTime: 0,
    networkMode: 'always',
    mutationFn: async (helpful: boolean) => {
      await siteHelpVote({
        path: { documentId: item.id },
        body: { versionId: item.versionId, helpful },
        throwOnError: true,
      });
      return helpful;
    },
  });
  if (viewerId === undefined) return null;
  if (!viewerId)
    return (
      <p className='text-sm'>
        <Link
          href={AppRouter.auth.login + '&from=help-' + item.id}
          className={linkStyle}
        >
          Войдите
        </Link>
        , чтобы оценить статью.
      </p>
    );
  return (
    <div className='flex flex-wrap items-center gap-3 text-sm'>
      <span>Статья помогла?</span>
      {[true, false].map((helpful) => (
        <button
          type='button'
          key={String(helpful)}
          aria-pressed={vote.data === helpful}
          className={cn(
            button,
            vote.data === helpful && 'border-violet-400 bg-violet-400/15',
          )}
          disabled={vote.isPending}
          onClick={() => vote.mutate(helpful)}
        >
          {helpful ? 'Да' : 'Нет'}
        </button>
      ))}
      {vote.isSuccess && (
        <span role='status' className='text-emerald-200'>
          Спасибо за оценку!
        </span>
      )}
      {vote.error && (
        <span role='alert'>
          Не удалось сохранить оценку. Обновите статью и попробуйте ещё раз.
        </span>
      )}
    </div>
  );
}

function Article({ id }: { id: number }) {
  const data = useQuery({
    queryKey: ['help-article', id],
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const result = await siteHelpGet({
        path: { documentId: id },
        signal,
        cache: 'no-store',
      });
      if (result.response?.status === 404) return null;
      if (!result.data) throw new Error('Article unavailable');
      return result.data;
    },
  });
  const item = data.data;
  return (
    <>
      <Link
        href={AppRouter.help}
        className={linkStyle + ' flex w-fit items-center gap-2'}
      >
        <LuArrowLeft aria-hidden />
        Все статьи
      </Link>
      {data.isPending ? (
        <Bone className='h-52 rounded-2xl' />
      ) : data.error ? (
        <p role='alert'>
          Не удалось загрузить статью.{' '}
          <button
            type='button'
            className={linkStyle}
            onClick={() => void data.refetch()}
          >
            Повторить
          </button>
        </p>
      ) : !item ? (
        <p role='status'>Эта статья недоступна.</p>
      ) : (
        <Tile size='xl' className='grid min-w-0 gap-6'>
          <h1 className='text-3xl font-semibold wrap-anywhere'>{item.title}</h1>
          <time dateTime={item.publishedAt} className='text-sm text-slate-400'>
            Опубликовано{' '}
            {new Date(item.publishedAt).toLocaleDateString('ru-RU')}
          </time>
          <DocumentContent text={item.body} />
          <div className='border-t border-white/10 pt-5'>
            <Vote key={item.versionId} item={item} />
          </div>
        </Tile>
      )}
    </>
  );
}

function KnowledgeBase() {
  const params = useSearchParams();
  const article = Number(params.get('article'));
  const [term, setTerm] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [categoryId, setCategory] = useState<number>();
  const limit = 10;
  const open =
    Number.isSafeInteger(article) && article > 0 && article <= 2147483647;
  const query = { q: q || undefined, page, limit, categoryId };
  const list = useQuery({
    enabled: !open,
    queryKey: ['help-list', query],
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) =>
      (
        await siteHelpList({
          query,
          signal,
          cache: 'no-store',
          throwOnError: true,
        })
      ).data,
  });
  if (open) return <Article id={article} />;
  const data = list.data;
  const pages = Math.ceil((data?.total ?? 0) / limit);
  return (
    <>
      <h1 className='flex items-center gap-3 text-3xl font-semibold sm:text-4xl'>
        <LuBookOpen aria-hidden className='size-8 text-violet-300' />
        База знаний
      </h1>
      <form
        role='search'
        className='grid min-w-0 gap-3 sm:grid-cols-[minmax(0,1fr)_auto]'
        onSubmit={(event) => {
          event.preventDefault();
          setQ(term.trim());
          setPage(1);
        }}
      >
        <input
          type='search'
          maxLength={100}
          aria-label='Поиск по базе знаний'
          placeholder='Что вы хотите узнать?'
          value={term}
          className={searchField}
          onChange={(event) => {
            setTerm(event.target.value);
            if (!event.target.value) {
              setQ('');
              setPage(1);
            }
          }}
        />
        <Button color='purple' className='gap-2' type='submit'>
          <LuSearch aria-hidden />
          Найти
        </Button>
      </form>
      {list.error ? (
        <p role='alert'>
          Не удалось загрузить статьи.{' '}
          <button
            type='button'
            className={linkStyle}
            onClick={() => void list.refetch()}
          >
            Повторить
          </button>
        </p>
      ) : !data ? (
        <Bone className='h-64 rounded-2xl' />
      ) : (
        <>
          <div
            className='flex flex-wrap gap-2'
            role='group'
            aria-label='Категории базы знаний'
          >
            {[{ id: 0, name: 'Все статьи' }, ...data.categories].map(
              (category) => (
                <button
                  type='button'
                  key={category.id}
                  aria-pressed={category.id === (categoryId ?? 0)}
                  className={cn(
                    button,
                    'wrap-anywhere',
                    category.id === (categoryId ?? 0) &&
                      'border-violet-400 bg-violet-400/10 text-violet-100',
                  )}
                  onClick={() => {
                    setCategory(category.id || undefined);
                    setPage(1);
                  }}
                >
                  {category.name}
                </button>
              ),
            )}
          </div>
          {data.items.length ? (
            <ul className='bg-dark-1b divide-y divide-white/10 overflow-hidden rounded-2xl border border-white/10'>
              {data.items.map((item) => (
                <li key={item.id}>
                  <Link
                    href={articleUrl(item.id)}
                    className='group flex items-center justify-between gap-4 px-5 py-5 hover:bg-white/[0.03] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-violet-400 sm:px-7'
                  >
                    <div className='grid min-w-0 gap-1 wrap-anywhere'>
                      <span className='text-sm text-slate-400'>
                        {
                          data.categories.find(
                            (category) => category.id === item.categoryId,
                          )?.name
                        }
                      </span>
                      <span className='text-lg font-semibold group-hover:text-violet-200'>
                        {item.title}
                      </span>
                    </div>
                    <LuArrowUpRight
                      aria-hidden
                      size={19}
                      className='shrink-0 text-violet-300'
                    />
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p role='status'>
              {q || categoryId
                ? 'Статей не найдено. Измените запрос или категорию.'
                : 'Пока нет опубликованных статей.'}
            </p>
          )}
          {(pages > 1 || page > 1) && (
            <nav
              aria-label='Страницы базы знаний'
              className='flex items-center justify-center gap-4 text-sm'
            >
              <button
                type='button'
                className={button}
                disabled={page <= 1}
                onClick={() => setPage(page - 1)}
              >
                Назад
              </button>
              {page} из {Math.max(page, pages)}
              <button
                type='button'
                className={button}
                disabled={page >= pages}
                onClick={() => setPage(page + 1)}
              >
                Далее
              </button>
            </nav>
          )}
        </>
      )}
    </>
  );
}

export default function HelpPage() {
  const site = useSiteSettings();
  return (
    <Container className='mx-auto grid w-full max-w-4xl min-w-0 gap-6 py-10 md:py-14'>
      {!moderationAvailable() ? (
        <p>Раздел пока недоступен.</p>
      ) : (
        <>
          <Suspense fallback={<Bone className='h-64 rounded-2xl' />}>
            <KnowledgeBase />
          </Suspense>
          {site.support && (
            <p className='text-slate-300'>
              Остались вопросы?{' '}
              <Link href={AppRouter.support} className={linkStyle}>
                Написать в поддержку
              </Link>
            </p>
          )}
        </>
      )}
    </Container>
  );
}
