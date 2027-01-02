import { chromium, expect } from '@playwright/test';
import { createHmac } from 'node:crypto';

// Invoked by TestAdminBrowser. Only the local, disposable Go fixture is valid.
const origin = 'http://localhost:18741';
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

async function emergencyRecovery() {
  const old = await visit(fixture.rescueCookie);
  const page = await visit();
  await page.goto('/auth/?mode=login');
  await button(page, 'Восстановить доступ по резервному коду').click();
  await button(page, /Потеряны все устройства/).click();
  const form = page.getByRole('form', {
    name: 'Восстановление с оператором dev',
  });
  await form.getByLabel('Имя или почта').fill(fixture.rescueLogin);
  await form.getByLabel('Текущий пароль').fill(fixture.rescuePassword);
  await form.getByLabel('Одноразовый код оператора').fill(fixture.rescueTicket);
  await button(form, 'Получить QR-код').click();
  await expect(
    form.getByAltText('QR-код для привязки приложения'),
  ).toBeVisible();
  expect((await old.request.get('/api/admin/operations')).status()).toBe(200);
  await form.getByText('Ввести ключ вручную').click();
  const key = await form.locator('code:visible').innerText();
  await form
    .getByLabel('Шесть цифр из нового приложения')
    .fill(authenticator(key.trim()));
  await button(form, 'Подтвердить код').click();
  const codes = page.getByRole('region', { name: 'Резервные коды' });
  await expect(codes.getByRole('listitem')).toHaveCount(10);
  expect((await old.request.get('/api/admin/operations')).status()).toBe(401);
  expect((await page.request.get('/api/admin/operations')).status()).toBe(401);
  await codes.getByLabel('Я сохранил коды').check();
  await button(codes, 'Готово').click();
  await expect(page.locator('#user-login-password')).toBeVisible();
  await page.context().close();
  await old.context().close();
  console.log(
    'Operator rescue verified before and after new TOTP, old session invalidated',
  );
}

async function passkeyLifecycle() {
  const page = await visit(fixture.keyCookie);
  const context = page.context();
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send(
    'WebAuthn.addVirtualAuthenticator',
    {
      options: {
        protocol: 'ctap2',
        transport: 'internal',
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    },
  );
  try {
    await page.goto('/profile/settings/');
    const keys = page.getByRole('region', { name: 'Ключи доступа' });
    await button(keys, 'Добавить ключ доступа').click();
    const form = keys.getByRole('form', { name: 'Управление ключом' });
    await form.getByLabel('Название ключа').fill('Локальный ключ');
    await form.getByLabel('Текущий пароль').fill(fixture.keyPassword);
    await form
      .getByLabel('Код приложения или резервный код')
      .fill(fixture.keyCodes[0]);
    const registered = page.waitForResponse(
      (r) => r.url() === origin + '/api/auth/security/keys/finish',
    );
    await button(form, 'Зарегистрировать ключ').click();
    expect((await registered).status()).toBe(204);
    await expect(button(keys, 'Отозвать ключ Локальный ключ')).toBeVisible();
    const original = (await context.cookies()).find(
      (c) => c.name === 'sid',
    )?.value;
    await button(keys, 'Проверить ключ Локальный ключ').click();
    await expect(keys.getByText(/Новый сеанс не создан/)).toBeVisible();
    expect(
      (await context.cookies()).find((c) => c.name === 'sid')?.value ===
        original,
    ).toBe(true);
    await context.clearCookies({ name: 'sid' });
    await page.goto('/auth/?mode=login&from=%2Fadmin');
    const signed = page.waitForResponse(
      (r) => r.url() === origin + '/api/auth/security/keys/login',
    );
    await button(page, 'Войти с ключом доступа').click();
    expect((await signed).status()).toBe(204);
    await expect(
      page.getByRole('navigation', { name: 'Управление форумом' }),
    ).toBeVisible();
    const navigation = page.getByRole('navigation', {
      name: 'Управление форумом',
    });
    await button(navigation, /^Пользователи/).click();
    await button(page, 'Открыть карточку @' + fixture.author).click();
    await button(
      page.getByRole('region', { name: 'Карточка пользователя' }),
      'Изменить роль',
    ).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('combobox').selectOption('member');
    await dialog
      .getByLabel('Причина решения')
      .fill('Одноразовое подтверждение ключом');
    await dialog.getByLabel('Ваш пароль').fill(fixture.keyPassword);
    await button(dialog, 'Изменить роль').click();
    const approval = page.getByRole('dialog', {
      name: 'Подтверждение важного действия',
    });
    await expect(approval.getByText(/Смена роли пользователя/)).toBeVisible();
    await button(approval, 'Пароль и код').click();
    await expect(
      approval.getByLabel('Код приложения или резервный код'),
    ).toBeVisible();
    await button(approval, 'Ключ доступа').click();
    await expect(
      approval.getByLabel('Код приложения или резервный код'),
    ).toHaveCount(0);
    const attested = page.waitForResponse((r) =>
      r.url().endsWith('/keys/authorize'),
    );
    const applied = page.waitForResponse(
      (r) => r.url().endsWith('/actions') && r.request().method() === 'POST',
    );
    await button(approval, 'Подтвердить ключом доступа').click();
    expect((await attested).status()).toBe(200);
    expect((await applied).status()).toBe(204);
    const status = await page.request.get('/api/auth/security');
    expect((await status.json()).confirmSeconds).toBe(0);
    console.log(
      'Passkey approved one role change without a general authorization window',
    );
    await page.goto('/profile/settings/');
    await expect(keys.getByText(/последнее использование/)).toBeVisible();
    await button(keys, 'Отозвать ключ Локальный ключ').click();
    await form.getByLabel('Текущий пароль').fill(fixture.keyPassword);
    await form
      .getByLabel('Код приложения или резервный код')
      .fill(fixture.keyCodes[1]);
    await button(form, 'Подтвердить отзыв').click();
    await expect(keys.getByText(/Ключ отозван/)).toBeVisible();
    await expect(button(keys, 'Отозвать ключ Локальный ключ')).toHaveCount(0);
    await context.clearCookies({ name: 'sid' });
    await page.goto('/auth/?mode=login&from=%2Fadmin');
    const denied = page.waitForResponse(
      (r) => r.url() === origin + '/api/auth/security/keys/login',
    );
    await button(page, 'Войти с ключом доступа').click();
    expect((await denied).status()).toBe(403);
    expect((await page.request.get('/api/admin/operations')).status()).toBe(
      401,
    );
    console.log(
      'Verified WebAuthn enrollment, passwordless login, revocation and rejected reuse',
    );
  } finally {
    await cdp.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId });
    await cdp.detach();
    await context.close();
  }
}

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
  await expect(center.getByText('Целостность журнала')).toBeVisible();
  await expect(center.getByText(/Расхождений в цепочке/)).toBeVisible();
  await center.getByLabel('Фильтр событий').selectOption('denied');
  await expect(center.getByText(/Отказ в доступе/).first()).toBeVisible();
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
  await button(center, /^Разобрать событие №/)
    .first()
    .click();
  await center
    .getByLabel('Комментарий к инциденту')
    .fill('Проверка назначения');
  await center.getByLabel('Ответственный').selectOption(fixture.login);
  await center.getByLabel('Уровень риска').selectOption('critical');
  await button(center, 'Создать инцидент').click();
  await expect(
    center.getByRole('region', { name: 'Хронология инцидента' }),
  ).toBeVisible();
  expect(
    await setup.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1,
    ),
  ).toBe(true);
  await center.getByLabel('Статус инцидента').selectOption('closed');
  await center
    .getByLabel('Комментарий к инциденту')
    .fill('Назначение проверено');
  await button(center, 'Сохранить решение').click();
  await expect(
    center.getByText('Назначение проверено', { exact: true }),
  ).toBeVisible();
  await button(center, 'К списку').click();
  await center.getByLabel('Фильтр по статусу').selectOption('closed');
  await expect(
    center.getByText('Критический риск', { exact: true }),
  ).toBeVisible();
  for (const [section, title] of [
    ['Сотрудники и 2FA', 'Защита сотрудников'],
    ['Сверка журнала', 'Независимая сверка'],
    ['Выкладки', 'Готовность к откату'],
  ]) {
    await button(center, section).click();
    await expect(center.getByRole('heading', { name: title })).toBeVisible();
    if (section === 'Сотрудники и 2FA') {
      const link = center.getByRole('link', { name: /Мои устройства/ });
      const [profile] = await Promise.all([
        setup.context().waitForEvent('page', { timeout: 10000 }),
        link.click({ modifiers: ['ControlOrMeta'] }),
      ]);
      await expect(profile).toHaveURL(/\/profile\/settings\/?#security$/);
      await expect(
        profile
          .locator('#security')
          .getByRole('heading', { name: 'Двухфакторная аутентификация' }),
      ).toBeVisible();
      await profile.close();
    }
    expect(
      await setup.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth + 1,
      ),
    ).toBe(true);
  }
  const download = setup.waitForEvent('download');
  await button(center, 'Скачать отчёт о готовности').click();
  expect((await download).suggestedFilename()).toMatch(
    /^dev-rollback-.*\.json$/,
  );
  console.log(
    'Mobile incident timeline, manual decisions, staff factors and review reports passed',
  );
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
  // A three-minute proof for a mute is insufficient for a role change.
  await button(page, 'К карточке участника').click();
  await button(card, 'Изменить роль').click();
  const change = page.getByRole('dialog');
  await change.getByRole('combobox').selectOption('moderator');
  await change
    .getByLabel('Причина решения')
    .fill('Проверка роли в тестовой базе');
  await change.getByLabel('Ваш пароль').fill(fixture.password);
  await button(change, 'Изменить роль').click();
  const proof = page.getByRole('dialog', {
    name: 'Подтверждение важного действия',
  });
  await expect(proof.getByText(/Смена роли пользователя/)).toBeVisible();
  await proof.getByLabel('Текущий пароль').fill(fixture.password);
  await proof.getByLabel('Код приложения или резервный код').fill(recovery[2]);
  const action = page.waitForResponse(
    (r) => r.url().endsWith('/actions') && r.request().method() === 'POST',
  );
  await button(proof, 'Подтвердить действие').click();
  expect((await action).status()).toBe(204);
  console.log('Single-operation role approval passed');
  await passkeyLifecycle();
  await emergencyRecovery();
  expect(errors).toEqual([]);
  expect([...external]).toEqual([]);
} finally {
  await browser.close();
}
