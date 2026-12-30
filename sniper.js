// Снайп-ставки ay.by (pm2: coins-sniper). Заявки создаёт poll.js по ответу на карточку лота числом
// (listings.coin_bids). Этот процесс раз в POLL_MS берёт заявки, торги по которым заканчиваются в ближайшие
// LEAD_MIN минут, открывает лот под аккаунтом AYBY_LOGIN, ждёт по таймеру лота и за SNIPE_SECONDS до конца
// ставит максимум. После окончания читает итог и отчитывается в Telegram.
// Запуск: node sniper.js. Нужна миграция 014 и сессия ay.by (node ayby-login.js), желательно AYBY_NICK в .env.
require('dotenv').config();
const { chromium } = require('playwright');
const cstore = require('./coins/store');
const favorites = require('./coins/favorites');
const bid = require('./coins/bid');
const stock = require('./coins/stock');
const sellAyby = require('./coins/sell-ayby');
const sellKufar = require('./coins/sell-kufar');
const kufarAccount = require('./coins/kufar-account');
const tg = require('./telegram');
const os = require('os');
const path = require('path');
const fs = require('fs');

const POLL_MS = parseInt(process.env.SNIPE_POLL_MS || '15000', 10);
const LEAD_MIN = parseInt(process.env.SNIPE_LEAD_MIN || '6', 10);      // за сколько минут брать заявку в работу
const SNIPE = bid.SNIPE_SECONDS;                                        // за сколько секунд до конца подтверждать ставку
const PREP = SNIPE + 25;                                                // за сколько секунд открыть подтверждение
const NICK = (process.env.AYBY_NICK || favorites.savedNick() || '').trim(); // из .env или из файла сессии (ayby-login.js)
const ts = () => new Date().toLocaleString('ru-BY');
const log = (msg) => console.log(`[${ts()}] [Sniper] ${msg}`);

let browser = null;
const inflight = new Map(); // listing_id → promise

async function getBrowser() {
  if (!browser) {
    browser = await chromium.launch({ headless: true });
    await favorites.open(browser);
  }
  return browser;
}

async function releaseBrowser() {
  if (inflight.size || !browser) return;
  await favorites.close();
  await browser.close().catch(() => {});
  browser = null;
}

// Сообщение в Telegram: три попытки, ошибка не бросается. Иначе сбой связи с Telegram ломал заявку: 24.11 ставка
// на ay.by 5042044570 была перебита, бот не смог об этом написать («fetch failed»), ошибка ушла в общий catch,
// и причина «перебита» затёрлась сетевой ошибкой
async function say(chatId, text) {
  if (!tg.isConfigured()) return;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try { await tg.telegramRequest('sendMessage', { chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true }); return; }
    catch (err) {
      if (attempt === 3) { log(`Telegram: сообщение не ушло (${err.message}): ${text.replace(/<[^>]+>/g, '').slice(0, 120)}`); return; }
      await bid.pause(attempt * 3000);
    }
  }
}

// Открыть лот с повторами при сетевой ошибке (обрыв, таймаут, проверка на бота), пока есть время: не позже until
// (ms epoch). Одна неудачная загрузка страницы за 6 минут до конца не должна снимать заявку
async function openLotRetry(page, row, until = Infinity) {
  for (let attempt = 1; ; attempt++) {
    try { return await bid.openLot(page, row.url); }
    catch (err) {
      if (attempt >= 3 || Date.now() + 5000 > until) throw err;
      log(`[${row.external_id}] лот не открылся (${err.message.split(/\n/)[0].slice(0, 100)}) — попытка ${attempt + 1}`);
      await bid.pause(3000);
    }
  }
}

const lotLink = (row) => `<a href="${row.url}">${row.title || row.external_id}</a>`;

// ждать до момента at (ms epoch), просыпаясь не реже чем раз в step мс
async function sleepUntil(at, step = 1000) {
  while (Date.now() < at) await bid.pause(Math.min(step, Math.max(0, at - Date.now())));
}

// Итог торгов после окончания: страница может отдавать 404 первые минуты — несколько попыток
async function readOutcome(page, row) {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const st = await bid.openLot(page, row.url);
      if (st.hasLot && st.ended) return st;
    } catch (err) {
      log(`[${row.external_id}] итог: ${err.message}`);
    }
    await bid.pause(30000);
  }
  return null;
}

// Аукцион с «купить сейчас» закончился раньше срока, а «Лот продан» на странице нет (покупателя ay.by посторонним
// не показывает) — выкуплен по блиц-цене. 11.12.2026 пять 20 долларов Калгари выкуплены по 200 в 11:25 при конце
// в 17:00, а бот писал «торги закончились без продажи»
const boughtOutEarly = (row, st) => !st.soldText && !st.reserveNotMet && !st.unsoldText
  && (row.outcome === 'sold' || (row.ends_at && Date.now() < new Date(row.ends_at).getTime() - 60000));

async function report(row, st) {
  let text;
  let status = 'lost';
  let note = null;
  if (!st) {
    text = `🏁 ${lotLink(row)}: торги закончились, итог прочитать не удалось (страница недоступна). Проверьте «Мои аукционы» на ay.by.`;
  } else if (st.soldText) {
    const mine = NICK && st.winner && st.winner.toLowerCase() === NICK.toLowerCase();
    if (mine) status = 'won';
    text = `🏁 ${lotLink(row)}: продан за <b>${bid.fmt(st.price)}</b>, победитель ${st.winner || '?'}${mine ? ' — <b>это вы</b> ✅' : NICK ? ' — не вы ❌' : ' (укажите AYBY_NICK в .env, чтобы бот узнавал вас)'}`;
    // выигранная монета — сразу в «Мои монеты» (без миграции 019 — молча, /mine подтянет потом)
    if (mine && await stock.addFromLot(row.listing_id, row.chat_id, st.price, 'ayby').catch(() => null)) text += '\n🗃 Добавлена в «Мои монеты» — выставить на продажу: /mine';
  } else if (boughtOutEarly(row, st)) {
    note = 'выкуплен по цене «купить сейчас» до конца торгов';
    text = `🏁 ${lotLink(row)}: лот ${note}, ставка не понадобилась`;
  } else {
    text = `🏁 ${lotLink(row)}: торги закончились без продажи${st.reserveNotMet ? ' (минимальная цена продавца не пройдена)' : ''}`;
  }
  await cstore.updateBid(row.listing_id, { status, note: st ? (st.soldText || st.unsoldText || note || 'итог без продажи') : 'итог не прочитан', reportedAt: new Date() });
  await say(row.chat_id, text);
  log(`[${row.external_id}] ${status}: ${text.replace(/<[^>]+>/g, '')}`);
}

async function fail(row, note) {
  await cstore.updateBid(row.listing_id, { status: 'failed', note });
  await say(row.chat_id, `❌ ${lotLink(row)}: ставка не поставлена — ${note}`);
  log(`[${row.external_id}] failed: ${note}`);
}

async function snipe(row) {
  const max = Number(row.max_byn);
  // сама ставка — максимум с некруглым довеском (bid.oddAmount): 85 → 86,07; обходит равные и «круглые + 1» ставки
  const amount = bid.oddAmount(max);
  const amountNote = amount !== max ? ` (ваш максимум ${bid.fmt(max)} + довесок)` : '';
  log(`[${row.external_id}] в работе: максимум ${bid.fmt(max)}, конец ${row.ends_at ? new Date(row.ends_at).toLocaleString('ru-BY') : '?'}`);
  await cstore.updateBid(row.listing_id, { status: 'running' });
  let page;
  try {
    await getBrowser();
    page = await favorites.newPage();
    let st = await openLotRetry(page, row, row.ends_at ? new Date(row.ends_at).getTime() - SNIPE * 1000 : Infinity);
    if (!st.hasLot) throw new Error(`страница лота недоступна (HTTP ${st.httpStatus})`);
    if (st.ended) { await report(row, st); return; }
    if (st.minBid != null && st.minBid > amount) { await fail(row, `минимальная ставка уже ${bid.fmt(st.minBid)}, ваш максимум ${bid.fmt(max)}`); return; }
    let deadline = st.readAt + st.remaining * 1000;
    await cstore.touchEndsAt(row.listing_id, new Date(deadline), st.price, st.bids).catch(() => {});
    log(`[${row.external_id}] до конца ${st.remaining} с, цена ${bid.fmt(st.price)}, мин. ставка ${st.minBid != null ? bid.fmt(st.minBid) : '?'}`);

    // ждём момента подготовки, обновляя страницу не реже раза в 2 минуты (точный таймер, свежая цена)
    while (deadline - Date.now() > PREP * 1000) {
      await sleepUntil(Math.min(deadline - PREP * 1000, Date.now() + 120000));
      if (deadline - Date.now() > PREP * 1000 + 5000) {
        st = await openLotRetry(page, row, deadline - PREP * 1000);
        if (st.ended) { await report(row, st); return; }
        deadline = st.readAt + st.remaining * 1000;
      }
    }
    st = await openLotRetry(page, row, deadline - SNIPE * 1000 - 3000);
    if (st.ended) { await report(row, st); return; }
    deadline = st.readAt + st.remaining * 1000;
    if (st.minBid != null && st.minBid > amount) { await fail(row, `минимальная ставка уже ${bid.fmt(st.minBid)}, ваш максимум ${bid.fmt(max)}`); return; }
    if (!st.hasBidButton) { await fail(row, 'на странице нет кнопки «Сделать ставку»'); return; }
    // наши ставки в истории торгов до снайпа: после него их должно стать больше (null — история не прочиталась)
    const mineBefore = NICK ? await bid.bidHistory(page, row.url).then((h) => bid.countMine(h, NICK)).catch(() => null) : null;

    // Ошибка до подтверждения (не появилось окно «Да, сделать ставку», не нашлась кнопка или поле) — ставка не ушла:
    // перечитать лот и попробовать ещё раз, если до конца есть время. После нажатия «Да» не повторяем.
    let r;
    for (let attempt = 1; ; attempt++) {
      try {
        r = await bid.placeBid(page, amount, { beforeConfirm: () => sleepUntil(deadline - SNIPE * 1000, 200) });
        break;
      } catch (err) {
        const beforeConfirm = /не появилось подтверждение|не найден/.test(err.message);
        if (!beforeConfirm || attempt >= 3 || deadline - Date.now() < 15000) throw err;
        log(`[${row.external_id}] попытка ${attempt}: ${err.message} — перечитываю лот и пробую ещё раз`);
        st = await openLotRetry(page, row, deadline - SNIPE * 1000);
        if (st.ended) { await report(row, st); return; }
        deadline = st.readAt + st.remaining * 1000;
        if (st.minBid != null && st.minBid > amount) { await fail(row, `минимальная ставка уже ${bid.fmt(st.minBid)}, ваш максимум ${bid.fmt(max)}`); return; }
      }
    }
    const left = Math.round((deadline - r.clickedAt.getTime()) / 1000);
    await favorites.saveSession();
    if (!r.ok) {
      // текст на странице мог сбить проверку — перечитать лот: если ставка наша, всё в порядке
      const again = await bid.openLot(page, row.url).catch(() => null);
      if (again && again.yours) r.state = again;
      else {
        const why = `${r.state.errorText || 'перенаправило на вход'} (за ${left} с до конца)`;
        await cstore.updateBid(row.listing_id, { status: 'failed', note: why });
        await say(row.chat_id, `⚠️ ${lotLink(row)}: ставку не удалось подтвердить — ${why}. Итог торгов пришлю после окончания.`);
        log(`[${row.external_id}] unconfirmed: ${why}`);
        await sleepUntil(deadline + 20000, 5000);
        await report(row, await readOutcome(page, row));
        return;
      }
    }
    // Принята ли ставка — по истории торгов: страница после «Да» ошибки не показала, а ставки в истории нет
    // (5042110965, 02.12.2026: «✅ поставлена», в истории только чужие). История иногда обновляется не сразу — второй раз через 3 с
    let mineAfter = null;
    for (let i = 0; mineBefore != null && i < 2; i++) {
      if (i) await bid.pause(3000);
      mineAfter = await bid.bidHistory(page, row.url).then((h) => bid.countMine(h, NICK)).catch(() => null);
      if (mineAfter == null || mineAfter > mineBefore) break;
    }
    if (mineBefore != null && mineAfter != null && mineAfter <= mineBefore) {
      const why = `в истории торгов её нет, клик «Да» за ${left} с до конца по нашим часам, цена на странице ${bid.fmt(r.state.price)}`;
      await cstore.updateBid(row.listing_id, { status: 'failed', note: `ставка не принята: ${why}` });
      await say(row.chat_id, `⚠️ ${lotLink(row)}: ставка ${bid.fmt(amount)} не принята площадкой (${why}). Итог торгов пришлю после окончания.`);
      log(`[${row.external_id}] not in history: ${why}`);
      await sleepUntil(deadline + 20000, 5000);
      await report(row, await readOutcome(page, row));
      return;
    }
    const checked = mineAfter != null && mineBefore != null ? ', есть в истории торгов' : '';
    const note = `ставка ${bid.fmt(amount)} за ${left} с до конца; цена после ставки ${bid.fmt(r.state.price)}${r.state.yours ? ', лидируем' : ''}${checked}`;
    await cstore.updateBid(row.listing_id, { status: 'placed', note, placedPrice: r.state.price, placedAt: r.clickedAt });
    await say(row.chat_id, `✅ ${lotLink(row)}: ставка до <b>${bid.fmt(amount)}</b>${amountNote} поставлена за ${left} с до конца${checked ? ' и есть в истории торгов' : ''}. Цена сейчас ${bid.fmt(r.state.price)}${r.state.yours ? ', вы лидируете' : ''}.`);
    log(`[${row.external_id}] placed: ${note}`);

    await sleepUntil(deadline + 20000, 5000);
    await report(row, await readOutcome(page, row));
  } catch (err) {
    await fail(row, err.message);
  } finally {
    if (page) await page.close().catch(() => {});
  }
}

// «Мои монеты»: объявления в очереди (кнопка «Выставить» в боте) — по одному, под тем же аккаунтом ay.by.
// Скриншоты формы и результата — в SELL_SHOTS (разбор, если ay.by не принял форму).
const SELL_SHOTS = process.env.COINS_SELL_SHOTS || path.join(os.tmpdir(), 'coins-sell-shots');
// площадка → { открыть страницу под её аккаунтом, выставить }. Kufar — отдельный контекст с kufar-session.json
const SELLERS = {
  ayby: {
    open: async () => ({ page: await favorites.newPage(), done: () => favorites.saveSession() }),
    post: (page, s) => sellAyby.post(page, s, { shotDir: SELL_SHOTS }),
    reprice: (page, s) => sellAyby.reprice(page, s, { shotDir: SELL_SHOTS }),
    close: (page, s) => sellAyby.close(page, s, { shotDir: SELL_SHOTS }),
  },
  kufar: {
    open: async () => { const ctx = await kufarAccount.newContext(browser); return { page: await ctx.newPage(), done: () => kufarAccount.saveSession(ctx).catch(() => {}), close: () => ctx.close() }; },
    post: (page, s) => sellKufar.post(page, s, { shotDir: SELL_SHOTS }),
    reprice: (page, s) => sellKufar.reprice(page, s, { shotDir: SELL_SHOTS }),
    close: (page, s) => sellKufar.close(page, s, { shotDir: SELL_SHOTS }),
  },
};
const ACTIONS = {
  post: { method: 'post', busy: 'posting', what: 'выставить', report: stock.reportPosted },
  reprice: { method: 'reprice', busy: 'repricing', what: 'новая цена', report: stock.reportRepriced },
  close: { method: 'close', busy: 'closing', what: 'снять', report: stock.reportClosed },
};
let selling = false;
let stockWarned = false;
async function sellTick() {
  if (selling) return;
  for (const platform of Object.keys(SELLERS)) {
    let s;
    try { s = await stock.nextQueued(platform); } catch (err) {
      if (!stockWarned) { stockWarned = true; log(`«Мои монеты»: ${err.message} (применить migrations/019_coin_stock.sql)`); }
      return;
    }
    if (!s) continue;
    selling = true;
    const key = `sell-${platform}-${s.id}`;
    // queued — выставить; reprice — поменять цену; close — снять (монета продана в другом месте)
    const act = { queued: ACTIONS.post, reprice: ACTIONS.reprice, close: ACTIONS.close }[s[`${platform}_state`]];
    const job = (async () => {
      await stock.update(s.id, { [`${platform}_state`]: act.busy });
      log(`[Продажа] ${platform}: «${s.title}» — ${act.what} (${s[`${platform}_price`]})`);
      let opened;
      try {
        fs.mkdirSync(SELL_SHOTS, { recursive: true });
        await getBrowser();
        opened = await SELLERS[platform].open();
        const r = await SELLERS[platform][act.method](opened.page, s);
        await opened.done();
        await act.report(say, s, platform, r);
        log(`[Продажа] ${platform}: «${s.title}» — ${act.what}: готово ${r.url || r.note || ''}`);
      } catch (err) {
        await act.report(say, s, platform, { ok: false, note: err.message });
        log(`[Продажа] ${platform}: «${s.title}» — ${act.what}: ошибка ${err.message.split('\n')[0]}`);
      } finally {
        if (opened) { await opened.page.close().catch(() => {}); if (opened.close) await opened.close().catch(() => {}); }
      }
    })().finally(async () => { selling = false; inflight.delete(key); await releaseBrowser(); });
    inflight.set(key, job);
    return; // одна публикация за раз
  }
}

async function tick() {
  let rows;
  try { rows = await cstore.bidsDue(LEAD_MIN); } catch (err) { log(`db: ${err.message}`); return; }
  for (const row of rows) {
    if (inflight.has(row.listing_id)) continue;
    const p = snipe(row).catch((err) => log(`[${row.external_id}] ${err.message}`)).finally(async () => { inflight.delete(row.listing_id); await releaseBrowser(); });
    inflight.set(row.listing_id, p);
  }
  await sellTick().catch((err) => log(`[Продажа] ${err.message}`));
}

async function main() {
  if (!favorites.enabled()) { console.error('нет сессии ay.by: выполните node ayby-login.js (или задайте AYBY_LOGIN / AYBY_PASSWORD в .env)'); process.exit(1); }
  log(`started: ставка за ${SNIPE} с до конца, заявки берутся за ${LEAD_MIN} мин, опрос каждые ${POLL_MS / 1000} с${NICK ? `, ник ${NICK}` : ', AYBY_NICK не задан'}`);
  await stock.requeueInterrupted().catch(() => {});
  await tick();
  setInterval(tick, POLL_MS);
}

if (require.main === module) main();
module.exports = { snipe, tick, sellTick };
