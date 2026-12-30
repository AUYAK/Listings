// Сколько чистого металла в монете, которой нет в таблицах coins/metal.js и вес которой не написан в лоте
// (современные памятные и инвестиционные разных стран: «240 франков Конго 2013 серебро», «1 доллар Ниуэ 2015»).
// Без веса нет стоимости металла, а значит, нет и повода прислать лот — такие лоты раньше молча пропадали.
// Цепочка: кэш → наша база (такая же монета, у которой вес был в тексте лота) → Numista (вес × проба, кандидаты
// по номиналу и году должны совпасть) → модель по тексту лота (только known и confidence high/medium; в карточке
// пометка «проверьте вес»). Ответ и «не нашли» кэшируются в listings.coin_catalog (source='content').
// COINS_CONTENT_LOOKUP=0 — выключить Numista и модель (наша база работает всегда).
const { pool } = require('../store');
const numista = require('./numista');
const vision = require('./vision');
const { fineContent, purityBasis, basisPurity } = require('./metal');

const LOOKUP = process.env.COINS_CONTENT_LOOKUP !== '0';
const MODEL_PER_DAY = parseInt(process.env.COINS_CONTENT_MODEL_PER_DAY || '100', 10); // предел запросов к модели в сутки
const MISS_TTL_DAYS = 180; // «не нашли» — спросить снова через полгода: модель ответит то же, тип в Numista появляется редко
// Модель спрашиваем только о монетах с годом от 1800. О чеканке до 1800 и о лотах без года она отвечала «не знаю»
// в 96% случаев (412 вопросов из 730 за 16–21.12.2026, ответов 17, карточек по ним ни одной), а вес металла там цену
// не решает: полугрош, денарий, солид. Наша база и Numista работают для всех.
const MODEL_FROM_YEAR = 1800;
const modelWorthAsking = (parsed) => Boolean(parsed && parsed.year >= MODEL_FROM_YEAR);
const memo = new Map();   // ключ → { at, content } — чтобы не ходить в базу на каждый лот
const MEMO_MS = 3600e3;
let modelDay = '', modelCalls = 0;

// Нужно ли искать: драгметалл, одна монета, а таблицы и текст лота веса не дали
const needsLookup = (parsed) => Boolean(parsed && parsed.isPrecious && !parsed.weight && !parsed.slab
  && !(parsed.flags || []).some((f) => f === 'копия' || f === 'не монета' || f === 'несколько монет') && !fineContent(parsed));

// Ключ кэша: страна + номинал + год, если всё известно; иначе — нормализованный заголовок
function cacheKey(parsed, title) {
  const w = parsed.world;
  if (w && w.country && parsed.year) return `content|${parsed.metal}|${w.country}|${w.unit}|${w.value}|${parsed.year}`;
  const norm = String(title || '').toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\d]+/gu, ' ').trim().slice(0, 120);
  return norm ? `content|${parsed.metal}|${norm}` : null;
}

// Ответ кэша общий на страну, номинал и год, а модель назвала в нём монету того лота, о котором спрашивали: у талера
// Ганновера 1866 карточка писала «Пруссия, Победа в войне». Другому лоту — только вес и проба, без чужого названия
function forTitle(content, fromTitle, title, parsed) {
  if (!content || !/^по модели:/.test(content.basis || '') || fromTitle === String(title || '').slice(0, 300)) return content;
  const m = content.basis.match(/[\d,.]+ г × проба \d+(?: \(билон\))?/);
  return { ...content, basis: `по модели, вес другого лота «${parsed.denomination || 'тот же номинал'} ${parsed.year || ''}»${m ? `: ${m[0]}` : ''} — проверьте вес` };
}

async function fromCache(key, title, parsed) {
  const res = await pool.query(`SELECT title, raw, fetched_at FROM listings.coin_catalog WHERE type_key = $1 AND source = 'content'`, [key]);
  const r = res.rows[0];
  if (!r || !r.raw) return undefined;
  // вес Numista от монеты другой страны (до 27.12.2026 страну не сверяли): спросим заново
  if (/^по Numista/.test(r.raw.basis || '') && !numista.sameIssuer(parsed.world && parsed.world.country, r.raw.basis.replace(/^по Numista:\s*/, ''))) return undefined;
  if (r.raw.none && Date.now() - new Date(r.fetched_at).getTime() > MISS_TTL_DAYS * 86400e3) return undefined;
  return r.raw.none ? null : forTitle({ fineGrams: Number(r.raw.fineGrams), basis: r.raw.basis }, r.title, title, parsed);
}

async function saveCache(key, title, content, extra = {}) {
  await pool.query(
    `INSERT INTO listings.coin_catalog (type_key, source, title, prices, raw, fetched_at)
     VALUES ($1, 'content', $2, '{}'::jsonb, $3, NOW())
     ON CONFLICT (type_key, source) DO UPDATE SET title = EXCLUDED.title, raw = EXCLUDED.raw, fetched_at = NOW()`,
    [key, String(title || '').slice(0, 300), JSON.stringify(content ? { ...content, ...extra } : { none: true, ...extra })]
  );
}

// Наша база: та же страна, номинал и год, вес из текста другого лота (parse.contentFrom). Самый частый вес.
async function fromOurBase(parsed) {
  const w = parsed.world;
  if (!w || !w.country || !parsed.year) return null;
  const res = await pool.query(
    `SELECT (a.parsed->'content'->>'fineGrams')::numeric AS g, count(*)::int AS n
     FROM listings.coin_lots a
     WHERE a.parsed->>'metal' = $1 AND a.parsed->'world'->>'country' = $2 AND a.parsed->'world'->>'unit' = $3
       AND (a.parsed->'world'->>'value')::numeric = $4 AND a.parsed->>'year' = $5
       AND jsonb_typeof(a.parsed->'content') = 'object'
     GROUP BY 1 ORDER BY 2 DESC LIMIT 2`,
    [parsed.metal, w.country, w.unit, w.value, String(parsed.year)]
  );
  const [top, second] = res.rows;
  if (!top || !(Number(top.g) > 0)) return null;
  if (second && second.n >= top.n) return null; // два веса поровну — под номиналом разные монеты
  return { fineGrams: Number(top.g), basis: `по нашей базе (${top.n} лот${top.n === 1 ? '' : top.n < 5 ? 'а' : 'ов'} с весом в описании)` };
}

async function fromModel(parsed, title, description) {
  if (!vision.enabled()) return null;
  const day = new Date().toISOString().slice(0, 10);
  if (day !== modelDay) { modelDay = day; modelCalls = 0; }
  if (modelCalls >= MODEL_PER_DAY) return undefined; // предел на сегодня — не кэшировать как «не нашли»
  modelCalls++;
  const r = await vision.askContent(title, description);
  const a = r.result;
  console.log(`  [Вес] модель: «${title.slice(0, 70)}» → ${a.known ? `${a.fine_g} г (${a.weight_g} г × ${a.purity}, ${a.confidence})` : 'не знает'} · ${a.note.slice(0, 80)} · ≈ $${r.costUsd != null ? r.costUsd.toFixed(4) : '?'}`);
  if (!a.known || a.confidence === 'low' || a.metal !== parsed.metal) return null;
  // проба по модели против пробы в лоте — до расчёта: без веса монеты в ответе её нет в пояснении для fitsGross
  if (parsed.statedPurity && a.purity > 0 && Math.abs(a.purity - parsed.statedPurity) / parsed.statedPurity > 0.15) {
    console.log(`  [Вес] модель: проба ${a.purity}, в лоте ${parsed.statedPurity} — ответ не берём`);
    return null;
  }
  const fine = a.fine_g > 0 ? a.fine_g : a.weight_g * a.purity;
  if (!(fine >= 0.3 && fine <= 1100)) return null;
  // вес × проба должны сходиться с чистым весом — иначе ответ невнятный
  if (a.weight_g > 0 && a.purity > 0 && Math.abs(a.weight_g * a.purity - fine) / fine > 0.05) return null;
  // вес монеты в поле лота («Вес монеты: 13 г») сильно другой — модель узнала не ту монету серии
  // (10 евро «Гарри Поттер» 2021: модель 22,2 г × 900, в лоте 13 г, на деле 17 г × 333)
  if (parsed.statedGross > 0 && a.weight_g > 0 && Math.abs(a.weight_g - parsed.statedGross) / parsed.statedGross > 0.2) {
    console.log(`  [Вес] модель: ${a.weight_g} г, в лоте ${parsed.statedGross} г — не сходится, ответ не берём`);
    return null;
  }
  const how = a.weight_g > 0 && a.purity > 0 ? `, ${purityBasis(a.weight_g, a.purity)}` : '';
  return { fineGrams: Math.round(fine * 100) / 100, basis: `по модели: ${a.coin}${how} — проверьте вес`, guess: true };
}

// Ответ источника должен сходиться с лотом, иначе это другая монета (и из кэша тоже не берём):
// проба в пояснении не дальше 15% от пробы, написанной продавцом («1 песо 1960 серебро проба 100», модель — проба 1000);
// чистого металла не больше веса монеты × пробу («500 форинтов 1984 - 28 г серебро», а в базе 31,1 г)
function fitsGross(parsed, content, source) {
  if (!content) return true;
  const sp = parsed.statedPurity;
  const cp = basisPurity(content.basis);
  if (sp && cp && Math.abs(cp - sp) / sp > 0.15) {
    console.log(`  [Вес] ${source}: проба ${Math.round(cp * 1000)}, в лоте ${Math.round(sp * 1000)} — не берём`);
    return false;
  }
  if (!(parsed.statedGross > 0)) return true;
  const max = parsed.statedGross * (sp || 1);
  if (content.fineGrams <= max * 1.01) return true;
  console.log(`  [Вес] ${source}: ${content.fineGrams} г чистого больше, чем ${parsed.statedGross} г${sp ? ` × проба ${Math.round(sp * 1000)}` : ' (вес монеты)'} — не берём`);
  return false;
}

// { fineGrams, basis } или null. Ошибки источников не роняют оценку: шаг пропускается.
async function resolveContent(parsed, title, description = '') {
  if (!needsLookup(parsed) || !title) return null;
  const key = cacheKey(parsed, title);
  if (!key) return null;
  const m = memo.get(key);
  if (m && Date.now() - m.at < MEMO_MS && fitsGross(parsed, m.content, 'память')) return forTitle(m.content, m.title, title, parsed);
  const remember = (content) => { memo.set(key, { at: Date.now(), content, title: String(title).slice(0, 300) }); return content; };

  const cached = await fromCache(key, title, parsed).catch(() => undefined);
  if (cached !== undefined && fitsGross(parsed, cached, 'кэш')) return remember(cached);

  const base = await fromOurBase(parsed).catch((err) => { console.warn(`  [Вес] база: ${err.message}`); return null; });
  if (base && fitsGross(parsed, base, 'база')) { await saveCache(key, title, base, { via: 'base' }).catch(() => {}); return remember(base); }
  if (!LOOKUP) return remember(null);

  let nm = await numista.contentFor(parsed).catch((err) => { console.warn(`  [Вес] Numista: ${err.message}`); return undefined; });
  if (nm && !fitsGross(parsed, nm, 'Numista')) nm = null;
  if (nm) { await saveCache(key, title, nm, { via: 'numista' }).catch(() => {}); return remember(nm); }

  const ask = modelWorthAsking(parsed);
  const ai = !ask ? null : await fromModel(parsed, title, description).then((r) => (r && !fitsGross(parsed, r, 'модель') ? null : r))
    .catch((err) => { console.warn(`  [Вес] модель: ${err.message}`); return undefined; });
  if (ai) { await saveCache(key, title, ai, { via: 'model' }).catch(() => {}); return remember(ai); }
  if (ai === undefined || nm === undefined) return null; // сбой или предел — спросим в следующий раз, не кэшируем
  await saveCache(key, title, null, { via: ask ? 'none' : 'skip' }).catch(() => {}); // skip — модель не спрашивали
  return remember(null);
}

module.exports = { resolveContent, needsLookup, modelWorthAsking, cacheKey, fitsGross, forTitle };
