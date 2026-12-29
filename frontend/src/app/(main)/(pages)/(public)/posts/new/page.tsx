'use client';

import { Suspense, useState } from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { useRouter } from 'next/navigation';
import { zodResolver } from '@hookform/resolvers/zod/dist/zod.js';

import Header from './ui/Header';
import Hints from './ui/Hints';

import { EditorFormTracker } from '@/widgets/editor-form-tracker';

import {
  CreatePostPanel,
  createPostSchema,
  CreatePostTypes,
} from '@/features/create-post-panel';

import { useViewerId } from '@/entities/session';

import { AppRouter } from '@/shared/config/app-router';
import { cn } from '@/shared/lib/classNames';
import { completeGuestTransfer } from '@/shared/lib/helpers/guestDraft';
import { Container } from '@/shared/ui';

const EDITOR_MODE_PARAM = 'editor-mode';
const PREVIEW_MODE = 'preview';

const defaultValues = {
  category: {
    id: '',
    name: '',
  },
  description: '',
  fileUrl: undefined,
  tags: undefined,
  title: '',
  type: 'discussion',
} satisfies CreatePostTypes;

export default function NewPostPage() {
  const router = useRouter();
  const viewer = useViewerId();
  // A 401 remounts the form as a guest. Keep the notice, never the private fields.
  const [expired, setExpired] = useState(false);
  if (viewer === undefined)
    return (
      <p role='status' className='p-8'>
        Загрузка редактора…
      </p>
    );
  return (
    <>
      {expired && viewer === null && (
        <Container>
          <p role='alert' className='pt-8'>
            Сессия истекла. Чтобы восстановить черновик, войдите в тот же
            аккаунт.{' '}
            <button
              type='button'
              autoFocus
              className='underline'
              onClick={() => {
                completeGuestTransfer(null);
                setExpired(false);
                router.push(`${AppRouter.auth.login}&from=new-post`);
              }}
            >
              Войти и вернуться к черновику
            </button>
          </p>
        </Container>
      )}
      <Editor
        key={viewer ?? 'guest'}
        onSessionExpired={() => setExpired(true)}
      />
    </>
  );
}

function Editor({ onSessionExpired }: { onSessionExpired: () => void }) {
  const methods = useForm<CreatePostTypes>({
    resolver: zodResolver(createPostSchema),
    defaultValues,
    mode: 'onChange',
  });
  return (
    <FormProvider {...methods}>
      <Suspense fallback={<div role='status'>Загрузка редактора…</div>}>
        <Container>
          <section
            className={cn(
              'relative grid gap-y-5 pt-15 pb-5',
              'sm:gap-y-10 sm:pt-21 sm:pb-10',
              '2xl:grid-cols-[1fr_23.125rem] 2xl:gap-x-12.5',
            )}
          >
            <Header className='2xl:col-span-2' />
            <EditorFormTracker
              className='order-3 md:hidden'
              editorModeParam={EDITOR_MODE_PARAM}
              previewMode={PREVIEW_MODE}
            />
            <CreatePostPanel
              onSessionExpired={onSessionExpired}
              editorModeParam={EDITOR_MODE_PARAM}
              previewMode={PREVIEW_MODE}
              formDefaultValues={defaultValues}
            />
            <Hints
              editorModeParam={EDITOR_MODE_PARAM}
              previewMode={PREVIEW_MODE}
            />
          </section>
        </Container>
      </Suspense>
    </FormProvider>
  );
}
