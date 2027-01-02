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
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { PostsSection, PostsSectionSkeleton } from './PostsSection';

import { ViewerIdContext } from '@/entities/session';

import type { PostListItem } from '@/shared/api/generated';
import { client } from '@/shared/api/generated/client.gen';

const navigation = vi.hoisted(() => ({
  params: new URLSearchParams(),
  pathname: '/posts',
  router: { push: vi.fn(), replace: vi.fn() },
}));

vi.mock('next/navigation', () => ({
  useSearchParams: () => navigation.params,
  usePathname: () => navigation.pathname,
  useRouter: () => navigation.router,
}));

vi.mock('./NotFoundRespl', () => ({ NotFoundResp: () => null }));

const api = 'http://localhost/api';
const server = setupServer(
  http.get(`${api}/categories`, () =>
    HttpResponse.json([{ id: 1, name: 'default' }]),
  ),
  http.get(`${api}/tags`, () => HttpResponse.json([])),
);

const originalUrl = client.getConfig().baseUrl;

beforeAll(() => {
  client.setConfig({ baseUrl: 'http://localhost' });
  server.listen({ onUnhandledRequest: 'error' });
});

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
});

afterEach(() => {
  server.resetHandlers();
  vi.clearAllMocks();
});

afterAll(() => {
  server.close();
  client.setConfig({ baseUrl: originalUrl });
});

const post = (id = 1): PostListItem => ({
  id,
  uuid: String(id),
  title: `Публикация ${id}`,
  author: {
    id: 42,
    username: 'reader',
    displayName: 'Читатель',
    rank: 1,
    role: 'member',
  },
  category: 'default',
  tags: ['c++'],
  type: 'Обсуждение',
  createdAt: '2026-01-03T10:00:00Z',
  postStats: {
    liked: false,
    favorited: false,
    commentsCount: 1,
    likesCount: 2,
    viewsCount: 15,
  },
});

function respondWith(posts: object[], totalCountEstimated = posts.length) {
  server.use(
    http.get(`${api}/posts`, () =>
      HttpResponse.json({ posts, totalCountEstimated }),
    ),
  );
}

function renderSection({
  search = '',
  favorites = false,
  viewer = null,
  authorId,
  guides,
}: {
  search?: string;
  favorites?: boolean;
  viewer?: string | null;
  authorId?: number;
  guides?: boolean;
} = {}) {
  navigation.params = new URLSearchParams(search);
  navigation.pathname = favorites ? '/favorites' : '/posts';
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ViewerIdContext.Provider value={viewer}>
        <PostsSection
          favorites={favorites}
          authorId={authorId}
          guides={guides}
        />
      </ViewerIdContext.Provider>
    </QueryClientProvider>,
  );
}

describe('Список постов', () => {
  it('показывает карточку со ссылкой, именем автора и счётчиками', async () => {
    respondWith([post()]);
    renderSection();
    const card = within(
      await screen.findByRole('article', { name: 'Публикация 1' }),
    );
    expect(card.getByRole('link', { name: 'Публикация 1' })).toHaveAttribute(
      'href',
      '/posts/1',
    );
    expect(card.getByText('Читатель')).toBeVisible();
    expect(card.getByText('1 комментарий')).toBeInTheDocument();
    expect(
      card.getByRole('button', { name: 'Нравится, лайков 2' }),
    ).toHaveAttribute('aria-pressed', 'false');
  });

  it('показывает несколько постов в порядке ответа API', async () => {
    respondWith([post(3), post(2), post(1)]);
    renderSection();
    const list = await screen.findByRole('list', { name: 'Список постов' });
    expect(
      within(list)
        .getAllByRole('link', { name: /^Публикация / })
        .map((link) => link.textContent),
    ).toEqual(['Публикация 3', 'Публикация 2', 'Публикация 1']);
    expect(screen.getByText('3 поста')).toBeVisible();
  });

  it('объясняет пустое состояние и скрывает пагинацию', async () => {
    respondWith([]);
    renderSection();
    expect(await screen.findByText('Постов пока нет.')).toBeVisible();
    expect(
      screen.queryByRole('navigation', { name: 'Страницы постов' }),
    ).toBeNull();
  });

  it.each([
    ['ошибку 500', () => HttpResponse.json({}, { status: 500 })],
    ['сетевой сбой', () => HttpResponse.error()],
    ['неизвестную структуру', () => HttpResponse.json({ unexpected: true })],
    ['ответ без счётчика', () => HttpResponse.json({ posts: [] })],
    [
      'строку вместо списка вложений',
      () =>
        HttpResponse.json({
          posts: [{ ...post(), files: 'cover.jpg' }],
          totalCountEstimated: 1,
        }),
    ],
    [
      'некорректную дату обновления',
      () =>
        HttpResponse.json({
          posts: [{ ...post(), updatedAt: 'не дата' }],
          totalCountEstimated: 1,
        }),
    ],
    [
      'строку вместо списка тегов',
      () =>
        HttpResponse.json({
          posts: [{ ...post(), tags: 'go' }],
          totalCountEstimated: 1,
        }),
    ],
    [
      'объект вместо названия тега',
      () =>
        HttpResponse.json({
          posts: [{ ...post(), tags: [{ name: 'go' }] }],
          totalCountEstimated: 1,
        }),
    ],
  ] as const)(
    'обрабатывает %s и загружает посты при повторе',
    async (_, reply) => {
      const user = userEvent.setup();
      server.use(http.get(`${api}/posts`, reply));
      renderSection();
      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent('Не удалось загрузить посты');
      expect(screen.queryByText('Постов пока нет.')).toBeNull();
      expect(screen.queryByRole('article')).toBeNull();
      respondWith([post()]);
      await user.click(
        within(alert).getByRole('button', { name: 'Повторить' }),
      );
      expect(await screen.findByRole('article')).toBeVisible();
      expect(screen.queryByRole('alert')).toBeNull();
    },
  );

  it('отображает неполную запись и использует логин при пустом имени', async () => {
    const item = post(2);
    respondWith([
      { id: 1 },
      { ...item, author: { ...item.author, displayName: '  ' } },
    ]);
    renderSection();
    const first = within(
      await screen.findByRole('article', { name: 'Пост без названия' }),
    );
    expect(first.getByRole('link')).toHaveAttribute('href', '/posts/1');
    expect(first.queryByRole('button')).toBeNull();
    expect(screen.getByRole('link', { name: 'reader' })).toHaveAttribute(
      'href',
      '/user?id=42',
    );
  });

  it('не показывает кнопки реакций, если нет их состояния', async () => {
    respondWith([{ ...post(), postStats: { viewsCount: 7 } }]);
    renderSection();
    const card = within(await screen.findByRole('article'));
    expect(card.getByText('7 просмотров')).toBeInTheDocument();
    expect(card.queryByRole('group', { name: 'Реакции на пост' })).toBeNull();
  });

  it.each([
    {
      path: 'categories',
      malformed: [{ id: 1, name: { title: 'Новости' } }],
      valid: [{ id: 1, name: 'Новости' }],
      retry: 'Загрузить разделы повторно',
      label: 'Новости',
    },
    {
      path: 'tags',
      malformed: [{ name: 'go', postCount: {} }],
      valid: [{ name: 'go', postCount: 1 }],
      retry: 'Загрузить теги повторно',
      label: '#go',
    },
  ])(
    'не теряет посты при неверном ответе $path и повторяет запрос',
    async ({ path, malformed, valid, retry, label }) => {
      const user = userEvent.setup();
      respondWith([post()]);
      server.use(
        http.get(`${api}/${path}`, () => HttpResponse.json(malformed)),
      );
      renderSection();
      const button = await screen.findByRole('button', { name: retry });
      expect(await screen.findByRole('article')).toBeVisible();
      server.use(http.get(`${api}/${path}`, () => HttpResponse.json(valid)));
      await user.click(button);
      expect(await screen.findByText(label)).toBeVisible();
      expect(button).not.toBeInTheDocument();
    },
  );

  it('показывает доступные заглушки до готовности страницы', () => {
    render(<PostsSectionSkeleton />);
    expect(
      screen.getByRole('status', { name: 'Загрузка разделов' }),
    ).toHaveAttribute('aria-busy', 'true');
    expect(
      screen.getByRole('status', { name: 'Загрузка постов' }),
    ).toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it.each(['разделы', 'посты'])(
    'независимо заменяет заглушки, если первыми загружены %s',
    async (first) => {
      const categories = Promise.withResolvers<void>();
      const posts = Promise.withResolvers<void>();
      server.use(
        http.get(`${api}/categories`, async () => {
          await categories.promise;
          return HttpResponse.json([
            { id: 0, name: 'default' },
            { id: 1, name: 'Программирование' },
          ]);
        }),
        http.get(`${api}/posts`, async () => {
          await posts.promise;
          return HttpResponse.json({ posts: [post()], totalCountEstimated: 1 });
        }),
      );
      renderSection();
      const placeholders = screen.getByRole('status', {
        name: 'Загрузка разделов',
      });
      const loadingPosts = screen.getByRole('status', {
        name: 'Загрузка постов',
      });
      expect(placeholders).toBeVisible();
      expect(loadingPosts).toBeVisible();
      expect(screen.queryByText('Постов пока нет.')).toBeNull();
      if (first === 'разделы') {
        categories.resolve();
        expect(
          await screen.findByRole('button', { name: 'Общее обсуждение' }),
        ).toBeVisible();
        expect(loadingPosts).toBeVisible();
        expect(screen.queryByText('Постов пока нет.')).toBeNull();
        posts.resolve();
      } else {
        posts.resolve();
        expect(await screen.findByRole('article')).toBeVisible();
        expect(placeholders).toBeVisible();
        categories.resolve();
      }
      const list = await screen.findByRole('list', { name: 'Разделы форума' });
      expect(within(list).getAllByRole('button')).toHaveLength(
        placeholders.childElementCount,
      );
      expect(await screen.findByRole('article')).toBeVisible();
      expect(screen.queryByLabelText('Загрузка разделов')).toBeNull();
      expect(screen.queryByLabelText('Загрузка постов')).toBeNull();
    },
  );
});

describe('Пагинация и фильтры', () => {
  it.each([
    { authorId: 42, guides: false, expected: { authorId: '42', q: 'Go' } },
    { authorId: undefined, guides: true, expected: { type: 'Гайд', q: 'Go' } },
  ])(
    'ограничивает посты и теги одним набором условий — $expected',
    async ({ authorId, guides, expected }) => {
      const params: Record<string, Record<string, string>> = {};
      server.use(
        ...['posts', 'tags'].map((path) =>
          http.get(`${api}/${path}`, ({ request }) => {
            params[path] = Object.fromEntries(
              new URL(request.url).searchParams,
            );
            return HttpResponse.json(
              path === 'posts'
                ? { posts: [post()], totalCountEstimated: 1 }
                : [],
            );
          }),
        ),
      );
      renderSection({ search: 'q=Go', viewer: '42', authorId, guides });
      await screen.findByRole('article');
      await waitFor(() => expect(params.tags).toMatchObject(expected));
      expect(params.posts).toMatchObject(expected);
    },
  );

  it('при поиске сбрасывает номер страницы и сохраняет категорию и теги', async () => {
    const user = userEvent.setup();
    respondWith([post()], 42);
    renderSection({ search: 'category=default&tags=go&page=2' });
    await screen.findByRole('article');
    await user.type(
      screen.getByRole('searchbox', { name: 'Поиск по постам' }),
      '  Go и API  {Enter}',
    );
    expect(navigation.router.push).toHaveBeenCalledWith(
      '/posts?category=default&tags=go&q=Go+%D0%B8+API',
      { scroll: false },
    );
  });
  it('передаёт в API страницу, лимит, раздел, фильтры и все теги', async () => {
    let params = new URLSearchParams();
    server.use(
      http.get(`${api}/posts`, ({ request }) => {
        params = new URL(request.url).searchParams;
        return HttpResponse.json({ posts: [post()], totalCountEstimated: 50 });
      }),
    );
    renderSection({
      search:
        'page=2&category=default&tags=C%2B%2B,c%23&sortBy=likes&period=week&withoutComments=true',
    });
    await screen.findByRole('article');
    expect(Object.fromEntries(params)).toMatchObject({
      page: '2',
      limit: '20',
      category: 'default',
      sortBy: 'likes',
      period: 'week',
      withoutComments: 'true',
    });
    expect(params.getAll('tags')).toEqual(['c++', 'c#']);
    expect(
      screen.getByRole('button', { name: 'Страница 2', current: 'page' }),
    ).toBeVisible();
  });

  it('возвращает на последнюю доступную страницу без потери фильтров', async () => {
    respondWith([], 20);
    renderSection({ search: 'page=2&tags=go', favorites: true, viewer: '42' });
    await waitFor(() =>
      expect(navigation.router.replace).toHaveBeenCalledWith(
        '/favorites?tags=go',
        { scroll: false },
      ),
    );
  });

  it('сохраняет фильтры при переходе и пропускает многоточия с клавиатуры', async () => {
    const user = userEvent.setup();
    respondWith([post()], 200);
    renderSection({ search: 'page=5&tags=go&sortBy=likes' });
    const pages = within(
      await screen.findByRole('navigation', { name: 'Страницы постов' }),
    );
    expect(pages.getByRole('button', { current: 'page' })).toHaveAccessibleName(
      'Страница 5',
    );
    const first = pages.getByRole('button', { name: 'Страница 1' });
    first.focus();
    await user.tab();
    expect(pages.getByRole('button', { name: 'Страница 4' })).toHaveFocus();
    await user.click(pages.getByRole('button', { name: 'Следующая страница' }));
    expect(navigation.router.push).toHaveBeenCalledWith(
      '/posts?page=6&tags=go&sortBy=likes',
      { scroll: false },
    );
    expect(screen.getByRole('region', { name: 'Посты форума' })).toHaveFocus();
    expect(screen.getByText('Страница 5 из 10')).toBeInTheDocument();
    await user.click(first);
    expect(navigation.router.push).toHaveBeenLastCalledWith(
      '/posts?tags=go&sortBy=likes',
      { scroll: false },
    );
  });

  it('позволяет выбрать сортировку с клавиатуры и сбрасывает номер страницы', async () => {
    const user = userEvent.setup();
    respondWith([post()], 40);
    renderSection({ search: 'page=2&tags=go' });
    await screen.findByRole('article');
    const sort = screen.getByRole('button', {
      name: 'Сортировка, Сначала новые',
    });
    sort.focus();
    await user.keyboard('{ArrowDown}{End}{Enter}');
    expect(sort).toHaveFocus();
    expect(sort).toHaveAccessibleName('Сортировка, Популярные');
    expect(
      screen.getByRole('button', { name: 'Период, За всё время' }),
    ).toBeVisible();
    await user.click(
      screen.getByRole('checkbox', { name: 'Только без комментариев' }),
    );
    await user.click(screen.getByRole('button', { name: 'Применить' }));
    expect(navigation.router.push).toHaveBeenCalledWith(
      '/posts?tags=go&sortBy=popular&withoutComments=true',
      { scroll: false },
    );
  });

  it('снимает только выбранный тег и сохраняет раздел', async () => {
    const user = userEvent.setup();
    respondWith([post()], 40);
    renderSection({ search: 'page=2&category=default&tags=c%2B%2B,c%23' });
    await screen.findByRole('article');
    await user.click(screen.getByRole('button', { name: 'Убрать тег c++' }));
    expect(navigation.router.push).toHaveBeenCalledWith(
      '/posts?category=default&tags=c%23',
      { scroll: false },
    );
  });
});

describe('Реакции в списке', () => {
  it('направляет гостя на вход с возвратом к выбранному посту', async () => {
    const user = userEvent.setup();
    respondWith([post(8)]);
    renderSection();
    await user.click(
      await screen.findByRole('button', { name: 'Добавить в избранное' }),
    );
    expect(navigation.router.push).toHaveBeenCalledWith(
      '/auth?mode=login&from=8',
    );
  });

  it('сообщает об изменении лайка и обновляет счётчик по ответу API', async () => {
    const user = userEvent.setup();
    const item = post();
    respondWith([item]);
    const requests: unknown[] = [];
    server.use(
      http.put(`${api}/posts/1/reactions/like`, async ({ request }) => {
        requests.push(await request.json());
        return HttpResponse.json({
          ...item.postStats,
          liked: true,
          likesCount: 3,
        });
      }),
    );
    renderSection({ viewer: '42' });
    await user.click(
      await screen.findByRole('button', { name: 'Нравится, лайков 2' }),
    );
    expect(
      await screen.findByRole('button', {
        name: 'Убрать лайк, лайков 3',
        pressed: true,
      }),
    ).toBeVisible();
    expect(requests).toEqual([{ active: true }]);
  });

  it('удаляет последнюю закладку из избранного и показывает пустой список', async () => {
    const user = userEvent.setup();
    const item = post();
    let saved = true;
    server.use(
      http.get(`${api}/posts`, ({ request }) => {
        if (new URL(request.url).searchParams.get('favorites') !== 'true') {
          return HttpResponse.error();
        }
        const posts = saved
          ? [{ ...item, postStats: { ...item.postStats, favorited: true } }]
          : [];
        return HttpResponse.json({ posts, totalCountEstimated: posts.length });
      }),
      http.put(`${api}/posts/1/reactions/favorite`, async ({ request }) => {
        const body = (await request.json()) as { active: boolean };
        saved = body.active;
        return HttpResponse.json({ ...item.postStats, favorited: saved });
      }),
    );
    renderSection({ viewer: '42', favorites: true });
    const list = within(
      await screen.findByRole('list', { name: 'Сохранённые посты' }),
    );
    await user.click(
      list.getByRole('button', { name: 'Убрать из избранного', pressed: true }),
    );
    expect(await screen.findByText(/Нажмите на закладку/)).toBeVisible();
    expect(screen.queryByRole('article')).toBeNull();
    expect(saved).toBe(false);
  });
});
