import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';

import AccountSecurity from './AccountSecurity';

import { SESSION_SNAPSHOT_KEY, useAuthStore } from '@/entities/session';

import { userMeQueryKey } from '@/shared/api/generated/@tanstack/react-query.gen';
import { client } from '@/shared/api/generated/client.gen';

const replace = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace }) }));

const server = setupServer();
const original = client.getConfig().baseUrl;
const endpoint = 'http://localhost/api/auth/';
const change = endpoint + 'change-password';
const currentPassword = 'current-123';
const newPassword = 'new-secret-456';

beforeAll(() => {
  client.setConfig({ baseUrl: 'http://localhost' });
  server.listen({ onUnhandledRequest: 'error' });
});
afterEach(() => {
  vi.restoreAllMocks();
  replace.mockReset();
  server.resetHandlers();
  useAuthStore.getState().actions.logout();
});
afterAll(() => {
  server.close();
  client.setConfig({ baseUrl: original });
});

function settings() {
  const cache = new QueryClient();
  useAuthStore.getState().actions.setStatus('authenticated');
  localStorage.setItem(
    SESSION_SNAPSHOT_KEY,
    JSON.stringify({ name: 'member', avatarUrl: null }),
  );
  render(
    <QueryClientProvider client={cache}>
      <AccountSecurity disabled={false} username='member' />
    </QueryClientProvider>,
  );
  return { cache, user: userEvent.setup() };
}

async function fill(
  user: ReturnType<typeof userEvent.setup>,
  next = newPassword,
  confirmation = next,
) {
  await user.type(screen.getByLabelText('Текущий пароль'), currentPassword);
  await user.type(screen.getByLabelText('Новый пароль'), next);
  await user.type(
    screen.getByLabelText('Повторите новый пароль'),
    confirmation,
  );
  await user.click(screen.getByRole('button', { name: 'Сменить пароль' }));
}

it.each([
  [
    currentPassword,
    currentPassword,
    'Новый пароль должен отличаться от текущего',
  ],
  [
    'nodigitshere',
    'nodigitshere',
    'Пароль должен содержать хотя бы одну цифру',
  ],
  [newPassword, 'something-else', 'Пароли не совпадают'],
])('проверяет поля перед запросом (%s)', async (next, repeat, message) => {
  const submit = vi.fn(() => new HttpResponse(null, { status: 204 }));
  server.use(http.post(change, submit));
  const { user } = settings();
  await fill(user, next, repeat);
  expect(await screen.findByText(message)).toBeInTheDocument();
  expect(submit).not.toHaveBeenCalled();
});

it('показывает ошибку текущего пароля без выхода, а затем очищает поля после успешной смены', async () => {
  const bodies: unknown[] = [];
  server.use(
    http.post(change, async ({ request }) => {
      bodies.push(await request.json());
      if (bodies.length === 1)
        return HttpResponse.json(
          { code: 'ErrorStringMessage', message: 'Incorrect current password' },
          { status: 403 },
        );
      return new HttpResponse(null, { status: 204 });
    }),
  );
  const { user, cache } = settings();
  await fill(user);
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Неверный текущий пароль',
  );
  expect(useAuthStore.getState().status).toBe('authenticated');
  const current = screen.getByLabelText('Текущий пароль');
  await user.clear(current);
  await user.type(current, 'corrected');
  await user.click(screen.getByRole('button', { name: 'Сменить пароль' }));
  expect(await screen.findByRole('status')).toHaveTextContent('Пароль изменён');
  expect(bodies).toEqual([
    { currentPassword, newPassword },
    { currentPassword: 'corrected', newPassword },
  ]);
  for (const field of [
    'Текущий пароль',
    'Новый пароль',
    'Повторите новый пароль',
  ]) {
    expect(screen.getByLabelText(field)).toHaveValue('');
  }
  expect(cache.getMutationCache().getAll()).toHaveLength(0);
  expect(localStorage.getItem(SESSION_SNAPSHOT_KEY)).not.toContain(newPassword);
  expect(replace).not.toHaveBeenCalled();
});

it('блокирует повторную отправку и показывает время ожидания', async () => {
  let finish: () => void = () => {};
  const ready = new Promise<void>((resolve) => {
    finish = resolve;
  });
  server.use(
    http.post(change, async () => {
      await ready;
      return HttpResponse.json(
        { code: 'RateLimited', retryAfter: 17 },
        { status: 429 },
      );
    }),
  );
  const { user } = settings();
  await fill(user);
  expect(screen.getByRole('button', { name: 'Сохраняем…' })).toBeDisabled();
  expect(
    screen.getByRole('button', { name: 'Выйти на всех устройствах' }),
  ).toBeDisabled();
  finish();
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Повторите через 17 сек.',
  );
  expect(screen.getByRole('button', { name: 'Сменить пароль' })).toBeEnabled();
});

it.each([
  ['Выйти из аккаунта', 'logout'],
  ['Выйти на всех устройствах', 'logout-all'],
])(
  'запрашивает подтверждение и удаляет личные данные после действия «%s»',
  async (label, path) => {
    const { user, cache } = settings();
    const terminate = vi.fn(() => new HttpResponse(null, { status: 204 }));
    server.use(http.post(endpoint + path, terminate));
    const confirm = vi
      .spyOn(window, 'confirm')
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(true);
    cache.setQueryData(userMeQueryKey(), { id: 7 });
    await cache.fetchQuery({
      queryKey: ['private'],
      meta: { viewerId: '7' },
      queryFn: async () => ['personal'],
    });
    const button = screen.getByRole('button', { name: label });
    await user.click(button);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(terminate).not.toHaveBeenCalled();
    await user.click(button);
    await waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
    expect(terminate).toHaveBeenCalledTimes(1);
    expect(useAuthStore.getState().status).toBe('anonymous');
    expect(localStorage.getItem(SESSION_SNAPSHOT_KEY)).toBeNull();
    expect(cache.getQueryData(userMeQueryKey())).toBeUndefined();
    expect(cache.getQueryData(['private'])).toBeUndefined();
  },
);

it('оставляет аккаунт открытым при ошибке завершения сеансов', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  server.use(
    http.post(
      endpoint + 'logout-all',
      () => new HttpResponse(null, { status: 503 }),
    ),
  );
  const { user } = settings();
  await user.click(
    screen.getByRole('button', { name: 'Выйти на всех устройствах' }),
  );
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Не удалось выйти',
  );
  expect(useAuthStore.getState().status).toBe('authenticated');
  expect(replace).not.toHaveBeenCalled();
});
