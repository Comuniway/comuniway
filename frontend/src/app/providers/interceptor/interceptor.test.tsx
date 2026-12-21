import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, beforeAll, expect, it } from 'vitest';

import InterceptorProvider from './interceptor';

import { SESSION_SNAPSHOT_KEY, useViewerId } from '@/entities/session';

import { userMeQueryKey } from '@/shared/api/generated/@tanstack/react-query.gen';
import { client } from '@/shared/api/generated/client.gen';

const original = client.getConfig().baseUrl;
const server = setupServer();
beforeAll(() => {
  client.setConfig({ baseUrl: 'http://localhost' });
  server.listen({ onUnhandledRequest: 'error' });
});
afterAll(() => {
  server.close();
  client.setConfig({ baseUrl: original });
});

function Viewer() {
  const id = useViewerId();
  return (
    <p>
      {id === undefined
        ? 'Проверка сессии'
        : id === null
          ? 'Гость'
          : 'Аккаунт ' + id}
    </p>
  );
}

it('сбрасывает личные данные при смене аккаунта в другой вкладке и проверяет сессию на сервере', async () => {
  let viewer: number | null = 7;
  server.use(
    http.get('http://localhost/api/user/me', () =>
      viewer === null
        ? HttpResponse.json(
            { code: 'ErrorStringMessage', message: 'no session' },
            { status: 401 },
          )
        : HttpResponse.json({
            id: viewer,
            name: 'member' + viewer,
            displayName: 'Имя',
            email: 'private@example.test',
            birthDate: '2000-02-29',
            role: 'member',
            rank: 0,
          }),
    ),
  );
  const store = new QueryClient();
  render(
    <QueryClientProvider client={store}>
      <InterceptorProvider>
        <Viewer />
      </InterceptorProvider>
    </QueryClientProvider>,
  );
  expect(await screen.findByText('Аккаунт 7')).toBeInTheDocument();
  const snapshot = localStorage.getItem(SESSION_SNAPSHOT_KEY);
  expect(snapshot).toContain('Имя');
  expect(snapshot).not.toContain('private@example.test');
  expect(snapshot).not.toContain('2000-02-29');
  const key = ['private-comments', '7'];
  await store.fetchQuery({
    queryKey: key,
    meta: { viewerId: '7' },
    queryFn: async () => ['private'],
  });
  viewer = null;
  act(
    () =>
      void window.dispatchEvent(
        new StorageEvent('storage', {
          key: SESSION_SNAPSHOT_KEY,
          oldValue: snapshot,
        }),
      ),
  );
  expect(await screen.findByText('Гость')).toBeInTheDocument();
  expect(store.getQueryData(key)).toBeUndefined();
  await waitFor(() =>
    expect(store.getQueryData(userMeQueryKey())).toBeUndefined(),
  );
  viewer = 9;
  act(
    () =>
      void window.dispatchEvent(
        new StorageEvent('storage', {
          key: SESSION_SNAPSHOT_KEY,
          newValue: snapshot,
        }),
      ),
  );
  expect(await screen.findByText('Аккаунт 9')).toBeInTheDocument();
});
