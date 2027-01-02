'use client';

import { type SetStateAction, useCallback, useSyncExternalStore } from 'react';

import { useViewerId } from '@/entities/session';

// A 401 switches the page to the guest view before the form's error callback.
// Keep unsent text in this tab, scoped to the confirmed author and post.
const fallback = new Map<string, string>();
const changed = 'comuniway:comment-draft-change';

function subscribe(notify: () => void) {
  window.addEventListener(changed, notify);
  return () => window.removeEventListener(changed, notify);
}

function read(key: string) {
  if (!key) return '';
  if (fallback.has(key)) return fallback.get(key)!;
  try {
    return sessionStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}

function write(key: string, value: string) {
  try {
    if (value) sessionStorage.setItem(key, value);
    else sessionStorage.removeItem(key);
    fallback.delete(key);
  } catch {
    // Storage can be blocked or out of quota. Keep edits across SPA navigation.
    fallback.set(key, value);
  }
  window.dispatchEvent(new Event(changed));
}

export function useCommentDraft(postId: number) {
  const viewer = useViewerId();
  const key = viewer ? `comuniway:comment:${viewer}:${postId}` : '';
  const text = useSyncExternalStore(
    subscribe,
    () => read(key),
    () => '',
  );
  const update = useCallback(
    (next: SetStateAction<string>) => {
      if (!key) return;
      const current = read(key);
      const value = typeof next === 'function' ? next(current) : next;
      if (value !== current) write(key, value);
    },
    [key],
  );
  return [text, update] as const;
}
