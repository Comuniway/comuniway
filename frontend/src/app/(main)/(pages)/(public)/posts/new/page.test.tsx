import type { ReactNode } from 'react';
import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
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
  onlineManager.setOnline(true);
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
const user = (id: number) => ({
  id,
  name: 'reader' + id,
  displayName: 'Читатель',
  role: 'member',
  rank: 0,
});
const post = {
  category: { id: '3', name: 'Форум' },
  type: 'discussion',
  title: 'Заголовок',
  description: 'Исходный текст',
} as const;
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

it('не перезаписывает непрочитанный гостевой текст без выбора пользователя', async () => {
  localStorage.setItem(guestKey, guestDraft);
  const read = vi
    .spyOn(Storage.prototype, 'getItem')
    .mockImplementation(failStorage);
  render(layout(<NewPostPage />));
  await screen.findByText(/Не удалось прочитать/);
  expect(title()).toBeDisabled();
  read.mockRestore();
  fireEvent.click(screen.getByText('Продолжить без сохранения'));
  expect(title()).toBeEnabled();
  change(title(), 'Новый текст');
  expect(title()).toHaveValue('Новый текст');
  expect(localStorage.getItem(guestKey)).toBe(guestDraft);
});

it('показывает путь к входу при 401 во время загрузки черновика', async () => {
  server.use(
    http.get(api + '/user/me', () => HttpResponse.json(user(2))),
    http.get(api + '/user/me/post-draft', unauthorized),
  );
  render(layout(<NewPostPage />));
  expect(
    await screen.findByText('Войти и вернуться к черновику'),
  ).toHaveFocus();
});

it('не уводит гостя со страницы при позднем подтверждении публикации', async () => {
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const publish = vi.fn(async () => {
    await pending;
    return HttpResponse.json({ id: 42 }, { status: 201 });
  });
  server.use(
    http.get(api + '/user/me', () => HttpResponse.json(user(2))),
    http.get(api + '/user/me/post-draft', () =>
      HttpResponse.json({ userId: 2, revision: 1, draft: post }),
    ),
    http.post(api + '/posts', publish),
  );
  render(layout(<NewPostPage />));
  await screen.findByDisplayValue(post.title);
  fireEvent.click(screen.getByText('Опубликовать пост'));
  await waitFor(() => expect(publish).toHaveBeenCalledOnce());
  act(() => useAuthStore.getState().actions.logout());
  await screen.findByText('Войти для публикации');
  change(title(), 'Гостевой пост');
  finish();
  await waitFor(() => expect(store.isMutating()).toBe(0));
  expect(router.replace).not.toHaveBeenCalled();
  expect(title()).toHaveValue('Гостевой пост');
});

it('при обрыве связи не откладывает публикацию до следующего входа', async () => {
  const publish = vi.fn(() => HttpResponse.error());
  server.use(
    http.get(api + '/user/me', () => HttpResponse.json(user(2))),
    http.get(api + '/user/me/post-draft', () =>
      HttpResponse.json({ userId: 2, revision: 1, draft: post }),
    ),
    http.post(api + '/posts', publish),
  );
  render(layout(<NewPostPage />));
  await screen.findByDisplayValue(post.description);
  onlineManager.setOnline(false);
  fireEvent.click(screen.getByText('Опубликовать пост'));
  expect(await screen.findByText(/Не удалось опубликовать/)).toBeVisible();
  expect(screen.getByDisplayValue(post.description)).toBeEnabled();
  expect(publish).not.toHaveBeenCalled();
  expect(store.isMutating()).toBe(0);
  onlineManager.setOnline(true);
  expect(publish).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Опубликовать пост'));
  await waitFor(() => expect(publish).toHaveBeenCalledOnce());
  expect(await screen.findByText(/Проверьте соединение/)).toBeVisible();
  expect(screen.getByDisplayValue(post.description)).toBeEnabled();
});

it.each([
  { id: 7, autosave: false, blocked: false },
  { id: 9, autosave: false, blocked: false },
  { id: 7, autosave: true, blocked: false },
  { id: 7, autosave: false, blocked: true },
])(
  'восстанавливает правку только у автора после 401 (вход $id, автосохранение $autosave, запрет записи $blocked)',
  async ({ id, autosave, blocked }) => {
    let viewer: number | null = 7;
    let remote: PostDraftState = {
      userId: 7,
      revision: 1,
      draft: post,
    };
    const publish = vi.fn();
    server.use(
      http.get(api + '/user/me', () =>
        viewer ? HttpResponse.json(user(viewer)) : unauthorized(),
      ),
      http.post(api + '/auth/login', () => {
        viewer = id;
        return HttpResponse.json(user(viewer));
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
    if (blocked) {
      const write = Storage.prototype.setItem;
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
        this: Storage,
        key,
        value,
      ) {
        if (this === sessionStorage) failStorage();
        return write.call(this, key, value);
      });
    }
    change(body, 'Последнее изменение');
    if (autosave) fireEvent(window, new Event('pagehide'));
    else fireEvent.click(screen.getByText('Опубликовать пост'));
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
    expect(publish).toHaveBeenCalledTimes(autosave ? 1 : 2);
    expect(publish).toHaveBeenLastCalledWith(
      expect.objectContaining({ contentMd: 'Последнее изменение' }),
    );
    expect(remote.draft).toBeUndefined();
  },
);

it('после добровольного выхода не сообщает об истечении сессии и скрывает текст', async () => {
  server.use(
    http.get(api + '/user/me', () => HttpResponse.json(user(32))),
    http.get(api + '/user/me/post-draft', () =>
      HttpResponse.json({ userId: 32, revision: 1, draft: post }),
    ),
  );
  render(layout(<NewPostPage />));
  await screen.findByDisplayValue(post.title);
  act(() => useAuthStore.getState().actions.logout());
  await screen.findByText('Войти для публикации');
  expect(title()).toHaveValue('');
  expect(screen.queryByText(/Сессия истекла/)).toBeNull();
});
