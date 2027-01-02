'use client';
import {
  LuChevronRight,
  LuMessagesSquare,
  LuPlus,
  LuRefreshCw,
} from 'react-icons/lu';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';

import AccountSection from '../../AccountSection';

import TicketConversation from './TicketConversation';
import { TicketInfo } from './TicketInfo';

import { useViewerId } from '@/entities/session';
import { supportTicketRoute } from '@/entities/support';

import { supportList } from '@/shared/api/generated';
import { moderationAvailable } from '@/shared/config/admin';
import { AppRouter } from '@/shared/config/app-router';
import { useSiteSettings } from '@/shared/config/site-settings';
import {
  usePageNavigation,
  usePageNumber,
} from '@/shared/hooks/usePageNavigation';
import { Bone, Button, Pagination, Tile } from '@/shared/ui';

const limit = 10;

function TicketList({ viewerId }: { viewerId: string }) {
  const site = useSiteSettings();
  const page = usePageNumber();
  const list = useQuery({
    queryKey: ['support', viewerId, 'list', page],
    queryFn: async ({ signal }) =>
      (
        await supportList({
          query: { page, limit },
          signal,
          throwOnError: true,
          cache: 'no-store',
        })
      ).data,
    meta: { viewerId },
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: 'always',
  });
  const nav = usePageNavigation(page, list.data?.total, limit);
  return (
    <>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        {site.support ? (
          <Button href={AppRouter.support} className='gap-2'>
            <LuPlus aria-hidden />
            Новое обращение
          </Button>
        ) : (
          <span>
            Приём обращений приостановлен. История доступна для чтения.
          </span>
        )}
        <Button
          type='button'
          color='bordered'
          className='gap-2'
          onClick={() => void list.refetch()}
          disabled={list.isFetching}
        >
          <LuRefreshCw aria-hidden />
          Обновить
        </Button>
      </div>
      {list.isError ? (
        <Tile role='alert' className='text-rose-300'>
          Не удалось загрузить обращения. Нажмите «Обновить», чтобы попробовать
          ещё раз.
        </Tile>
      ) : !list.data ? (
        <div role='status' className='grid gap-3'>
          <span className='sr-only'>Загрузка обращений…</span>
          <Bone className='h-32 rounded-2xl' />
          <Bone className='h-32 rounded-2xl' />
        </div>
      ) : !list.data.total ? (
        <Tile className='grid justify-items-center gap-4 py-12 text-center'>
          <LuMessagesSquare className='text-violet-300' size={32} aria-hidden />
          <h2 className='text-xl font-semibold'>Обращений пока нет</h2>
          <p className='text-slate-300'>
            Здесь появятся ваши вопросы и ответы команды поддержки.
          </p>
        </Tile>
      ) : (
        <>
          <ul className='grid min-w-0 grid-cols-1 gap-4'>
            {list.data.items.map((ticket) => (
              <li key={ticket.id}>
                <Link
                  href={supportTicketRoute(ticket.id)}
                  className='group block rounded-2xl'
                >
                  <Tile className='flex min-w-0 items-center gap-3 transition-colors group-hover:border-violet-400/60'>
                    <div className='grid min-w-0 grow gap-3'>
                      <TicketInfo ticket={ticket} />
                    </div>
                    <LuChevronRight
                      className='shrink-0 text-slate-400 group-hover:text-violet-300'
                      size={22}
                      aria-hidden
                    />
                  </Tile>
                </Link>
              </li>
            ))}
          </ul>
          <Pagination label='Страницы обращений' {...nav} />
        </>
      )}
    </>
  );
}

export default function MySupportPage() {
  const viewerId = useViewerId();
  const raw = useSearchParams().get('ticket');
  const id =
    raw && /^[1-9]\d{0,9}$/.test(raw) && Number(raw) <= 2147483647
      ? Number(raw)
      : 0;
  return (
    <AccountSection title='Мои обращения'>
      <div className='mx-auto grid w-full max-w-4xl min-w-0 gap-5'>
        {!moderationAvailable() ? (
          <p>Раздел пока недоступен.</p>
        ) : (
          viewerId &&
          (id ? (
            <TicketConversation
              key={viewerId + '-' + id}
              viewerId={viewerId}
              ticketId={id}
            />
          ) : (
            <TicketList viewerId={viewerId} />
          ))
        )}
      </div>
    </AccountSection>
  );
}
