import type { ReactNode } from 'react';
import {
  focusManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import {
  admin,
  confirmAction,
  dialog,
  mount as mountPanel,
  server,
} from './adminTestUtils';
import SiteDocuments from './SiteDocuments';
import SupportThreadView from './SupportThread';

import { ViewerIdContext } from '@/entities/session';

import type { SiteDocumentDetail } from '@/shared/api/generated';

const path = admin + '/site/documents';
const createdAt = '2026-03-01T10:00:00Z';
const category = { id: 5, name: 'Настройки', revision: 1 };
const version = {
  id: 10,
  title: 'Загрузка обложки',
  body: '**Сохраните** профиль.',
  categoryId: 5,
  createdAt,
  author: 'Admin',
};
const detail: SiteDocumentDetail = {
  document: {
    id: 3,
    key: 'faq',
    title: version.title,
    revision: 7,
    updatedAt: createdAt,
    published: true,
    draftVersionId: 10,
    publishedVersionId: 8,
    fromSupport: true,
    categoryId: 5,
    helpful: 4,
    unhelpful: 1,
  },
  versions: [version, { ...version, id: 8, title: 'Старая версия' }],
};
beforeEach(() => {
  server.use(
    http.get(path, () =>
      HttpResponse.json({ items: [detail.document], categories: [category] }),
    ),
    http.get(path + '/3', () => HttpResponse.json(detail)),
  );
});
function mount(component: ReactNode) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ViewerIdContext.Provider value='4'>{component}</ViewerIdContext.Provider>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}
async function edit() {
  const user = mount(<SiteDocuments help notify={vi.fn()} />);
  await user.click(
    await screen.findByRole('button', {
      name: 'Редактировать Загрузка обложки',
    }),
  );
  await screen.findByLabelText('Текст документа');
  return user;
}

it('previews formatting and saves a draft without publishing', async () => {
  const submit = vi.fn();
  server.use(
    http.post(path, async ({ request }) => {
      submit(await request.json());
      return HttpResponse.json(detail);
    }),
  );
  const user = await edit();
  const editor = screen.getByLabelText(
    'Текст документа',
  ) as HTMLTextAreaElement;
  await user.clear(editor);
  await user.type(editor, 'Подсказка');
  editor.setSelectionRange(0, 9);
  await user.click(screen.getByRole('button', { name: 'Полужирный' }));
  expect(editor).toHaveValue('**Подсказка**');
  const preview = within(screen.getByRole('region', { name: 'Предпросмотр' }));
  expect((await preview.findByText('Подсказка')).tagName).toBe('STRONG');
  expect(screen.getByRole('button', { name: 'Опубликовать' })).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Сохранить черновик' }));
  await waitFor(() =>
    expect(submit).toHaveBeenCalledWith({
      id: 3,
      revision: 7,
      action: 'save',
      title: version.title,
      body: '**Подсказка**',
      categoryId: 5,
    }),
  );
});

it('requires privacy review and reauthentication to publish the saved support version', async () => {
  const submit = vi.fn();
  server.use(
    http.post(path, async ({ request }) => {
      submit(await request.json());
      return HttpResponse.json(detail);
    }),
  );
  const user = await edit();
  await user.click(screen.getByRole('button', { name: 'Опубликовать' }));
  await user.type(
    dialog().getByLabelText('Ваш текущий пароль'),
    'test-password',
  );
  await user.click(dialog().getByRole('button', { name: 'Опубликовать' }));
  expect(submit).not.toHaveBeenCalled();
  await user.click(dialog().getByRole('checkbox'));
  await user.click(dialog().getByRole('button', { name: 'Опубликовать' }));
  await waitFor(() =>
    expect(submit).toHaveBeenCalledWith({
      id: 3,
      revision: 7,
      versionId: 10,
      action: 'publish',
      password: 'test-password',
      privacyChecked: true,
    }),
  );
});

it('restores a historical version only as a draft', async () => {
  const submit = vi.fn();
  server.use(
    http.post(path, async ({ request }) => {
      submit(await request.json());
      return HttpResponse.json(detail);
    }),
  );
  const user = await edit();
  await user.click(screen.getByText('История версий (2)'));
  await user.click(screen.getByRole('button', { name: /Старая версия/ }));
  await user.click(
    screen.getByRole('button', { name: 'Восстановить в черновик' }),
  );
  await user.click(
    dialog().getByRole('button', { name: 'Восстановить в черновик' }),
  );
  await waitFor(() =>
    expect(submit).toHaveBeenCalledWith({
      id: 3,
      revision: 7,
      versionId: 8,
      action: 'restore',
    }),
  );
});

it('starts with an empty form for a resolved ticket, sending only the reference and rewritten text', async () => {
  const submit = vi.fn();
  server.use(
    http.get(admin + '/support/21', () =>
      HttpResponse.json({
        ticket: {
          id: 21,
          subject: 'Тема личного обращения',
          category: 'technical',
          requester: 'Alice',
          status: 'closed',
          priority: 'normal',
          createdAt,
          revision: 3,
        },
        messages: [
          {
            id: 7,
            author: 'Alice',
            body: 'Личная переписка',
            imageIds: [],
            createdAt,
          },
        ],
        reviewers: [],
        events: [],
      }),
    ),
    http.post(path, async ({ request }) => {
      submit(await request.json());
      return HttpResponse.json(detail);
    }),
  );
  const user = mount(
    <SupportThreadView owner ticketId={21} back={vi.fn()} notify={vi.fn()} />,
  );
  await user.click(
    await screen.findByRole('button', { name: 'Создать черновик статьи' }),
  );
  expect(await screen.findByLabelText('Заголовок')).toHaveValue('');
  expect(screen.getByLabelText('Текст документа')).toHaveValue('');
  expect(screen.queryByText('Личная переписка')).toBeNull();
  await user.type(screen.getByLabelText('Заголовок'), 'Профиль');
  await user.selectOptions(screen.getByRole('combobox'), '5');
  await user.type(
    screen.getByLabelText('Текст документа'),
    'Настройте обложку',
  );
  await user.click(screen.getByRole('button', { name: 'Сохранить черновик' }));
  await waitFor(() =>
    expect(submit).toHaveBeenCalledWith({
      id: 0,
      revision: 0,
      categoryId: 5,
      action: 'save',
      sourceTicketId: 21,
      title: 'Профиль',
      body: 'Настройте обложку',
    }),
  );
});

const button = (name: string) => screen.findByRole('button', { name });
const edited = 'Исправленная инструкция';

async function editInPanel() {
  const user = mountPanel();
  await user.click(await button('Настройки'));
  await user.click(await button('База знаний'));
  await user.click(await button('Редактировать Загрузка обложки'));
  const box =
    await screen.findByLabelText<HTMLTextAreaElement>('Текст документа');
  await user.clear(box);
  await user.paste(edited);
  box.setSelectionRange(2, 7);
  return { user, box };
}

function regainFocus() {
  return act(async () => {
    focusManager.setFocused(false);
    focusManager.setFocused(true);
  });
}

afterEach(() => focusManager.setFocused(undefined));

it('keeps unsaved text, selection and the revision on cancel and on a failed save before leaving', async () => {
  const send = vi.fn();
  server.use(
    http.post(path, async ({ request }) => {
      send(await request.json());
      if (send.mock.calls.length === 1)
        return new HttpResponse(null, { status: 503 });
      return HttpResponse.json({
        ...detail,
        document: { ...detail.document, revision: 8 },
      });
    }),
  );
  const { user, box } = await editInPanel();
  const unload = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(unload);
  expect(unload.defaultPrevented).toBe(true);
  await user.click(await button('Обзор'));
  await user.click(dialog().getByRole('button', { name: 'Остаться' }));
  expect(box).toHaveValue(edited);
  expect([box.selectionStart, box.selectionEnd]).toEqual([2, 7]);
  expect(send).not.toHaveBeenCalled();
  await user.click(await button('К списку'));
  await user.click(
    dialog().getByRole('button', { name: 'Сохранить черновик и выйти' }),
  );
  await confirmAction(user);
  expect(
    await screen.findByText(/Не удалось сохранить изменения/),
  ).toBeVisible();
  expect(screen.getByLabelText('Текст документа')).toBe(box);
  expect(box).toHaveValue(edited);
  await user.click(await button('Обзор'));
  await user.click(
    dialog().getByRole('button', { name: 'Сохранить черновик и выйти' }),
  );
  await confirmAction(user);
  await waitFor(() => expect(box).not.toBeInTheDocument());
  expect(send).toHaveBeenCalledTimes(2);
  expect(send).toHaveBeenLastCalledWith(
    expect.objectContaining({
      id: 3,
      action: 'save',
      revision: 7,
      body: edited,
    }),
  );
  expect(
    window.dispatchEvent(new Event('beforeunload', { cancelable: true })),
  ).toBe(true);
});

it('retries only the failed list and reloads a changed revision only after an explicit discard', async () => {
  const { user, box } = await editInPanel();
  const latest = {
    ...detail,
    document: { ...detail.document, revision: 8 },
    versions: [{ ...version, body: 'Обновление на сервере' }],
  };
  const read = vi.fn();
  server.use(
    http.get(path + '/3', () => {
      read();
      if (read.mock.calls.length === 1)
        return new HttpResponse(null, { status: 503 });
      return HttpResponse.json(latest);
    }),
    http.get(path, () => new HttpResponse(null, { status: 503 }), {
      once: true,
    }),
    http.get(path, () =>
      HttpResponse.json({ items: [latest.document], categories: [category] }),
    ),
  );
  await regainFocus();
  await user.click(await button('Повторить'));
  const reload = await button('Загрузить новую версию');
  expect(screen.getByLabelText('Текст документа')).toBe(box);
  expect(box).toHaveValue(edited);
  expect(await button('Сохранить черновик')).toBeDisabled();
  await user.click(reload);
  await user.click(dialog().getByRole('button', { name: 'Остаться' }));
  expect(box).toHaveValue(edited);
  expect(read).not.toHaveBeenCalled();
  await user.click(reload);
  await user.click(
    dialog().getByRole('button', { name: 'Выйти без сохранения' }),
  );
  await screen.findByText(/Не удалось загрузить новую версию/);
  expect(box).toHaveValue(edited);
  await user.type(box, '!');
  expect(screen.queryByRole('button', { name: 'Повторить' })).toBeNull();
  await user.click(reload);
  await user.click(dialog().getByRole('button', { name: 'Остаться' }));
  expect(box).toHaveValue(edited + '!');
  expect(read).toHaveBeenCalledTimes(1);
  await user.click(reload);
  await user.click(
    dialog().getByRole('button', { name: 'Выйти без сохранения' }),
  );
  expect(
    await screen.findByDisplayValue('Обновление на сервере'),
  ).toBeVisible();
  expect(read).toHaveBeenCalledTimes(2);
});

it('protects edits when a search result would navigate away', async () => {
  const { user, box } = await editInPanel();
  server.use(
    http.post(admin + '/users/search', () =>
      HttpResponse.json({ total: 1, items: [{ id: 7, username: 'reader' }] }),
    ),
  );
  const input = screen.getByRole('searchbox', { name: 'Поиск по Comuniway' });
  await user.click(input);
  await user.paste('@reader');
  await user.click(await screen.findByText(/· @reader/));
  await user.click(dialog().getByRole('button', { name: 'Остаться' }));
  expect(screen.getByLabelText('Текст документа')).toBe(box);
  expect(box).toHaveValue(edited);
});

it('does not keep a cached editor on a permission error', async () => {
  const user = await edit();
  const box = screen.getByLabelText('Текст документа');
  await user.type(box, '!');
  server.use(
    http.get(path, () =>
      HttpResponse.json({ message: 'admin_forbidden' }, { status: 403 }),
    ),
  );
  await regainFocus();
  await waitFor(() => expect(box).not.toBeInTheDocument());
});
