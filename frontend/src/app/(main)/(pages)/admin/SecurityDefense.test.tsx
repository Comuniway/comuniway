import { screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { expect, it } from 'vitest';

import { admin, mount, server } from './adminTestUtils';
import { rollbackReport } from './SecurityEvidence';

import type { AdminOperations } from '@/shared/api/generated';

const at = '2027-01-02T10:00:00Z';
const revision = 'a'.repeat(40);
const operations: AdminOperations = {
  at,
  dbLatencyMs: 1,
  environment: 'dev',
  revision,
  core: { expected: 20, applied: 20, dirty: false },
  admin: { expected: 25, applied: 25, dirty: false },
  historyAvailable: true,
  incidents: [],
  tables: [],
  releases: [
    {
      startedAt: at,
      revision: 'b'.repeat(40),
      core: 20,
      admin: 25,
      protection: 153,
    },
  ],
  backups: [],
  lastBackup: {
    startedAt: at,
    completedAt: at,
    state: 'complete',
    dbBytes: 20,
    mediaBytes: 0,
    files: 0,
    checkedAt: at,
    restored: true,
  },
};
const event = {
  id: 44,
  at,
  subject: 'TestMember',
  actor: '',
  kind: 'new_device',
  device: 'Устройство',
  network: '',
  operation: 'Login',
  level: 'warning',
  previous: '',
  following: '',
};
const integrity = {
  archived: 5,
  pending: 1,
  problems: 0,
  head: 'a'.repeat(64),
  checkedAt: at,
};
const report = {
  at,
  since: at,
  admins: 1,
  protectedAdmins: 1,
  protection: 153,
  integrity,
  total: 1,
  series: [{ at, success: 1, failures: 0, limited: 0 }],
  events: [event],
  alerts: [],
  staffChanges: [
    { ...event, subject: 'Helpdesk', kind: 'staff_factor_required' },
  ],
};

async function center() {
  server.use(http.get(admin + '/security', () => HttpResponse.json(report)));
  const user = mount();
  await user.click(await screen.findByRole('button', { name: 'Безопасность' }));
  await screen.findByText('Только наблюдение');
  return user;
}

it('требует версии защиты, чистую схему и проверенную копию даже при совпадающем коде', () => {
  expect(rollbackReport(operations, 153, revision).reviewPossible).toBe(true);
  for (const candidate of [
    { ...operations, lastBackup: undefined },
    { ...operations, historyAvailable: false },
    {
      ...operations,
      releases: operations.releases.map((r) => ({
        ...r,
        revision: '0'.repeat(40),
      })),
    },
    {
      ...operations,
      admin: { expected: 24, applied: 24, dirty: false },
      releases: operations.releases.map((r) => ({ ...r, admin: 24 })),
    },
    { ...operations, admin: { ...operations.admin, dirty: true } },
    {
      ...operations,
      releases: operations.releases.map((r) => ({ ...r, protection: 152 })),
    },
    {
      ...operations,
      releases: operations.releases.map((r) => ({ ...r, admin: 24 })),
    },
    {
      ...operations,
      releases: operations.releases.map((r) => ({ ...r, revision })),
    },
  ])
    expect(rollbackReport(candidate, 153, revision).reviewPossible).toBe(false);
  expect(rollbackReport(operations, undefined, revision).reviewPossible).toBe(
    false,
  );
  expect(rollbackReport(operations, 153, undefined).reviewPossible).toBe(false);
});

it('различает вывод приложения, сверку на VPS и последующее расхождение', async () => {
  let failed = false;
  server.use(
    http.get(admin + '/security/journal', () =>
      HttpResponse.json({
        total: failed ? 1 : 0,
        confirmed: 0,
        outstanding: 6,
        consistent: true,
        integrity,
        reviewRequired: failed,
        checks: failed
          ? [
              {
                id: 1,
                checkedAt: at,
                through: 5,
                after: 0,
                status: 'mismatch',
                repeats: 0,
                head: integrity.head,
              },
            ]
          : [],
      }),
    ),
  );
  const user = await center();
  await user.click(screen.getByRole('button', { name: 'Сверка журнала' }));
  expect(await screen.findByText(/ещё не подтвердил наличие/)).toBeVisible();
  expect(screen.getByText('6')).toBeVisible();
  failed = true;
  await user.click(screen.getByRole('button', { name: 'Обновить сверки' }));
  expect(await screen.findByText(/сверка выявила расхождение/)).toBeVisible();
});

it('не создаёт дело по сигналу автоматически и оставляет черновик при конфликте', async () => {
  const writes: unknown[] = [];
  server.use(
    http.get(admin + '/security/incidents', () =>
      HttpResponse.json({ total: 0, cases: [], owners: ['Responsible'] }),
    ),
    http.post(admin + '/security/incidents', async ({ request }) => {
      writes.push(await request.json());
      return HttpResponse.json(
        { message: 'admin_state_changed' },
        { status: 409 },
      );
    }),
  );
  const user = await center();
  await user.click(
    await screen.findByRole('button', { name: 'Разобрать событие №44' }),
  );
  const comment = await screen.findByLabelText('Комментарий к инциденту');
  await user.type(comment, 'Обращение');
  await user.selectOptions(screen.getByLabelText('Уровень риска'), 'critical');
  await user.selectOptions(
    screen.getByLabelText('Ответственный'),
    'Responsible',
  );
  expect(writes).toHaveLength(0);
  await user.click(screen.getByRole('button', { name: 'Создать инцидент' }));
  await waitFor(() =>
    expect(writes).toEqual([
      {
        id: 0,
        revision: 0,
        eventId: 44,
        state: 'new',
        severity: 'critical',
        note: 'Обращение',
        assignee: 'Responsible',
      },
    ]),
  );
  expect(await screen.findByText(/уже открыт инцидент/)).toBeVisible();
  expect(comment).toHaveValue('Обращение');
});

it('показывает сотрудника без 2FA и его назначение без редактирования защиты владельца', async () => {
  server.use(
    http.get(admin + '/staff', () =>
      HttpResponse.json({
        members: [
          {
            userId: 1,
            roleId: 2,
            name: 'Helpdesk',
            roleName: 'Поддержка',
            rank: 1,
            active: false,
            factorEnabled: false,
          },
          {
            userId: 2,
            roleId: 0,
            name: 'Owner',
            roleName: 'superAdmin',
            rank: 4,
            active: true,
            factorEnabled: true,
          },
        ],
        history: [],
        roles: [],
      }),
    ),
  );
  const user = await center();
  expect(await screen.findByText(/Изменение защиты сотрудника/)).toBeVisible();
  await user.click(
    screen.getByRole('button', { name: 'Посмотреть изменения' }),
  );
  expect(await screen.findByText('Требуется 2FA')).toBeVisible();
  await user.click(
    screen.getByRole('button', { name: /Без подтверждённой 2FA/ }),
  );
  expect(screen.queryByText('@Owner')).not.toBeInTheDocument();
  expect(screen.getByText('@Helpdesk', { exact: true })).toBeVisible();
  expect(screen.getByRole('link', { name: /Мои устройства/ })).toHaveAttribute(
    'href',
    expect.stringMatching(/^\/profile\/settings\/?#security$/),
  );
});
