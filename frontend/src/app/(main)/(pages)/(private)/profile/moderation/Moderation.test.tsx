import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';

import ModerationPage from './page';

import { ViewerIdContext } from '@/entities/session';

import type { ModerationDecision } from '@/shared/api/generated';
import { client } from '@/shared/api/generated/client.gen';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/profile/moderation/',
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

const base = 'http://localhost:18922';
const server = setupServer();
const original = client.getConfig().baseUrl;
beforeAll(() => {
  client.setConfig({ baseUrl: base });
  server.listen({ onUnhandledRequest: 'error' });
});
afterEach(() => {
  server.resetHandlers();
  vi.unstubAllEnvs();
});
afterAll(() => {
  server.close();
  client.setConfig({ baseUrl: original });
});

function mount(api = base) {
  vi.stubEnv('NEXT_PUBLIC_API_URL', api);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ViewerIdContext.Provider value='7'>
        <ModerationPage />
      </ViewerIdContext.Provider>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

const createdAt = '2026-03-01T10:00:00Z';
const d: ModerationDecision = {
  id: 4,
  kind: 'comment',
  itemId: 8,
  reason: 'Вне темы',
  createdAt,
  state: 'active',
  excerpt: 'Текст скрытого комментария',
};

it('показывает решение и отправляет обращение без ID участника или текста публикации', async () => {
  let body: unknown;
  server.use(
    http.get(base + '/api/user/me/moderation', () =>
      HttpResponse.json({ total: 1, items: [d] }),
    ),
    http.post(base + '/api/user/me/appeals', async ({ request }) => {
      body = await request.json();
      return HttpResponse.json({
        id: 42,
        status: 'new',
        message: 'Это ответ автору',
        createdAt,
      });
    }),
  );
  const user = mount();
  expect(await screen.findByText('Вне темы')).toBeVisible();
  await user.click(screen.getByText('Фрагмент публикации'));
  expect(screen.getByText(d.excerpt!)).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Обжаловать решение' }));
  const submit = screen.getByRole('button', { name: 'Отправить апелляцию' });
  expect(submit).toBeDisabled();
  await user.type(
    screen.getByLabelText(/Почему решение/),
    ' Это ответ автору ',
  );
  await user.click(submit);
  expect(await screen.findByText('Апелляция №42')).toBeVisible();
  expect(body).toEqual({
    kind: 'comment',
    decisionId: 4,
    message: 'Это ответ автору',
  });
  expect(screen.queryByText('Обжаловать решение')).not.toBeInTheDocument();
});

it('сохраняет доводы после ошибки прокси и разрешает повторить отправку', async () => {
  let attempts = 0;
  const message = 'Проверьте контекст';
  server.use(
    http.get(base + '/api/user/me/moderation', () =>
      HttpResponse.json({ total: 1, items: [d] }),
    ),
    http.post(base + '/api/user/me/appeals', () => {
      attempts++;
      if (attempts === 1)
        return HttpResponse.html('<h1>Bad gateway</h1>', { status: 502 });
      return HttpResponse.json({ id: 17, status: 'new', message, createdAt });
    }),
  );
  const user = mount();
  await user.click(
    await screen.findByRole('button', { name: 'Обжаловать решение' }),
  );
  const input = screen.getByLabelText(/Почему решение/);
  const submit = screen.getByRole('button', { name: 'Отправить апелляцию' });
  await user.type(input, message);
  await user.click(submit);
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Не удалось отправить апелляцию',
  );
  expect(input).toHaveValue(message);
  expect(attempts).toBe(1);
  await user.click(submit);
  expect(await screen.findByText('Апелляция №17')).toBeVisible();
  expect(attempts).toBe(2);
});

it('скрывает форму для открытой апелляции и восстановленной записи', async () => {
  server.use(
    http.get(base + '/api/user/me/moderation', () =>
      HttpResponse.json({
        total: 2,
        items: [
          {
            ...d,
            latestAppeal: {
              id: 21,
              message: 'Моя заявка',
              status: 'reviewing',
              createdAt,
            },
          },
          {
            ...d,
            id: 2,
            state: 'reversed',
            latestAppeal: {
              id: 14,
              message: 'Пожалуйста, верните ответ',
              status: 'approved',
              createdAt,
              resolvedAt: createdAt,
              reply: 'Решение пересмотрено',
            },
          },
        ],
      }),
    ),
  );
  mount();
  expect(await screen.findByText('На рассмотрении')).toBeVisible();
  expect(screen.getByText('Решение пересмотрено')).toBeVisible();
  expect(screen.queryByText('Обжаловать решение')).not.toBeInTheDocument();
  expect(screen.queryByText('Добавить новые доводы')).not.toBeInTheDocument();
});

it('за пределами dev и локальной разработки личная очередь отключена', () => {
  mount('https://comuniway.com');
  expect(screen.getByText('Раздел пока недоступен.')).toBeVisible();
});
