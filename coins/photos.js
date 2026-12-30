// Фото лотов на диске — архив: ay.by удаляет лот вместе с фото примерно через 60 дней после окончания торгов, ссылки
// в похожих продажах умирают. До PER_LOT снимков на лот (аверс/реверс), папка — месяц окончания торгов
// (coin-photos/2026-11/5042075113_1.jpg), общий лимит по объёму: при превышении COINS_PHOTO_MAX_MB сначала удаляются
// фото непроданных лотов, потом самые старые. Сжатие mozjpeg q75: ~55 КБ на снимок, ~200 МБ в месяц.
const fs = require('fs');
const path = require('path');

const DIR = path.resolve(process.env.COINS_PHOTO_DIR || path.join(__dirname, '..', 'coin-photos'));
const MAX_MB = parseFloat(process.env.COINS_PHOTO_MAX_MB || '20480');
const PER_LOT = parseInt(process.env.COINS_PHOTO_PER_LOT || '2', 10);
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const WIDTH = parseInt(process.env.COINS_PHOTO_WIDTH || '650', 10);   // сжатие, если установлен sharp (npm i sharp)
const QUALITY = parseInt(process.env.COINS_PHOTO_QUALITY || '75', 10);
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';
// Удалённый лот: aystatic.by отдаёт вместо снимка заглушку ~1,4 КБ со статусом 200 (та же, что для несуществующего номера)
const PLACEHOLDER_BYTES = 3000;

let sharp = null;
try { sharp = require('sharp'); } catch { /* без sharp фото пишутся как есть (650 px, ~150 КБ) */ }

// Месяц по Минску: торги, закончившиеся 30.11 в 23:30, — ноябрь
const monthDir = (d = new Date()) => new Date(d).toLocaleDateString('en-CA', { timeZone: 'Europe/Minsk' }).slice(0, 7);

async function shrink(buf) {
  if (!sharp || !(WIDTH > 0)) return buf;
  try { return await sharp(buf).rotate().resize({ width: WIDTH, withoutEnlargement: true }).jpeg({ quality: QUALITY, mozjpeg: true }).toBuffer(); }
  catch { return buf; }
}

async function download(url, file) {
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  let buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < PLACEHOLDER_BYTES) throw new Error('заглушка ay.by — лот удалён');
  if (buf.length > MAX_FILE_BYTES) throw new Error(`size ${buf.length}`);
  buf = await shrink(buf);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, buf);
  return buf.length;
}

// Стороны монеты — первыми. Продавец ay.by загружает аверс и реверс первыми: это файлы …_0.jpg и …_1.jpg, а в галерее
// страницы обложка (_0) стоит последней — «_1, _2, _3, _0». Первые два снимка по порядку страницы у лота с 3+ фото —
// сторона и гурт (или весы): в архив уходила половина монеты (сверено 14.12.2026 на 10 лотах 8 продавцов).
// Нет номера в имени хотя бы у одного снимка (Kufar) — порядок не трогаем.
function facesFirst(urls) {
  const list = (urls || []).map((url, i) => ({ url, i, n: parseInt((String(url).match(/_(\d+)\.[a-z]+(?:\?.*)?$/i) || [])[1], 10) }));
  if (list.some((x) => Number.isNaN(x.n))) return urls || [];
  return list.sort((a, b) => a.n - b.n || a.i - b.i).map((x) => x.url);
}

// Сохраняет фото лота в папку месяца окончания торгов (endedAt; нет — текущий месяц); возвращает относительные пути
// (уже сохранённые — не перекачивает)
async function saveLotPhotos(externalId, urls, existing = [], endedAt = null) {
  const files = [...(existing || [])];
  const want = facesFirst(urls).slice(0, PER_LOT);
  const month = monthDir(endedAt || new Date());
  for (let i = 0; i < want.length; i++) {
    const rel = `${month}/${externalId}_${i + 1}${path.extname(new URL(want[i]).pathname) || '.jpg'}`;
    if (files.some((f) => path.basename(f) === path.basename(rel))) continue;
    try {
      await download(want[i], path.join(DIR, rel));
      files.push(rel);
    } catch (err) {
      console.warn(`  [Photos] ${externalId} #${i + 1}: ${err.message}`);
    }
  }
  return files;
}

function removeLotPhotos(files) {
  for (const rel of files || []) {
    try { fs.unlinkSync(path.join(DIR, rel)); } catch { /* уже нет */ }
  }
}

// Фото лота из архива (бот присылает их по 📷 у похожей продажи): абсолютные пути, папки месяцев — с новых.
// По диску, а не по coin_lots.photo_files: лот ведут несколько мониторов, файлы записаны не у каждого
function archived(externalId) {
  if (!fs.existsSync(DIR)) return [];
  const prefix = `${externalId}_`;
  for (const month of fs.readdirSync(DIR).sort().reverse()) {
    let names;
    try { names = fs.readdirSync(path.join(DIR, month)); } catch { continue; } // не папка
    const own = names.filter((f) => f.startsWith(prefix)).sort();
    if (own.length) return own.map((f) => path.join(DIR, month, f));
  }
  return [];
}

// Общий объём папки и список файлов (путь относительно DIR, размер, mtime)
function inventory() {
  const out = [];
  if (!fs.existsSync(DIR)) return { bytes: 0, files: out };
  for (const month of fs.readdirSync(DIR)) {
    const mp = path.join(DIR, month);
    if (!fs.statSync(mp).isDirectory()) continue;
    for (const f of fs.readdirSync(mp)) {
      const st = fs.statSync(path.join(mp, f));
      if (st.isFile()) out.push({ rel: `${month}/${f}`, bytes: st.size, mtime: st.mtimeMs, externalId: f.split('_')[0] });
    }
  }
  return { bytes: out.reduce((s, f) => s + f.bytes, 0), files: out };
}

// Удерживает папку в лимите. keepIds — лоты, чьи фото ценны (проданные): удаляются последними.
// Возвращает { bytes, removed, removedIds }.
function enforceLimit(keepIds = new Set()) {
  const inv = inventory();
  const limit = MAX_MB * 1024 * 1024;
  const removedIds = new Set();
  let bytes = inv.bytes, removed = 0;
  if (bytes <= limit) return { bytes, removed, removedIds };
  const order = [...inv.files].sort((a, b) => (keepIds.has(a.externalId) - keepIds.has(b.externalId)) || (a.mtime - b.mtime));
  for (const f of order) {
    if (bytes <= limit * 0.9) break; // освобождаем с запасом, чтобы не чистить каждый цикл
    try { fs.unlinkSync(path.join(DIR, f.rel)); bytes -= f.bytes; removed++; removedIds.add(f.externalId); } catch { /* ignore */ }
  }
  for (const month of fs.existsSync(DIR) ? fs.readdirSync(DIR) : []) {
    const mp = path.join(DIR, month);
    try { if (fs.statSync(mp).isDirectory() && !fs.readdirSync(mp).length) fs.rmdirSync(mp); } catch { /* ignore */ }
  }
  return { bytes, removed, removedIds };
}

// ---- Фото лота для оценки по фото (бот, ответ «фото» на карточку) ----

// Объявление Kufar со своей страницы: __NEXT_DATA__ → adView.data — описание (body) и галерея gallery.images
// (полноразмерные снимки самого объявления; в других местах страницы — фото похожих). Частые запросы Kufar
// ограничивает — вызывающий держит паузу между ними.
async function kufarItem(itemUrl) {
  const res = await fetch(itemUrl, { headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'ru' }, signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`Kufar ${res.status}`);
  const m = (await res.text()).match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) throw new Error('Kufar: на странице нет данных объявления (снято или доступ ограничен)');
  const data = JSON.parse(m[1]).props?.initialState?.adView?.data || {};
  const g = data.gallery;
  const images = (Array.isArray(g) ? g : g && Array.isArray(g.images) ? g.images : []).filter((u) => typeof u === 'string');
  return { images, body: typeof data.body === 'string' ? data.body : '' };
}
const kufarGallery = async (itemUrl) => (await kufarItem(itemUrl)).images;

// Тип снимка по первым байтам: площадки отдают PNG с заголовком image/jpeg, а API модели такое несовпадение отклоняет
function imageType(buf, header) {
  if (buf[0] === 0x89 && buf.toString('ascii', 1, 4) === 'PNG') return 'image/png';
  if (buf.toString('ascii', 0, 3) === 'GIF') return 'image/gif';
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  const type = String(header || '').split(';')[0];
  return /^image\/(png|webp|gif)$/.test(type) ? type : 'image/jpeg';
}

// Все фото лота (до max) как { data: base64, mediaType } для coins/vision.js: ay.by — галерея из базы (650 px),
// Kufar — со страницы объявления. Битые снимки пропускаются.
async function lotImages(lot, max = 10) {
  const urls = (lot.source === 'kufar' ? await kufarGallery(lot.url) : lot.photos || []).slice(0, max);
  const images = [];
  for (const url of urls) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(30000) });
      if (!res.ok) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (!buf.length || buf.length > 5 * MAX_FILE_BYTES) continue;
      images.push({ data: buf.toString('base64'), mediaType: imageType(buf, res.headers.get('content-type')) });
    } catch { /* следующий снимок */ }
  }
  return images;
}

module.exports = { kufarItem, kufarGallery, lotImages, imageType, DIR, MAX_MB, PER_LOT, compression: sharp ? `${WIDTH}px q${QUALITY}` : null, monthDir, facesFirst, saveLotPhotos, removeLotPhotos, archived, inventory, enforceLimit };
