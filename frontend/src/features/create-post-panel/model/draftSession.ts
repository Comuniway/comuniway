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

function read<T>(key: string, schema: z.ZodType<T>): T | undefined {
  try {
    const value = (key === guestKey ? localStorage : sessionStorage).getItem(
      key,
    );
    if (value) return schema.parse(JSON.parse(value));
  } catch {
    // A corrupt or disabled local store must not prevent server sync.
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

type Editor = {
  restore: (draft?: CreatePostTypes) => void;
  status: (state: DraftStatus) => void;
};

// A closing editor can still have a keepalive PUT in flight. Its successor in
// this tab must adopt that same queue, including unsent edits and the revision.
const writing = new Map<number, ReturnType<typeof draftQueue>>();

function resume(userId: number) {
  const queue = writing.get(userId);
  if (queue && !queue.matchesBackup()) {
    // The tab's saved state was cleared or replaced since the last edit.
    // The old PUT may still settle, but may no longer drain or update the queue.
    writing.delete(userId);
    queue.close();
    return;
  }
  return queue;
}

export function draftSession(
  userId: number | null,
  restore: Editor['restore'],
  status: Editor['status'],
) {
  const view = { restore, status };
  let queue: ReturnType<typeof draftQueue> | undefined;
  return {
    start() {
      queue =
        (userId === null ? undefined : resume(userId)) ?? draftQueue(userId);
      queue.attach(view);
    },
    change(draft?: CreatePostTypes) {
      if (queue?.owns(view)) queue.change(draft);
    },
    async flush() {
      if (queue?.owns(view)) await queue.flush();
    },
    retry() {
      if (queue?.owns(view)) queue.retry();
    },
    resolve(local: boolean) {
      if (queue?.owns(view)) queue.resolve(local);
    },
    close() {
      if (queue?.owns(view)) queue.close();
      queue = undefined;
    },
  };
}

function draftQueue(userId: number | null) {
  const key = guestKey + ':' + userId;
  let revision: number | null = null;
  let pending: Backup | undefined;
  let persisted = true;
  function matchesBackup() {
    // If storage was disabled the in-memory copy is the only one available.
    return (
      !persisted ||
      JSON.stringify(read(key, backupSchema)) === JSON.stringify(pending)
    );
  }
  let conflict: PostDraftState | undefined;
  let busy = false;
  let editor: Editor | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const show = (state: DraftStatus) => {
    editor?.status(state);
  };

  function accept(server: PostDraftState) {
    pending = undefined;
    conflict = undefined;
    revision = server.revision;
    store(key);
    editor?.restore(server.draft);
    show(server.draft ? 'saved' : 'idle');
  }

  async function load() {
    if (userId === null || busy) return;
    busy = true;
    try {
      const { data } = await myPostDraft({
        signal: AbortSignal.timeout(10000),
      });
      if (!editor) return;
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
    writing.set(userId, queue);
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
        if (writing.get(userId) !== queue || (!editor && !matchesBackup()))
          return;
        if (response?.status === 409) {
          revision = null;
          break;
        }
        if (data?.userId !== userId) return show('error');
        revision = data.revision;
        if (sent === pending) {
          pending = undefined;
          if (JSON.stringify(read(key, backupSchema)) === JSON.stringify(sent))
            store(key);
          show(sent.draft ? 'saved' : 'idle');
        } else {
          pending.revision = revision;
          persisted = store(key, pending);
        }
      }
    } catch {
      return show('error');
    } finally {
      busy = false;
      if (writing.get(userId) === queue) writing.delete(userId);
    }
    if (revision === null && editor) await load();
  }

  function change(draft?: CreatePostTypes) {
    if (userId === null) {
      show(store(guestKey, draft) ? 'idle' : 'error');
      return;
    }
    pending = { revision, draft: draft && draftSchema.parse(draft) };
    persisted = store(key, pending);
    if (conflict) return;
    clearTimeout(timer);
    show('saving');
    // An in-flight save drains pending edits itself. Don't leave a timer
    // that would retry an error behind the user's back.
    if (!busy) timer = setTimeout(flush, 800);
  }

  const queue = {
    matchesBackup,
    owns: (view: Editor) => editor === view,
    attach(view: Editor) {
      editor = view;
      if (busy) {
        view.restore(pending?.draft);
        show('saving');
        return;
      }
      if (userId === null) {
        const guest = read(guestKey, draftSchema);
        if (guest) view.restore(guest);
        show('idle');
        return;
      }
      pending = read(key, backupSchema);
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
      if (pending) view.restore(pending.draft);
      void load();
    },
    change,
    flush,
    retry() {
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
    close() {
      editor = undefined;
      clearTimeout(timer);
      if (revision !== null) void flush();
    },
  };
  return queue;
}

export const transferDraft = (draft: CreatePostTypes) =>
  store(guestKey, draft) && store(guestTransferKey, draft);
