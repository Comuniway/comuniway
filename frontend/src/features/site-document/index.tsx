'use client';
import { useQuery } from '@tanstack/react-query';

import {
  DocumentContent,
  type PageKey,
  pageNames,
} from '@/entities/site-document';

import { siteDocumentGet } from '@/shared/api/generated';
import { moderationAvailable } from '@/shared/config/admin';
import { communityRules } from '@/shared/config/community-rules';
import { Bone, Container, Tile } from '@/shared/ui';

export function PublicDocument({ name }: { name: PageKey }) {
  const enabled = moderationAvailable();
  const page = useQuery({
    queryKey: ['public-document', name],
    retry: false,
    enabled,
    queryFn: async ({ signal }) => {
      const result = await siteDocumentGet({
        path: { key: name },
        cache: 'no-store',
        signal,
      });
      if (result.response?.status === 404) return null;
      if (!result.data) throw new Error('Document unavailable');
      return result.data;
    },
  });
  return (
    <Container className='mx-auto w-full max-w-4xl py-10 md:py-14'>
      <Tile size='xl' className='grid min-w-0 gap-6'>
        <h1 className='text-3xl font-semibold wrap-anywhere'>
          {page.data?.title ?? pageNames[name]}
        </h1>
        {!enabled ? (
          <p>Раздел пока недоступен.</p>
        ) : page.isPending ? (
          <Bone className='h-48 rounded-2xl' />
        ) : page.error ? (
          <p role='alert'>
            Не удалось загрузить страницу.{' '}
            <button
              type='button'
              className='text-violet-300 underline'
              onClick={() => void page.refetch()}
            >
              Повторить
            </button>
          </p>
        ) : page.data ? (
          <>
            <p className='text-sm text-slate-400'>
              Опубликовано{' '}
              <time dateTime={page.data.publishedAt}>
                {new Date(page.data.publishedAt).toLocaleDateString('ru-RU')}
              </time>
            </p>
            <DocumentContent text={page.data.body} />
          </>
        ) : name === 'rules' ? (
          <ul className='list-disc space-y-3 pl-5'>
            {communityRules.map((rule) => (
              <li key={rule}>{rule}</li>
            ))}
          </ul>
        ) : (
          <p>Документ ещё не опубликован.</p>
        )}
      </Tile>
    </Container>
  );
}
