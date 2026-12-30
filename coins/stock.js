// «Мои монеты» (миграция 019): купленные монеты — выигранные снайпом и отмеченные «купил» в ответ на карточку лота.
// Бот (poll.js, /mine) показывает каждую монету с рекомендуемой ценой продажи (медиана похожих продаж ay.by;
// у современных выпусков — металл × 1,87), спрашивает цену для ay.by и Kufar (решает человек), показывает предпросмотр
// объявления и по кнопке ставит его в очередь. Публикует coins-sniper (sniper.js: coins/sell-ayby.js, coins/sell-kufar.js)
// под аккаунтами площадок. Фото — из лота, где монету купили. Название и текст объявления пишет модель
// (coins/vision.js writeListing) при первом предпросмотре; они хранятся в coin_stock.listing (миграция 021).

const { pool } = require('../store');
const { contentRecord } = require('./metal');
const vision = require('./vision');
const photos = require('./photos');

const PLATFORMS = { ayby: { name: 'ay.by', fee: 0.04 }, kufar: { name: 'Kufar', fee: 0 } };
// условия продажи — в описание объявления (на ay.by они же отмечаются в форме)
const SALE_TERMS = process.env.COINS_SALE_TERMS
  || 'Отправка Белпочтой по Беларуси после предоплаты (доставку оплачивает покупатель) или передача лично в Минске. '
  + 'Оплата наличными или безналичным расчётом.';

// ---- база ----

const COLS = `s.*, l.url AS lot_url, l.external_id AS lot_external_id, a.source AS lot_source, a.category_path, a.specs AS lot_specs`;
const FROM = `listings.coin_stock s LEFT JOIN listings.coin_lots a ON a.listing_id = s.listing_id LEFT JOIN listings.listings l ON l.id = s.listing_id`;

// Монета из лота нашей базы (выигранный снайп, «купил» на карточке). Повторно — обновляет цену покупки.
async function addFromLot(listingId, chatId, price, where = 'ayby') {
  const res = await pool.query(
    `INSERT INTO listings.coin_stock (chat_id, listing_id, title, parsed, photos, bought_price, bought_at, bought_where)
     SELECT $2, a.listing_id, l.title, a.parsed, COALESCE(a.photos, '[]'::jsonb), $3, COALESCE(a.ended_at, NOW()), $4
     FROM listings.coin_lots a JOIN listings.listings l ON l.id = a.listing_id WHERE a.listing_id = $1
     ON CONFLICT (listing_id) WHERE listing_id IS NOT NULL DO UPDATE SET
       bought_price = COALESCE(EXCLUDED.bought_price, listings.coin_stock.bought_price),
       status = CASE WHEN listings.coin_stock.status = 'removed' THEN 'stock' ELSE listings.coin_stock.status END, updated_at = NOW()
     RETURNING id`,
    [listingId, String(chatId), price ?? null, where]
  );
  return res.rows[0] ? get(res.rows[0].id) : null;
}

// Выигранные снайпом и ещё не заведённые монеты чата — на склад (цена — итог торгов)
async function importWon(chatId) {
  const res = await pool.query(
    `INSERT INTO listings.coin_stock (chat_id, listing_id, title, parsed, photos, bought_price, bought_at, bought_where)
     SELECT b.chat_id, a.listing_id, l.title, a.parsed, COALESCE(a.photos, '[]'::jsonb), COALESCE(a.final_price, b.placed_price, b.max_byn),
            COALESCE(a.ended_at, b.updated_at), 'ayby'
     FROM listings.coin_bids b JOIN listings.coin_lots a ON a.listing_id = b.listing_id JOIN listings.listings l ON l.id = b.listing_id
     WHERE b.chat_id = $1 AND b.status = 'won'
     ON CONFLICT (listing_id) WHERE listing_id IS NOT NULL DO NOTHING`,
    [String(chatId)]
  );
  return res.rowCount;
}

async function get(id) {
  const res = await pool.query(`SELECT ${COLS} FROM ${FROM} WHERE s.id = $1`, [id]);
  return res.rows[0] || null;
}

async function list(chatId, statuses = ['stock']) {
  const res = await pool.query(`SELECT ${COLS} FROM ${FROM} WHERE s.chat_id = $1 AND s.status = ANY($2) ORDER BY s.bought_at DESC NULLS LAST, s.id DESC`,
    [String(chatId), statuses]);
  return res.rows;
}

async function byAsk(chatId, msgId) {
  const res = await pool.query(`SELECT ${COLS} FROM ${FROM} WHERE s.chat_id = $1 AND s.ask_msg_id = $2`, [String(chatId), msgId]);
  return res.rows[0] || null;
}

const FIELDS = new Set(['status', 'bought_price', 'ayby_price', 'ayby_state', 'ayby_url', 'ayby_note', 'ayby_at', 'kufar_price', 'kufar_state', 'kufar_url',
  'kufar_note', 'kufar_at', 'sold_price', 'sold_at', 'sold_where', 'ask_msg_id', 'ask_kind', 'listing']);
async function update(id, fields) {
  const keys = Object.keys(fields).filter((k) => FIELDS.has(k));
  if (!keys.length) return;
  await pool.query(`UPDATE listings.coin_stock SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = NOW() WHERE id = $1`,
    [id, ...keys.map((k) => fields[k])]);
}

// Очередь публикации для sniper.js: одна монета за раз, начатые раньше всех
async function nextQueued(platform) {
  const st = `${platform}_state`;
  const res = await pool.query(`SELECT ${COLS} FROM ${FROM} WHERE ((s.${st} IN ('queued', 'reprice') AND s.status = 'stock') OR s.${st} = 'close') ORDER BY s.updated_at LIMIT 1`);
  return res.rows[0] || null;
}

// Своё объявление (выставлено из «Моих монет») — мониторы его не присылают. Kufar не всегда сразу даёт ссылку после
// публикации: тогда своё узнаём по названию (kufarTitle) и заодно записываем ссылку в монету.
const normTitle = (t) => String(t || '').toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\d]+/gu, ' ').trim();
async function ownKufarAd(externalId, title) {
  const res = await pool.query(`SELECT id, title, kufar_url, listing FROM listings.coin_stock WHERE kufar_state IN ('queued', 'posting', 'listed', 'failed') AND status <> 'removed'`);
  const byUrl = res.rows.find((s) => s.kufar_url && new RegExp(`/item/${externalId}(?!\\d)`).test(s.kufar_url));
  if (byUrl) return byUrl;
  // название могли поправить на Kufar руками — сравниваем начало до года включительно («канада 1 доллар 1977»)
  const head = (x) => { const n = normTitle(x); const m = n.match(/^.*?(?:1[6-9]\d\d|20\d\d)(?!\d)/); return m ? m[0] : n; };
  const t = head(title);
  const byTitle = res.rows.find((s) => !s.kufar_url && (head(listingTitle(s, 'kufar')) === t || head(kufarTitle(s.title)) === t));
  if (byTitle) await update(byTitle.id, { kufar_url: `https://www.kufar.by/item/${externalId}` });
  return byTitle || null;
}

// Публикация прервалась перезапуском sniper.js — снова в очередь (форма не отправлена — дубля не будет; отправлена,
// но ссылку не прочитали — редкий случай, проверить «Мои аукционы»)
async function requeueInterrupted() {
  for (const p of Object.keys(PLATFORMS)) {
    await pool.query(`UPDATE listings.coin_stock SET ${p}_state = 'failed', ${p}_note = 'публикация прервана перезапуском — проверьте площадку и выставьте ещё раз', updated_at = NOW() WHERE ${p}_state = 'posting'`);
    await pool.query(`UPDATE listings.coin_stock SET ${p}_state = 'reprice', updated_at = NOW() WHERE ${p}_state = 'repricing'`); // правка цены идемпотентна — повторить
    await pool.query(`UPDATE listings.coin_stock SET ${p}_state = 'close', updated_at = NOW() WHERE ${p}_state = 'closing'`); // снятие тоже
  }
}

// ---- тексты ----

const num = (n) => String(Math.round(Number(n) * 100) / 100).replace('.', ',');
const fmt = (n) => (n == null ? '—' : `${num(n)} р.`);
const escHtml = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const fmtDay = (d) => (d ? new Date(d).toLocaleDateString('ru-BY', { day: '2-digit', month: '2-digit', timeZone: 'Europe/Minsk' }) : '');
const parsedOf = (s) => (typeof s.parsed === 'string' ? JSON.parse(s.parsed) : s.parsed) || {};
const photosOf = (s) => (Array.isArray(s.photos) ? s.photos : JSON.parse(s.photos || '[]')).filter(Boolean);

// Заголовок без рекламы продавца: «С рубля без мц! … Идеал!» → суть монеты
const PROMO = /(?:^|\s)(?:с|от)\s*(?:1\s*)?(?:рубля|руб\.|р\.)(?!\p{L})[!.,]*|без\s*(?:мц|мин(?:имальной)?\.?\s*цены)[!.,]*|торги\.?|распродажа(?:\s+коллекции)?[!.,]*|все\s+лоты\s+с\s+рубля\.?|выход на связь.*$|(?:^|\s)(?:идеал|люкс|шикарн\p{L}*|чудесн\p{L}*|нечаст\p{L}*|в коллекцию)[!.]*(?=\s|$)/giu;
function cleanTitle(title) {
  return String(title || '').replace(PROMO, ' ').replace(/!{2,}/g, '!').replace(/\s*[-–—]\s*(?=[-–—]|$)/g, ' ').replace(/\s{2,}/g, ' ')
    .replace(/^[\s!.,:;-]+|[\s,:;-]+$/g, '').slice(0, 200);
}

// Название для Kufar — до 50 знаков: сначала убираются пояснения в скобках, потом обрезка по слову
const KUFAR_TITLE_MAX = 50;
function kufarTitle(title) {
  let t = cleanTitle(title).replace(/!+/g, '').replace(/\s{2,}/g, ' ').trim();
  if (t.length <= KUFAR_TITLE_MAX) return t;
  t = t.replace(/\s*\([^)]*\)/g, '').trim();
  if (t.length <= KUFAR_TITLE_MAX) return t;
  const cut = t.slice(0, KUFAR_TITLE_MAX + 1);
  return cut.slice(0, cut.lastIndexOf(' ') > 20 ? cut.lastIndexOf(' ') : KUFAR_TITLE_MAX).replace(/[\s,.;:–(-]+$/, '').replace(/\s*\([^)]*$/, '');
}

function metalLine(s) {
  const rec = contentRecord(parsedOf(s));
  if (!rec || !rec.fineG) return null;
  const metal = rec.metal === 'gold' ? 'золото' : 'серебро';
  const purity = rec.purity ? ` ${Math.round(rec.purity * 1000)}` : '';
  return `Металл: ${metal}${purity}${rec.grossG ? `, вес ${num(rec.grossG)} г` : ''}, чистого металла ${num(rec.fineG)} г.`;
}

// ---- текст объявления ----
// Формат объявлений Kufar (19.12.2026, правка человека): история монеты; аверс и реверс; строки «Номинал / Металл /
// Вес / Диаметр / Монетный двор» без заголовка и маркеров; «продаётся именно та монета»; подарок; условия; «Теги:».
// Длинных тире в текстах для покупателей нет — заменяются дефисом.
const noDash = (t) => String(t || '').replace(/\s*[—–]\s*/g, ' - ').replace(/\s{2,}/g, ' ').trim();
const listingOf = (s) => { const l = typeof s.listing === 'string' ? JSON.parse(s.listing) : s.listing; return l && l.text ? l : null; };

// Металл монеты: по нашей базе (вес и проба), иначе — со слов модели
function metalOf(s, g = {}) {
  const rec = contentRecord(parsedOf(s));
  const kind = rec ? rec.metal : /золот/i.test(g.metal || '') ? 'gold' : /серебр/i.test(g.metal || '') ? 'silver' : null;
  const purity = rec && rec.purity ? Math.round(rec.purity * 1000) : parseInt((String(g.metal || '').match(/\d{3,4}/) || [])[0], 10) || null;
  return { rec, kind, purity, word: kind === 'gold' ? 'золото' : 'серебро', gen: kind === 'gold' ? 'золота' : 'серебра' };
}

function specLines(s, g) {
  const p = parsedOf(s);
  const m = metalOf(s, g);
  const metal = m.rec && m.purity ? `${m.word} ${m.purity} пробы` : g.metal;
  const weight = m.rec && m.rec.fineG ? `${m.rec.grossG ? `${num(m.rec.grossG)} г, ` : ''}чистого ${m.gen} ${num(m.rec.fineG)} г` : g.weight;
  const nominal = g.nominal || [p.denomination, p.year && `${p.year} год`].filter(Boolean).join(', ');
  return [['Номинал', nominal], ['Металл', metal], ['Вес', weight], ['Диаметр', g.diameter], ['Монетный двор', g.mint]]
    .filter(([, v]) => v && String(v).trim()).map(([k, v]) => `${k}: ${noDash(v)}`).join('\n');
}

const TAGS_TAIL = ['нумизматика', 'коллекция', 'коллекционная монета', 'подарок', 'подарок мужчине', 'подарок коллекционеру'];
function tagLine(s, g) {
  const m = metalOf(s, g);
  const p = parsedOf(s);
  const head = ['монета', 'монеты', ...(m.kind ? [m.word, m.kind === 'gold' ? 'золотая монета' : 'серебряная монета'] : [])];
  const own = g.tags && g.tags.length ? g.tags : [p.denomination, p.year && `монета ${p.year}`, p.year && String(p.year)];
  const tail = [...TAGS_TAIL, ...(m.kind ? [`инвестиции в ${m.word}`, 'драгметалл', ...(m.purity ? [`${m.kind === 'gold' ? 'Au' : 'Ag'} ${m.purity}`, `${m.word} ${m.purity}`] : [])] : [])];
  const seen = new Set();
  return [...head, ...own, ...tail].map((t) => noDash(t).replace(/[,.;]+$/, '')).filter((t) => {
    const k = t.toLowerCase();
    if (!t || seen.has(k)) return false;
    seen.add(k);
    return true;
  }).join(', ');
}

// Текст объявления из полей модели (g: story, sides, nominal, metal, weight, diameter, mint, gift_topic, tags);
// без модели — g = {}: первой строкой заголовок лота, характеристики по нашей базе
function listingText(s, g = {}) {
  const m = metalOf(s, g);
  const gift = `Отличный подарок коллекционеру${g.gift_topic ? ` и любителю ${noDash(g.gift_topic)}` : ''}${m.kind ? `, а заодно вложение в ${m.word}` : ''}.`;
  return [noDash(g.story || cleanTitle(s.title)), noDash(g.sides), specLines(s, g), 'Продаётся именно та монета, что на фото. Состояние оценивайте по фотографиям.',
    gift, SALE_TERMS, `Теги: ${tagLine(s, g)}`].filter(Boolean).join('\n\n');
}

const description = (s) => (listingOf(s) || {}).text || listingText(s);
// Название: от модели (до 50 знаков), иначе — из заголовка лота покупки (на Kufar — до 50 знаков)
const listingTitle = (s, p) => { const l = listingOf(s); return l && l.title ? kufarTitle(l.title) : p === 'kufar' ? kufarTitle(s.title) : cleanTitle(s.title); };

// Название и текст пишет модель один раз (по двум фото из лота покупки) и сохраняет; force — написать заново.
// Модель недоступна — объявление по шаблону (listingText без полей), причина в s.listingError
async function ensureListing(s, { force = false } = {}) {
  if (!force && listingOf(s)) return s;
  try {
    const images = await photos.lotImages({ source: 'stock', photos: photosOf(s) }, 2).catch(() => []);
    const p = parsedOf(s);
    const facts = [p.denomination, p.year, p.foreign && p.foreign.state, p.ruler, p.mintmaster || p.mint].filter(Boolean).join(', ');
    const hint = [`Заголовок лота покупки: ${s.title}`, facts && `Разбор заголовка: ${facts}`, metalLine(s) && `По нашей базе: ${metalLine(s)}`,
      images.length ? 'На фото — эта монета.' : 'Фото нет.'].filter(Boolean).join('\n');
    const r = await vision.writeListing(images, hint);
    const listing = { title: kufarTitle(noDash(r.result.title)), text: listingText(s, r.result), model: r.model, costUsd: r.costUsd, at: new Date().toISOString() };
    await update(s.id, { listing: JSON.stringify(listing) });
    return { ...s, listing };
  } catch (err) {
    console.warn(`  [Мои монеты] #${s.id}: описание не написано — ${err.message}`);
    return { ...s, listingError: err.message };
  }
}

// Состояние для формы ay.by: как в лоте покупки (поле ay.by), иначе по разбору
const AYBY_GRADES = { PF: '0 (Полировка, Proof)', UNC: 'I (Новое, Unc)', AU: 'II+ (Как новое, AU)', XF: 'II (Эстетическое, XF)', VF: 'III (Коллекционное, VF)', F: 'IV (Обращение, F)', VG: 'V (Плохое, Fair)', G: 'V (Плохое, Fair)' };
function aybyGrade(s) {
  const specs = s.lot_specs || {};
  if (specs['Состояние'] && /\(/.test(specs['Состояние'])) return specs['Состояние'];
  return AYBY_GRADES[parsedOf(s).grade] || null;
}

// Рекомендуемая цена продажи: медиана похожих продаж ay.by; у современных выпусков — металл × 1,87; иначе ориентир
async function recommend(s) {
  const { assessCoin } = require('./assess');
  const est = await assessCoin({ parsed: parsedOf(s), price: null, excludeId: s.listing_id, title: s.title }).catch(() => null);
  if (!est) return null;
  if (est.modern) return { price: est.modern.ref, why: `современный выпуск: обычно продают по металлу × ${num(est.modern.refK)}` };
  const sim = est.similar;
  if (sim && sim.items.length && sim.ref != null && sim.sameGradeN >= 3) {
    return { price: Math.round(sim.ref), why: `медиана ${sim.n} похожих продаж ay.by${sim.high > sim.low ? `, половина — ${num(sim.low)}–${fmt(sim.high)}` : ''}` };
  }
  if (est.reference != null) return { price: Math.round(est.reference), why: est.referenceSource === 'market' ? 'медиана продаж той же монеты на ay.by' : `ориентир ${est.referenceSource}` };
  return null;
}

const STATE_TEXT = { preview: 'предпросмотр, ждёт кнопки', queued: '📤 в очереди на публикацию', posting: '📤 публикуется', listed: '✅ выставлена', failed: '⚠️ не выставилась', closed: 'снята',
  reprice: '✏️ меняется цена', repricing: '✏️ меняется цена', close: '🧹 снимается', closing: '🧹 снимается' };
function platformLine(s, p) {
  const state = s[`${p}_state`];
  const price = s[`${p}_price`];
  const url = s[`${p}_url`];
  const note = s[`${p}_note`];
  if (!state) return `${PLATFORMS[p].name}: не выставлена`;
  const what = STATE_TEXT[state] || state;
  return `${PLATFORMS[p].name}: ${url ? `<a href="${url}">${what}</a>` : what}${price != null ? ` за ${fmt(price)}` : ''}${state === 'failed' && note ? ` — ${escHtml(String(note).slice(0, 150))}` : ''}`;
}

function cardText(s, rec) {
  const lot = s.lot_url ? ` · <a href="${s.lot_url}">лот покупки</a>` : '';
  const lines = [
    `🪙 <b>${escHtml(cleanTitle(s.title))}</b>`,
    `Куплена${s.bought_at ? ` ${fmtDay(s.bought_at)}` : ''} за ${fmt(s.bought_price)}${s.bought_where ? ` (${s.bought_where === 'ayby' ? 'ay.by' : s.bought_where})` : ''}${lot}`,
    rec ? `📊 Рекомендую ${fmt(rec.price)} — ${escHtml(rec.why)}` : '📊 Рекомендации нет: похожих продаж мало — цену решайте сами',
    platformLine(s, 'ayby'),
    platformLine(s, 'kufar'),
  ];
  if (s.status === 'sold') lines.push(`💰 Продана ${fmtDay(s.sold_at)} за ${fmt(s.sold_price)}${profitText(s)}`);
  return lines.join('\n');
}

function profitText(s) {
  if (s.sold_price == null || s.bought_price == null) return '';
  const fee = s.sold_where && PLATFORMS[s.sold_where] ? Number(s.sold_price) * PLATFORMS[s.sold_where].fee : 0;
  const profit = Number(s.sold_price) - fee - Number(s.bought_price);
  return ` · прибыль ${fmt(profit)}${fee ? ` (после комиссии ay.by ${fmt(fee)})` : ''}`;
}

function cardButtons(s) {
  if (s.status !== 'stock') return { inline_keyboard: [] };
  const busy = (p) => ['queued', 'posting', 'reprice', 'repricing'].includes(s[`${p}_state`]);
  const label = (p) => (s[`${p}_state`] === 'listed' ? `✏️ ${PLATFORMS[p].name}: другая цена` : `📤 На ${PLATFORMS[p].name}`);
  return {
    inline_keyboard: [
      [busy('ayby') ? null : { text: label('ayby'), callback_data: `st:ask:ayby:${s.id}` }, busy('kufar') ? null : { text: label('kufar'), callback_data: `st:ask:kufar:${s.id}` }].filter(Boolean),
      [{ text: '💰 Продана', callback_data: `st:ask:sold:${s.id}` }, { text: '🗑 Убрать', callback_data: `st:del:${s.id}` }],
    ].filter((row) => row.length),
  };
}

function previewText(s, p) {
  const pics = photosOf(s);
  const lines = [
    `👀 <b>Предпросмотр ${PLATFORMS[p].name}</b>`,
    `Название: ${escHtml(listingTitle(s, p))}`,
    p === 'ayby' ? `Раздел: как у лота покупки${s.category_path ? ` (${escHtml(String(s.category_path).split(' › ').slice(-3).join(' › '))})` : ''}` : 'Раздел: Хобби › Коллекционирование › Монеты, частное лицо',
    p === 'ayby' ? `Состояние: ${escHtml(aybyGrade(s) || 'не указано')}` : null,
    `Цена: <b>${fmt(s[`${p}_price`])}</b>, фиксированная${p === 'ayby' ? ', 30 дней с автоперевыставлением; комиссия ay.by 4% при продаже'
      : `, ${process.env.KUFAR_BARGAIN === '1' ? 'торг уместен' : 'без торга'}; «Куфар Рассрочка» выключена`}`,
    `Фото: ${pics.length} из лота покупки`,
    listingOf(s) ? '✍️ Текст написала модель — проверьте факты' : `✍️ Текст по шаблону${s.listingError ? ` (модель: ${escHtml(s.listingError.slice(0, 150))})` : ''}`,
    '',
    `<i>${escHtml(description(s))}</i>`,
  ];
  return lines.filter((l) => l != null).join('\n');
}

const previewButtons = (s, p) => ({
  inline_keyboard: [[{ text: `🚀 Выставить на ${PLATFORMS[p].name}`, callback_data: `st:go:${p}:${s.id}` }],
    [{ text: '✏️ Другая цена', callback_data: `st:ask:${p}:${s.id}` }, { text: '🔄 Другой текст', callback_data: `st:rw:${p}:${s.id}` }],
    [{ text: '✖️ Отмена', callback_data: `st:x:${p}:${s.id}` }]],
});

// ---- бот ----
// api: { tg(method, body), reply(msg, text) } из poll.js

const parsePrice = (text) => { const m = String(text || '').replace(/\s/g, '').match(/^(\d+(?:[.,]\d{1,2})?)(?:р\.?|руб\.?|byn)?$/i); return m ? parseFloat(m[1].replace(',', '.')) : null; };

async function sendCard(api, chatId, s) {
  const rec = s.status === 'stock' ? await recommend(s) : null;
  const text = cardText(s, rec);
  const photo = photosOf(s)[0];
  const markup = cardButtons(s);
  if (photo) {
    const r = await api.tg('sendPhoto', { chat_id: chatId, photo, caption: text, parse_mode: 'HTML', reply_markup: markup });
    if (r && r.ok) return r.result.message_id;
  }
  const r = await api.tg('sendMessage', { chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: markup });
  return r && r.ok ? r.result.message_id : null;
}

// Площадка в строке списка: «ay 150 ✅» со ссылкой; в очереди / публикуется / ошибка — значком
const SHORT = { ayby: 'ay', kufar: 'Kufar' };
const STATE_ICON = { listed: '✅', queued: '📤', posting: '📤', reprice: '✏️', repricing: '✏️', failed: '⚠️', preview: '👀', close: '🧹', closing: '🧹' };
function shortPlatform(s, p) {
  const st = s[`${p}_state`];
  if (!st || st === 'closed') return null;
  const txt = `${SHORT[p]} ${s[`${p}_price`] != null ? num(s[`${p}_price`]) : '?'} ${STATE_ICON[st] || ''}`.trim();
  return s[`${p}_url`] ? `<a href="${s[`${p}_url`]}">${txt}</a>` : txt;
}

const profitOf = (s) => (s.sold_price != null && s.bought_price != null
  ? Number(s.sold_price) - Number(s.bought_price) - (PLATFORMS[s.sold_where] ? Number(s.sold_price) * PLATFORMS[s.sold_where].fee : 0) : 0);

// Список одним сообщением: номер, монета, цена покупки, где выставлена и почём; кнопки с номерами открывают карточку
function listText(items, sold, added) {
  const invested = items.reduce((a, s) => a + Number(s.bought_price || 0), 0);
  const listed = items.filter((s) => s.ayby_state === 'listed' || s.kufar_state === 'listed').length;
  const lines = [`<b>🗃 Мои монеты: ${items.length}</b>${added ? ` (новых из выигранных: ${added})` : ''} · вложено ${fmt(invested)} · выставлено ${listed}`];
  if (sold.length) lines.push(`💰 Продано: ${sold.length}, прибыль ${fmt(sold.reduce((a, s) => a + profitOf(s), 0))}`);
  lines.push('');
  items.forEach((s, i) => {
    const where = ['ayby', 'kufar'].map((p) => shortPlatform(s, p)).filter(Boolean).join(' · ') || 'не выставлена';
    lines.push(`<b>${i + 1}.</b> ${escHtml(cleanTitle(s.title).slice(0, 60))}\n     куплена ${fmt(s.bought_price)} · ${where}`);
  });
  lines.push('', items.length ? 'Нажмите номер — карточка монеты: выставить, поменять цену, отметить продажу.'
    : 'Пока пусто. Выигранные снайпом монеты появятся сами; купленную иначе отметьте ответом «купил 85» на карточку лота.');
  return lines.join('\n');
}

function listButtons(items) {
  const rows = [];
  for (let i = 0; i < items.length; i += 6) rows.push(items.slice(i, i + 6).map((s, j) => ({ text: String(i + j + 1), callback_data: `st:open:${s.id}` })));
  return { inline_keyboard: rows.slice(0, 15) };
}

// /mine — выигранные снайпом подтягиваются сами; весь список одним сообщением
async function handleMine(api, chatId) {
  const added = await importWon(chatId);
  const items = await list(chatId, ['stock']);
  const sold = await list(chatId, ['sold']);
  await api.tg('sendMessage', { chat_id: chatId, text: listText(items, sold, added), parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: listButtons(items) });
}

const ASK_TEXT = {
  ayby: (s, rec) => `Цена для ay.by (фиксированная)?${rec ? ` Рекомендую <b>${fmt(rec.price)}</b> — ${escHtml(rec.why)}.` : ''}\nОтветьте на это сообщение числом.`,
  kufar: (s, rec) => `Цена для Kufar?${rec ? ` Рекомендую <b>${fmt(rec.price)}</b> — ${escHtml(rec.why)}.` : ''}\nОтветьте на это сообщение числом.`,
  sold: (s) => `За сколько продали «${escHtml(cleanTitle(s.title))}»? Ответьте числом. Где продали — допишите «ay» или «kufar» (например «120 ay»), иначе — без комиссии.`,
};

// Кнопки st:… — открыть карточку, вопрос о цене, публикация, смена цены, отмена, «убрать»
async function handleCallback(api, cb, chatId) {
  const [, action, a, b, c] = (cb.data || '').split(':');
  const id = parseInt(['del', 'open'].includes(action) ? a : b, 10);
  const s = await get(id);
  const answer = (text) => api.tg('answerCallbackQuery', { callback_query_id: cb.id, ...(text ? { text } : {}) });
  if (!s || s.chat_id !== String(chatId)) { await answer('Монета не найдена'); return; }
  if (action === 'open') {
    await answer();
    await sendCard(api, chatId, s);
    return;
  }
  // st:rp:<площадка>:<id>:<новая цена> — подтверждение смены цены выставленного объявления
  if (action === 'rp') {
    const price = parseFloat(c);
    if (!(price > 0) || s[`${a}_state`] !== 'listed') { await answer('Уже не актуально'); return; }
    await update(s.id, { [`${a}_note`]: `было ${s[`${a}_price`]}`, [`${a}_price`]: price, [`${a}_state`]: 'reprice' });
    await answer(`${PLATFORMS[a].name}: меняю цену`);
    await api.tg('sendMessage', { chat_id: chatId, text: `✏️ «${escHtml(cleanTitle(s.title))}»: цена на ${PLATFORMS[a].name} → ${fmt(price)}, в очереди. Отпишусь, когда поменяется (1–2 минуты).`, parse_mode: 'HTML' });
    return;
  }
  if (action === 'ask') {
    await answer();
    const rec = a === 'sold' ? null : await recommend(s);
    const r = await api.tg('sendMessage', { chat_id: chatId, text: ASK_TEXT[a](s, rec), parse_mode: 'HTML', reply_markup: { force_reply: true, input_field_placeholder: rec ? String(rec.price) : 'цена' } });
    if (r && r.ok) await update(s.id, { ask_msg_id: r.result.message_id, ask_kind: a === 'sold' ? 'sold_price' : `${a}_price` });
    return;
  }
  // st:rw:<площадка>:<id> — «🔄 Другой текст»: модель пишет название и текст заново, новый предпросмотр
  if (action === 'rw') {
    if (s[`${a}_state`] !== 'preview') { await answer('Уже не актуально'); return; }
    await answer('Пишу новый текст…');
    const fresh = await ensureListing(s, { force: true });
    await api.tg('sendMessage', { chat_id: chatId, text: previewText(fresh, a), parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: previewButtons(fresh, a) });
    return;
  }
  if (action === 'go') {
    if (!s[`${a}_price`]) { await answer('Сначала цена'); return; }
    await update(s.id, { [`${a}_state`]: 'queued', [`${a}_note`]: null });
    await answer(`${PLATFORMS[a].name}: в очереди`);
    await api.tg('sendMessage', { chat_id: chatId, text: `📤 «${escHtml(cleanTitle(s.title))}» — в очереди на ${PLATFORMS[a].name} за ${fmt(s[`${a}_price`])}. Пришлю ссылку, когда выставится (обычно 1–2 минуты).`, parse_mode: 'HTML' });
    return;
  }
  if (action === 'x') {
    if (s[`${a}_state`] === 'preview') await update(s.id, { [`${a}_state`]: null });
    await answer('Отменено');
    return;
  }
  if (action === 'del') {
    await update(s.id, { status: 'removed' });
    await answer('Убрана из «Моих монет»');
  }
}

// Ответ на вопрос бота (цена для площадки, цена продажи). true — ответ про монету, обработан.
async function handleAskReply(api, msg, chatId) {
  if (!msg.reply_to_message) return false;
  const s = await byAsk(chatId, msg.reply_to_message.message_id);
  if (!s) return false;
  const text = String(msg.text || '').trim();
  if (s.ask_kind === 'sold_price') {
    const where = /ay/i.test(text) ? 'ayby' : /kuf|куф/i.test(text) ? 'kufar' : 'other';
    const price = parsePrice(text.replace(/ay\.?by|ay|kufar|куфар/gi, ''));
    if (price == null) { await api.reply(msg, 'Не понял цену. Ответьте числом, например «120» или «120 ay».'); return true; }
    // объявления на других площадках — снять (снайпер: «Снять» на ay.by, «Деактивировать» на Kufar)
    const toClose = ['ayby', 'kufar'].filter((p) => p !== where && ['listed', 'reprice', 'failed'].includes(s[`${p}_state`]) && s[`${p}_url`]);
    await update(s.id, { status: 'sold', sold_price: price, sold_at: new Date(), sold_where: where, ...Object.fromEntries(toClose.map((p) => [`${p}_state`, 'close'])) });
    const after = await get(s.id);
    const names = toClose.map((p) => PLATFORMS[p].name);
    await api.reply(msg, `💰 Продана за ${fmt(price)}${profitText(after)}.${names.length ? `\n🧹 Снимаю объявление на ${names.join(' и ')} — отпишусь.` : ''}`);
    return true;
  }
  const p = s.ask_kind === 'ayby_price' ? 'ayby' : s.ask_kind === 'kufar_price' ? 'kufar' : null;
  if (!p) return false;
  const price = parsePrice(text);
  if (price == null || price <= 0) { await api.reply(msg, 'Не понял цену. Ответьте числом, например «120».'); return true; }
  // объявление уже висит — смена цены на площадке после подтверждения кнопкой (цена в базе меняется по кнопке)
  if (s[`${p}_state`] === 'listed') {
    if (Number(s[`${p}_price`]) === price) { await api.reply(msg, `На ${PLATFORMS[p].name} уже ${fmt(price)}.`); return true; }
    await api.tg('sendMessage', {
      chat_id: chatId, reply_to_message_id: msg.message_id, parse_mode: 'HTML', disable_web_page_preview: true,
      text: `Поменять цену «${escHtml(cleanTitle(s.title))}» на ${s[`${p}_url`] ? `<a href="${s[`${p}_url`]}">${PLATFORMS[p].name}</a>` : PLATFORMS[p].name}: ${fmt(s[`${p}_price`])} → <b>${fmt(price)}</b>?`,
      reply_markup: { inline_keyboard: [[{ text: `✅ Поменять на ${num(price)} р.`, callback_data: `st:rp:${p}:${s.id}:${price}` }, { text: '✖️ Нет', callback_data: `st:x:${p}:${s.id}` }]] },
    });
    return true;
  }
  if (!s[`${p}_url`] && !['queued', 'posting', 'reprice', 'repricing'].includes(s[`${p}_state`])) {
    // вопрос не сбрасываем: повторный ответ на то же сообщение — новая цена, а не «не нашёл лот»
    await update(s.id, { [`${p}_price`]: price, [`${p}_state`]: 'preview' });
  } else { await api.reply(msg, `${PLATFORMS[p].name}: объявление сейчас в работе — подождите ответа бота и попробуйте снова.`); return true; }
  let fresh = await get(s.id);
  if (!photosOf(fresh).length) { await api.reply(msg, '⚠️ У монеты нет фото из лота покупки — объявление без фото не выставить.'); return true; }
  if (!listingOf(fresh)) await api.tg('sendChatAction', { chat_id: chatId, action: 'typing' });
  fresh = await ensureListing(fresh);
  await api.tg('sendMessage', { chat_id: chatId, text: previewText(fresh, p), parse_mode: 'HTML', disable_web_page_preview: true, reply_to_message_id: msg.message_id, reply_markup: previewButtons(fresh, p) });
  return true;
}

// «купил 85» в ответ на карточку лота — монета на склад с ценой покупки
const BOUGHT_REPLY = /^\s*(?:купил|куплено|взял)\s*(\d+(?:[.,]\d{1,2})?)?\s*(?:р\.?|руб\.?)?\s*$/iu;
async function handleBoughtReply(api, msg, chatId, lot) {
  const m = String(msg.text || '').match(BOUGHT_REPLY);
  const price = m && m[1] ? parseFloat(m[1].replace(',', '.')) : (lot.current_price != null ? Number(lot.current_price) : null);
  const s = await addFromLot(lot.id, chatId, price, lot.source === 'kufar' ? 'kufar' : 'ayby');
  if (!s) { await api.reply(msg, 'Не получилось завести монету — лот не найден в базе.'); return; }
  await api.reply(msg, `🗃 В «Моих монетах»: «${escHtml(cleanTitle(s.title))}» за ${fmt(s.bought_price)}. Выставить — /mine.`);
}

// Итог публикации (sniper.js) — в чат владельца
async function reportPosted(say, s, p, { ok, url, note }) {
  if (ok) {
    await update(s.id, { [`${p}_state`]: 'listed', [`${p}_url`]: url || null, [`${p}_note`]: null, [`${p}_at`]: new Date() });
    await say(s.chat_id, `✅ «${escHtml(cleanTitle(s.title))}» выставлена на ${PLATFORMS[p].name} за ${fmt(s[`${p}_price`])}${url ? `: <a href="${url}">объявление</a>` : ' (ссылку не прочитал — проверьте «Мои аукционы»)'}.`);
  } else {
    await update(s.id, { [`${p}_state`]: 'failed', [`${p}_note`]: String(note || 'ошибка').slice(0, 500) });
    await say(s.chat_id, `⚠️ «${escHtml(cleanTitle(s.title))}» не выставилась на ${PLATFORMS[p].name}: ${escHtml(String(note || '').split('\n')[0].slice(0, 200))}. Нажмите «📤 На ${PLATFORMS[p].name}» в /mine, чтобы попробовать ещё раз.`);
  }
}

// Итог смены цены (sniper.js). Не вышло — на площадке прежняя цена: вернуть её в базу («было N» в заметке)
async function reportRepriced(say, s, p, { ok, note }) {
  const was = parseFloat(String(s[`${p}_note`] || '').replace(/^было\s*/, ''));
  if (ok) {
    await update(s.id, { [`${p}_state`]: 'listed', [`${p}_note`]: null });
    await say(s.chat_id, `✏️ «${escHtml(cleanTitle(s.title))}»: цена на ${s[`${p}_url`] ? `<a href="${s[`${p}_url`]}">${PLATFORMS[p].name}</a>` : PLATFORMS[p].name} теперь ${fmt(s[`${p}_price`])}.`);
  } else {
    await update(s.id, { [`${p}_state`]: 'listed', [`${p}_note`]: null, ...(was > 0 ? { [`${p}_price`]: was } : {}) });
    await say(s.chat_id, `⚠️ «${escHtml(cleanTitle(s.title))}»: цену на ${PLATFORMS[p].name} поменять не удалось — ${escHtml(String(note || '').split('\n')[0].slice(0, 200))}. Осталась ${was > 0 ? fmt(was) : 'прежняя'}.`);
  }
}

// Итог снятия объявления (sniper.js)
async function reportClosed(say, s, p, { ok, note }) {
  const where = s[`${p}_url`] ? `<a href="${s[`${p}_url`]}">${PLATFORMS[p].name}</a>` : PLATFORMS[p].name;
  if (ok) {
    await update(s.id, { [`${p}_state`]: 'closed', [`${p}_note`]: note || null });
    await say(s.chat_id, `🧹 «${escHtml(cleanTitle(s.title))}»: объявление на ${where} снято${note ? ` (${escHtml(note)})` : ''}.`);
  } else {
    await update(s.id, { [`${p}_state`]: 'listed', [`${p}_note`]: String(note || 'ошибка').slice(0, 500) });
    await say(s.chat_id, `⚠️ «${escHtml(cleanTitle(s.title))}»: снять объявление на ${where} не удалось — ${escHtml(String(note || '').split('\n')[0].slice(0, 200))}. Снимите вручную.`);
  }
}

module.exports = {
  reportRepriced, reportClosed, listText,
  addFromLot, importWon, get, list, byAsk, update, nextQueued, requeueInterrupted, ownKufarAd,
  cleanTitle, kufarTitle, description, listingTitle, listingText, ensureListing, aybyGrade, metalLine, recommend, cardText, previewText, parsePrice, photosOf, parsedOf,
  handleMine, handleCallback, handleAskReply, handleBoughtReply, reportPosted, BOUGHT_REPLY, PLATFORMS, SALE_TERMS,
};
