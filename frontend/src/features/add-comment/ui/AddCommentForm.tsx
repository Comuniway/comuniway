'use client';

import { FormEvent, Ref, useRef, useState } from 'react';
import { LuSend } from 'react-icons/lu';
import Link from 'next/link';

import { useAddComment } from '../model/useAddComment';

import { parseCommentText } from '@/entities/comment';
import { selectIsAuthenticated, useAuthStore } from '@/entities/session';
import { mapUserToMessageAuthor, useUser } from '@/entities/user';

import { restrictionMessage } from '@/shared/lib/helpers/accountRestriction';
import { postLoginRoute } from '@/shared/lib/helpers/authReturn';
import { Input } from '@/shared/ui';

interface AddCommentFormProps {
  postId: number;
  text: string;
  onTextChange: (text: string) => void;
  inputRef?: Ref<HTMLTextAreaElement>;
}

export function AddCommentForm({
  postId,
  text,
  onTextChange,
  inputRef,
}: AddCommentFormProps) {
  const isAuthenticated = useAuthStore(selectIsAuthenticated);
  const { user } = useUser({ enabled: isAuthenticated });
  const currentUser = user?.user ?? null;
  const author = currentUser ? mapUserToMessageAuthor(currentUser) : null;

  const { mutateAsync, isPending } = useAddComment(postId, author);
  const [errorText, setErrorText] = useState('');
  const formRef = useRef<HTMLFormElement>(null);

  if (!isAuthenticated) {
    return (
      <Link
        href={postLoginRoute(postId)}
        className='text-gray-9e hover:text-purple-86'
      >
        Войдите, чтобы оставить комментарий
      </Link>
    );
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const contentMd = text.trim();
    if (!contentMd || isPending) return;
    const reference = parseCommentText(contentMd).find(
      (part) => part.type === 'reference',
    );
    const parentCommentId = reference ? Number(reference.commentId) : undefined;

    onTextChange('');
    setErrorText('');

    try {
      await mutateAsync({
        path: { postId },
        body: { contentMd, parentCommentId },
      });
    } catch (error) {
      // A refetch can replace the editor with a closed thread before the error arrives.
      onTextChange(text);
      setErrorText(
        error &&
          typeof error === 'object' &&
          'message' in error &&
          error.message === 'discussion_closed'
          ? 'Обсуждение закрыто. Новые комментарии недоступны.'
          : (restrictionMessage(error) ??
              'Не удалось отправить комментарий. Попробуйте ещё раз.'),
      );
    }
  };

  return (
    <form
      ref={formRef}
      id='add-comment'
      onSubmit={handleSubmit}
      className='flex scroll-mt-28 flex-col gap-y-2'
    >
      <label htmlFor='post-comment' className='sr-only'>
        Комментарий
      </label>
      <Input
        isTextarea
        data-forum-compose=''
        disabled={isPending}
        maxLength={10000}
        ref={inputRef}
        id='post-comment'
        name='comment'
        value={text}
        onChange={(event) => onTextChange(event.target.value)}
        placeholder='Введите комментарий'
        autoComplete='off'
        inputColor='ghost'
        inputSize='lg'
        actionIcon={<LuSend />}
        actionIconLabel='Отправить комментарий'
        onActionIconClick={() => formRef.current?.requestSubmit()}
      />
      {errorText && (
        <p role='alert' className='text-red-ff text-sm wrap-anywhere'>
          {errorText}
        </p>
      )}
    </form>
  );
}
