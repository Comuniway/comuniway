import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';

import { LoginForm } from './LoginForm';
import { RecoveryForm } from './RecoveryForm';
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

it('запрашивает второй фактор только после пароля и очищает отклонённый код', async () => {
  const bodies: unknown[] = [];
  server.use(
    http.post('http://localhost/api/auth/login', async ({ request }) => {
      bodies.push(await request.json());
      return HttpResponse.json(
        {
          code: 'ErrorStringMessage',
          message: bodies.length === 1 ? 'mfa_required' : 'mfa_invalid',
        },
        { status: 403 },
      );
    }),
  );
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <LoginForm />
    </QueryClientProvider>,
  );
  const title = 'Код приложения или резервный код';
  expect(screen.queryByLabelText(title)).not.toBeInTheDocument();
  await user.type(
    screen.getByLabelText('Имя пользователя или почта'),
    'reader',
  );
  await user.type(screen.getByLabelText('Пароль'), 'testpass1');
  const login = screen.getByRole('button', { name: 'Войти' });
  await user.click(login);
  const code = await screen.findByLabelText(title);
  expect(bodies[0]).not.toHaveProperty('code');
  await user.type(code, '123456');
  await user.click(login);
  await screen.findByText(/уже использован/);
  expect(bodies[1]).toHaveProperty('code', '123456');
  expect(code).toHaveValue('');
  expect(screen.queryByText('Обжаловать решение')).not.toBeInTheDocument();
});

it('восстановление сверяет фразу, отправляет оба кода и не входит автоматически', async () => {
  let body: unknown;
  server.use(
    http.post(
      'http://localhost/api/auth/security/recover',
      async ({ request }) => {
        body = await request.json();
        return new HttpResponse(null, { status: 204 });
      },
    ),
  );
  const user = userEvent.setup();
  const back = vi.fn();
  render(<RecoveryForm onBack={back} />);
  const next = 'Утро над набережной в ноябре';
  await user.type(
    screen.getByLabelText('Имя пользователя или почта'),
    'Reader@Example.org',
  );
  await user.type(
    screen.getByLabelText('Резервный код'),
    'ABCDEFGH-ABCDEFGH-ABCDEFGH-ABCDEFGH',
  );
  await user.type(screen.getByLabelText(/Код из приложения/), '123456');
  await user.type(screen.getByLabelText('Новый пароль'), next);
  const repeat = screen.getByLabelText('Повторите новый пароль');
  await user.type(repeat, 'другая фраза');
  const submit = screen.getByRole('button', {
    name: 'Сменить пароль и завершить сеансы',
  });
  await user.click(submit);
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Пароли не совпадают',
  );
  expect(body).toBeUndefined();
  await user.clear(repeat);
  await user.type(repeat, next);
  await user.click(submit);
  expect(await screen.findByRole('status')).toHaveTextContent(
    'прежние сеансы завершены',
  );
  expect(body).toEqual({
    login: 'reader@example.org',
    newPassword: next,
    code: '123456',
    recoveryCode: 'ABCDEFGH-ABCDEFGH-ABCDEFGH-ABCDEFGH',
  });
  expect(screen.queryByLabelText('Резервный код')).not.toBeInTheDocument();
  expect(back).not.toHaveBeenCalled();
});
