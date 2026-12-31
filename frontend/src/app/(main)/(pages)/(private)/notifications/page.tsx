'use client';

import { LuBell, LuCheck, LuCheckCheck } from 'react-icons/lu';
import Link from 'next/link';
import { useMutation, useQueryClient } from '@tanstack/react-query';

import AccountSection from '../AccountSection';

import { getCommentElementId, parseCommentText } from '@/entities/comment';
import { useViewerId } from '@/entities/session';
import { supportNotificationRoute } from '@/entities/support';
import { useMyNotifications } from '@/entities/user';

import type { ForumNotification } from '@/shared/api/generated';
import {
  myNotificationsQueryKey,
  readNotificationsMutation,
  unreadNotificationsQueryKey,
} from '@/shared/api/generated/@tanstack/react-query.gen';
import { moderationAvailable } from '@/shared/config/admin';
import { AppRouter } from '@/shared/config/app-router';
import {
  usePageNavigation,
  usePageNumber,
} from '@/shared/hooks/usePageNavigation';
import { cn } from '@/shared/lib/classNames';
import { restrictionTime } from '@/shared/lib/helpers/accountRestriction';
import { formatTimeAgo } from '@/shared/lib/helpers/formatTimeAgo';
import { Bone, Pagination, ProfileAvatar, Tile } from '@/shared/ui';

const actions: Record<ForumNotification['kind'], string> = {
  like: 'оценил(а) ваш пост',
  comment: 'оставил(а) комментарий к вашему посту',
  reply: 'ответил(а) на ваш комментарий',
  warn: 'Предупреждение от администрации',
  mute: 'Публикация постов и комментариев ограничена',
  unmute: 'Ограничение на публикации снято',
  ban: 'Блокировка аккаунта',
  unban: 'Блокировка аккаунта снята',
  report_received: 'Жалоба принята',
  report_accepted: 'По жалобе приняты меры',
  report_dismissed: 'Нарушений не обнаружено',
  content_hidden: 'Публикация скрыта',
  content_restored: 'Публикация восстановлена',
  appeal_result: 'Решение по апелляции',
  support_update: 'Обновление обращения',
  support_staff: 'Обращение в поддержку',
};
const limit = 20;

export default function NotificationsPage() {
  const page = usePageNumber();
  const { data, isPending, isError, refetch } = useMyNotifications(
    useViewerId(),
    page,
    limit,
  );
  const navigation = usePageNavigation(page, data?.total, limit);
  const client = useQueryClient();
  const markRead = useMutation({
    ...readNotificationsMutation(),
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: myNotificationsQueryKey() }),
        client.invalidateQueries({ queryKey: unreadNotificationsQueryKey() }),
      ]),
  });
  const read = (id: number, through = false) =>
    markRead.mutate({ body: { id, through } });
  const latest = data?.notifications[0];
  return (
    <AccountSection title='Уведомления'>
      {isPending ? (
        <div role='status' className='grid gap-y-4'>
          <span className='sr-only'>Загрузка уведомлений…</span>
          {[1, 2, 3].map((key) => (
            <Bone key={key} className='h-24 rounded-2xl' />
          ))}
        </div>
      ) : isError || !data ? (
        <Tile role='alert'>
          Не удалось загрузить уведомления.{' '}
          <button
            className='text-pink-d5 hover:underline'
            type='button'
            onClick={() => void refetch()}
          >
            Повторить
          </button>
        </Tile>
      ) : !data.total ? (
        <Tile className='grid justify-items-center gap-3 py-12 text-center'>
          <LuBell className='text-purple-86' size={32} aria-hidden />
          <h2 className='text-xl font-medium'>Уведомлений пока нет</h2>
          <p className='text-gray-9e'>
            Здесь появятся реакции, ответы и сообщения администрации.
          </p>
        </Tile>
      ) : (
        <div>
          <div className='mb-4 flex flex-wrap items-center justify-between gap-3'>
            <p className='text-gray-9e' aria-live='polite'>
              Непрочитанных — {data.unread}
            </p>
            {page === 1 && latest && data.unread > 0 && (
              <button
                type='button'
                disabled={markRead.isPending}
                onClick={() => read(latest.id, true)}
                className='text-purple-86 flex items-center gap-2 hover:underline disabled:opacity-60'
              >
                <LuCheckCheck aria-hidden /> Прочитать все
              </button>
            )}
          </div>
          {markRead.isError && (
            <p className='text-red-ff mb-3' role='alert'>
              Не удалось отметить уведомления прочитанными. Попробуйте ещё раз.
            </p>
          )}
          <ul className='grid grid-cols-1 gap-y-3'>
            {data.notifications.map(
              ({
                id,
                actor,
                postId,
                title,
                kind,
                createdAt,
                expiresAt,
                excerpt,
                commentId,
                read: seen,
              }) => {
                const name = actor.displayName || actor.username;
                const support =
                  kind === 'support_update' || kind === 'support_staff';
                const href = postId
                  ? AppRouter.posts.getRoute(String(postId)) +
                    (commentId
                      ? `#${getCommentElementId(String(commentId))}`
                      : '')
                  : null;
                return (
                  <li key={id}>
                    <Tile
                      className={cn(
                        'flex items-start gap-3',
                        !seen && 'border-purple-86/50 bg-purple-67/10',
                      )}
                    >
                      <ProfileAvatar
                        authorName={name}
                        avatarUrl={actor.avatarUrl}
                        width={44}
                        height={44}
                        className='size-10 shrink-0'
                      />
                      <div className='grid min-w-0 grow grid-cols-1 gap-1.5 wrap-anywhere'>
                        <p className='text-gray-9e text-sm'>
                          {!seen && <span className='sr-only'>Новое. </span>}
                          {actor.id > 0 ? (
                            <Link
                              className='text-light font-medium hover:underline'
                              href={AppRouter.user.getRoute(String(actor.id))}
                            >
                              {name}
                            </Link>
                          ) : (
                            <span className='font-medium text-violet-200'>
                              {support ? 'Поддержка' : 'Модерация'}
                            </span>
                          )}{' '}
                          {postId
                            ? actions[kind]
                            : actor.id > 0 && '· Администрация'}
                        </p>
                        {!href ? (
                          <div className='grid gap-1.5'>
                            <strong className='font-medium text-violet-200 md:text-lg'>
                              {actions[kind]}
                              {(kind === 'ban' || kind === 'mute') &&
                                ' ' + restrictionTime(expiresAt)}
                            </strong>
                            <p className='whitespace-pre-line text-slate-300'>
                              {excerpt}
                            </p>
                            {moderationAvailable() &&
                              !kind.startsWith('report_') && (
                                <Link
                                  href={
                                    support
                                      ? supportNotificationRoute(
                                          kind === 'support_staff',
                                          excerpt,
                                        )
                                      : AppRouter.profile.moderation
                                  }
                                  className='w-fit text-sm text-violet-300 hover:underline'
                                  onClick={() => {
                                    if (!seen && !markRead.isPending) read(id);
                                  }}
                                >
                                  {support
                                    ? 'Открыть обращение'
                                    : 'Мои решения и апелляции'}
                                </Link>
                              )}
                          </div>
                        ) : (
                          <Link
                            className='group grid gap-1'
                            href={href}
                            onClick={() => {
                              if (!seen && !markRead.isPending) read(id);
                            }}
                          >
                            <span className='group-hover:text-purple-86 font-medium md:text-lg'>
                              {title}
                            </span>
                            {excerpt && (
                              <span className='text-gray-9e line-clamp-2'>
                                {parseCommentText(excerpt)
                                  .map((part) =>
                                    part.type === 'text'
                                      ? part.value
                                      : '@' + part.authorName,
                                  )
                                  .join('')}
                              </span>
                            )}
                          </Link>
                        )}
                        <div className='flex flex-wrap items-center justify-between gap-2 text-sm'>
                          <time dateTime={createdAt} className='text-gray-9e'>
                            {formatTimeAgo(createdAt)}
                          </time>
                          {!seen && (
                            <button
                              type='button'
                              className='text-purple-86 flex items-center gap-1 hover:underline disabled:opacity-60'
                              disabled={markRead.isPending}
                              onClick={() => read(id)}
                            >
                              <LuCheck aria-hidden />
                              Отметить прочитанным
                            </button>
                          )}
                        </div>
                      </div>
                    </Tile>
                  </li>
                );
              },
            )}
          </ul>
          <Pagination label='Страницы уведомлений' {...navigation} />
        </div>
      )}
    </AccountSection>
  );
}
