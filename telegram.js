// Отправка карточек в Telegram и выбор получателей — общее для всех процессов-сборщиков (listings.js, coins.js).
require('dotenv').config();
const store = require('./store');

const { TELEGRAM_BOT_TOKEN } = process.env;
const DEFAULT_CHAT_IDS = (process.env.TELEGRAM_CHAT_IDS || process.env.TELEGRAM_CHAT_ID || '')
  .split(',').map((id) => id.trim()).filter(Boolean);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 429 «Too Many Requests: retry after N» — Telegram просит подождать: альбом из 8–10 фото считается за 8–10 сообщений,
// и текст карточки сразу следом отклонялся (26.11.2026: альбом Ниуэ «Красноярск» пришёл без текста). Ждём и повторяем;
// сетевой сбой — одна повторная попытка
async function telegramRequest(method, body, retries = 2) {
  let data;
  try {
    const res = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    });
    data = await res.json();
  } catch (err) {
    if (retries <= 0) throw err;
    console.warn(`[Telegram] ${method}: ${err.message}, повтор через 3 с`);
    await sleep(3000);
    return telegramRequest(method, body, retries - 1);
  }
  if (!data.ok && data.error_code === 429 && retries > 0) {
    const wait = Math.min(60, Number(data.parameters && data.parameters.retry_after) || 5);
    console.warn(`[Telegram] ${method}: лимит частоты, повтор через ${wait} с`);
    await sleep((wait + 1) * 1000);
    return telegramRequest(method, body, retries - 1);
  }
  if (!data.ok) console.warn(`[Telegram] ${method} failed: ${data.description}`);
  return data;
}

// Кто получает уведомления монитора: отметившие категорию в /settings; чаты, не открывавшие
// настройки, — по config/.env, если монитор не optIn.
// База недоступна — последний удачный список этого монитора; если его нет, никому: рассылка «всем из .env»
// при сбое приходила и тем, кто снял категорию в /settings.
const lastRecipients = new Map();
async function resolveRecipients(monitor) {
  const legacy = monitor.optIn ? [] : (monitor.chatIds && monitor.chatIds.length ? monitor.chatIds : DEFAULT_CHAT_IDS);
  try {
    const [subscribers, configured] = await Promise.all([store.getSubscribers(monitor.key), store.getConfiguredChats()]);
    const legacyOnly = legacy.filter((id) => !configured.has(String(id)));
    const ids = [...new Set([...subscribers, ...legacyOnly].map(String))];
    lastRecipients.set(monitor.key, ids);
    return ids;
  } catch (err) {
    const cached = lastRecipients.get(monitor.key);
    console.warn(`[Telegram] ${monitor.key}: подписки не прочитаны (${err.message}) — ${cached ? `последний список, ${cached.length} чат(ов)` : 'не отправляю'}`);
    return cached || [];
  }
}

// 📷 у похожих продаж (coins/market.js similarLines: href="archive:<номер лота>") → ссылка на бота
// t.me/<бот>?start=p<номер>: по нажатию бот (poll.js) присылает фото лота из архива на диске. Имя бота — getMe один раз;
// не узнали — значок убирается, текст уходит без него
const archiveLinks = (text, name) => (name
  ? text.replace(/href="archive:(\d+)"/g, `href="https://t.me/${name}?start=p$1"`)
  : text.replace(/ ?<a href="archive:\d+">[^<]*<\/a>/g, ''));
let botName = null;
async function withArchiveLinks(text) {
  if (!text || !text.includes('href="archive:')) return text;
  if (!botName) {
    const me = await telegramRequest('getMe', {}).catch(() => null);
    botName = (me && me.ok && me.result && me.result.username) || null;
  }
  return archiveLinks(text, botName);
}

// Карточка с фото: альбом → одно фото → текст. Возвращает message_id или null.
// keyboard — кнопки под карточкой (reply_markup: фото проданных монет по группам состояния, coins/market.js bandKeyboard)
const CAPTION_LIMIT = 1000; // подпись к фото в Telegram — до 1024 знаков видимого текста (без тегов)
// also — массив, куда кладётся id первого фото, если фото ушли отдельно от текста: его тоже сохраняют как адрес карточки
async function sendCard(chatId, caption, photos = [], keyboard = null, also = null) {
  caption = await withArchiveLinks(caption);
  const markup = keyboard ? { reply_markup: keyboard } : {};
  let sentMsgId = null;
  // длинная карточка (с похожими продажами) в подпись не влезает: фото отдельно, текст — следующим сообщением;
  // возвращается id текста — на него отвечают числом, чтобы заказать ставку. Так же уходит карточка с кнопками
  // и альбомом: к альбому Telegram кнопки не прикрепляет
  if (photos.length && (caption.replace(/<[^>]+>/g, '').length > CAPTION_LIMIT || (keyboard && photos.length >= 2))) {
    const head = photos.length >= 2
      ? await telegramRequest('sendMediaGroup', { chat_id: chatId, media: photos.slice(0, 10).map((url) => ({ type: 'photo', media: url })) })
      : await telegramRequest('sendPhoto', { chat_id: chatId, photo: photos[0] });
    // сохранён был только id текста, а он идёт после фото: ответ числом на фото находил ближайший сохранённый id
    // не позже него — карточку предыдущего лота (coins/store.js lotByMessage), и ставка заказывалась не на тот лот
    const headId = head && head.ok ? (Array.isArray(head.result) ? head.result[0] : head.result)?.message_id : null;
    if (also && headId) also.push(headId);
    let res = await telegramRequest('sendMessage', { chat_id: chatId, text: caption, parse_mode: 'HTML', disable_web_page_preview: true, ...markup });
    // фото уже ушли — текст без разметки лучше, чем альбом без текста
    if (!res.ok) res = await telegramRequest('sendMessage', { chat_id: chatId, text: caption.replace(/<[^>]+>/g, ''), disable_web_page_preview: true, ...markup });
    return res.ok ? res.result?.message_id || null : null;
  }
  if (photos.length >= 2) {
    const media = photos.slice(0, 10).map((url, i) => ({ type: 'photo', media: url, ...(i === 0 ? { caption, parse_mode: 'HTML' } : {}) }));
    const res = await telegramRequest('sendMediaGroup', { chat_id: chatId, media });
    if (res.ok) sentMsgId = res.result?.[0]?.message_id;
  }
  if (!sentMsgId && photos.length >= 1) {
    const res = await telegramRequest('sendPhoto', { chat_id: chatId, photo: photos[0], caption, parse_mode: 'HTML', ...markup });
    if (res.ok) sentMsgId = res.result?.message_id;
  }
  if (!sentMsgId) {
    const res = await telegramRequest('sendMessage', { chat_id: chatId, text: caption, parse_mode: 'HTML', disable_web_page_preview: false, ...markup });
    if (res.ok) sentMsgId = res.result?.message_id;
  }
  return sentMsgId || null;
}

function isConfigured() {
  return Boolean(TELEGRAM_BOT_TOKEN);
}

module.exports = { telegramRequest, resolveRecipients, sendCard, withArchiveLinks, archiveLinks, isConfigured };
