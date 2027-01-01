import { chromium, expect } from '@playwright/test';

// Invoked by TestAdminBrowser. Only the local, disposable Go fixture is valid.
const origin = 'http://127.0.0.1:18741';
const fixture = JSON.parse(process.env.FORUM_TEST_FIXTURE);
delete process.env.FORUM_TEST_FIXTURE;
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const errors = [];
const external = new Set();

async function visit(session) {
  const context = await browser.newContext({
    baseURL: origin,
    viewport: { width: 1600, height: 1000 },
    serviceWorkers: 'block',
  });
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin === origin) return route.continue();
    if (url.pathname.startsWith('/api/')) external.add(url.origin);
    return route.abort();
  });
  if (session)
    await context.addCookies([
      {
        name: 'sid',
        value: session,
        url: origin + '/',
        httpOnly: true,
        sameSite: 'Lax',
      },
    ]);
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('response', (response) => {
    const url = new URL(response.url());
    if (url.origin === origin && response.status() >= 500)
      errors.push(url.pathname + ' HTTP ' + response.status());
  });
  await page.goto('/admin/');
  return page;
}

const button = (page, name) =>
  page.getByRole('button', { name, exact: typeof name === 'string' });
const reply = async (page, action, explain = false) => {
  const dialog = page.getByRole('dialog');
  await dialog
    .getByLabel('Причина решения')
    .fill('Проверка тестовой публикации');
  if (explain)
    await dialog
      .getByLabel('Объяснение для автора')
      .fill('Дублирующий материал');
  await button(dialog, action).click();
  await expect(dialog).toHaveCount(0);
};

try {
  const guest = await visit();
  await expect(
    guest.getByRole('heading', { name: 'Войдите в аккаунт' }),
  ).toBeVisible();
  expect((await guest.request.get('/api/admin/operations')).status()).toBe(401);
  await guest.context().close();
  const member = await visit(fixture.member);
  await expect(
    member.getByRole('heading', { name: 'Доступ ограничен' }),
  ).toBeVisible();
  expect((await member.request.get('/api/admin/operations')).status()).toBe(
    403,
  );
  const page = await visit(fixture.admin);
  const navigation = page.getByRole('navigation', {
    name: 'Управление форумом',
  });
  await expect(navigation).toBeVisible();
  console.log('Roles and guest access passed');

  await button(page, /Перейти к статистике/).click();
  await button(page, 'Сервер').click();
  const panel = page.getByRole('region', { name: 'Диагностика' });
  await expect(panel.getByText('Доступен', { exact: true })).toHaveCount(2);
  await button(panel, 'Версии и откат').click();
  await expect(panel.getByText('Схема админки', { exact: true })).toBeVisible();
  await button(panel, 'Резервные копии').click();
  await expect(panel.getByText('Последняя успешная копия')).toBeVisible();
  await button(panel, 'Рост таблиц').click();
  await expect(panel.getByText('Ожидаем первый суточный замер.')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(panel).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1,
    ),
  ).toBe(true);
  await page.setViewportSize({ width: 1600, height: 1000 });
  console.log('Operations and narrow viewport passed');

  await button(navigation, /^Жалобы/).click();
  await expect(page.getByText('Повторяющаяся публикация')).toBeVisible();
  await button(page, 'Скрыть пост').click();
  await reply(page, 'Скрыть пост', true);
  const post = '/api/posts/' + fixture.post;
  expect((await member.request.get(post)).status()).toBe(404);
  await button(navigation, 'Система').click();
  await button(navigation, /^Скрытые/).click();
  await button(page, 'Восстановить пост').click();
  await reply(page, 'Восстановить пост');
  expect((await member.request.get(post)).status()).toBe(200);
  console.log('Report, visibility and restoration passed');
  await button(navigation, /^Автомодерация/).click();
  await expect(
    page.getByText('Только наблюдение', { exact: true }).first(),
  ).toBeVisible();

  await button(navigation, /^Пользователи/).click();
  await button(page, 'Открыть карточку @' + fixture.author).click();
  const card = page.getByRole('region', { name: 'Карточка пользователя' });
  await button(card, 'Принять меры').click();
  await button(page, 'Назначить мут').click();
  await reply(page, 'Назначить мут');
  await expect(
    page.getByText('Публикации ограничены', { exact: true }),
  ).toBeVisible();
  const comment = () =>
    member.request.post(post + '/comments', {
      data: { contentMd: 'Проверка доступа' },
    });
  expect((await comment()).status()).toBe(403);
  await button(page, 'К карточке участника').click();
  await button(card, 'Проверить меру').click();
  await button(page, 'Снять мут').click();
  await reply(page, 'Снять мут');
  await expect(
    page.getByText('Мут снят', { exact: true }).first(),
  ).toBeVisible();
  expect((await comment()).status()).toBe(201);
  console.log('Reversible moderation and restored posting passed');
  expect(errors).toEqual([]);
  expect([...external]).toEqual([]);
} finally {
  await browser.close();
}
