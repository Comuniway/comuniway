import z from 'zod';

import { CreatePostTypes, postType } from './create-post.schema';

import {
  myPostDraft,
  PostDraftState,
  savePostDraft,
} from '@/shared/api/generated';
import { guestTransferKey, transferFor } from '@/shared/lib/helpers/guestDraft';

export type DraftStatus =
  | 'loading'
  | 'idle'
  | 'saving'
  | 'saved'
  | 'error'
  | 'read-error'
  | 'temporary'
  | 'clear-error'
  | 'conflict';

const guestKey = 'communicore_post_draft';

// Incomplete posts are valid drafts. Browser storage can contain an older format.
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

const backupSchema = z.object({
  revision: z.number().int().nonnegative().nullable(),
  draft: draftSchema.optional(),
});
type Backup = z.infer<typeof backupSchema>;

// Keep a private pending edit across sign-in even if the tab storage is full.
const memory = new Map<string, Backup | undefined>();

function read<T>(key: string, schema: z.ZodType<T>): T | undefined | null {
  try {
    const value = (key === guestKey ? localStorage : sessionStorage).getItem(
      key,
    );
    if (value !== null) return schema.parse(JSON.parse(value));
  } catch {
    // Distinguish an unreadable draft from an empty slot.
    return null;
  }
}

function store(key: string, value?: unknown) {
  try {
    const storage = key === guestKey ? localStorage : sessionStorage;
    if (value === undefined) storage.removeItem(key);
    else storage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

// One editor per viewer. Only pending changes live in tab storage for a signed-in user.
export function draftSession(
  userId: number | null,
  restore: (draft?: CreatePostTypes) => void,
  status: (state: DraftStatus) => void,
) {
  const key = guestKey + ':' + userId;
  let revision: number | null = null;
  let pending: Backup | undefined;
  let conflict: PostDraftState | undefined;
  let busy = false;
  let closed: 'unmounted' | 'signed-out' | undefined;
  let temporary = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const show = (state: DraftStatus) => {
    if (!closed) status(state);
  };

  function backup(value?: Backup) {
    if (store(key, value)) memory.delete(key);
    else memory.set(key, value);
  }

  function readBackup() {
    return memory.has(key) ? memory.get(key) : read(key, backupSchema);
  }

  function syncGuest() {
    // An empty pending draft is a deletion. Retry that operation, not a read.
    if (pending) {
      const { draft } = pending;
      if (!store(guestKey, draft)) return show(draft ? 'error' : 'clear-error');
      pending = undefined;
      return show(draft ? 'saved' : 'idle');
    }

    const guest = read(guestKey, draftSchema);
    if (guest === null) return show('read-error');
    if (guest) restore(guest);
    show(guest ? 'saved' : 'idle');
  }

  function accept(server: PostDraftState) {
    pending = undefined;
    conflict = undefined;
    revision = server.revision;
    backup();
    restore(server.draft);
    show(server.draft ? 'saved' : 'idle');
  }

  async function load() {
    if (userId === null || busy) return;
    busy = true;
    try {
      const { data } = await myPostDraft({
        signal: AbortSignal.timeout(10000),
      });
      if (closed) return;
      if (data?.userId !== userId) return show('error');
      if (
        !pending ||
        JSON.stringify(data.draft && draftSchema.parse(data.draft)) ===
          JSON.stringify(pending.draft)
      ) {
        return accept(data);
      }
      // A guest draft or offline edit without a known version may fill an empty slot only.
      if (
        pending.revision !== data.revision &&
        (pending.revision !== null || data.draft)
      ) {
        conflict = data;
        return show('conflict');
      }
      revision = data.revision;
    } catch {
      return show('error');
    } finally {
      busy = false;
    }
    void flush();
  }

  async function flush() {
    clearTimeout(timer);
    if (userId === null || !pending || conflict || busy) return;
    if (revision === null) return load();
    busy = true;
    show('saving');
    try {
      // Serialize PUTs so typing while a save is in flight uses the returned revision.
      while (pending && revision !== null) {
        const sent: Backup = pending;
        const {
          data,
          response,
        }: { data?: PostDraftState; response?: Response } = await savePostDraft(
          {
            body: { userId, revision, draft: sent.draft },
            keepalive: true,
            signal: AbortSignal.timeout(10000),
          },
        );
        // A PUT may finish after logout. Keep any later edit for the original
        // author instead of sending it with the next session's cookie.
        if (closed === 'signed-out') return;
        if (response?.status === 409) {
          revision = null;
          break;
        }
        if (data?.userId !== userId) return show('error');
        revision = data.revision;
        if (sent === pending) {
          pending = undefined;
          if (JSON.stringify(readBackup()) === JSON.stringify(sent)) backup();
          show(sent.draft ? 'saved' : 'idle');
        } else {
          pending.revision = revision;
          backup(pending);
        }
      }
    } catch {
      return show('error');
    } finally {
      busy = false;
    }
    if (revision === null && !closed) await load();
  }

  function change(draft?: CreatePostTypes) {
    if (closed || temporary) return;
    pending = { revision, draft: draft && draftSchema.parse(draft) };
    if (userId === null) return syncGuest();
    backup(pending);
    if (conflict) return;
    clearTimeout(timer);
    show('saving');
    timer = setTimeout(flush, 800);
  }

  return {
    start() {
      if (userId === null) return syncGuest();
      pending = readBackup() ?? undefined;
      const transferKey = transferFor(userId);
      const guest = read(transferKey, draftSchema);
      if (!pending && guest && store(key, { revision: null, draft: guest })) {
        pending = { revision: null, draft: guest };
        if (
          JSON.stringify(guest) === JSON.stringify(read(guestKey, draftSchema))
        )
          store(guestKey);
        store(transferKey);
      }
      if (pending) restore(pending.draft);
      void load();
    },
    change,
    flush,
    continueWithoutSaving() {
      if (userId !== null) return;
      temporary = true;
      show('temporary');
    },
    retry() {
      if (userId === null) return syncGuest();
      if (revision === null) void load();
      else void flush();
    },
    resolve(useLocal: boolean) {
      if (!conflict) return;
      if (!useLocal) return accept(conflict);
      revision = conflict.revision;
      conflict = undefined;
      void flush();
    },
    close(signedOut = false) {
      closed = signedOut ? 'signed-out' : 'unmounted';
      clearTimeout(timer);
      if (!signedOut && revision !== null) void flush();
    },
  };
}

export function transferDraft(draft: CreatePostTypes, temporary = false) {
  // A blank guest form after sign-out must not compete with the account draft.
  if (
    !draft.category.name &&
    draft.type === 'discussion' &&
    !draft.title &&
    !draft.description &&
    !draft.tags?.length &&
    !draft.fileUrl?.length
  )
    return store(guestTransferKey);
  return (
    (temporary || store(guestKey, draft)) && store(guestTransferKey, draft)
  );
}
