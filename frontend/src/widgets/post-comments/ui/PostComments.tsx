'use client';

import { useCallback, useEffect, useRef } from 'react';

import { PostComment } from '../model/post-comment.types';

import { CommentList } from './CommentList';

import { AddCommentForm, useCommentDraft } from '@/features/add-comment';

import { createCommentReference, highlightComment } from '@/entities/comment';

interface PostCommentsProps {
  postId: number;
  comments: PostComment[];
  commentsCount: number;
}

export function PostComments({
  postId,
  comments,
  commentsCount,
}: PostCommentsProps) {
  const [draft, setDraft] = useCommentDraft(postId);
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

  const handleReply = useCallback(
    (comment: PostComment) => {
      const reference = createCommentReference(comment.id, comment.author.name);

      setDraft((current) => {
        const separator = current && !current.endsWith(' ') ? ' ' : '';
        return `${current}${separator}${reference} `;
      });

      inputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      inputRef.current?.focus({ preventScroll: true });
    },
    [setDraft],
  );

  return (
    <>
      <AddCommentForm
        postId={postId}
        text={draft}
        onTextChange={setDraft}
        inputRef={inputRef}
      />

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
            postId={postId}
            comments={comments}
            onReply={handleReply}
          />
        ) : (
          <p className='text-gray-9e'>Комментариев пока нет. Будьте первым!</p>
        )}
      </section>
    </>
  );
}
