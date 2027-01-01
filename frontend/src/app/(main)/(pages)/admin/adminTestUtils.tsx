import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { webcrypto } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, vi } from 'vitest';

import AdminPanel from './AdminPanel';

import { AdminGate } from '@/widgets/admin-gate';

import { ViewerIdContext } from '@/entities/session';

import type {
  AdminOverview,
  AdminReport,
  UserRole,
} from '@/shared/api/generated';
import { client } from '@/shared/api/generated/client.gen';

const base = 'http://localhost:18921';
export const admin = base + '/api/admin';
export const server = setupServer();
const original = client.getConfig().baseUrl;
export const categories = [
  { id: 0, name: 'default', description: '', postCount: 2, revision: 1 },
  { id: 5, name: 'Дизайн', description: 'Проекты', postCount: 0, revision: 3 },
  { id: 1, name: 'Разработка', description: '', postCount: 1, revision: 1 },
];
export const report: AdminReport = {
  kind: 'post',
  id: 34,
  postId: 12,
  title: 'Пост на проверке',
  reporter: 'reader',
  author: 'author',
  authorId: 7,
  reason: 'Похоже на спам',
  createdAt: '2026-01-03T08:30:00Z',
  hidden: false,
  contentMd: 'Текст публикации',
};
export const overview: AdminOverview = {
  categories,
  users: 2,
  pending: 1,
  hidden: 0,
  history: 0,
};
export const ok = () => new HttpResponse(null, { status: 204 });
export const dialog = () => within(screen.getByRole('dialog'));

beforeAll(() => {
  client.setConfig({ baseUrl: base });
  server.listen({ onUnhandledRequest: 'error' });
});
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', base);
  vi.stubGlobal('crypto', webcrypto);
  // jsdom versions without a top layer still need the native dialog state.
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function () {
      this.open = false;
    };
  }
  const counts = {
    registrations: 0,
    active: 0,
    posts: 0,
    comments: 0,
    signals: 0,
  };
  server.use(
    http.post(base + '/api/auth/security/authorize', async ({ request }) => {
      const input = (await request.json()) as {
        password?: string;
        code?: string;
        fingerprint?: string;
      };
      if (
        input.password !== 'example' ||
        input.code !== '658041' ||
        !/^[a-f0-9]{64}$/.test(input.fingerprint ?? '')
      )
        return new HttpResponse(null, { status: 403 });
      return HttpResponse.json({
        token: 'test-action',
        expiresAt: new Date(Date.now() + 90000).toISOString(),
      });
    }),
    http.get(base + '/api/auth/security/notice', () =>
      HttpResponse.json({ pending: 0 }),
    ),
    http.get(base + '/api/auth/security', () =>
      HttpResponse.json({
        enabled: true,
        mandatory: true,
        remaining: 9,
        adminSeconds: 900,
        confirmSeconds: 175,
        keys: [],
        inviteRequired: false,
        events: [],
        sessions: [
          { current: true, handle: '00000000-0000-4000-8000-000000000033' },
        ],
      }),
    ),
    http.post(
      base + '/api/auth/security/activity',
      () => new HttpResponse(null, { status: 204 }),
    ),
    http.get(admin + '/overview', () => HttpResponse.json(overview)),
    http.get(admin + '/dashboard', () =>
      HttpResponse.json({
        since: '2026-01-03T00:00:00Z',
        until: '2026-01-03T01:00:00Z',
        previousSince: '2026-01-02T00:00:00Z',
        previousUntil: '2026-01-02T01:00:00Z',
        current: counts,
        previous: counts,
        series: [counts],
        comparison: [counts],
        latest: [],
        pendingReports: 1,
        pendingAppeals: 0,
        diskTotal: 100,
        diskAvailable: 90,
      }),
    ),
    http.get(admin + '/alerts', () =>
      HttpResponse.json({
        total: 0,
        unread: 0,
        items: [],
        settings: {
          revision: 0,
          urgent: true,
          appeal: true,
          assignment: true,
          overdue: true,
          spike: true,
          disk: true,
        },
      }),
    ),
  );
});
afterEach(() => {
  server.resetHandlers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
afterAll(() => {
  client.setConfig({ baseUrl: original });
  server.close();
});

export async function confirmAction(user: ReturnType<typeof userEvent.setup>) {
  const modal = await screen.findByRole('dialog', {
    name: 'Подтверждение важного действия',
  });
  const form = within(modal);
  await user.type(form.getByLabelText('Текущий пароль'), 'example');
  await user.type(
    form.getByLabelText('Код приложения или резервный код'),
    '658041',
  );
  await user.click(form.getByRole('button', { name: 'Подтвердить действие' }));
  await waitFor(() => {
    if (modal.isConnected) throw Error('Approval did not complete');
  });
}

export function mount(
  role: UserRole | null = 'superAdmin',
  grant?: import('@/shared/api/generated').StaffAccess,
) {
  const cache = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  server.use(
    http.get(admin + '/access', () =>
      HttpResponse.json(
        grant ?? {
          rank: role === 'superAdmin' ? 4 : 0,
          roleName: role,
          permissions: [],
          allCategories: true,
          categoryIds: [],
        },
      ),
    ),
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
  const router = {
    push: vi.fn(),
    replace: vi.fn(),
    refresh: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    prefetch: vi.fn(),
    bfcacheId: 'test',
  };
  render(
    <AppRouterContext.Provider value={router}>
      <QueryClientProvider client={cache}>
        <ViewerIdContext.Provider value={role ? '4' : null}>
          <AdminGate allowStaff>
            <AdminPanel />
          </AdminGate>
        </ViewerIdContext.Provider>
      </QueryClientProvider>
    </AppRouterContext.Provider>,
  );
  return userEvent.setup();
}
