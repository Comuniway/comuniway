'use client';

import { useEffect, useRef, useState } from 'react';
import { UseFormReturn } from 'react-hook-form';

import type { CreatePostTypes } from './create-post.schema';
import { draftSession, DraftStatus, transferDraft } from './draftSession';

import { useAuthStore, useViewerId } from '@/entities/session';

import { isMediaUrl } from '@/shared/guards/isMediaUrl';

export function useDrafts(
  { getValues, reset, setError, watch }: UseFormReturn<CreatePostTypes>,
  defaults: CreatePostTypes,
) {
  const viewer = useViewerId();
  const [status, setStatus] = useState<DraftStatus>('loading');
  const current = useRef<ReturnType<typeof draftSession> | null>(null);

  useEffect(() => {
    if (viewer === undefined) return;
    const session = draftSession(
      viewer ? Number(viewer) : null,
      (values = defaults) => {
        const fileUrl = values.fileUrl?.filter(isMediaUrl);
        reset({ ...values, fileUrl });
        if (fileUrl?.length !== values.fileUrl?.length) {
          setError('root.publish', {
            message:
              'Некоторые вложения из черновика недоступны. Прикрепите их заново.',
          });
        }
      },
      setStatus,
    );
    current.current = session;
    session.start();
    const subscription = watch((_, { name }) => {
      // Ignore form resets during restore and explicit deletion.
      if (name) session.change(getValues());
    });
    window.addEventListener('pagehide', session.flush);
    return () => {
      subscription.unsubscribe();
      window.removeEventListener('pagehide', session.flush);
      session.close(useAuthStore.getState().status !== 'authenticated');
    };
  }, [defaults, getValues, reset, setError, viewer, watch]);

  return {
    status,
    transfer: () => transferDraft(getValues(), status === 'temporary'),
    continueWithoutSaving: () => current.current?.continueWithoutSaving(),
    flush: () => current.current?.flush(),
    clear: () => {
      current.current?.change();
      return current.current?.flush();
    },
    retry: () => current.current?.retry(),
    resolve: (local: boolean) => current.current?.resolve(local),
  };
}
