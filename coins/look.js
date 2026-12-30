// Вид монеты по фото для лота ay.by, на который поставили ставку (poll.js applyBidOrder): модель (по умолчанию Sonnet)
// смотрит фото лота и отвечает на сообщение со ставкой — вид 1–10, состояние, дефекты и цена по виду: та треть продаж
// той же монеты (coins/market.js conditionBands), к которой монета ближе по виду (1–4 — дешёвая, 5–6 — средняя, 7–10 —
// дорогая). Только информация: на отбор лотов, оценку, ставки и снайпер не влияет. COINS_LOOK=0 — выключить.
// До 21.12.2026 вид приходил под каждой карточкой: ≈ 13 лотов в день на Opus при ставке на каждую пятую карточку.
// COINS_LOOK_AUTO=1 — снова под каждой карточкой.
// Оценка сохраняется в coin_lots.look (миграция 020) — сверять прогноз с итогом торгов.
const vision = require('./vision');
const photos = require('./photos');
const { groupKeys } = require('./parse');
const { fmt } = require('./bid');
const tg = require('../telegram');
const store = require('../store');
const cstore = require('./store');

const ON = process.env.COINS_LOOK !== '0';
const AUTO = process.env.COINS_LOOK_AUTO === '1';
const PER_DAY = parseInt(process.env.COINS_LOOK_PER_DAY || '60', 10); // лотов в день: Sonnet ≈ 1 цент за лот

const LUSTER = { none: 'без блеска', partial: 'блеск местами', full: 'почти полный блеск' };
const CATEGORY = { problem: 'хуже обычного', typical: 'обычный экземпляр', premium: 'лучше обычного' };
const PROBLEMS = {
  scratches: 'царапины', rim_knocks: 'забоины на ободке', dents: 'вмятины', corrosion: 'коррозия', dark_spots: 'тёмные пятна',
  heavy_wear: 'сильный износ', bent: 'гнутость', holed_or_soldered: 'дырка или запайка', weak_strike: 'слабый чекан', other: 'другие дефекты',
};
const BAND_WORD = ['дешёвой', 'средней', 'дорогой'];
const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const num = (n) => String(Math.round(n * 100) / 100).replace('.', ',');
const rub = (n) => `${num(n)} р.`;
const modelName = (m) => (/opus/i.test(m) ? 'Opus' : /sonnet/i.test(m) ? 'Sonnet' : /haiku/i.test(m) ? 'Haiku' : String(m || 'модель'));

// Монета для модели без слов продавца («UNC», «блеск»): тип из разбора, иначе заголовок
function lookLabel(parsed, title) {
  const k = parsed ? groupKeys(parsed).find((g) => g.level === 'type') : null;
  if (!k) return String(title || '').slice(0, 120);
  const where = parsed.ruler || (parsed.foreign && parsed.foreign.state) || (parsed.world && parsed.world.country) || '';
  return `${k.label}${where ? `, ${where}` : ''}`;
}

// Треть продаж той же монеты, к которой лот ближе по виду; нет групп (меньше шести продаж, слаб, дешёвая монета) — null
function lookBand(est, eyeAppeal) {
  const bands = est && !est.tooCheap && !est.slabCheap && est.similar && est.similar.bands;
  if (!bands) return null;
  return bands[eyeAppeal <= 4 ? 0 : eyeAppeal <= 6 ? 1 : 2];
}

function formatLook(look, est, model) {
  const r = look;
  const facts = [CATEGORY[r.category], r.grade !== 'unknown' ? r.grade : null, LUSTER[r.luster] || null,
    ...(r.problems || []).map((p) => PROBLEMS[p] || p)].filter(Boolean);
  const lines = [`🤖 <b>${modelName(model)} по фото</b> · для информации, на отбор и ставки не влияет`,
    `Вид <b>${r.eye_appeal} из 10</b>: ${facts.join(' · ')}`];
  if (r.note) lines.push(`<i>${esc(r.note)}</i>`);
  if (!r.photo_ok) lines.push('⚠️ По этим фото уверенно не судить (не видна одна из сторон, мелко или нерезко)');
  const b = lookBand(est, r.eye_appeal);
  if (b) lines.push(`💡 По виду ближе к ${BAND_WORD[b.key]} трети продаж той же монеты (${num(b.low)}–${rub(b.high)}, медиана ${rub(b.ref)}) → до <b>${fmt(b.bid)}</b>`);
  else if (est && !est.tooCheap && !est.slabCheap) lines.push('Продаж той же монеты меньше шести, цену по виду не считаю');
  return lines.join('\n');
}

let queue = Promise.resolve();
const used = { day: null, n: 0 };
const looked = new Set(); // лоты, по которым вид уже запрошен после ставки (в этом процессе)
let warnedNoKey = false;
const today = () => new Date().toLocaleDateString('ru-BY', { timeZone: 'Europe/Minsk' });

// sent — [{ chatId, msgId }]: сообщения, на которые ответить (ставка; при COINS_LOOK_AUTO=1 — карточка).
// onBid — лот, на который поставили ставку: без него вид не запускается
function queueLook({ listingId, lot, parsed, est, sent, onBid = false }) {
  if (!ON || (!AUTO && !onBid) || !sent.length || !(lot.photos || []).length) return;
  if (!vision.enabled()) {
    if (!warnedNoKey) console.warn('  [Вид] выключено: нет ключа модели в .env (ANTHROPIC_API_KEY)');
    warnedNoKey = true;
    return;
  }
  if (parsed && parsed.slab) return; // слабу верим по грейду
  if (est && (est.tooCheap || est.slabCheap)) return;
  if (used.day !== today()) { used.day = today(); used.n = 0; }
  if (used.n >= PER_DAY) return;
  if (onBid) { // смена максимума по тому же лоту второй раз модель не зовёт
    if (looked.has(listingId)) return;
    looked.add(listingId);
  }
  used.n++;
  queue = queue.then(() => runLook({ listingId, lot, parsed, est, sent })).catch((err) => console.warn(`  [Вид] ${err.message || err}`));
}

// Какие фото показать модели: первые два (обычно аверс и реверс) и два, разнесённые по остальным: часть продавцов
// снимает сперва одну сторону несколько раз, потом другую (лот 5042206741: 4 фото герба, затем 4 реверса)
function pickPhotos(urls, k = vision.LOOK_PHOTOS) {
  const all = photos.facesFirst(urls);
  if (all.length <= k) return all;
  const head = all.slice(0, 2);
  const rest = all.slice(2);
  const n = k - head.length;
  return [...head, ...Array.from({ length: n }, (_, j) => rest[Math.floor(((j + 1) * rest.length) / n) - 1])];
}

async function runLook({ listingId, lot, parsed, est, sent }) {
  const urls = pickPhotos(lot.photos);
  const images = await photos.lotImages({ source: 'ayby', photos: urls }, vision.LOOK_PHOTOS);
  if (!images.length) { console.warn(`  [Вид] [${lot.externalId}] фото не скачались`); return; }
  let look;
  try { look = await vision.appraiseLook(images, lookLabel(parsed, lot.title)); } catch (err) {
    console.warn(`  [Вид] [${lot.externalId}] ${err.message || err}`);
    return;
  }
  const text = formatLook(look.result, est, look.model);
  for (const { chatId, msgId } of sent) {
    const res = await tg.telegramRequest('sendMessage', { chat_id: chatId, text, parse_mode: 'HTML', reply_to_message_id: msgId, disable_web_page_preview: true }).catch(() => null);
    // ответ числом на это сообщение — ставка на этот же лот (coins/store.js lotByMessage)
    if (res && res.ok) await store.saveNotification(listingId, chatId, res.result.message_id).catch(() => {});
  }
  const b = lookBand(est, look.result.eye_appeal);
  console.log(`  [Вид] [${lot.externalId}] ${look.result.eye_appeal}/10 ${look.result.category} ${look.result.grade}${look.result.photo_ok ? '' : ' (фото слабые)'}`
    + `${b ? ` → ${BAND_WORD[b.key]} треть, до ${fmt(b.bid)}` : ''} · ${look.model} ≈ $${look.costUsd != null ? look.costUsd.toFixed(3) : '?'}`);
  await cstore.saveLook(listingId, { ...look.result, model: look.model, cost_usd: look.costUsd, price: lot.price ?? null,
    reference: est ? est.reference ?? null : null, band: b ? { key: b.key, n: b.n, low: b.low, high: b.high, ref: b.ref, bid: b.bid } : null })
    .catch((err) => console.warn(`  [Вид] [${lot.externalId}] не сохранил оценку: ${err.message}`));
}

module.exports = { queueLook, formatLook, lookBand, lookLabel, pickPhotos };
