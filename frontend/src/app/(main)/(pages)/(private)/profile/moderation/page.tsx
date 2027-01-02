'use client';

import { LuRefreshCw, LuScale } from 'react-icons/lu';
import { useQuery } from '@tanstack/react-query';

import AccountSection from '../../AccountSection';

import { AppealForm, DecisionSummary } from '@/entities/appeal';
import { useViewerId } from '@/entities/session';

import { myModeration } from '@/shared/api/generated';
import { myModerationQueryKey } from '@/shared/api/generated/@tanstack/react-query.gen';
import { moderationAvailable } from '@/shared/config/admin';
import {
  usePageNavigation,
  usePageNumber,
} from '@/shared/hooks/usePageNavigation';
import { Bone, Pagination, Tile } from '@/shared/ui';

const limit = 10;

export default function ModerationPage() {
  const viewerId = useViewerId();
  const page = usePageNumber();
  const available = moderationAvailable();
  const query = { page, limit };
  const list = useQuery({
    queryKey: [...myModerationQueryKey({ query }), viewerId],
    queryFn: async ({ signal }) =>
      (
        await myModeration({
          query,
          signal,
          throwOnError: true,
          cache: 'no-store',
        })
      ).data,
    meta: { viewerId },
    enabled: !!viewerId && available,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: 'always',
  });
  const navigation = usePageNavigation(page, list.data?.total, limit);
  return (
    <AccountSection title='Модерация'>
      {!available ? (
        <p>Раздел пока недоступен.</p>
      ) : (
        <div className='mx-auto grid w-full max-w-4xl min-w-0 gap-5'>
          <div className='flex flex-wrap items-center justify-between gap-3'>
            <p className='max-w-xl text-sm leading-6 text-slate-400'>
              Здесь видны решения по вашему аккаунту и публикациям. Для каждого
              действующего решения можно подать отдельную апелляцию.
            </p>
            <button
              type='button'
              onClick={() => void list.refetch()}
              disabled={list.isFetching}
              className='inline-flex min-h-11 items-center gap-2 rounded-xl border border-white/15 px-4 text-sm hover:bg-white/5 disabled:opacity-50'
            >
              <LuRefreshCw aria-hidden />
              Обновить
            </button>
          </div>
          {list.isError ? (
            <p role='alert' className='text-rose-300'>
              Не удалось загрузить решения. Нажмите «Обновить», чтобы
              попробовать ещё раз.
            </p>
          ) : !list.data ? (
            <div role='status' className='grid gap-3'>
              <span className='sr-only'>Загрузка решений…</span>
              <Bone className='h-40 rounded-2xl' />
              <Bone className='h-40 rounded-2xl' />
            </div>
          ) : !list.data.total ? (
            <Tile className='flex flex-col items-center gap-4 py-12 text-center'>
              <LuScale size={34} aria-hidden className='text-violet-300' />
              <h2 className='text-xl font-semibold'>Решений пока нет</h2>
              <p className='max-w-md leading-6 text-slate-400'>
                Предупреждения, ограничения и скрытые публикации появятся здесь.
              </p>
            </Tile>
          ) : (
            <>
              <ol className='grid grid-cols-1 gap-4'>
                {list.data.items.map((decision) => (
                  <li key={decision.kind + decision.id}>
                    <Tile className='grid min-w-0 gap-4'>
                      <DecisionSummary decision={decision} />
                      <AppealForm decision={decision} />
                    </Tile>
                  </li>
                ))}
              </ol>
              <Pagination label='Страницы решений' {...navigation} />
            </>
          )}
        </div>
      )}
    </AccountSection>
  );
}
