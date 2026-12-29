import { Suspense } from 'react';
import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';

import InterceptorProvider from '../../../../../providers/interceptor/interceptor';

import PostPage from './page';

import { postDetailKey } from '@/entities/post';
import { SESSION_SNAPSHOT_KEY, useAuthStore } from '@/entities/session';

import type { PostCommentItem } from '@/shared/api/generated';
import { client } from '@/shared/api/generated/client.gen';

let viewer: number | null;
let postId: number;
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => `/posts/${postId}/`,
}));

const original = client.getConfig().baseUrl;
const api = 'http://localhost/api';
const author = {
  id: 7,
  username: 'reader7',
  displayName: 'Читатель',
  rank: 0,
  role: 'member',
} as const;
const comments: PostCommentItem[] = [];
const server = setupServer(
  http.get(api + '/user/me', () =>
    viewer === null
      ? HttpResponse.json({}, { status: 401 })
      : HttpResponse.json({ ...author, id: viewer, name: 'reader' + viewer }),
  ),
  http.get(api + '/posts/:id', ({ params }) =>
    HttpResponse.json({
      id: Number(params.id),
      title: 'Пост',
      contentMd: 'Текст',
      author,
      type: 'Гайд',
      category: 'Раздел',
      createdAt: '2026-06-01T10:00:00Z',
      comments,
      postStats: {
        viewsCount: 1,
        likesCount: 0,
        commentsCount: comments.length,
      },
    }),
  ),
  http.post(api + '/posts/:id/views', () =>
    HttpResponse.json({ viewsCount: 1 }),
  ),
  http.get(api + '/posts', () =>
    HttpResponse.json({ posts: [], totalCountEstimated: 0 }),
  ),
);

beforeAll(() => {
  client.setConfig({ baseUrl: 'http://localhost' });
  server.listen({ onUnhandledRequest: 'error' });
});
afterEach(() => {
  vi.restoreAllMocks();
  server.resetHandlers();
  useAuthStore.getState().actions.logout();
  sessionStorage.clear();
  comments.length = 0;
});
afterAll(() => {
  client.setConfig({ baseUrl: original });
  server.close();
});

async function openPost(
  account: number,
  id = 42,
  cache = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  }),
) {
  viewer = account;
  postId = id;
  useAuthStore.getState().actions.setStatus('loading');
  const params = Promise.resolve({ id: '_' });
  const view = await act(async () =>
    render(
      <QueryClientProvider client={cache}>
        <InterceptorProvider>
          <Suspense>
            <PostPage params={params} />
          </Suspense>
        </InterceptorProvider>
      </QueryClientProvider>,
    ),
  );
  const input = await screen.findByLabelText('Комментарий');
  const send = screen.getByRole('button', { name: 'Отправить комментарий' });
  return {
    input,
    send,
    unmount: view.unmount,
    close: () => {
      view.unmount();
      cache.clear();
    },
  };
}

it.each([
  { status: 401, storage: true },
  { status: 401, storage: false },
  { status: 500, storage: true },
])(
  'после $status восстанавливает текст только автору на том же посте и очищает после успешного повтора (sessionStorage: $storage)',
  async ({ status, storage }) => {
    if (!storage)
      vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
        throw new DOMException('Storage blocked', 'SecurityError');
      });
    const sent: unknown[] = [];
    const gate = Promise.withResolvers<void>();
    const draft = '  Неотправленный текст  ';
    server.use(
      http.post(api + '/posts/42/comments', async ({ request }) => {
        sent.push(await request.json());
        if (sent.length === 1) {
          if (status === 401) viewer = null;
          return HttpResponse.json({}, { status });
        }
        await gate.promise;
        comments.push({
          id: 125,
          contentMd: draft.trim(),
          author,
          createdAt: '2026-06-01T10:10:00Z',
        });
        return HttpResponse.json({ id: 125 }, { status: 201 });
      }),
    );
    const page = await openPost(7);
    fireEvent.change(page.input, { target: { value: draft } });
    fireEvent.click(page.send);
    if (status === 401) {
      expect(
        await screen.findByText('Войдите, чтобы оставить комментарий'),
      ).toHaveAttribute('href', '/auth?mode=login&from=42');
      expect(screen.queryByText(draft.trim())).toBeNull();
      expect(screen.queryByLabelText('Комментарий')).toBeNull();
    } else {
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Не удалось отправить комментарий',
      );
      expect(page.input).toHaveValue(draft);
    }
    page.close();

    const otherAccount = await openPost(8);
    expect(otherAccount.input).toHaveValue('');
    otherAccount.close();
    const otherPost = await openPost(7, 43);
    expect(otherPost.input).toHaveValue('');
    otherPost.close();
    const resumed = await openPost(7);
    expect(resumed.input).toHaveValue(draft);
    expect(sent).toHaveLength(1);
    await userEvent.setup().dblClick(resumed.send);
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(resumed.input).toBeDisabled();
    expect(resumed.input).toHaveValue(draft);
    expect(screen.getByText('Отправляется…')).toBeVisible();
    gate.resolve();
    await waitFor(() => expect(resumed.input).toBeEnabled());
    expect(resumed.input).toHaveValue('');
    expect(screen.getByText('Комментарии (1)')).toBeVisible();
    expect(screen.getAllByText(draft.trim())).toHaveLength(1);
    expect(sent).toEqual([
      { contentMd: draft.trim() },
      { contentMd: draft.trim() },
    ]);
    resumed.close();
    const reloaded = await openPost(7);
    expect(reloaded.input).toHaveValue('');
    reloaded.close();
  },
);

it('при возврате на пост до подтверждения не отправляет комментарий повторно', async () => {
  const cache = new QueryClient();
  const gate = Promise.withResolvers<void>();
  const send = vi.fn(async () => {
    await gate.promise;
    return HttpResponse.json({ id: 21 }, { status: 201 });
  });
  server.use(http.post(api + '/posts/42/comments', send));
  const page = await openPost(7, 42, cache);
  fireEvent.change(page.input, { target: { value: 'Ожидает отправки' } });
  fireEvent.click(page.send);
  await waitFor(() => expect(send).toHaveBeenCalledOnce());
  page.unmount();
  const resumed = await openPost(7, 42, cache);
  expect(resumed.input).toBeDisabled();
  expect(resumed.input).toHaveValue('Ожидает отправки');
  fireEvent.click(resumed.send);
  gate.resolve();
  await waitFor(() => expect(resumed.input).toBeEnabled());
  expect(resumed.input).toHaveValue('');
  expect(send).toHaveBeenCalledOnce();
  resumed.close();
});

it('два нажатия до обновления интерфейса отправляют один запрос', async () => {
  const gate = Promise.withResolvers<void>();
  const send = vi.fn(async () => {
    await gate.promise;
    return HttpResponse.json({ id: 21 }, { status: 201 });
  });
  server.use(http.post(api + '/posts/42/comments', send));
  const page = await openPost(7);
  fireEvent.change(page.input, { target: { value: 'Один комментарий' } });
  fireEvent.click(page.send);
  fireEvent.click(page.send);
  await waitFor(() => expect(page.input).toBeDisabled());
  gate.resolve();
  await waitFor(() => expect(page.input).toBeEnabled());
  expect(send).toHaveBeenCalledOnce();
  page.close();
});

it('нажатие «Ответить» при отправке не дублирует уже отправленный текст', async () => {
  comments.push({
    id: 120,
    contentMd: 'Первый комментарий',
    author,
    createdAt: '2026-06-01T10:10:00Z',
  });
  const gate = Promise.withResolvers<void>();
  server.use(
    http.post(api + '/posts/42/comments', async () => {
      await gate.promise;
      return HttpResponse.json({ id: 121 }, { status: 201 });
    }),
  );
  const page = await openPost(7);
  const draft = 'Текст для первой отправки';
  fireEvent.change(page.input, { target: { value: draft } });
  fireEvent.click(page.send);
  await waitFor(() => expect(page.input).toBeDisabled());
  const reply = screen.getByRole('button', { name: 'Ответить' });
  expect(reply).toBeDisabled();
  fireEvent.click(reply);
  gate.resolve();
  await waitFor(() => expect(page.input).toBeEnabled());
  expect(page.input).toHaveValue('');
  expect(reply).toBeEnabled();
  page.close();
});

it.each([{}, { id: -1 }, { id: '1' }])(
  'сохраняет текст при недостоверном подтверждении %j',
  async (response) => {
    server.use(
      http.post(api + '/posts/42/comments', () =>
        HttpResponse.json(response, { status: 201 }),
      ),
    );
    const page = await openPost(7);
    const draft = 'Отправка без подтверждения';
    fireEvent.change(page.input, { target: { value: draft } });
    fireEvent.click(page.send);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Сервер не подтвердил отправку',
    );
    expect(page.input).toHaveValue(draft);
    page.close();
  },
);

it('не отправляет отложенный комментарий от имени другого аккаунта при восстановлении сети', async () => {
  const cache = new QueryClient();
  const postedBy: (number | null)[] = [];
  server.use(
    http.post(api + '/posts/42/comments', () => {
      if (!onlineManager.isOnline()) return HttpResponse.error();
      postedBy.push(viewer);
      return HttpResponse.json({ id: 21 }, { status: 201 });
    }),
  );
  const page = await openPost(7, 42, cache);
  const draft = 'Текст первого пользователя';
  fireEvent.change(page.input, { target: { value: draft } });
  onlineManager.setOnline(false);
  try {
    fireEvent.click(page.send);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Не удалось отправить комментарий',
    );
    expect(page.input).toHaveValue(draft);
    viewer = 8;
    fireEvent(
      window,
      new StorageEvent('storage', {
        key: SESSION_SNAPSHOT_KEY,
        oldValue: localStorage.getItem(SESSION_SNAPSHOT_KEY),
      }),
    );
  } finally {
    onlineManager.setOnline(true);
  }
  await waitFor(() => expect(cache.isMutating()).toBe(0));
  expect(postedBy).toEqual([]);
  expect(await screen.findByLabelText('Комментарий')).toHaveValue('');
  page.close();
  const resumed = await openPost(7);
  expect(resumed.input).toHaveValue(draft);
  fireEvent.click(resumed.send);
  await waitFor(() => expect(resumed.input).toHaveValue(''));
  expect(postedBy).toEqual([7]);
  resumed.close();
});

it.each([401, 500])(
  'поздний ответ %i не сбрасывает новую сессию и не возвращает данные прошлого аккаунта',
  async (status) => {
    const cache = new QueryClient();
    const gate = Promise.withResolvers<void>();
    const send = vi.fn(async () => {
      await gate.promise;
      return HttpResponse.json({}, { status });
    });
    server.use(http.post(api + '/posts/42/comments', send));
    const page = await openPost(7, 42, cache);
    fireEvent.change(page.input, { target: { value: 'Содержимое черновика' } });
    fireEvent.click(page.send);
    await waitFor(() => expect(send).toHaveBeenCalledOnce());
    viewer = 8;
    fireEvent(
      window,
      new StorageEvent('storage', {
        key: SESSION_SNAPSHOT_KEY,
        oldValue: localStorage.getItem(SESSION_SNAPSHOT_KEY),
      }),
    );
    const oldPost = postDetailKey(42, '7');
    await waitFor(() => expect(cache.getQueryData(oldPost)).toBeUndefined());
    expect(await screen.findByLabelText('Комментарий')).toHaveValue('');
    gate.resolve();
    await waitFor(() => expect(cache.isMutating()).toBe(0));
    expect(useAuthStore.getState().status).toBe('authenticated');
    expect(cache.getQueryData(oldPost)).toBeUndefined();
    page.close();
  },
);
