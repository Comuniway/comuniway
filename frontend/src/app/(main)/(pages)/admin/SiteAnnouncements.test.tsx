import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, expect, it, vi } from 'vitest';

import { admin, dialog, ok, server } from './adminTestUtils';
import AdminAnnouncements from './SiteAnnouncements';

import { SiteAnnouncements } from '@/widgets/site-announcements';

import { ViewerIdContext } from '@/entities/session';

import type {
  AdminSiteAnnouncement,
  SiteAnnouncement,
} from '@/shared/api/generated';

const route = vi.hoisted(() => ({ path: '/' }));
vi.mock('next/navigation', () => ({ usePathname: () => route.path }));

const publicURL = admin.replace('/admin', '') + '/site/announcements';
const managementURL = admin + '/site/announcements';
const banner: SiteAnnouncement = {
  id: 103,
  revision: 1,
  placement: 'home',
  title: 'Новый раздел',
  body: 'Загляните в раздел идей',
  endsAt: '2099-01-02T00:00:00Z',
};

function mount(children: ReactNode, viewer: string | null = '4') {
  const client = new QueryClient();
  return render(
    <QueryClientProvider client={client}>
      <ViewerIdContext.Provider value={viewer}>
        {children}
      </ViewerIdContext.Provider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  localStorage.removeItem('comuniway:notice:' + banner.id);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  route.path = '/';
});

it('counts only visible versions and remembers dismissal across visits', async () => {
  const send = vi.fn();
  const user = userEvent.setup();
  let item = banner;
  vi.stubGlobal('IntersectionObserver', undefined);
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  server.use(
    http.get(publicURL, ({ request }) =>
      HttpResponse.json({
        items:
          new URL(request.url).searchParams.get('home') === 'true'
            ? [item]
            : [],
      }),
    ),
    http.post(publicURL + '/events', async ({ request }) => {
      send(await request.json());
      return ok();
    }),
  );
  const first = mount(<SiteAnnouncements />, null);
  expect(await screen.findByText(banner.body)).toBeVisible();
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  await user.click(screen.getByRole('button', { name: /Закрыть объявление/ }));
  await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  expect(send.mock.calls[0][0]).toMatchObject({
    action: 'view',
    id: 103,
    revision: 1,
    visitorId: expect.any(String),
  });
  expect(send.mock.calls[1][0]).toEqual({
    ...send.mock.calls[0][0],
    action: 'dismiss',
  });
  expect(screen.queryByText(banner.body)).not.toBeInTheDocument();
  first.unmount();
  const again = mount(<SiteAnnouncements />, null);
  await waitFor(() => expect(document.querySelector('article')).toBeNull());
  again.unmount();
  item = { ...banner, revision: 2, body: 'Обновление' };
  mount(<SiteAnnouncements />, null);
  expect(await screen.findByText('Обновление')).toBeVisible();
  await waitFor(() => expect(send).toHaveBeenCalledTimes(3));
  expect(send.mock.calls[2][0].visitorId).not.toBe(
    send.mock.calls[0][0].visitorId,
  );
});

it('keeps global messages available off the home page and hides expired ones', async () => {
  route.path = '/posts/';
  const global = { ...banner, placement: 'global' };
  server.use(
    http.get(publicURL, ({ request }) =>
      HttpResponse.json({
        items:
          new URL(request.url).searchParams.get('home') === 'false'
            ? [
                global,
                {
                  ...global,
                  id: 104,
                  title: 'Старое',
                  endsAt: '2020-01-01T00:00:00Z',
                },
              ]
            : [],
      }),
    ),
    http.post(publicURL + '/events', () => ok()),
  );
  mount(<SiteAnnouncements />);
  expect(await screen.findByText(banner.body)).toBeVisible();
  expect(screen.queryByText('Старое')).not.toBeInTheDocument();
});

it('previews publication without recording impressions and requires a password', async () => {
  const save = vi.fn();
  const notify = vi.fn();
  const user = userEvent.setup();
  server.use(
    http.get(managementURL, () => HttpResponse.json({ total: 0, items: [] })),
    http.put(managementURL, async ({ request }) => {
      save(await request.json());
      return ok();
    }),
  );
  mount(<AdminAnnouncements notify={notify} />);
  await user.click(screen.getByRole('button', { name: 'Создать объявление' }));
  await user.type(
    dialog().getByRole('textbox', { name: 'Заголовок' }),
    'Перерыв',
  );
  await user.type(
    dialog().getByRole('textbox', { name: 'Текст объявления' }),
    'До вечера',
  );
  await user.selectOptions(dialog().getByLabelText('Место показа'), 'global');
  await user.click(dialog().getByLabelText('Гости'));
  await user.click(dialog().getByLabelText('Показывать в указанный период'));
  expect(dialog().getByRole('article', { name: 'Перерыв' })).toHaveTextContent(
    'До вечера',
  );
  await user.click(dialog().getByText('Опубликовать'));
  expect(save).not.toHaveBeenCalled();
  await user.type(
    dialog().getByLabelText('Ваш текущий пароль'),
    'test-password',
  );
  await user.click(dialog().getByText('Опубликовать'));
  await waitFor(() =>
    expect(notify).toHaveBeenCalledWith('Объявление опубликовано'),
  );
  expect(save.mock.calls[0][0]).toMatchObject({
    id: 0,
    revision: 0,
    placement: 'global',
    title: 'Перерыв',
    body: 'До вечера',
    published: true,
    password: 'test-password',
  });
  expect(save.mock.calls[0][0].audience).not.toContain('guest');
});

it('shows counters and blocks a second submit after a conflicting edit', async () => {
  const item: AdminSiteAnnouncement = {
    ...banner,
    startsAt: '2026-03-01T10:00:00Z',
    audience: ['guest'],
    published: false,
    views: 17,
    dismissals: 4,
  };
  server.use(
    http.get(managementURL, () =>
      HttpResponse.json({ total: 1, items: [item] }),
    ),
    http.put(managementURL, () =>
      HttpResponse.json({ message: 'admin_state_changed' }, { status: 409 }),
    ),
  );
  const user = userEvent.setup();
  mount(<AdminAnnouncements notify={vi.fn()} />);
  expect(await screen.findByText('Показы 17')).toBeVisible();
  expect(screen.getByText('Закрытия 4')).toBeVisible();
  await user.click(screen.getByText('Изменить'));
  const save = dialog().getByRole('button', { name: 'Сохранить черновик' });
  await user.click(save);
  expect(await dialog().findByRole('alert')).toHaveTextContent(
    'Данные уже изменились',
  );
  expect(save).toBeDisabled();
});
