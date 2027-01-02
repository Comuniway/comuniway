import { type ReactNode, StrictMode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import useRecordView from './useRecordView';

import {
  postGetQueryKey,
  postsListQueryKey,
} from '@/shared/api/generated/@tanstack/react-query.gen';

const view = vi.hoisted(() => vi.fn());
vi.mock('@/shared/api/generated', () => ({ postView: view }));

it('засчитывает только видимый пост и не прибавляет просмотры после обновления или смены фокуса', async () => {
  const visible = vi
    .spyOn(document, 'visibilityState', 'get')
    .mockReturnValue('hidden');
  const store = new QueryClient();
  const detail = [...postGetQueryKey({ path: { postId: 1 } }), '2'];
  const list = [...postsListQueryKey(), '2'];
  const cards = [...postsListQueryKey(), '2', 'cards'];
  store.setQueryData(cards, { posts: [{ id: 1 }] });
  store.setQueryData(detail, {
    id: 1,
    postStats: { viewsCount: 2, liked: true },
  });
  store.setQueryData(list, {
    posts: [
      { id: 1, postStats: { viewsCount: 1, favorited: true } },
      { id: 2, postStats: { viewsCount: 7 } },
    ],
  });
  view.mockResolvedValue({ data: { viewsCount: 3 } });
  const hook = renderHook((id: number | undefined) => useRecordView(id), {
    initialProps: 1,
    wrapper: ({ children }: { children: ReactNode }) => (
      <StrictMode>
        <QueryClientProvider client={store}>{children}</QueryClientProvider>
      </StrictMode>
    ),
  });
  expect(view).not.toHaveBeenCalled();
  visible.mockReturnValue('visible');
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await waitFor(() =>
    expect(store.getQueryData(detail)).toMatchObject({
      postStats: { viewsCount: 3, liked: true },
    }),
  );
  expect(store.getQueryData(list)).toMatchObject({
    posts: [
      { id: 1, postStats: { viewsCount: 3, favorited: true } },
      { id: 2, postStats: { viewsCount: 7 } },
    ],
  });
  expect(store.getQueryData(cards)).toMatchObject({
    posts: [{ id: 1, postStats: { viewsCount: 3 } }],
  });
  hook.rerender(1);
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect(view).toHaveBeenCalledExactlyOnceWith({ path: { postId: 1 } });
  hook.rerender(2);
  expect(view).toHaveBeenCalledTimes(2);
  expect(view).toHaveBeenLastCalledWith({ path: { postId: 2 } });
});
