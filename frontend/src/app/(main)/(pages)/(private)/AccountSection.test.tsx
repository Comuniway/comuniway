import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import NotificationsPage from './notifications/page';

import { ProfileDashboard } from '@/features/profile-dashboard';

import { ViewerIdContext } from '@/entities/session';

import { client } from '@/shared/api/generated/client.gen';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/notifications',
}));

const server = setupServer();
const api = 'http://localhost/api';
const me = api + '/user/me';
const createdAt = '2026-02-01T10:00:00Z';
const actor = {
  id: 8,
  username: 'reader',
  displayName: 'Ольга',
  role: 'member',
  rank: 0,
};
const original = client.getConfig().baseUrl;
beforeAll(() => {
  client.setConfig({ baseUrl: 'http://localhost' });
  server.listen({ onUnhandledRequest: 'error' });
});
afterEach(() => server.resetHandlers());
afterAll(() => {
  client.setConfig({ baseUrl: original });
  server.close();
});

function account(renderPage: (viewer: string) => React.ReactNode) {
  const store = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const tree = (viewer: string) => (
    <QueryClientProvider client={store}>
      <ViewerIdContext.Provider value={viewer}>
        {renderPage(viewer)}
      </ViewerIdContext.Provider>
    </QueryClientProvider>
  );
  const view = render(tree('7'));
  return (viewer: string) => view.rerender(tree(viewer));
}

describe('Данные аккаунта', () => {
  it('показывает ошибку в списке профиля без данных статистики', async () => {
    server.use(
      http.get(api + '/posts', ({ request }) =>
        HttpResponse.json(
          new URL(request.url).searchParams.has('favorites')
            ? { posts: [], totalCountEstimated: 0 }
            : {
                posts: [
                  { id: 20, title: 'Пост', category: 'default', createdAt },
                ],
                totalCountEstimated: 1,
              },
        ),
      ),
      http.get(me + '/comments', () =>
        HttpResponse.json({ comments: [], total: 0 }),
      ),
    );
    account((viewer) => <ProfileDashboard userId={viewer} />);
    expect(
      await screen.findByText(/Не удалось загрузить список/),
    ).toBeVisible();
    expect(
      await screen.findByText('Здесь появятся сохранённые посты.'),
    ).toBeVisible();
  });

  it('показывает посты автора, избранное и ссылки на каждый комментарий одного поста', async () => {
    server.use(
      http.get(api + '/posts', ({ request }) => {
        const search = new URL(request.url).searchParams;
        const own =
          search.get('authorId') === '7' &&
          search.get('sortBy') === 'last_activity';
        const saved = search.get('favorites') === 'true';
        if (!own && !saved) return HttpResponse.error();
        return HttpResponse.json({
          posts: [
            {
              id: own ? 20 : 21,
              title: own ? 'Мой пост' : 'Сохранённый пост',
              category: 'default',
              createdAt,
              postStats: { viewsCount: 22, commentsCount: 7 },
            },
          ],
          totalCountEstimated: 1,
        });
      }),
      http.get(me + '/comments', () =>
        HttpResponse.json({
          comments: [11, 10].map((id) => ({
            id,
            postId: 12,
            title: 'Чужой пост',
            contentMd: 'Ответ ' + id,
            category: 'default',
            createdAt,
            viewsCount: 5,
            commentsCount: 2,
          })),
          total: 2,
        }),
      ),
    );
    account((viewer) => <ProfileDashboard userId={viewer} />);
    expect(await screen.findByText('Мой пост')).toBeInTheDocument();
    expect(await screen.findByText('Сохранённый пост')).toBeInTheDocument();
    const comments = await screen.findByRole('list', {
      name: 'Последние комментарии',
    });
    expect(
      within(comments)
        .getAllByRole('link')
        .map((a) => a.getAttribute('href')),
    ).toEqual(['/posts/12#comment-11', '/posts/12#comment-10']);
  });

  it('отмечает только показанные события и разделяет кэш двух пользователей', async () => {
    let read = false;
    let empty = false;
    const mark = vi.fn();
    server.use(
      http.get(me + '/notifications', () =>
        HttpResponse.json({
          total: empty ? 0 : 1,
          unread: empty || read ? 0 : 1,
          notifications: empty
            ? []
            : [
                {
                  id: 17,
                  postId: 12,
                  commentId: 31,
                  kind: 'reply',
                  title: 'Новый ответ',
                  actor,
                  read,
                  createdAt,
                },
              ],
        }),
      ),
      http.put(me + '/notifications/read', async ({ request }) => {
        mark(await request.json());
        read = true;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const change = account(() => <NotificationsPage />);
    const link = await screen.findByRole('link', { name: 'Новый ответ' });
    expect(link).toHaveAttribute('href', '/posts/12#comment-31');
    expect(screen.getByRole('link', { name: 'Ольга' })).toHaveAttribute(
      'href',
      '/user?id=8',
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Прочитать все' }),
    );
    expect(await screen.findByText('Непрочитанных — 0')).toBeInTheDocument();
    expect(mark).toHaveBeenCalledWith({ id: 17, through: true });
    empty = true;
    change('9');
    expect(screen.queryByText('Новый ответ')).not.toBeInTheDocument();
    expect(await screen.findByText('Уведомлений пока нет')).toBeInTheDocument();
  });

  it('позволяет повторить запрос после ошибки', async () => {
    server.use(http.get(me + '/notifications', () => HttpResponse.error()));
    account(() => <NotificationsPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Не удалось загрузить уведомления',
    );
    server.use(
      http.get(me + '/notifications', () =>
        HttpResponse.json({ notifications: [], total: 0, unread: 0 }),
      ),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByText('Уведомлений пока нет')).toBeInTheDocument();
  });
});
