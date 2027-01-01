import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';

import { LoginForm } from './LoginForm';
import { VerificationForm } from './VerificationForm';

import { client } from '@/shared/api/generated/client.gen';
import { AppRouter } from '@/shared/config/app-router';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn() }),
}));

const server = setupServer();
const original = client.getConfig().baseUrl;
beforeAll(() => {
  client.setConfig({ baseUrl: 'http://localhost' });
  server.listen({ onUnhandledRequest: 'error' });
});
afterEach(() => server.resetHandlers());
afterAll(() => {
  server.close();
  client.setConfig({ baseUrl: original });
});

it.each([false, true])(
  'передаёт выбор «Запомнить меня» (%s) и показывает ответ 429',
  async (rememberMe) => {
    let body: unknown;
    server.use(
      http.post('http://localhost/api/auth/login', async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(
          { code: 'RateLimited', retryAfter: 25 },
          { status: 429 },
        );
      }),
    );
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <LoginForm />
      </QueryClientProvider>,
    );
    await user.type(
      screen.getByLabelText('Имя пользователя или почта'),
      'reader',
    );
    await user.type(screen.getByLabelText('Пароль'), 'testpass1');
    const box = screen.getByRole('checkbox', { name: 'Запомнить меня' });
    expect(box).not.toBeChecked();
    if (rememberMe) await user.click(box);
    await user.click(screen.getByRole('button', { name: 'Войти' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Повторите через 25 сек.',
    );
    expect(body).toEqual({
      login: 'reader',
      password: 'testpass1',
      rememberMe,
    });
  },
);

it('после проверки пароля отправляет апелляцию только с одноразовым кодом', async () => {
  const token = '00000000-0000-4000-8000-000000000043';
  let submitted: unknown;
  server.use(
    http.post('http://localhost/api/auth/login', () =>
      HttpResponse.json(
        { kind: 'ban', reason: 'Нарушение правил', appealToken: token },
        { status: 403 },
      ),
    ),
    http.post('http://localhost/api/auth/ban-appeal', async ({ request }) => {
      submitted = await request.json();
      return HttpResponse.json({
        id: 9,
        status: 'new',
        message: 'Прошу проверить',
        createdAt: '2026-03-01T10:00:00Z',
      });
    }),
  );
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <LoginForm />
    </QueryClientProvider>,
  );
  expect(screen.queryByText('Обжаловать решение')).not.toBeInTheDocument();
  await user.type(
    screen.getByLabelText('Имя пользователя или почта'),
    'reader',
  );
  await user.type(screen.getByLabelText('Пароль'), 'testpass1');
  await user.click(screen.getByRole('button', { name: 'Войти' }));
  await user.click(
    await screen.findByRole('button', { name: 'Обжаловать решение' }),
  );
  await user.type(screen.getByLabelText(/Почему решение/), 'Прошу проверить');
  await user.click(screen.getByRole('button', { name: 'Отправить апелляцию' }));
  expect(await screen.findByText('Апелляция отправлена.')).toBeVisible();
  expect(submitted).toEqual({ token, message: 'Прошу проверить' });
  expect(screen.queryByText('Обжаловать решение')).not.toBeInTheDocument();
});

it('не отправляет на отсутствующую страницу восстановления пароля', () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <LoginForm />
    </QueryClientProvider>,
  );
  expect(
    screen.queryByRole('link', { name: 'Забыли пароль?' }),
  ).not.toBeInTheDocument();
});

it('предлагает войти без обещания отправки письма', () => {
  render(<VerificationForm />);
  expect(screen.getByText(/Подтверждать почту пока не нужно/)).toBeVisible();
  expect(
    screen.queryByRole('button', { name: /отправить/i }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole('link', { name: 'Перейти ко входу' }),
  ).toHaveAttribute('href', AppRouter.auth.login);
});
