'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { PostComment } from '../model/post-comment.types';

import { CommentList } from './CommentList';

import { AddCommentForm } from '@/features/add-comment';

import { createCommentReference, highlightComment } from '@/entities/comment';

import { useSiteSettings } from '@/shared/config/site-settings';

interface PostCommentsProps {
  postId: number;
  locked?: boolean;
  comments: PostComment[];
  commentsCount: number;
}

export function PostComments({
  postId,
  comments,
  commentsCount,
  locked,
}: PostCommentsProps) {
  const site = useSiteSettings();
  const closed = locked || !site.comments;
  const [draft, setDraft] = useState('');
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const showTarget = () => {
      const id = /^#comment-([1-9]\d*)$/.exec(window.location.hash)?.[1];
      if (id) highlightComment(id);
    };
    const frame = window.requestAnimationFrame(showTarget);
    window.addEventListener('hashchange', showTarget);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('hashchange', showTarget);
    };
  }, [postId]);

  const handleReply = useCallback((comment: PostComment) => {
    const reference = createCommentReference(comment.id, comment.author.name);

    setDraft((current) => {
      const separator = current && !current.endsWith(' ') ? ' ' : '';
      return `${current}${separator}${reference} `;
    });

    inputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    inputRef.current?.focus({ preventScroll: true });
  }, []);

  return (
    <>
      {closed ? (
        <div className='grid min-w-0 gap-4 rounded-xl border border-amber-400/20 bg-amber-500/5 p-4 text-sm text-amber-200'>
          <p role='status'>
            {locked
              ? 'Обсуждение закрыто. Новые комментарии и ответы недоступны.'
              : 'Новые комментарии и ответы временно отключены.'}
          </p>
          {draft.trim() && (
            <div className='grid gap-2 text-slate-200'>
              <label htmlFor='closed-draft'>Неотправленный комментарий</label>
              <textarea
                id='closed-draft'
                readOnly
                value={draft}
                rows={4}
                aria-describedby='closed-draft-help'
                className='bg-dark-0e rounded-xl border border-white/15 p-3 text-base'
              />
              <span id='closed-draft-help' className='text-slate-400'>
                Скопируйте текст перед уходом со страницы.
              </span>
            </div>
          )}
        </div>
      ) : (
        <AddCommentForm
          postId={postId}
          text={draft}
          onTextChange={setDraft}
          inputRef={inputRef}
        />
      )}

      <section
        aria-labelledby='comments-heading'
        className='flex flex-col gap-y-10'
      >
        <h2
          id='comments-heading'
          className='text-2xl leading-normal font-bold sm:text-3xl'
        >
          Комментарии ({commentsCount})
        </h2>

        {comments.length > 0 ? (
          <CommentList
            locked={closed}
            postId={postId}
            comments={comments}
            onReply={handleReply}
          />
        ) : (
          <p className='text-gray-9e'>
            Комментариев пока нет.{!closed && ' Будьте первым!'}
          </p>
        )}
      </section>
    </>
  );
}
