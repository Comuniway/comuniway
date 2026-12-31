import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  it,
  vi,
} from 'vitest';

import { PostComments } from './PostComments';

import { PostReactions } from '@/features/post-reactions';
import { ReportButton } from '@/features/report';

import { useAuthStore, ViewerIdContext } from '@/entities/session';

import { client } from '@/shared/api/generated/client.gen';
import { SiteContext, siteDefaults } from '@/shared/config/site-settings';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

const base = 'http://localhost:18921';
const server = setupServer();
const original = client.getConfig().baseUrl;
const author = { id: '8', name: 'Виктор', role: 'member' as const };

beforeAll(() => {
  client.setConfig({ baseUrl: base });
  server.listen({ onUnhandledRequest: 'error' });
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function () {
      this.open = false;
    };
  }
});
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', base);
});
afterEach(() => {
  server.resetHandlers();
  useAuthStore.getState().actions.logout();
  vi.unstubAllEnvs();
});
afterAll(() => {
  server.close();
  client.setConfig({ baseUrl: original });
});

it('keeps comments readable and favorites usable while comments and likes are disabled', async () => {
  const favorite = vi.fn();
  const stats = {
    liked: false,
    favorited: false,
    likesCount: 3,
    commentsCount: 1,
    viewsCount: 9,
  };
  server.use(
    http.put(base + '/api/posts/12/reactions/favorite', async ({ request }) => {
      favorite(await request.json());
      return HttpResponse.json({ ...stats, favorited: true });
    }),
  );
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ViewerIdContext.Provider value='7'>
        <SiteContext.Provider
          value={{ ...siteDefaults, comments: false, likes: false }}
        >
          <PostReactions postId={12} stats={stats} />
          <PostComments
            postId={12}
            commentsCount={1}
            comments={[{ id: '2', author, text: 'Старый комментарий' }]}
          />
        </SiteContext.Provider>
      </ViewerIdContext.Provider>
    </QueryClientProvider>,
  );
  expect(screen.getByText('Старый комментарий')).toBeVisible();
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  expect(screen.queryByText('Ответить')).not.toBeInTheDocument();
  expect(
    screen.getByRole('button', { name: /Лайки временно отключены/ }),
  ).toBeDisabled();
  await user.click(
    screen.getByRole('button', { name: 'Добавить в избранное' }),
  );
  await waitFor(() => expect(favorite).toHaveBeenCalledWith({ active: true }));
});

it('allows reporting a reply but not adding a new one in a locked thread', async () => {
  const submit = vi.fn();
  server.use(
    http.put(base + '/api/comments/2/report', async ({ request }) => {
      submit(await request.json());
      return new HttpResponse(null, { status: 204 });
    }),
  );
  const user = userEvent.setup();
  render(
    <ViewerIdContext.Provider value='7'>
      <PostComments
        postId={12}
        locked
        commentsCount={2}
        comments={[
          {
            id: '2',
            author,
            text: '[@Автор](#comment-1) Ответ на скрытый комментарий',
          },
          {
            id: '3',
            author: { ...author, id: '7' },
            text: '[@Виктор](#comment-2) Ответ на видимый комментарий',
          },
        ]}
      />
    </ViewerIdContext.Provider>,
  );
  expect(screen.getByText(/Обсуждение закрыто/)).toBeInTheDocument();
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  expect(screen.queryByText('Ответить')).not.toBeInTheDocument();
  expect(screen.getByText('@Автор')).toHaveAttribute(
    'title',
    'Исходный комментарий недоступен',
  );
  expect(screen.getByRole('link', { name: '@Виктор' })).toHaveAttribute(
    'href',
    '#comment-2',
  );
  await user.click(
    screen.getByRole('button', { name: 'Пожаловаться на комментарий' }),
  );
  const send = screen.getByRole('button', { name: 'Отправить жалобу' });
  expect(send).toBeDisabled();
  await user.type(screen.getByLabelText('Причина жалобы'), '   Спам  ');
  await user.click(send);
  await waitFor(() => expect(submit).toHaveBeenCalledWith({ reason: 'Спам' }));
  expect(await screen.findByText('Жалоба отправлена.')).toBeInTheDocument();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

it('keeps a failed profile report for retry and hides reporting on the viewer’s profile', async () => {
  let attempts = 0;
  server.use(
    http.put(
      base + '/api/members/8/report',
      () => new HttpResponse(null, { status: ++attempts === 1 ? 500 : 204 }),
    ),
  );
  const user = userEvent.setup();
  function profile(viewer: string) {
    return (
      <ViewerIdContext.Provider value={viewer}>
        <ReportButton kind='profile' id={8} authorId={8} />
      </ViewerIdContext.Provider>
    );
  }
  const view = render(profile('7'));
  await user.click(
    screen.getByRole('button', { name: 'Пожаловаться на профиль' }),
  );
  const reason = screen.getByLabelText('Причина жалобы');
  await user.type(reason, 'Подозрительная ссылка');
  const send = screen.getByRole('button', { name: 'Отправить жалобу' });
  await user.click(send);
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Не удалось отправить',
  );
  expect(reason).toHaveValue('Подозрительная ссылка');
  await user.click(send);
  expect(await screen.findByText('Жалоба отправлена.')).toBeInTheDocument();
  view.rerender(profile('8'));
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'https://comuniway.com');
  view.rerender(profile('7'));
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});

it('preserves the draft when the thread closes while a member is writing', async () => {
  server.use(
    http.get(base + '/api/user/me', () =>
      HttpResponse.json({
        role: 'member',
        id: 7,
        name: 'Writer',
        email: 'writer@example.com',
        rank: 0,
      }),
    ),
    http.post(base + '/api/posts/12/comments', () =>
      HttpResponse.json({ message: 'discussion_closed' }, { status: 409 }),
    ),
  );
  const cache = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  useAuthStore.getState().actions.setStatus('authenticated');
  const user = userEvent.setup();
  const thread = (locked: boolean) => (
    <QueryClientProvider client={cache}>
      <ViewerIdContext.Provider value='7'>
        <PostComments
          postId={12}
          locked={locked}
          commentsCount={0}
          comments={[]}
        />
      </ViewerIdContext.Provider>
    </QueryClientProvider>
  );
  const view = render(thread(false));
  const draft = 'Текст до закрытия темы';
  await user.type(screen.getByLabelText('Комментарий'), draft);
  await user.click(
    screen.getByRole('button', { name: 'Отправить комментарий' }),
  );
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Обсуждение закрыто',
  );
  view.rerender(thread(true));
  const copy = screen.getByLabelText('Неотправленный комментарий');
  expect(copy).toHaveAttribute('readonly');
  expect(copy).toHaveValue(draft);
  expect(
    screen.queryByRole('button', { name: 'Отправить комментарий' }),
  ).not.toBeInTheDocument();
  view.rerender(thread(false));
  expect(screen.getByLabelText('Комментарий')).toHaveValue(draft);
});
