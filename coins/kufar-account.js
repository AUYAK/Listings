// Аккаунт Kufar для выставления монет из «Моих монет» (coins/sell-kufar.js): сессия (cookies) в KUFAR_SESSION_FILE
// (./kufar-session.json). Вход — node kufar-login.js: окно браузера, пользователь входит сам, сохраняются только
// cookies kufar.by; пароль нигде не хранится. Сессия протухла — бот напишет, повторить вход.
// Признак входа — cookie с токеном (k_jwt и т. п.) на kufar.by.

const fs = require('fs');
const path = require('path');

const SESSION_FILE = process.env.KUFAR_SESSION_FILE || path.join(__dirname, '..', 'kufar-session.json');
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';
const HOME = 'https://www.kufar.by/';
const RELOGIN_HINT = 'сессия Kufar не активна — выполните на сервере: node kufar-login.js';

const hasSession = () => fs.existsSync(SESSION_FILE);
const tokenCookie = (cookies) => (cookies || []).find((c) => /kufar\.by$/.test(c.domain) && /jwt|token|auth/i.test(c.name) && c.value && c.value.length > 20);

function onlyKufar(state) {
  return {
    cookies: (state.cookies || []).filter((c) => /(^|\.)kufar\.by$/.test(c.domain)),
    origins: (state.origins || []).filter((o) => /kufar\.by/.test(o.origin)),
  };
}

async function saveSession(context) {
  const state = onlyKufar(await context.storageState());
  if (!tokenCookie(state.cookies)) throw new Error('токена Kufar в cookies нет — вход не выполнен?');
  fs.writeFileSync(SESSION_FILE, JSON.stringify(state, null, 2));
  return state.cookies.length;
}

// Отдельный контекст браузера с сессией Kufar (сканирование и ay.by — в своих контекстах)
async function newContext(browser) {
  if (!hasSession()) throw new Error(RELOGIN_HINT);
  const context = await browser.newContext({ userAgent: USER_AGENT, locale: 'ru-BY', storageState: SESSION_FILE, viewport: { width: 1280, height: 1000 } });
  const state = await context.storageState();
  if (!tokenCookie(state.cookies)) { await context.close(); throw new Error(RELOGIN_HINT); }
  return context;
}

module.exports = { SESSION_FILE, USER_AGENT, HOME, RELOGIN_HINT, hasSession, tokenCookie, onlyKufar, saveSession, newContext };
