import { waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { draftSession, transferDraft } from './draftSession';

import type { PostDraft, PostDraftState } from '@/shared/api/generated';
import { completeGuestTransfer } from '@/shared/lib/helpers/guestDraft';

const api = vi.hoisted(() => ({
  myPostDraft: vi.fn(),
  savePostDraft: vi.fn(),
}));
vi.mock('@/shared/api/generated', () => api);

const draft = (title: string): PostDraft => ({
  category: { id: '', name: '' },
  type: 'discussion',
  title,
  description: '',
});

let remote: PostDraftState;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.resetAllMocks();
  remote = { userId: 1, revision: 0 };
  api.myPostDraft.mockImplementation(async () => ({ data: remote }));
  api.savePostDraft.mockImplementation(
    async ({ body }: { body: PostDraftState }) => {
      if (body.revision !== remote.revision)
        return { response: { status: 409 } };
      remote = { ...body, revision: remote.revision + 1 };
      return { data: remote };
    },
  );
});

async function open(user: number | null = 1) {
  const restore = vi.fn();
  const status = vi.fn();
  const session = draftSession(user, restore, status);
  session.start();
  await waitFor(() => expect(status).toHaveBeenCalled());
  return { session, restore, status };
}

describe('Синхронизация черновика', () => {
  it('переносит гостевой текст только при явном переходе к публикации', async () => {
    const guest = await open(null);
    const text = draft('Начало');
    guest.session.change(text);
    guest.session.close();
    expect(api.myPostDraft).not.toHaveBeenCalled();
    const account = await open();
    expect(account.restore).toHaveBeenCalledWith(undefined);
    account.session.close();
    expect(transferDraft(text)).toBe(true);
    completeGuestTransfer(1);
    remote = { userId: 2, revision: 0 };
    const unrelated = await open(2);
    expect(unrelated.restore).toHaveBeenCalledExactlyOnceWith(undefined);
    unrelated.session.close();
    remote = { userId: 1, revision: 0 };
    const next = await open();
    await waitFor(() => expect(next.status).toHaveBeenLastCalledWith('saved'));
    expect(remote.draft).toEqual(text);
    expect(sessionStorage.length).toBe(0);
    next.session.close();
    expect((await open(null)).restore).not.toHaveBeenCalled();
  });

  it('не переносит текст при следующем обычном входе после отмены публикации', async () => {
    transferDraft(draft('Черновик гостя'));
    completeGuestTransfer(null);
    const { session, restore } = await open();
    expect(restore).toHaveBeenCalledExactlyOnceWith(undefined);
    expect(api.savePostDraft).not.toHaveBeenCalled();
    session.close();
    expect((await open(null)).restore).toHaveBeenCalledWith(
      draft('Черновик гостя'),
    );
  });

  it('оставляет решение о замене серверной версии пользователю', async () => {
    remote = { userId: 1, revision: 5, draft: draft('Другой текст') };
    transferDraft(draft('Мой текст'));
    completeGuestTransfer(1);
    const { session, restore, status } = await open();
    expect(status).toHaveBeenLastCalledWith('conflict');
    expect(api.savePostDraft).not.toHaveBeenCalled();
    session.resolve(false);
    expect(restore).toHaveBeenLastCalledWith(remote.draft);
    expect(sessionStorage.length).toBe(0);
    session.close();
  });

  it('отклоняет старую запись, обновляет версию и сохраняет правки после выбора', async () => {
    const { session, status } = await open();
    remote = { userId: 1, revision: 7, draft: draft('Обновлено в телефоне') };
    session.change(draft('Правка'));
    await session.flush();
    expect(status).toHaveBeenLastCalledWith('conflict');
    expect(remote.draft?.title).toBe('Обновлено в телефоне');
    session.resolve(true);
    await waitFor(() => expect(status).toHaveBeenLastCalledWith('saved'));
    expect(remote).toEqual({ userId: 1, revision: 8, draft: draft('Правка') });
    session.close();
  });

  it('не восстанавливает пост при очистке во время автосохранения', async () => {
    const { session } = await open();
    session.change(draft('Готово'));
    const first = session.flush();
    session.change();
    await session.flush();
    await first;
    expect(remote.revision).toBe(2);
    expect(remote.draft).toBeUndefined();
    expect(sessionStorage.length).toBe(0);
    session.close();
  });

  it('не показывает локальные правки другому аккаунту при сбое сети', async () => {
    api.myPostDraft.mockRejectedValueOnce(new Error('offline'));
    const { session } = await open();
    session.change(draft('Личное'));
    session.close();
    remote = { userId: 2, revision: 0 };
    const other = await open(2);
    expect(other.restore).toHaveBeenCalledExactlyOnceWith(undefined);
    other.session.close();
    remote = { userId: 1, revision: 0 };
    const own = await open();
    expect(own.restore).toHaveBeenCalledWith(draft('Личное'));
    await waitFor(() => expect(own.status).toHaveBeenLastCalledWith('saved'));
    own.session.close();
  });

  it('передаёт очередь новому редактору без потери последней правки', async () => {
    const { session: first } = await open();
    const response = Promise.withResolvers<{ data: PostDraftState }>();
    const latest = Promise.withResolvers<{ data: PostDraftState }>();
    api.savePostDraft
      .mockReturnValueOnce(response.promise)
      .mockReturnValueOnce(latest.promise);
    first.change(draft('Начало'));
    const saving = first.flush();
    first.change(draft('Промежуточный текст'));
    first.close();
    const next = await open();
    expect(next.restore).toHaveBeenLastCalledWith(draft('Промежуточный текст'));
    next.session.change(draft('Последняя правка'));
    first.change(draft('Устаревший редактор'));
    expect(api.savePostDraft).toHaveBeenCalledTimes(1);

    response.resolve({
      data: { userId: 1, revision: 1, draft: draft('Начало') },
    });
    await waitFor(() => expect(api.savePostDraft).toHaveBeenCalledTimes(2));
    expect(api.savePostDraft.mock.calls[1][0].body).toEqual({
      userId: 1,
      revision: 1,
      draft: draft('Последняя правка'),
    });
    expect(
      JSON.parse(sessionStorage.getItem('communicore_post_draft:1')!),
    ).toEqual({
      revision: 1,
      draft: draft('Последняя правка'),
    });
    next.session.close();
    const final = await open();
    expect(final.restore).toHaveBeenCalledExactlyOnceWith(
      draft('Последняя правка'),
    );
    remote = { userId: 1, revision: 2, draft: draft('Последняя правка') };
    latest.resolve({ data: remote });
    await saving;
    expect(final.status).toHaveBeenLastCalledWith('saved');
    expect(sessionStorage.length).toBe(0);
    final.session.close();
    const reloaded = await open();
    expect(reloaded.restore).toHaveBeenCalledWith(remote.draft);
    reloaded.session.close();
  });

  it('сохраняет свежий текст при ошибке старого запроса и повторяет запись', async () => {
    const first = await open();
    const request = Promise.withResolvers<never>();
    api.savePostDraft.mockReturnValueOnce(request.promise);
    first.session.change(draft('Часть 1'));
    first.session.close();
    const next = await open();
    next.session.change(draft('Часть 2'));
    request.reject(new Error('offline'));
    await waitFor(() => expect(next.status).toHaveBeenLastCalledWith('error'));
    expect(sessionStorage.getItem('communicore_post_draft:1')).toContain(
      'Часть 2',
    );
    next.session.retry();
    await waitFor(() => expect(next.status).toHaveBeenLastCalledWith('saved'));
    expect(remote.draft?.title).toBe('Часть 2');
    next.session.close();
  });

  it('не заменяет версию с другого устройства после передачи очереди', async () => {
    const first = await open();
    const response = Promise.withResolvers<{ response: { status: number } }>();
    api.savePostDraft.mockReturnValueOnce(response.promise);
    first.session.change(draft('Первый'));
    first.session.close();
    const next = await open();
    next.session.change(draft('Локальные правки'));
    remote = { userId: 1, revision: 6, draft: draft('С другого устройства') };
    response.resolve({ response: { status: 409 } });
    await waitFor(() =>
      expect(next.status).toHaveBeenLastCalledWith('conflict'),
    );
    expect(api.savePostDraft).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem('communicore_post_draft:1')).toContain(
      'Локальные правки',
    );
    next.session.resolve(false);
    expect(next.restore).toHaveBeenLastCalledWith(remote.draft);
    next.session.close();
  });

  it('не возобновляет старую очередь при очистке данных вкладки', async () => {
    const first = await open();
    const old = Promise.withResolvers<{ data: PostDraftState }>();
    const current = Promise.withResolvers<{ data: PostDraftState }>();
    api.savePostDraft
      .mockReturnValueOnce(old.promise)
      .mockReturnValueOnce(current.promise);
    first.session.change(draft('Из прошлого сеанса'));
    const saving = first.session.flush();
    first.session.change(draft('Старая очередь'));
    first.session.close();
    sessionStorage.clear();
    const next = await open();
    expect(next.restore).toHaveBeenLastCalledWith(undefined);
    next.session.change(draft('Новый сеанс'));
    const fresh = next.session.flush();
    expect(api.savePostDraft).toHaveBeenCalledTimes(2);
    old.resolve({
      data: { userId: 1, revision: 1, draft: draft('Из прошлого сеанса') },
    });
    await saving;
    expect(api.savePostDraft).toHaveBeenCalledTimes(2);
    expect(sessionStorage.getItem('communicore_post_draft:1')).toContain(
      'Новый сеанс',
    );
    next.session.close();
    const third = await open();
    expect(third.restore).toHaveBeenCalledExactlyOnceWith(draft('Новый сеанс'));
    expect(api.myPostDraft).toHaveBeenCalledTimes(2);
    current.resolve({
      data: { userId: 1, revision: 2, draft: draft('Новый сеанс') },
    });
    await fresh;
    expect(third.status).toHaveBeenLastCalledWith('saved');
    third.session.close();
  });
  it('передаёт правки в памяти, если браузер не разрешил запись копии', async () => {
    const first = await open();
    const response = Promise.withResolvers<{ data: PostDraftState }>();
    api.savePostDraft.mockReturnValueOnce(response.promise);
    const disabled = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(() => {
        throw new DOMException('Full', 'QuotaExceededError');
      });
    try {
      first.session.change(draft('Без хранилища'));
      const saving = first.session.flush();
      first.session.close();
      const next = await open();
      expect(next.restore).toHaveBeenLastCalledWith(draft('Без хранилища'));
      response.resolve({
        data: { userId: 1, revision: 1, draft: draft('Без хранилища') },
      });
      await saving;
      expect(next.status).toHaveBeenLastCalledWith('saved');
      next.session.close();
    } finally {
      disabled.mockRestore();
    }
  });
});
