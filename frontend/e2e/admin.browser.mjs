import { chromium, expect } from '@playwright/test';
import { createHmac } from 'node:crypto';

// Invoked by TestAdminBrowser. Only the local, disposable Go fixture is valid.
const origin = 'http://127.0.0.1:18741';
const fixture = JSON.parse(process.env.FORUM_TEST_FIXTURE);
delete process.env.FORUM_TEST_FIXTURE;
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const errors = [];
const external = new Set();

// Independent authenticator for keys issued to this loopback-only browser fixture.
function authenticator(key) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bits = Array.from(key, (c) =>
    alphabet.indexOf(c).toString(2).padStart(5, '0'),
  ).join('');
  const bytes = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const mac = createHmac('sha1', bytes).update(counter).digest();
  return String(
    (mac.readUInt32BE(mac[19] & 15) & 0x7fffffff) % 1000000,
  ).padStart(6, '0');
}

async function visit(session, simulateIdle = false) {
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
  if (simulateIdle) await page.clock.install();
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
const reply = async (page, action, explain = false, code) => {
  const dialog = page.getByRole('dialog');
  await dialog
    .getByLabel('Причина решения')
    .fill('Проверка тестовой публикации');
  if (explain)
    await dialog
      .getByLabel('Объяснение для автора')
      .fill('Дублирующий материал');
  await button(dialog, action).click();
  if (code) {
    const proof = page.getByRole('dialog', {
      name: 'Подтверждение важного действия',
    });
    await proof.getByLabel('Текущий пароль').fill(fixture.password);
    await proof.getByLabel('Код приложения или резервный код').fill(code);
    await button(proof, 'Подтвердить доступ').click();
  }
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
  await member.goto('/profile/settings/');
  await expect(member.getByText('Этот сеанс', { exact: true })).toBeVisible();
  await expect(
    member.getByText('Не подключена', { exact: true }),
  ).toBeVisible();

  await button(member, 'Подключить 2FA').click();
  await expect(button(member, 'Получить QR-код')).toBeVisible();
  await button(member, 'Отмена').click();
  await expect(button(member, 'Подключить 2FA')).toBeVisible();

  const setup = await visit(fixture.pending, true);
  await expect(
    setup.getByText('Подключить приложение', { exact: true }),
  ).toBeVisible();
  expect(
    (await setup.request.get('/api/admin/security?period=today')).status(),
  ).toBe(403);
  await setup.getByLabel('Текущий пароль').fill(fixture.password);
  await button(setup, 'Получить QR-код').click();
  await expect(
    setup.getByAltText('QR-код для привязки приложения'),
  ).toBeVisible();
  await setup.getByText('Ввести ключ вручную').click();
  const key = await setup.locator('code:visible').innerText();
  await setup
    .getByLabel('Шесть цифр из нового приложения')
    .fill(authenticator(key.trim()));
  await button(setup, 'Подтвердить код').click();
  const backup = setup.getByRole('region', { name: 'Резервные коды' });
  await expect(backup).toBeVisible();
  const recovery = await backup.getByRole('listitem').allTextContents();
  expect(new Set(recovery).size).toBe(10);
  await expect(button(backup, 'Готово')).toBeDisabled();
  await backup.getByLabel('Я сохранил коды').check();
  await button(backup, 'Готово').click();
  const nav = setup.getByRole('navigation', { name: 'Управление форумом' });
  await button(nav, 'Безопасность').click();
  const center = setup.getByRole('region', { name: 'Центр безопасности' });
  await expect(
    center.getByRole('figure', { name: 'Динамика · Успешные входы' }),
  ).toBeVisible();
  await button(center, /Ошибки входа и проверки/).click();
  await expect(
    center.getByRole('figure', { name: /Динамика · Ошибки/ }),
  ).toBeVisible();
  await center.getByLabel('Фильтр событий').selectOption('permissions');
  await expect(
    center.getByText(/Изменения прав · вне панели/).first(),
  ).toBeVisible();
  await setup.setViewportSize({ width: 390, height: 844 });
  await expect(center).toBeVisible();
  expect(
    await setup.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1,
    ),
  ).toBe(true);
  await setup.clock.fastForward(16 * 60 * 1000);
  await expect(setup.getByText(/Время доступа к панели истекло/)).toBeVisible();
  await expect(center).toBeHidden();
  await setup.context().close();
  console.log(
    'Optional member protection, required enrollment and security center passed',
  );

  const page = await visit();
  await page.goto('/auth/?mode=login&from=%2Fadmin');
  await page.locator('input[autocomplete="username"]').fill(fixture.login);
  await page
    .locator('input[autocomplete="current-password"]')
    .fill(fixture.password);
  await page
    .locator('form:has(#user-login-password) button[type=submit]')
    .click();
  await page.locator('input[autocomplete="one-time-code"]').fill(recovery[0]);
  const loggedIn = page.waitForResponse(
    (r) => r.url() === origin + '/api/auth/login' && r.status() === 200,
  );
  await page
    .locator('form:has(#user-login-password) button[type=submit]')
    .click();
  await loggedIn;
  await page.waitForURL((url) => !url.pathname.startsWith('/auth'));
  if (!page.url().startsWith(origin + '/admin')) await page.goto('/admin/');
  console.log('Password and one-time recovery login passed');
  const navigation = page.getByRole('navigation', {
    name: 'Управление форумом',
  });
  await expect(navigation).toBeVisible();
  const notice = page.getByRole('complementary', {
    name: 'События безопасности',
  });
  await expect(notice.getByText('Вход с нового устройства')).toBeVisible();
  await button(notice, /Прочитано|Отметить все прочитанными/).click();
  await expect(notice).toBeHidden();
  console.log('Roles, idle lock and new device notice passed');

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
  await reply(page, 'Назначить мут', false, recovery[1]);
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
