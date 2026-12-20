'use client';

import { useCallback, useEffect, useRef } from 'react';
import { UseFormReturn } from 'react-hook-form';
import z from 'zod';

import { CreatePostTypes, postType } from './create-post.schema';

import { isMediaUrl } from '@/shared/guards/isMediaUrl';

const DRAFT_KEY = 'communicore_post_draft';
const DEBOUNCE_DELAY = 800;

// Incomplete drafts are valid. Restore only values the editor can display.
const draftSchema = z.object({
  category: z
    .object({ id: z.string(), name: z.string() })
    .catch({ id: '', name: '' }),
  type: postType.catch('discussion'),
  title: z.string().catch(''),
  description: z.string().catch(''),
  tags: z.array(z.string()).optional().catch(undefined),
  fileUrl: z.array(z.string()).optional().catch(undefined),
});

export const useDrafts = ({
  getValues,
  reset,
  setError,
  watch,
}: UseFormReturn<CreatePostTypes>) => {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancel = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }, []);

  const deleteDraft = useCallback(() => {
    cancel();
    try {
      localStorage.removeItem(DRAFT_KEY);
    } catch {
      // Publishing should still work if storage is disabled.
    }
  }, [cancel]);

  const saveDraft = useCallback(() => {
    cancel();
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(getValues()));
      return true;
    } catch {
      return false;
    }
  }, [cancel, getValues]);

  useEffect(() => {
    try {
      const draft = localStorage.getItem(DRAFT_KEY);
      if (draft) {
        const values = draftSchema.parse(JSON.parse(draft));
        const fileUrl = values.fileUrl?.filter(isMediaUrl);
        reset({ ...values, fileUrl });
        if (fileUrl?.length !== values.fileUrl?.length) {
          setError('root.publish', {
            message:
              'Некоторые вложения из черновика недоступны. Прикрепите их заново.',
          });
        }
      }
    } catch {
      // Invalid or unavailable local storage must not block editing.
    }

    const subscription = watch(() => {
      cancel();
      timer.current = setTimeout(saveDraft, DEBOUNCE_DELAY);
    });
    const flush = () => {
      if (timer.current !== null) saveDraft();
    };
    window.addEventListener('pagehide', flush);
    return () => {
      subscription.unsubscribe();
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [cancel, reset, saveDraft, setError, watch]);

  return { saveDraft, deleteDraft };
};
