import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';

import HelpPage from './(public)/help/page';
import PublicRules from './(public)/rules/page';
import SupportPage from './(public)/support/page';

import { ViewerIdContext } from '@/entities/session';
import { DocumentContent } from '@/entities/site-document';

import { client } from '@/shared/api/generated/client.gen';
import { communityRules } from '@/shared/config/community-rules';
import { authReturn } from '@/shared/lib/helpers/authReturn';

const navigation = vi.hoisted(() => ({ query: '' }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(navigation.query),
  usePathname: () => '/help/',
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

const base = 'http://localhost:18932';
const path = base + '/api/site/help';
const server = setupServer();
const original = client.getConfig().baseUrl;
const article = {
  id: 5,
  key: 'faq',
  title: 'Настройки профиля',
  body: 'Откройте настройки',
  publishedAt: '2026-03-01T10:00:00Z',
  versionId: 9,
  categoryId: 4,
};
const page = {
  items: [article],
  total: 1,
  categories: [{ id: 4, name: 'Профиль', revision: 1 }],
};
beforeAll(() => {
  client.setConfig({ baseUrl: base });
  server.listen({ onUnhandledRequest: 'error' });
});
afterAll(() => {
  server.close();
  client.setConfig({ baseUrl: original });
});
afterEach(() => {
  server.resetHandlers();
  vi.unstubAllEnvs();
  navigation.query = '';
});
function mount(node: ReactNode, viewerId: string | null = null) {
  vi.stubEnv('NEXT_PUBLIC_API_URL', base);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ViewerIdContext.Provider value={viewerId}>
        {node}
      </ViewerIdContext.Provider>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

it('uses the original community rules when there is no publication', async () => {
  server.use(
    http.get(base + '/api/site/documents/rules', () =>
      HttpResponse.json({ message: 'not_found' }, { status: 404 }),
    ),
  );
  mount(<PublicRules />);
  expect(await screen.findByText(communityRules[0])).toBeVisible();
});

it('keeps formatting but never loads remote images or raw HTML from documents', () => {
  const { container } = render(
    <DocumentContent
      text={
        '**Заголовок**\n\n![Картинка](https://example.test/asset)\n\n<iframe src="https://example.test"></iframe>'
      }
    />,
  );
  expect(screen.getByText('Заголовок').tagName).toBe('STRONG');
  expect(container.querySelector('img,iframe,script')).toBeNull();
});

it('searches published articles as a guest and filters by category', async () => {
  const search = vi.fn();
  server.use(
    http.get(path, ({ request }) => {
      search(Object.fromEntries(new URL(request.url).searchParams));
      return HttpResponse.json(page);
    }),
  );
  const user = mount(<HelpPage />);
  expect(
    await screen.findByRole('link', { name: /Настройки профиля/ }),
  ).toHaveAttribute('href', '/help?article=5');
  await user.click(screen.getByRole('button', { name: 'Профиль' }));
  await user.type(screen.getByRole('searchbox'), 'Фото');
  await user.click(screen.getByRole('button', { name: 'Найти' }));
  await waitFor(() =>
    expect(search).toHaveBeenLastCalledWith(
      expect.objectContaining({ q: 'Фото', categoryId: '4', page: '1' }),
    ),
  );
});

it('votes only on the opened published version', async () => {
  const vote = vi.fn();
  navigation.query = 'article=5';
  server.use(
    http.get(path + '/5', () => HttpResponse.json(article)),
    http.put(path + '/5/vote', async ({ request }) => {
      vote(await request.json());
      return new HttpResponse(null, { status: 204 });
    }),
  );
  const user = mount(<HelpPage />, '7');
  await user.click(await screen.findByRole('button', { name: 'Да' }));
  expect(await screen.findByText('Спасибо за оценку!')).toBeVisible();
  expect(vote).toHaveBeenCalledWith({ versionId: 9, helpful: true });
  expect(authReturn('help-5').route).toBe('/help?article=5');
  expect(authReturn('help-5/evil').route).toBe('/profile');
});

it('only suggests articles on request, sending just the subject outside the URL', async () => {
  const search = vi.fn();
  server.use(
    http.post(path + '/suggest', async ({ request }) => {
      search(request.url, await request.json());
      return HttpResponse.json(page);
    }),
  );
  const user = mount(<SupportPage />, '7');
  await user.type(screen.getByLabelText('Тема'), 'Сменить фото');
  await user.type(screen.getByLabelText('Сообщение'), 'Личный вопрос');
  expect(search).not.toHaveBeenCalled();
  await user.click(
    screen.getByRole('button', { name: 'Найти статьи по теме' }),
  );
  expect(
    await screen.findByRole('link', { name: 'Настройки профиля' }),
  ).toHaveAttribute('href', '/help?article=5');
  expect(search).toHaveBeenCalledWith(path + '/suggest', {
    text: 'Сменить фото',
  });
  expect(screen.getByLabelText('Сообщение')).toHaveValue('Личный вопрос');
});
