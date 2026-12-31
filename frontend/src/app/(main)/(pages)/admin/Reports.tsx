import {
  LuExternalLink,
  LuEye,
  LuEyeOff,
  LuFlag,
  LuHistory,
  LuX,
} from 'react-icons/lu';
import Link from 'next/link';

import AdminPager from './AdminPager';
import MediaPreview from './MediaPreview';
import { type DialogAction, reportLabel, type ReportQueue } from './model';
import { actionTitles } from './userModel';

import { getCommentElementId } from '@/entities/comment';

import type { AdminAudit, AdminReport } from '@/shared/api/generated';
import { AppRouter } from '@/shared/config/app-router';
import { cn } from '@/shared/lib/classNames';

const empty = {
  pending: {
    Icon: LuFlag,
    title: 'Новых жалоб нет',
    text: 'Здесь появятся жалобы на посты, комментарии, профили и изображения.',
  },
  hidden: {
    Icon: LuEyeOff,
    title: 'Скрытых материалов нет',
    text: 'Здесь можно будет просмотреть и восстановить скрытые публикации.',
  },
  history: {
    Icon: LuHistory,
    title: 'Решений пока нет',
    text: 'Здесь сохраняются причины решений, имена администраторов и даты.',
  },
};
const dateFormat = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});
const control =
  'inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-white/10 px-4 py-2 text-sm font-medium transition-colors disabled:opacity-40 enabled:hover:bg-white/[0.06]';

function Timestamp({ value }: { value: string }) {
  return <time dateTime={value}>{dateFormat.format(new Date(value))}</time>;
}
function Audit({ data, label }: { data: AdminAudit; label: string }) {
  return (
    <div className='border-l-2 border-violet-400/50 pl-4 text-sm leading-6'>
      <div className='flex flex-wrap gap-x-3 text-slate-400'>
        <strong className='font-semibold text-violet-200'>{label}</strong>
        <span>@{data.actor}</span>
        <Timestamp value={data.at} />
      </div>
      <p className='whitespace-pre-line text-slate-200'>{data.note}</p>
    </div>
  );
}

type Props = {
  tab: ReportQueue;
  rows: AdminReport[];
  page: number;
  pages: number;
  setPage: (value: number) => void;
  open: (action: DialogAction) => void;
  showAuthor: (id: number) => void;
};

export default function Reports({
  tab,
  rows,
  page,
  pages,
  setPage,
  open,
  showAuthor,
}: Props) {
  const { Icon, title, text } = empty[tab];
  function navigate(next: number) {
    setPage(next);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
  if (!rows.length)
    return (
      <section className='bg-dark-1b flex flex-col items-center gap-3 rounded-2xl border border-white/[0.07] px-5 py-16 text-center'>
        <span className='mb-2 grid size-14 place-items-center rounded-2xl bg-violet-400/10 text-violet-300'>
          <Icon aria-hidden size={26} />
        </span>
        <h2 className='text-xl font-semibold'>
          {page === 1 ? title : 'На этой странице больше нет записей'}
        </h2>
        {page === 1 ? (
          <p className='max-w-md text-sm leading-6 text-slate-400'>{text}</p>
        ) : (
          <button type='button' className={control} onClick={() => navigate(1)}>
            В начало списка
          </button>
        )}
      </section>
    );
  return (
    <section
      aria-label={
        tab === 'pending'
          ? 'Открытые жалобы'
          : tab === 'hidden'
            ? 'Скрытые материалы'
            : 'История решений'
      }
      className='grid min-w-0 gap-4'
    >
      {rows.map((report) => (
        <article
          key={report.id}
          className='bg-dark-1b grid min-w-0 gap-4 rounded-2xl border border-white/[0.08] p-5 wrap-anywhere sm:gap-5 sm:p-7'
        >
          <div className='flex flex-wrap items-center justify-between gap-3 text-sm text-slate-400'>
            <span
              className={cn(
                'inline-flex items-center gap-2 rounded-lg px-2.5 py-1 text-xs font-semibold',
                tab === 'pending'
                  ? 'bg-amber-400/10 text-amber-200'
                  : 'bg-white/5 text-slate-300',
              )}
            >
              <LuFlag aria-hidden size={14} /> {reportLabel(report)} ·{' '}
              {report.kind === 'media'
                ? 'Изображение'
                : report.kind === 'comment'
                  ? 'Комментарий'
                  : report.kind === 'profile'
                    ? 'Профиль'
                    : 'Пост'}
            </span>
            <Timestamp value={report.createdAt} />
          </div>
          <div className='grid gap-1.5'>
            <h2 className='text-lg leading-7 font-semibold sm:text-xl'>
              {report.hidden || report.postHidden || report.kind === 'media' ? (
                report.title
              ) : (
                <Link
                  className='hover:text-pink-d5'
                  target='_blank'
                  rel='noopener noreferrer'
                  href={
                    report.kind === 'profile'
                      ? AppRouter.user.getRoute(String(report.authorId))
                      : AppRouter.posts.getRoute(String(report.postId)) +
                        (report.commentId
                          ? '#' + getCommentElementId(String(report.commentId))
                          : '')
                  }
                >
                  {report.title}{' '}
                  <LuExternalLink
                    className='inline-block align-middle text-violet-300'
                    size={16}
                    aria-hidden
                  />
                  <span className='sr-only'> (открыть в новой вкладке)</span>
                </Link>
              )}
            </h2>
            <p className='text-sm text-slate-400'>
              {report.kind === 'media'
                ? report.mediaId
                  ? 'Файл №' + report.mediaId
                  : 'Изображение'
                : report.kind === 'profile'
                  ? 'Профиль №' + report.authorId
                  : report.kind === 'comment'
                    ? 'Комментарий №' +
                      report.commentId +
                      ' · Пост №' +
                      report.postId
                    : 'Пост №' + report.postId}{' '}
              ·{' '}
              <button
                type='button'
                className='text-violet-300 hover:underline'
                aria-label={'Открыть карточку @' + report.author}
                onClick={() => showAuthor(report.authorId)}
              >
                @{report.author}
              </button>
              {report.hidden && ' · Скрыт'}
              {report.kind === 'comment' &&
                report.postHidden &&
                ' · Пост скрыт'}
            </p>
            {report.kind === 'media' ? (
              <div className='mt-2 grid max-w-md gap-2'>
                {report.mediaId && (
                  <MediaPreview key={report.mediaId} id={report.mediaId} />
                )}
                {report.mediaChanged && (
                  <p className='text-sm text-amber-200'>
                    Изображение уже заменено или недоступно в этом месте.
                    Решение не затронет другую картинку.
                  </p>
                )}
              </div>
            ) : (
              <details
                open={report.kind !== 'post'}
                className='mt-1 text-sm leading-6'
              >
                <summary className='w-fit cursor-pointer text-violet-300 hover:text-violet-200'>
                  {report.kind === 'profile'
                    ? 'Профиль на момент жалобы'
                    : report.kind === 'comment'
                      ? 'Текст комментария'
                      : 'Текст поста'}
                </summary>
                {report.parentContent && (
                  <blockquote className='mt-3 max-h-28 overflow-y-auto border-l-2 border-violet-400/40 pl-3 text-slate-400'>
                    <strong className='block text-xs'>
                      В ответ на комментарий
                    </strong>
                    {report.parentContent}
                  </blockquote>
                )}
                <p className='mt-2 max-h-60 overflow-y-auto whitespace-pre-wrap text-slate-300'>
                  {report.contentMd}
                </p>
              </details>
            )}
          </div>
          {report.reporter && (
            <div className='bg-dark-0e/60 rounded-xl p-4'>
              <p className='mb-1.5 text-sm font-medium text-slate-400'>
                Жалоба от @{report.reporter}
              </p>
              <p className='leading-6 whitespace-pre-line'>{report.reason}</p>
            </div>
          )}
          {report.decision && (
            <Audit
              data={report.decision}
              label={
                (report.action === 'hide'
                  ? report.kind === 'media'
                    ? 'Изображение скрыто'
                    : report.kind === 'comment'
                      ? 'Комментарий скрыт'
                      : 'Пост скрыт'
                  : report.action === 'resolve'
                    ? 'Жалоба подтверждена'
                    : 'Жалоба отклонена') +
                (report.sanction ? ' · ' + actionTitles[report.sanction] : '')
              }
            />
          )}
          {report.restore && (
            <Audit
              data={report.restore}
              label={
                report.kind === 'media'
                  ? 'Скрытие изображения отменено'
                  : report.kind === 'comment'
                    ? 'Комментарий восстановлен'
                    : 'Пост восстановлен'
              }
            />
          )}
          {tab === 'pending' && (
            <div className='flex flex-wrap justify-end gap-3'>
              <button
                type='button'
                className={control}
                onClick={() => open({ kind: 'dismiss', report })}
              >
                <LuX aria-hidden size={17} />
                Отклонить
              </button>
              <button
                type='button'
                className={cn(control, 'text-violet-200')}
                onClick={() => open({ kind: 'resolve', report })}
              >
                Принять меры
              </button>
              {report.kind !== 'profile' && !report.mediaChanged && (
                <button
                  type='button'
                  className={cn(
                    control,
                    'border-rose-300/15 bg-rose-400/10 text-rose-200 enabled:hover:bg-rose-400/20',
                  )}
                  onClick={() => open({ kind: 'hide', report })}
                >
                  <LuEyeOff aria-hidden size={17} />
                  {report.kind === 'media'
                    ? 'Скрыть изображение'
                    : report.kind === 'comment'
                      ? 'Скрыть комментарий'
                      : 'Скрыть пост'}
                </button>
              )}
            </div>
          )}
          {tab === 'hidden' && (
            <button
              type='button'
              className={cn(
                control,
                'bg-purple-67 justify-self-end enabled:hover:bg-violet-600',
              )}
              onClick={() => open({ kind: 'restore', report })}
            >
              <LuEye aria-hidden size={17} />
              {report.kind === 'media'
                ? 'Отменить скрытие'
                : report.kind === 'comment'
                  ? 'Восстановить комментарий'
                  : 'Восстановить пост'}
            </button>
          )}
        </article>
      ))}
      <AdminPager page={page} pages={pages} navigate={navigate} />
    </section>
  );
}
