import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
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

import InterceptorProvider from '../../../../../providers/interceptor/interceptor';

import NewPostPage from './page';

import { LoginForm } from '@/features/auth';

import { useAuthStore } from '@/entities/session';

import type { PostDraftState } from '@/shared/api/generated';
import { client } from '@/shared/api/generated/client.gen';
import { AppRouter } from '@/shared/config/app-router';
import { guestTransferKey } from '@/shared/lib/helpers/guestDraft';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => AppRouter.posts.new,
  useSearchParams: () =>
    new URLSearchParams(router.push.mock.lastCall?.[0]?.split('?')[1]),
}));

const guestKey = 'communicore_post_draft';
const origin = 'http://localhost';
const api = origin + '/api';
const original = client.getConfig().baseUrl;
const unauthorized = () =>
  HttpResponse.json({ message: 'Session expired' }, { status: 401 });
const server = setupServer(
  http.get(api + '/user/me', unauthorized),
  http.get(api + '/categories', () =>
    HttpResponse.json([{ id: 3, name: 'Форум' }]),
  ),
  http.get(api + '/tags', () => HttpResponse.json([])),
);

let store: QueryClient;
beforeAll(() => {
  client.setConfig({ baseUrl: origin });
  server.listen({ onUnhandledRequest: 'error' });
});
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.clearAllMocks();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  store = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  useAuthStore.getState().actions.setStatus('loading');
});
afterEach(() => {
  store.clear();
  server.resetHandlers();
});
afterAll(() => {
  server.close();
  client.setConfig({ baseUrl: original });
});

function layout(content: ReactNode) {
  return (
    <QueryClientProvider client={store}>
      <InterceptorProvider>{content}</InterceptorProvider>
    </QueryClientProvider>
  );
}

const title = () => screen.getByPlaceholderText('Введите заголовок');
const retry = () =>
  fireEvent.click(screen.getByRole('button', { name: 'Попробовать снова' }));
const change = (input: HTMLElement, value: string) =>
  fireEvent.change(input, { target: { value } });
const guestDraft = JSON.stringify({ title: 'Гостевой текст' });
const failStorage = () => {
  throw new DOMException('Denied', 'SecurityError');
};

it('повторяет чтение и удаление гостевой копии после восстановления доступа', async () => {
  localStorage.setItem(guestKey, guestDraft);
  const read = vi
    .spyOn(Storage.prototype, 'getItem')
    .mockImplementation(failStorage);
  const page = render(layout(<NewPostPage />));
  expect(await screen.findByText(/Не удалось прочитать/)).toBeVisible();
  expect(title()).toHaveValue('');
  read.mockRestore();
  retry();
  expect(title()).toHaveValue('Гостевой текст');

  const remove = vi
    .spyOn(Storage.prototype, 'removeItem')
    .mockImplementation(failStorage);
  fireEvent.click(screen.getByText('Очистить'));
  expect(screen.getByText(/Не удалось удалить копию/)).toBeVisible();
  expect(localStorage.getItem(guestKey)).toBe(guestDraft);
  remove.mockRestore();
  retry();
  expect(localStorage.getItem(guestKey)).toBeNull();
  page.unmount();
  render(layout(<NewPostPage />));
  await screen.findByText('Войти для публикации');
  expect(title()).toHaveValue('');
});

it.each(['QuotaExceededError', 'SecurityError'])(
  'повторяет запись последней версии без нового ввода после %s',
  async (name) => {
    render(layout(<NewPostPage />));
    await screen.findByText('Войти для публикации');
    const write = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(() => {
        throw new DOMException('Unavailable', name);
      });
    change(title(), 'Первый текст');
    change(title(), 'Последний текст');
    expect(screen.getByText(/Не удалось сохранить/)).toBeVisible();
    write.mockRestore();
    retry();
    expect(screen.getByText('Черновик сохранён в этом браузере')).toBeVisible();
    expect(JSON.parse(localStorage.getItem(guestKey)!)).toMatchObject({
      title: 'Последний текст',
    });
  },
);

it.each([7, 9])(
  'после 401 восстанавливает текст только автору при входе в аккаунт %i',
  async (id) => {
    let viewer: number | null = 7;
    const account = () => ({
      id: viewer,
      name: 'reader' + viewer,
      displayName: 'Читатель',
      role: 'member',
      rank: 0,
    });
    let remote: PostDraftState = {
      userId: 7,
      revision: 1,
      draft: {
        category: { id: '3', name: 'Форум' },
        type: 'discussion',
        title: 'Заголовок',
        description: 'Исходный текст',
      },
    };
    const publish = vi.fn();
    server.use(
      http.get(api + '/user/me', () =>
        viewer ? HttpResponse.json(account()) : unauthorized(),
      ),
      http.post(api + '/auth/login', () => {
        viewer = id;
        return HttpResponse.json(account());
      }),
      http.get(api + '/user/me/post-draft', () =>
        HttpResponse.json(
          viewer === 7 ? remote : { userId: viewer, revision: 0 },
        ),
      ),
      http.put(api + '/user/me/post-draft', async ({ request }) => {
        if (!viewer) return unauthorized();
        const body = (await request.json()) as PostDraftState;
        remote = { ...body, revision: remote.revision + 1 };
        return HttpResponse.json(remote);
      }),
      http.post(api + '/posts', async ({ request }) => {
        publish(await request.json());
        return viewer
          ? HttpResponse.json({ id: 42 }, { status: 201 })
          : unauthorized();
      }),
    );

    localStorage.setItem(guestKey, guestDraft);
    const page = render(layout(<NewPostPage />));
    const body = await screen.findByDisplayValue('Исходный текст');
    viewer = null;
    change(body, 'Последнее изменение');
    fireEvent.click(screen.getByText('Опубликовать пост'));
    expect(await screen.findByText(/Сессия истекла/)).toBeVisible();
    expect(screen.queryByDisplayValue('Последнее изменение')).toBeNull();
    expect(title()).toHaveValue('Гостевой текст');
    expect(remote.draft?.description).toBe('Исходный текст');

    const recover = screen.getByText('Войти и вернуться к черновику');
    expect(recover).toHaveFocus();
    fireEvent.click(recover);
    expect(router.push).toHaveBeenCalledWith(
      AppRouter.auth.login + '&from=new-post',
    );
    expect(sessionStorage.getItem(guestTransferKey)).toBeNull();
    page.rerender(layout(<LoginForm />));
    change(screen.getByPlaceholderText('Введите имя/email'), 'reader' + id);
    change(screen.getByPlaceholderText('Введите ваш пароль'), 'test');
    fireEvent.click(screen.getByText('Войти'));
    await waitFor(() =>
      expect(router.replace).toHaveBeenCalledWith(AppRouter.posts.new),
    );
    page.rerender(layout(<NewPostPage />));
    await waitFor(() =>
      expect(
        screen.getByText('Опубликовать пост').closest('button'),
      ).toBeEnabled(),
    );
    expect(localStorage.getItem(guestKey)).toBe(guestDraft);
    if (id !== 7) {
      expect(title()).toHaveValue('');
      expect(screen.queryByDisplayValue('Последнее изменение')).toBeNull();
      return;
    }
    expect(
      await screen.findByDisplayValue('Последнее изменение'),
    ).toBeVisible();
    await screen.findByText('Черновик сохранён в аккаунте');
    fireEvent.click(screen.getByText('Опубликовать пост'));
    await waitFor(() =>
      expect(router.replace).toHaveBeenCalledWith('/posts/42'),
    );
    expect(publish).toHaveBeenCalledTimes(2);
    expect(publish).toHaveBeenLastCalledWith(
      expect.objectContaining({ contentMd: 'Последнее изменение' }),
    );
    expect(remote.draft).toBeUndefined();
  },
);
