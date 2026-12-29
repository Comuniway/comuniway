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

  it('не заменяет черновик аккаунта пустым гостевым редактором при повторном входе', async () => {
    remote.draft = draft('Личный текст');
    expect(transferDraft(draft(''))).toBe(true);
    completeGuestTransfer(1);
    const { session, restore, status } = await open();
    expect(restore).toHaveBeenCalledWith(remote.draft);
    expect(status).toHaveBeenLastCalledWith('saved');
    expect(api.savePostDraft).not.toHaveBeenCalled();
    session.close();
  });

  it('при повторе после сбоя сети обнаруживает правки из другой вкладки', async () => {
    const first = await open();
    const second = await open();
    first.session.change(draft('Вкладка 1'));
    api.savePostDraft.mockRejectedValueOnce(new Error('offline'));
    await first.session.flush();
    expect(first.status).toHaveBeenLastCalledWith('error');

    second.session.change(draft('Вкладка 2'));
    await second.session.flush();
    first.session.retry();
    await waitFor(() =>
      expect(first.status).toHaveBeenLastCalledWith('conflict'),
    );
    expect(remote.draft).toEqual(draft('Вкладка 2'));
    first.session.resolve(false);
    expect(first.restore).toHaveBeenLastCalledWith(remote.draft);
    expect(first.status).toHaveBeenLastCalledWith('saved');
    expect(api.savePostDraft).toHaveBeenCalledTimes(3);
    first.session.close();
    second.session.close();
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

  it('не отправляет следующую правку после выхода, даже если пришёл ответ предыдущей записи', async () => {
    const { session } = await open();
    const gate = Promise.withResolvers<{ data: PostDraftState }>();
    api.savePostDraft.mockReturnValueOnce(gate.promise);
    session.change(draft('До выхода'));
    const saving = session.flush();
    session.change(draft('Последняя правка'));
    session.close(true);
    remote = { userId: 1, revision: 1, draft: draft('До выхода') };
    gate.resolve({ data: remote });
    await saving;
    expect(api.savePostDraft).toHaveBeenCalledOnce();
    const own = await open();
    expect(own.restore).toHaveBeenCalledWith(draft('Последняя правка'));
    expect(own.status).toHaveBeenLastCalledWith('conflict');
    own.session.close();
  });
});
