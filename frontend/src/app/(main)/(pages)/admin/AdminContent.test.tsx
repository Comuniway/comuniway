import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { expect, it, vi } from 'vitest';

import { admin, dialog, mount, ok, report, server } from './adminTestUtils';

import type { AdminReport } from '@/shared/api/generated';

async function openReport(item: AdminReport, role = 'member') {
  server.use(
    http.get(admin + '/reports', () =>
      HttpResponse.json({ total: 1, items: [item] }),
    ),
    http.get(admin + '/users/7', () =>
      HttpResponse.json({ account: { id: 7, role, revision: 8 } }),
    ),
  );
  const user = mount();
  await user.click(await screen.findByRole('button', { name: /Жалобы/ }));
  await screen.findByRole('button', { name: 'Принять меры' });
  return user;
}

it('hides a comment and warns only its author with a separate message', async () => {
  const save = vi.fn();
  server.use(
    http.put(admin + '/reports/34/decision', async ({ request }) => {
      save(await request.json());
      return ok();
    }),
  );
  const user = await openReport({
    ...report,
    kind: 'comment',
    commentId: 65,
    parentContent: 'Родительский комментарий',
  });
  expect(
    screen.getByRole('link', { name: /Пост на проверке/ }),
  ).toHaveAttribute('href', expect.stringContaining('#comment-65'));
  expect(screen.getByText('Родительский комментарий')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Скрыть комментарий' }));
  await user.type(
    dialog().getByLabelText('Причина решения'),
    '  Внутренняя запись ',
  );
  await user.type(
    dialog().getByLabelText('Объяснение для автора'),
    'Не по теме',
  );
  await user.selectOptions(
    dialog().getByRole('combobox', { name: /Действие с аккаунтом/ }),
    'warn',
  );
  await user.type(
    await dialog().findByLabelText('Причина для участника'),
    ' Нарушение правил ',
  );
  await user.click(
    dialog().getByRole('button', { name: 'Подтвердить оба действия' }),
  );
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith({
      action: 'hide',
      note: 'Внутренняя запись',
      publicReason: 'Не по теме',
      sanction: {
        action: 'warn',
        reason: 'Нарушение правил',
        expectedRole: 'member',
        revision: 8,
        authorId: 7,
      },
    }),
  );
  await waitFor(() =>
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
  );
});

it('preserves profile evidence and prevents sanctions against a protected author', async () => {
  const user = await openReport(
    {
      ...report,
      postId: undefined,
      kind: 'profile',
      contentMd: 'Описание участника сохранено',
    },
    'superAdmin',
  );
  expect(screen.getByText('Описание участника сохранено')).toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: /Скрыть/ }),
  ).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Принять меры' }));
  await user.selectOptions(
    dialog().getByRole('combobox', { name: /Действие с аккаунтом/ }),
    'ban',
  );
  expect(
    await dialog().findByText(/Аккаунт суперадмина защищён/),
  ).toBeInTheDocument();
  expect(
    dialog().getByRole('button', { name: 'Подтвердить оба действия' }),
  ).toBeDisabled();
});

it('requires a new review after the server reports a conflicting change', async () => {
  server.use(
    http.put(admin + '/reports/34/decision', () =>
      HttpResponse.json({ message: 'admin_state_changed' }, { status: 409 }),
    ),
  );
  const user = await openReport(report);
  await user.click(screen.getByRole('button', { name: 'Принять меры' }));
  await user.type(dialog().getByLabelText('Причина решения'), 'Решение');
  const submit = dialog().getByRole('button', { name: 'Подтвердить жалобу' });
  await user.click(submit);
  expect(await dialog().findByRole('alert')).toHaveTextContent(
    'Данные уже изменились',
  );
  expect(submit).toBeDisabled();
});

it('moves a post into the protected default section and filters the audit log', async () => {
  const save = vi.fn(),
    scope = vi.fn();
  const post = {
    id: 12,
    authorId: 7,
    author: 'author',
    categoryId: 5,
    title: 'История дизайна',
    pinned: true,
    locked: false,
    revision: 3,
    createdAt: report.createdAt,
  };
  server.use(
    http.get(admin + '/posts', () =>
      HttpResponse.json({ total: 1, items: [post] }),
    ),
    http.put(admin + '/posts/12', async ({ request }) => {
      save(await request.json());
      return ok();
    }),
    http.get(admin + '/journal', ({ request }) => {
      scope(new URL(request.url).searchParams.get('scope'));
      return HttpResponse.json({
        total: 1,
        items: [
          {
            id: 'change-1',
            scope: 'posts',
            action: 'move',
            actor: 'editor',
            actorId: 4,
            subject: 'post',
            targetId: 12,
            label: 'История дизайна',
            note: 'Уточнили раздел',
            at: report.createdAt,
          },
        ],
      });
    }),
  );
  const user = mount();
  await user.click(
    await screen.findByRole('button', { name: 'Контент · Посты' }),
  );
  await user.click(
    await screen.findByRole('button', { name: /История дизайна/ }),
  );
  await user.click(await screen.findByRole('button', { name: 'Перенести' }));
  await user.selectOptions(
    dialog().getByRole('combobox', { name: /Новый раздел/ }),
    '0',
  );
  await user.type(
    dialog().getByLabelText('Причина решения'),
    'Уточнили раздел',
  );
  await user.click(dialog().getByRole('button', { name: 'Перенести пост' }));
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith({
      action: 'move',
      note: 'Уточнили раздел',
      revision: 3,
      categoryId: 0,
    }),
  );
  await waitFor(() =>
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
  );
  await user.click(screen.getByRole('button', { name: /Журнал/ }));
  expect(await screen.findByText('Уточнили раздел')).toBeInTheDocument();
  await user.selectOptions(screen.getByLabelText('Область журнала'), 'posts');
  await waitFor(() => expect(scope).toHaveBeenCalledWith('posts'));
  expect(
    await screen.findByRole('heading', { name: 'Пост перенесён' }),
  ).toBeInTheDocument();
});

it('filters comments on the server and previews the comment rather than its parent', async () => {
  const requested = vi.fn();
  const preview = vi.fn();
  server.use(
    http.get(admin + '/posts', ({ request }) => {
      const { searchParams } = new URL(request.url);
      requested(Object.fromEntries(searchParams));
      const comment = searchParams.get('kind') === 'comment';
      return HttpResponse.json({
        total: 1,
        published: 0,
        review: 1,
        hidden: 0,
        items: [
          {
            id: 12,
            author: 'reader',
            authorId: 7,
            title: 'Первое обсуждение',
            categoryId: 0,
            createdAt: report.createdAt,
            revision: 4,
            pinned: false,
            locked: false,
            commentId: comment ? 65 : undefined,
            reportId: 34,
            excerpt: comment ? 'Текст ответа' : 'Текст поста',
          },
        ],
      });
    }),
    http.post(admin + '/automod/preview', async ({ request }) => {
      preview(await request.json());
      return HttpResponse.json(
        { message: 'admin_state_changed' },
        { status: 409 },
      );
    }),
  );
  const user = mount();
  await user.click(
    await screen.findByRole('button', { name: 'Контент · Посты' }),
  );
  await user.click(await screen.findByRole('button', { name: 'Комментарии' }));
  await screen.findByRole('button', { name: /Текст ответа/ });
  const filters = within(
    screen.getByRole('group', { name: 'Видимость материала' }),
  );
  const review = filters.getByRole('button', { name: /На проверке/ });
  expect(review).toHaveTextContent(/На проверке\s*1/);
  await user.click(review);
  await user.click(screen.getByRole('button', { name: 'Сначала новые' }));
  await user.click(await screen.findByRole('button', { name: /Текст ответа/ }));
  expect(requested).toHaveBeenLastCalledWith(
    expect.objectContaining({
      kind: 'comment',
      visibility: 'review',
      oldest: 'true',
    }),
  );
  expect(
    screen.queryByRole('button', { name: 'Перенести' }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole('link', { name: /Открыть комментарий/ }),
  ).toHaveAttribute('href', expect.stringContaining('#comment-65'));
  await user.click(screen.getByRole('button', { name: /Скрыть комментарий/ }));
  await waitFor(() =>
    expect(preview).toHaveBeenCalledWith({
      action: 'hide',
      targets: [{ kind: 'comment', id: 65, revision: 4 }],
    }),
  );
  expect(await dialog().findByRole('alert')).toHaveTextContent(
    'Данные уже изменились',
  );
});
