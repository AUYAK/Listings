// Вход в Kufar для выставления монет («Мои монеты», coins/sell-kufar.js). Открывает окно браузера на kufar.by —
// войдите в свой аккаунт (телефон / почта); как только появится токен входа, cookies kufar.by сохранятся
// в KUFAR_SESSION_FILE (./kufar-session.json). Пароль нигде не хранится. Нужен рабочий стол (RDP на сервере).
//   node kufar-login.js --cdp 9223 — вход в обычном Chrome/Edge (капча Kufar не пускает браузер под управлением
//       Playwright). Скрипт сам запускает браузер с отладочным портом и отдельным профилем (KUFAR_BROWSER — путь к
//       chrome.exe / msedge.exe, иначе ищется сам), вы входите, скрипт забирает cookies. Окно потом можно закрыть.
//   node kufar-login.js            — окно браузера Playwright (если капчи нет), ждать вход до KUFAR_LOGIN_WAIT_MIN (10) минут
//   node kufar-login.js --check    — есть ли сохранённая сессия с токеном
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const acc = require('./coins/kufar-account');

const WAIT_MIN = parseInt(process.env.KUFAR_LOGIN_WAIT_MIN || '10', 10);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

// Обычный Chrome / Edge с отладочным портом и своим профилем (не трогает ваш основной браузер)
function findBrowser() {
  const env = process.env.KUFAR_BROWSER;
  const pf = [process.env['ProgramFiles'], process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA].filter(Boolean);
  const candidates = [env, ...pf.map((d) => path.join(d, 'Google', 'Chrome', 'Application', 'chrome.exe')), ...pf.map((d) => path.join(d, 'Microsoft', 'Edge', 'Application', 'msedge.exe'))];
  return candidates.find((p) => p && fs.existsSync(p)) || null;
}

async function viaCdp(port) {
  let browser = null;
  try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 3000 }); } catch { /* запустим сами */ }
  if (!browser) {
    const exe = findBrowser();
    if (!exe) throw new Error('не нашёл chrome.exe / msedge.exe — укажите путь в KUFAR_BROWSER');
    const profile = path.join(require('os').homedir(), 'kufar-profile');
    require('child_process').spawn(exe, [`--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', acc.HOME], { detached: true, stdio: 'ignore' }).unref();
    console.log(`запустил ${path.basename(exe)} (профиль ${profile})`);
    for (let i = 0; i < 30 && !browser; i++) {
      await pause(1000);
      try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 3000 }); } catch { /* ещё стартует */ }
    }
    if (!browser) throw new Error(`браузер не открыл порт ${port}`);
  }
  const context = browser.contexts()[0];
  if (!context) throw new Error('в браузере нет окон');
  console.log(`Войдите в Kufar в открывшемся окне (жду до ${WAIT_MIN} мин). Окно не закрывайте, пока не появится «сессия сохранена».`);
  const deadline = Date.now() + WAIT_MIN * 60000;
  try {
    while (Date.now() < deadline) {
      const state = await context.storageState().catch(() => null);
      if (!state) throw new Error('окно браузера закрыто до входа');
      if (acc.tokenCookie(state.cookies)) {
        await pause(3000);
        const n = await acc.saveSession(context);
        console.log(`сессия сохранена: ${path.resolve(acc.SESSION_FILE)} (${n} cookies). Окно браузера можно закрыть.`);
        return;
      }
      await pause(2000);
    }
    console.error('вход не замечен, файл сессии не изменён');
    process.exitCode = 1;
  } finally {
    await browser.close().catch(() => {}); // отключаемся; окно остаётся
  }
}

(async () => {
  if (process.argv.includes('--check')) {
    if (!acc.hasSession()) { console.error(`файла сессии нет: ${acc.SESSION_FILE}`); process.exit(1); }
    const state = JSON.parse(fs.readFileSync(acc.SESSION_FILE, 'utf8'));
    const t = acc.tokenCookie(state.cookies);
    const left = t && t.expires > 0 ? Math.round((t.expires * 1000 - Date.now()) / 86400e3) : null;
    console.log(t ? `сессия Kufar есть ✅ (cookie ${t.name}${left != null ? `, истекает через ${left} дн.` : ''})` : 'в файле сессии нет токена ❌ — войдите заново');
    if (!t) process.exitCode = 1;
    return;
  }
  const cdpAt = process.argv.indexOf('--cdp');
  if (cdpAt > 0) { await viaCdp(parseInt(process.argv[cdpAt + 1] || '9223', 10)); return; }
  const browser = await chromium.launch({ headless: false, args: ['--window-size=1200,950'] });
  const context = await browser.newContext({ userAgent: acc.USER_AGENT, locale: 'ru-BY', viewport: null, storageState: acc.hasSession() ? acc.SESSION_FILE : undefined });
  try {
    const page = await context.newPage();
    await page.goto(acc.HOME, { waitUntil: 'domcontentloaded' });
    console.log(`Войдите в Kufar в окне браузера: «Войти» в правом верхнем углу (жду до ${WAIT_MIN} мин). Окно не закрывайте, пока не появится «сессия сохранена».`);
    const deadline = Date.now() + WAIT_MIN * 60000;
    while (Date.now() < deadline) {
      const state = await context.storageState().catch(() => null);
      if (!state) throw new Error('окно браузера закрыто до входа');
      if (acc.tokenCookie(state.cookies)) {
        await pause(3000); // дать сайту дописать cookies
        const n = await acc.saveSession(context);
        console.log(`сессия сохранена: ${path.resolve(acc.SESSION_FILE)} (${n} cookies)`);
        return;
      }
      await pause(2000);
    }
    console.error('вход не замечен, файл сессии не изменён');
    process.exitCode = 1;
  } finally {
    await browser.close().catch(() => {});
  }
})().catch((err) => { console.error(`ошибка: ${err.message}`); process.exit(1); });
