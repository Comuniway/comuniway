import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';

import NotificationsPage from './(private)/notifications/page';
import MySupportPage from './(private)/profile/support/page';
import SupportPage from './(public)/support/page';

import { ViewerIdContext } from '@/entities/session';

import type { SupportTicket } from '@/shared/api/generated';
import { client } from '@/shared/api/generated/client.gen';
import { authReturn } from '@/shared/lib/helpers/authReturn';

const navigation = vi.hoisted(() => ({ replace: vi.fn(), search: '' }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(navigation.search),
  usePathname: () => '/profile/support/',
  useRouter: () => ({ replace: navigation.replace, push: vi.fn() }),
}));

vi.mock('@/features/support-images', () => ({
  SupportImages: ({ onChange }: { onChange: (ids: number[]) => void }) => (
    <button type='button' onClick={() => onChange([51])}>
      Прикрепить скриншот
    </button>
  ),
  SupportAttachments: ({ ids }: { ids: number[] }) => <p>Файл №{ids[0]}</p>,
}));

const base = 'http://localhost:18931';
const tickets = base + '/api/support';
const server = setupServer();
const original = client.getConfig().baseUrl;
beforeAll(() => {
  client.setConfig({ baseUrl: base });
  server.listen({ onUnhandledRequest: 'error' });
});
afterEach(() => {
  vi.unstubAllEnvs();
  server.resetHandlers();
  navigation.replace.mockReset();
  navigation.search = '';
});
afterAll(() => {
  server.close();
  client.setConfig({ baseUrl: original });
});

const createdAt = '2026-03-01T10:00:00Z';
const ticket: SupportTicket = {
  id: 9,
  subject: 'Вопрос по настройкам',
  category: 'account',
  status: 'new',
  priority: 'normal',
  revision: 4,
  requesterId: 7,
  requester: 'member',
  escalated: false,
  createdAt,
  updatedAt: createdAt,
  dueAt: createdAt,
  overdue: false,
};
function mount(page: ReactNode, viewer: string | null = '7', api = base) {
  vi.stubEnv('NEXT_PUBLIC_API_URL', api);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ViewerIdContext.Provider value={viewer}>{page}</ViewerIdContext.Provider>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

it('does not request support data in production', () => {
  mount(
    <>
      <SupportPage />
      <MySupportPage />
    </>,
    '7',
    'https://www.comuniway.com',
  );
  expect(screen.getAllByText('Раздел пока недоступен.')).toHaveLength(2);
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});

it('preserves the support destination across sign-in', () => {
  mount(<SupportPage />, null);
  expect(screen.getByRole('link', { name: 'Войти' })).toHaveAttribute(
    'href',
    '/auth?mode=login&from=support',
  );
  expect(authReturn('support').route).toBe('/support');
  expect(authReturn('my-support').route).toBe('/profile/support');
});

it('selects a complaint target from public search and opens the new conversation', async () => {
  const send = vi.fn();
  server.use(
    http.get(base + '/api/members', () =>
      HttpResponse.json({
        members: [
          { author: { id: 5, displayName: 'Alex', username: 'alex_5' } },
          { author: { id: 7, displayName: 'Me', username: 'me' } },
        ],
        total: 2,
      }),
    ),
    http.post(tickets, async ({ request }) => {
      send(await request.json());
      return HttpResponse.json({ id: 9 }, { status: 201 });
    }),
  );
  const user = mount(<SupportPage />);
  expect(screen.getAllByRole('option')).toHaveLength(5);
  await user.selectOptions(screen.getByLabelText('Категория'), 'staff');
  await user.type(screen.getByLabelText('Сотрудник'), 'alex');
  await user.click(await screen.findByRole('button', { name: /@alex_5/ }));
  await user.type(screen.getByLabelText('Тема'), ' Вопрос о правилах ');
  await user.type(screen.getByLabelText('Сообщение'), 'Проверьте ответ');
  await user.click(screen.getByText('Прикрепить скриншот'));
  await user.click(screen.getByRole('button', { name: 'Отправить обращение' }));
  await waitFor(() =>
    expect(navigation.replace).toHaveBeenCalledWith(
      '/profile/support?ticket=9',
    ),
  );
  expect(send).toHaveBeenCalledWith({
    category: 'staff',
    subject: 'Вопрос о правилах',
    body: 'Проверьте ответ',
    imageIds: [51],
    target: 'alex_5',
  });
});

it('shows a paginated member list linking to an individual thread', async () => {
  server.use(
    http.get(tickets, () => HttpResponse.json({ items: [ticket], total: 19 })),
  );
  mount(<MySupportPage />);
  expect(
    await screen.findByRole('link', { name: /Вопрос по настройкам/ }),
  ).toHaveAttribute('href', '/profile/support?ticket=9');
  expect(
    screen.getByRole('navigation', { name: 'Страницы обращений' }),
  ).toBeVisible();
});

function conversation(status: SupportTicket['status']) {
  navigation.search = 'ticket=9';
  const send = vi.fn();
  const note = {
    id: 1,
    body: 'Здравствуйте',
    author: 'Admin',
    staff: true,
    private: false,
    createdAt,
    imageIds: [11],
  };
  server.use(
    http.get(tickets + '/9', () =>
      HttpResponse.json({
        ticket: {
          ...ticket,
          status,
          revision: ticket.revision + send.mock.calls.length,
          ...(send.mock.calls.some(([body]) => body.action === 'rate')
            ? { rating: 4 }
            : {}),
        },
        messages: [
          note,
          {
            ...note,
            id: 2,
            body: 'Личная заметка',
            private: true,
            imageIds: [22],
          },
        ],
        events: [],
        reviewers: [],
      }),
    ),
    http.post(tickets + '/9', async ({ request }) => {
      send(await request.json());
      return new HttpResponse(null, { status: 204 });
    }),
  );
  return { user: mount(<MySupportPage />), send };
}

it('replies with attachments without exposing private notes', async () => {
  const { user, send } = conversation('waiting');
  expect(await screen.findByText('Здравствуйте')).toBeVisible();
  expect(screen.getByText('Файл №11')).toBeVisible();
  expect(screen.queryByText('Личная заметка')).not.toBeInTheDocument();
  expect(screen.queryByText('Файл №22')).not.toBeInTheDocument();
  await user.type(screen.getByLabelText('Ваш ответ'), 'Прилагаю скриншот');
  await user.click(screen.getByText('Прикрепить скриншот'));
  await user.click(screen.getByRole('button', { name: 'Отправить ответ' }));
  expect(await screen.findByText('Ответ отправлен.')).toBeVisible();
  expect(send).toHaveBeenCalledWith({
    action: 'reply',
    revision: 4,
    body: 'Прилагаю скриншот',
    imageIds: [51],
  });
});

it('rates the resolution once and reopens with the current revision', async () => {
  const { user, send } = conversation('resolved');
  await user.click(await screen.findByRole('radio', { name: '4 из 5' }));
  await user.click(screen.getByText('Отправить оценку'));
  expect(await screen.findByText('Ваша оценка — 4 из 5')).toBeVisible();
  expect(screen.queryByRole('radio')).not.toBeInTheDocument();
  expect(send).toHaveBeenCalledWith({ action: 'rate', revision: 4, rating: 4 });
  await user.type(screen.getByLabelText('Вопрос остался?'), 'Снова ошибка');
  await user.click(screen.getByText('Открыть обращение снова'));
  expect(await screen.findByText('Обращение открыто снова.')).toBeVisible();
  expect(send).toHaveBeenCalledWith({
    action: 'reopen',
    revision: 5,
    body: 'Снова ошибка',
    imageIds: [],
  });
});

it('opens support notifications in the correct member or staff workspace', async () => {
  server.use(
    http.get(base + '/api/user/me/notifications', () =>
      HttpResponse.json({
        total: 2,
        unread: 0,
        notifications: ['support_update', 'support_staff'].map(
          (kind, index) => ({
            id: index + 1,
            kind,
            createdAt,
            excerpt: 'Обращение №' + (index + 9),
            read: true,
            actor: { id: 0, displayName: 'Поддержка', username: 'system' },
          }),
        ),
      }),
    ),
  );
  mount(<NotificationsPage />);
  const links = await screen.findAllByRole('link', {
    name: 'Открыть обращение',
  });
  expect(links.map((a) => a.getAttribute('href'))).toEqual([
    '/profile/support?ticket=9',
    '/admin?ticket=10',
  ]);
});
