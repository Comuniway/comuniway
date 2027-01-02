import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';

import LatestPosts from './LatestPosts';
import RecentGuides from './RecentGuides';

import { ViewerIdContext } from '@/entities/session';

import { client } from '@/shared/api/generated/client.gen';

const { baseUrl, fetch: originalFetch } = client.getConfig();
afterEach(() => {
  client.setConfig({ baseUrl, fetch: originalFetch });
});

it.each([
  ['обсуждения', 'автора', LatestPosts, {}],
  ['гайды', 'автора', RecentGuides, {}],
  ['гайды', 'имени автора', RecentGuides, { author: { id: 7 } }],
  [
    'обсуждения',
    'счётчиков',
    LatestPosts,
    { author: { username: 'reader' }, postStats: {} },
  ],
] as const)(
  'повторно загружает %s после ответа без %s',
  async (label, _missing, Preview, fields) => {
    const post = {
      id: 8,
      title: 'Проверка автора',
      category: 'default',
      createdAt: '2026-03-01T10:00:00Z',
      postStats: { likesCount: 0, viewsCount: 1, commentsCount: 0 },
    };
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        Response.json({
          posts: [{ ...post, ...fields }],
          totalCountEstimated: 1,
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          posts: [{ ...post, author: { id: 7, username: 'reader' } }],
          totalCountEstimated: 1,
        }),
      );
    client.setConfig({ baseUrl: 'http://localhost', fetch });
    const user = userEvent.setup();
    const store = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={store}>
        <ViewerIdContext.Provider value={null}>
          <Preview />
        </ViewerIdContext.Provider>
      </QueryClientProvider>,
    );
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(`Не удалось загрузить ${label}`);
    await user.click(
      within(alert).getByRole('button', { name: 'Попробовать снова' }),
    );
    expect(await screen.findByText(post.title)).toBeVisible();
    expect(screen.queryByRole('alert')).toBeNull();
  },
);
