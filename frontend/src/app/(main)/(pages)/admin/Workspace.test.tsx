import { screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { expect, it, vi } from 'vitest';

import {
  admin,
  confirmAction,
  dialog,
  mount,
  ok,
  server,
} from './adminTestUtils';

import type { StaffAccess, WorkspaceItem } from '@/shared/api/generated';

const report: WorkspaceItem = {
  kind: 'report',
  id: 71,
  revision: 8,
  createdAt: '2026-01-03T08:30:00Z',
  subject: 'comment',
  title: 'Проект',
  category: 'Дизайн',
  content: 'Ответ на вопрос',
  message: 'Спам',
  author: 'writer',
  authorId: 12,
  authorRole: 'member',
  canModerate: true,
  decisionReason: '',
  decisionActive: false,
  escalatedBy: '',
  escalationReason: '',
};
const grant: StaffAccess = {
  rank: 1,
  roleName: 'Модератор',
  permissions: ['reports', 'hide', 'warn'],
  allCategories: false,
  categoryIds: [5],
};

function queue(item: WorkspaceItem = report) {
  const submit = vi.fn();
  const data = () =>
    submit.mock.calls.length
      ? { items: [], total: 0 }
      : { items: [item], total: 1 };
  server.use(http.get(admin + '/workspace', () => HttpResponse.json(data())));
  return submit;
}

it.each([false, true])(
  'requires site-wide scope for delegated settings, global = %s',
  async (allCategories) => {
    queue();
    const user = mount('member', {
      ...grant,
      rank: 3,
      allCategories,
      categoryIds: allCategories ? [] : [0],
      permissions: ['reports', 'categories', 'filters'],
    });
    await screen.findByRole('heading', { name: 'Модерация форума' });
    expect(screen.queryByRole('button', { name: 'Команда' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Медиафайлы' })).toBeNull();
    const sections = screen.queryByRole('button', { name: 'Разделы' });
    if (!allCategories) {
      expect(sections).toBeNull();
      expect(
        screen.queryByRole('button', { name: 'Настройки фильтров' }),
      ).toBeNull();
      return;
    }
    expect(
      screen.getByRole('button', { name: 'Настройки фильтров' }),
    ).toBeInTheDocument();
    await user.click(sections!);
    expect(
      await screen.findByRole('button', { name: 'Создать раздел' }),
    ).toBeInTheDocument();
  },
);

it('limits the panel to assigned powers and sanctions only the reported author', async () => {
  const send = queue();
  server.use(
    http.put(admin + '/reports/71/decision', async ({ request }) => {
      send(await request.json());
      return ok();
    }),
  );
  const user = mount('member', grant);
  await user.click(
    await screen.findByRole('button', { name: 'Рассмотреть жалобу' }),
  );
  expect(
    screen.queryByRole('button', { name: 'Команда' }),
  ).not.toBeInTheDocument();
  await user.selectOptions(dialog().getByLabelText('Решение'), 'hide');
  await user.type(
    dialog().getByLabelText('Внутренняя причина решения'),
    'Проверено',
  );
  await user.type(
    dialog().getByLabelText(/Причина скрытия для автора/),
    'Реклама',
  );
  const penalty = dialog().getByLabelText('Мера в отношении автора');
  expect(
    dialog().queryByRole('option', { name: /заблокировать/i }),
  ).not.toBeInTheDocument();
  await user.selectOptions(penalty, 'warn');
  await user.type(
    dialog().getByLabelText('Причина наказания для автора'),
    'Спам',
  );
  await user.click(
    dialog().getByRole('button', { name: 'Подтвердить оба действия' }),
  );
  await waitFor(() =>
    expect(send).toHaveBeenCalledWith({
      action: 'hide',
      note: 'Проверено',
      publicReason: 'Реклама',
      sanction: {
        action: 'warn',
        reason: 'Спам',
        authorId: 12,
        expectedRole: 'member',
        revision: 8,
      },
    }),
  );
  expect(
    await screen.findByText('Решение по жалобе сохранено'),
  ).toBeInTheDocument();
  expect(screen.queryByText(report.content)).not.toBeInTheDocument();
});

it('hands off a protected case instead of allowing a sanction', async () => {
  const send = queue({ ...report, canModerate: false });
  server.use(
    http.post(admin + '/workspace/escalate', async ({ request }) => {
      send(await request.json());
      return ok();
    }),
  );
  const user = mount('member', grant);
  await user.click(
    await screen.findByRole('button', { name: 'Рассмотреть жалобу' }),
  );
  expect(
    dialog().queryByRole('option', { name: /Скрыть/ }),
  ).not.toBeInTheDocument();
  await user.selectOptions(dialog().getByLabelText('Решение'), 'resolve');
  expect(
    dialog().queryByLabelText('Мера в отношении автора'),
  ).not.toBeInTheDocument();
  await user.click(dialog().getByRole('button', { name: 'Отмена' }));
  await user.click(
    screen.getByRole('button', { name: 'Передать главному администратору' }),
  );
  await user.type(
    dialog().getByLabelText('Причина передачи'),
    'Проверить автора',
  );
  await user.click(dialog().getByRole('button', { name: 'Передать дело' }));
  await waitFor(() =>
    expect(send).toHaveBeenCalledWith({
      kind: 'report',
      id: 71,
      revision: 8,
      reason: 'Проверить автора',
    }),
  );
  expect(
    await screen.findByText('Дело передано главному администратору'),
  ).toBeInTheDocument();
});

it('sends an appeal decision with the reviewed revision', async () => {
  const send = queue({
    ...report,
    kind: 'appeal',
    decisionReason: 'Реклама',
    decisionActive: true,
  });
  server.use(
    http.put(admin + '/appeals/71', async ({ request }) => {
      send(await request.json());
      return ok();
    }),
  );
  const user = mount('moderator', {
    ...grant,
    rank: 2,
    permissions: ['reports', 'appeals'],
  });
  await user.click(
    await screen.findByRole('button', { name: 'Рассмотреть апелляцию' }),
  );
  await user.selectOptions(dialog().getByLabelText('Решение'), 'reverse');
  await user.type(dialog().getByLabelText('Ответ автору'), 'Восстановлено');
  await user.click(dialog().getByRole('button', { name: 'Сохранить решение' }));
  await waitFor(() =>
    expect(send).toHaveBeenCalledWith({
      action: 'reverse',
      revision: 8,
      reply: 'Восстановлено',
    }),
  );
  expect(
    await screen.findByText('Ответ на апелляцию отправлен'),
  ).toBeInTheDocument();
});

it('requires explicit confirmation and a password for a permanent ban', async () => {
  const send = queue();
  server.use(
    http.put(admin + '/reports/71/decision', async ({ request }) => {
      send(await request.json());
      return ok();
    }),
  );
  const user = mount('member', {
    ...grant,
    rank: 3,
    permissions: ['reports', 'banPermanent'],
  });
  await user.click(
    await screen.findByRole('button', { name: 'Рассмотреть жалобу' }),
  );
  await user.selectOptions(dialog().getByLabelText('Решение'), 'resolve');
  await user.type(
    dialog().getByLabelText('Внутренняя причина решения'),
    'Повторно',
  );
  await user.selectOptions(
    dialog().getByLabelText('Мера в отношении автора'),
    'banPermanent',
  );
  await user.type(
    dialog().getByLabelText('Причина наказания для автора'),
    'Спам',
  );
  const confirm = dialog().getByRole('button', {
    name: 'Подтвердить оба действия',
  });
  await user.click(confirm);
  expect(send).not.toHaveBeenCalled();
  await user.click(dialog().getByRole('checkbox'));
  await user.type(
    dialog().getByLabelText('Ваш текущий пароль'),
    'test-password',
  );
  await user.click(confirm);
  await confirmAction(user);
  await waitFor(() =>
    expect(send).toHaveBeenCalledWith({
      action: 'resolve',
      note: 'Повторно',
      password: 'test-password',
      sanction: {
        action: 'ban',
        permanent: true,
        reason: 'Спам',
        authorId: 12,
        revision: 8,
        expectedRole: 'member',
      },
    }),
  );
  expect(
    await screen.findByText('Решение по жалобе сохранено'),
  ).toBeInTheDocument();
});
