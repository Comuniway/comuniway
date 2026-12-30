import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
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

import AdminPanel from './AdminPanel';

import { AdminAccess } from '@/features/admin-access';

import { ViewerIdContext } from '@/entities/session';

import type {
  AdminOverview,
  AdminReport,
  UserRole,
} from '@/shared/api/generated';
import { client } from '@/shared/api/generated/client.gen';
import { canOpenAdmin } from '@/shared/config/admin';

const base = 'http://localhost:18921';
const admin = base + '/api/admin';
const server = setupServer();
const original = client.getConfig().baseUrl;
const categories = [
  { id: 0, name: 'default', description: '', postCount: 2, revision: 1 },
  { id: 5, name: 'Дизайн', description: 'Проекты', postCount: 0, revision: 3 },
  { id: 1, name: 'Разработка', description: '', postCount: 1, revision: 1 },
];
const report: AdminReport = {
  id: 34,
  postId: 12,
  title: 'Пост на проверке',
  reporter: 'reader',
  author: 'author',
  reason: 'Похоже на спам',
  createdAt: '2026-01-03T08:30:00Z',
  hidden: false,
  contentMd: 'Текст публикации',
};
const overview: AdminOverview = {
  categories,
  pending: 1,
  hidden: 0,
  history: 0,
};
const ok = () => new HttpResponse(null, { status: 204 });
const dialog = () => within(screen.getByRole('dialog'));

beforeAll(() => {
  client.setConfig({ baseUrl: base });
  server.listen({ onUnhandledRequest: 'error' });
});
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', base);
  // jsdom versions without a top layer still need the native dialog state.
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function () {
      this.open = false;
    };
  }
  server.use(http.get(admin + '/overview', () => HttpResponse.json(overview)));
});
afterEach(() => {
  server.resetHandlers();
  vi.unstubAllEnvs();
});
afterAll(() => {
  client.setConfig({ baseUrl: original });
  server.close();
});

function mount(role: UserRole | null = 'superAdmin') {
  const cache = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  server.use(
    http.get(base + '/api/user/me', () =>
      HttpResponse.json({
        role,
        id: 4,
        name: 'Test',
        email: 'test@example.com',
        rank: 0,
      }),
    ),
  );
  render(
    <QueryClientProvider client={cache}>
      <ViewerIdContext.Provider value={role ? '4' : null}>
        <AdminAccess>
          <AdminPanel />
        </AdminAccess>
      </ViewerIdContext.Provider>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

it('hides the panel on production, even for an administrator', () => {
  expect(canOpenAdmin('superAdmin', 'https://comuniway.com')).toBe(false);
  expect(
    canOpenAdmin('superAdmin', 'https://dev.comuniway.com.example.com'),
  ).toBe(false);
  expect(canOpenAdmin('superAdmin', 'https://dev.comuniway.com')).toBe(true);
});

it.each([null, 'member', 'moderator', 'rude'] as const)(
  'does not request private data for %s',
  async (role) => {
    const fetchPanel = vi.fn(() => HttpResponse.json(overview));
    server.use(http.get(admin + '/overview', fetchPanel));
    mount(role);
    expect(
      await screen.findByText(/доступен только главному/),
    ).toBeInTheDocument();
    expect(fetchPanel).not.toHaveBeenCalled();
    if (!role)
      expect(screen.getByRole('link', { name: 'Войти' })).toHaveAttribute(
        'href',
        '/auth?mode=login&from=admin',
      );
  },
);

it('preserves server order and guards the default and populated sections', async () => {
  const move = vi.fn();
  server.use(
    http.put(admin + '/categories/order', async ({ request }) => {
      move(await request.json());
      return ok();
    }),
  );
  const user = mount();
  await screen.findByText('Дизайн');
  expect(screen.getAllByRole('link').map((a) => a.textContent)).toEqual([
    'Общее обсуждение',
    'Дизайн',
    'Разработка',
  ]);
  expect(
    screen.queryByRole('button', { name: /Изменить раздел — Общее/ }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole('button', { name: /содержит посты — Разработка/ }),
  ).toBeDisabled();
  expect(screen.getByRole('button', { name: /выше — Дизайн/ })).toBeDisabled();
  await user.click(screen.getByRole('button', { name: /ниже — Дизайн/ }));
  await waitFor(() =>
    expect(move).toHaveBeenCalledWith({ previous: [0, 5, 1], ids: [0, 1, 5] }),
  );
});

it('keeps form data on conflict and sends the version on retry', async () => {
  const save = vi.fn();
  server.use(
    http.put(admin + '/categories/5', async ({ request }) => {
      save(
        new URL(request.url).searchParams.get('revision'),
        await request.json(),
      );
      return save.mock.calls.length === 1
        ? HttpResponse.json({ message: 'category_name_taken' }, { status: 409 })
        : ok();
    }),
  );
  const user = mount();
  await user.click(
    await screen.findByRole('button', { name: 'Изменить раздел — Дизайн' }),
  );
  const input = dialog().getByLabelText('Название раздела');
  await user.type(input, ' интерфейсов');
  await user.click(dialog().getByRole('button', { name: 'Сохранить' }));
  expect(await dialog().findByRole('alert')).toHaveTextContent(
    'название уже занято',
  );
  expect(input).toHaveValue('Дизайн интерфейсов');
  await user.type(input, ' и графика');
  await user.click(dialog().getByRole('button', { name: 'Сохранить' }));
  await waitFor(() =>
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
  );
  expect(save).toHaveBeenLastCalledWith('3', {
    name: 'Дизайн интерфейсов и графика',
    description: 'Проекты',
  });
});

it('requires a reason and retries a failed decision without losing the complaint', async () => {
  const decide = vi.fn();
  server.use(
    http.get(admin + '/reports', ({ request }) => {
      const params = new URL(request.url).searchParams;
      if (
        params.get('queue') !== 'pending' ||
        params.get('page') !== '1' ||
        params.get('limit') !== '10'
      )
        return new HttpResponse(null, { status: 400 });
      return HttpResponse.json(
        decide.mock.calls.length === 2
          ? { items: [], total: 0 }
          : { items: [report], total: 1 },
      );
    }),
    http.put(admin + '/reports/34/decision', async ({ request }) => {
      decide(await request.json());
      return decide.mock.calls.length === 1
        ? new HttpResponse(null, { status: 500 })
        : ok();
    }),
  );
  const user = mount();
  await screen.findByText('Дизайн');
  await user.click(screen.getByRole('button', { name: /Жалобы/ }));
  expect(
    await screen.findByRole('link', { name: /Пост на проверке/ }),
  ).toHaveAttribute('href', '/posts/12');
  await user.click(screen.getByRole('button', { name: 'Скрыть пост' }));
  const reason = dialog().getByLabelText('Причина решения');
  const hide = dialog().getByRole('button', { name: 'Скрыть пост' });
  await user.type(reason, '  ');
  await user.click(hide);
  expect(decide).not.toHaveBeenCalled();
  expect(dialog().getByRole('alert')).toHaveTextContent('Укажите причину');
  await user.type(reason, 'Спам');
  await user.click(hide);
  expect(await dialog().findByRole('alert')).toHaveTextContent(
    'Не удалось сохранить',
  );
  expect(reason).toHaveValue('  Спам');
  await user.click(hide);
  expect(await screen.findByText('Новых жалоб нет')).toBeInTheDocument();
  expect(decide).toHaveBeenLastCalledWith({ action: 'hide', note: 'Спам' });
});

it('switches pages and returns to the previous page after dismissing its last report', async () => {
  const dismiss = vi.fn();
  const scroll = vi
    .spyOn(window, 'scrollTo')
    .mockImplementation(() => undefined);
  server.use(
    http.get(admin + '/reports', ({ request }) => {
      const secondPage = new URL(request.url).searchParams.get('page') === '2';
      const resolved = dismiss.mock.calls.length > 0;
      const second = { ...report, id: 39, title: 'Последняя жалоба' };
      return HttpResponse.json({
        total: resolved ? 10 : 11,
        items: secondPage ? (resolved ? [] : [second]) : [report],
      });
    }),
    http.put(admin + '/reports/39/decision', async ({ request }) => {
      dismiss(await request.json());
      return ok();
    }),
  );
  const user = mount();
  await screen.findByText('Дизайн');
  await user.click(screen.getByRole('button', { name: /Жалобы/ }));
  await user.click(
    await screen.findByRole('button', { name: 'Следующая страница' }),
  );
  expect(await screen.findByText('Страница 2 из 2')).toBeInTheDocument();
  expect(scroll).toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Отклонить' }));
  await user.type(dialog().getByLabelText('Причина решения'), 'Нет нарушений');
  await user.click(dialog().getByRole('button', { name: 'Отклонить жалобу' }));
  expect(
    await screen.findByRole('link', { name: /Пост на проверке/ }),
  ).toBeInTheDocument();
  expect(dismiss).toHaveBeenCalledWith({
    action: 'dismiss',
    note: 'Нет нарушений',
  });
  expect(screen.queryByText('Страница 2 из 2')).not.toBeInTheDocument();
});

it('creates an empty section, requires confirmation and only deletes the current version', async () => {
  const create = vi.fn();
  const remove = vi.fn();
  const empty = {
    id: 9,
    revision: 1,
    postCount: 0,
    name: 'Музыка',
    description: 'Новые релизы',
  };
  server.use(
    http.get(admin + '/overview', () =>
      HttpResponse.json({
        ...overview,
        categories:
          create.mock.calls.length && !remove.mock.calls.length
            ? [...categories, empty]
            : categories,
      }),
    ),
    http.post(admin + '/categories', async ({ request }) => {
      create(await request.json());
      return ok();
    }),
    http.delete(admin + '/categories/9', ({ request }) => {
      remove(new URL(request.url).searchParams.get('revision'));
      return ok();
    }),
  );
  const user = mount();
  await screen.findByText('Дизайн');
  await user.click(screen.getByRole('button', { name: 'Создать раздел' }));
  await user.type(dialog().getByLabelText('Название раздела'), 'Музыка');
  await user.type(dialog().getByLabelText('Описание'), 'Новые релизы');
  await user.click(dialog().getByRole('button', { name: 'Создать раздел' }));
  await user.click(
    await screen.findByRole('button', { name: 'Удалить раздел — Музыка' }),
  );
  expect(create).toHaveBeenCalledWith({
    name: 'Музыка',
    description: 'Новые релизы',
  });
  expect(remove).not.toHaveBeenCalled();
  expect(dialog().getByRole('button', { name: 'Отмена' })).toHaveFocus();
  await user.click(dialog().getByRole('button', { name: 'Удалить раздел' }));
  await waitFor(() =>
    expect(screen.queryByText('Музыка')).not.toBeInTheDocument(),
  );
  expect(remove).toHaveBeenCalledWith('1');
});

it('shows history and restores only the active hide decision', async () => {
  const restore = vi.fn();
  server.use(
    http.get(admin + '/reports', () =>
      HttpResponse.json({
        items: [
          {
            ...report,
            hidden: true,
            action: 'hide',
            decisionId: 34,
            decision: { actor: 'admin', note: 'Спам', at: report.createdAt },
          },
        ],
        total: 1,
      }),
    ),
    http.put(admin + '/reports/34/restore', async ({ request }) => {
      restore(await request.json());
      return ok();
    }),
  );
  const user = mount();
  await screen.findByText('Дизайн');
  await user.click(screen.getByRole('button', { name: /История/ }));
  expect(await screen.findByText('@admin')).toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: 'Восстановить пост' }),
  ).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: /Скрытые посты/ }));
  await user.click(
    await screen.findByRole('button', { name: 'Восстановить пост' }),
  );
  await user.type(
    dialog().getByLabelText('Причина решения'),
    'Ошибочное решение',
  );
  await user.click(dialog().getByRole('button', { name: 'Восстановить пост' }));
  await waitFor(() =>
    expect(restore).toHaveBeenCalledWith({ note: 'Ошибочное решение' }),
  );
});

it('removes private content if the API refuses a refresh', async () => {
  const user = mount();
  await screen.findByText('Дизайн');
  server.use(
    http.get(admin + '/overview', () =>
      HttpResponse.json({ message: 'admin_forbidden' }, { status: 403 }),
    ),
  );
  await user.click(screen.getByRole('button', { name: 'Обновить данные' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('нет прав');
  expect(screen.queryByText('Дизайн')).not.toBeInTheDocument();
});
