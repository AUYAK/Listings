// Справочник типов монет и разбор ленты новых лотов по нему (coins.js scanFeed).
// Раньше лента открывала лот, только если серебро или золото названо в заголовке или в характеристиках; монета без
// слова о металле отсеивалась молча. Теперь сначала определяется монета — страна + номинал + год (ключ), — и по ключу
// справочник (listings.coin_type_metals) говорит, из чего такие монеты чеканили: never — драгоценных не было, always — все
// драгоценные, mixed — были и те и другие, unknown — модель не знает. Спрашиваем модель один раз на ключ
// (COINS_TYPE_REF=1), ответ хранится навсегда.
// Справочник лоты только добавляет: что лента брала по слову или по полю продавца, берётся как раньше.
// На слово справочнику бот не верит (22.12.2026 он назвал серебром «Сан-Марино 1000 лир 2000», а они бывают
// биметаллическими): лот без металла от продавца попадает в мониторы серебра и золота только после сверки — по полям
// лота (диаметр и вес против вариантов), а где поля молчат, по фото (COINS_TYPE_PHOTO=1): модель выбирает вариант из
// списка справочника. Что стало с каждым новым лотом ленты и почему — в listings.coin_feed_log.
// Нужна миграция 022; без таблиц модуль выключен и лента работает как раньше.
const { pool } = require('../store');
const vision = require('./vision');
const photos = require('./photos');
const { purityBasis, fineContent, tableContent } = require('./metal');
const { mutedLand, notifyBlocker } = require('./parse');
const { needsLookup } = require('./content');
const { isBase } = require('./base-coins');
const { TERRITORIES, COUNTRIES, norm, pick, landOf, named } = require('./lands');

const REF = process.env.COINS_TYPE_REF === '1';
// Лимитов по штукам нет (0 или пусто; с 22.12.2026, до этого 150 ключей и 60 фото в сутки): ключ спрашивается один раз,
// поэтому расход падает сам, когда справочник наполняется. Предохранитель — доллары в сутки на справочник и фото вместе
// (COINS_TYPE_USD_PER_DAY, 0 — без него): первые сутки справочника стоили ≈ $0,7.
const perDay = (v, def) => parseFloat(v || def) || Infinity;
const REF_PER_DAY = perDay(process.env.COINS_TYPE_REF_PER_DAY, '0');
const PHOTO = process.env.COINS_TYPE_PHOTO === '1';
const PHOTO_PER_DAY = perDay(process.env.COINS_TYPE_PHOTO_PER_DAY, '0');
const USD_PER_DAY = perDay(process.env.COINS_TYPE_USD_PER_DAY, '3');
const capText = (n, what) => (n === Infinity ? 'без лимита' : `до ${n} ${what} в сутки`);
const FROM_YEAR = 1800;   // раньше — «не знаю» почти всегда (как у вопроса о весе, coins/content.js), и металл там обычно в заголовке
const BATCH = 10;         // ключей в одном вопросе
const WAIT_MAX = 3000;    // карточек в ожидании справочника
const LOG_DAYS = 120;
const SKIP_FLAGS = ['копия', 'не монета', 'несколько монет', 'часть монеты'];
// разменные единицы: с 1970 года из серебра для обращения их не чеканили нигде, а монеты в 1–2 единицы — с 1900 года
// (серебряный грош Пруссии кончился в 1873). Серебряный пруф в наборах повторяет рисунок ходячей монеты и без слов «пруф»,
// «капсула» или «серебро» в лоте не отличим — о таких ключах справочник не спрашиваем. Сверено с базой 22.12.2026:
// все серебряные лоты под этим правилом — пруф того же рисунка, и металл в них назвал продавец
const MINOR = new Set(['цент', 'евроцент', 'пенни', 'пенс', 'сантим', 'сен', 'эре', 'грош', 'сентимо', 'сентаво', 'сентесимо', 'копейка',
  'лепта', 'стотинка', 'бан', 'геллер', 'филлер', 'агора', 'филс', 'пайс', 'мунгу', 'тийин', 'тетри', 'раппен', 'цзяо', 'киндарка', 'липа', 'пфенниг']);
const PROOF = /пруф|proof|(?<!\p{L})pp(?!\p{L})|капсул|сертификат|футляр|коробк|полированн/iu;

// Номиналы, которых нет в разборе заголовка (coins/parse.js WORLD_UNITS): [единица, слово]. Только для ключа.
const UNITS = [
  ['евроцент', 'евро\\s*цент\\p{L}*|euro\\s*cents?'], ['динар', 'динар\\p{L}*'], ['драхма', 'драхм\\p{L}*'], ['лепта', 'лепт\\p{L}*'],
  ['лев', 'лев(?:а|ов)?(?!\\p{L})'], ['стотинка', 'стотин\\p{L}*'], ['лей', 'ле(?:й|я|и|ев)(?!\\p{L})'], ['бан', 'бан(?:и|ь|ей)?(?!\\p{L})'],
  ['геллер', 'геллер\\p{L}*|халер\\p{L}*'], ['филлер', 'филлер\\p{L}*'], ['куруш', 'куруш\\p{L}*'], ['кирш', 'кирш\\p{L}*'],
  ['шекель', 'шекел\\p{L}*'], ['агора', 'агор\\p{L}*'], ['риал', 'ри[ая]л\\p{L}*'], ['дирхам', 'дирхам\\p{L}*'], ['филс', 'филс\\p{L}*'],
  ['вона', 'вон(?:а|ы)?(?!\\p{L})'], ['бат', 'бат(?:а|ов)?(?!\\p{L})'], ['донг', 'донг\\p{L}*'], ['пайс', 'пайс\\p{L}*'],
  ['боливар', 'боливар\\p{L}*'], ['соль', 'сол(?:ь|я|ей)(?!\\p{L})'], ['колон', 'колон(?:а|ов)?(?!\\p{L})'], ['кетсаль', 'кетсал\\p{L}*'],
  ['лемпира', 'лемпир\\p{L}*'], ['кордоба', 'кордоб\\p{L}*'], ['крузейро', 'крузейро'], ['сентесимо', 'сентесимо|чентезимо'],
  ['гуарани', 'гуарани'], ['квача', 'квач\\p{L}*'], ['найра', 'найр\\p{L}*'], ['ранд', 'р[аэ]нд(?:а|ов)?(?!\\p{L})'], ['мунгу', 'мунгу'],
  ['тийин', 'ти[йы]ин\\p{L}*|тыйын\\p{L}*'], ['сум', 'сум(?:а|ов)?(?!\\p{L})'], ['манат', 'манат\\p{L}*'], ['драм', 'драм(?:а|ов)?(?!\\p{L})'],
  ['тетри', 'тетри'], ['сом', 'сом(?:а|ов)?(?!\\p{L})'], ['раппен', 'раппен\\p{L}*'], ['афгани', 'афгани'], ['лек', 'лек(?:а|ов)?(?!\\p{L})'],
  ['киндарка', 'киндар\\p{L}*'], ['куна', 'кун(?:а|ы)?(?!\\p{L})'], ['липа', 'лип(?:а|ы)?(?!\\p{L})'], ['толар', 'толар\\p{L}*'], ['цзяо', 'цзяо'],
].map(([u, re]) => [u, new RegExp(`(?<![\\d.,/\\p{L}])(\\d+(?:[.,]\\d+)?|1\\s*\\/\\s*\\d{1,2})\\s*(?:${re})`, 'iu')]);


// Ключ монеты: { key, country, unit, value, year } или { why, … } — почему ключа нет, и то, что в лоте понятно. parsed — разбор заголовка,
// title и sectionPath — где искать страну и номинал, которых разбор не знает.
function typeOf(parsed, title, sectionPath = null) {
  if (!parsed) return { why: 'нет разбора' };
  const skip = SKIP_FLAGS.find((f) => (parsed.flags || []).includes(f));
  if (skip) return { why: skip };
  // раздел лота (на странице он известен) главнее заголовка: в заголовке страна бывает частью сюжета («Возвращение Гонконга»)
  const sec = norm(sectionPath), ttl = norm(title);
  const land = (sec && (pick(TERRITORIES, sec) || pick(COUNTRIES, sec))) || pick(TERRITORIES, ttl);
  const other = land || pick(COUNTRIES, ttl);
  let unit = null, value = null, country = null;
  // раздел у Ньюфаундленда канадский, а мелочь до 1947 года там серебряная
  const nfld = parsed.year <= 1947 && /ньюфаундленд/.test(ttl);
  if (parsed.denomKop != null) {
    // рубли и копейки: до 1992 года — Россия (Империя, СССР), если в лоте не названа другая страна; с 1992 года рубли
    // чеканят и Россия, и Беларусь, и Приднестровье — без страны в заголовке её даёт раздел на странице лота
    // (22.12.2026: «20 рублей 2026. Отец (Бацька)» за 500 р. — серебро Беларуси — шёл в справочник как Россия)
    unit = parsed.denomKop >= 100 ? 'рубль' : 'копейка';
    value = parsed.denomKop >= 100 ? parsed.denomKop / 100 : parsed.denomKop;
    country = other && other !== 'ГДР' ? other : parsed.year >= 1992 ? null : 'Россия';
  } else if (parsed.foreign) {
    ({ unit, value } = parsed.foreign);
    country = other === 'ГДР' ? 'ГДР' : 'Германия';
  } else if (parsed.world) {
    ({ unit, value } = parsed.world);
    // страна из слова валюты уступает той, что названа в заголовке: «Мальдивы 25 лари» — не Грузия, «Бруней 20 сен» — не Япония («5 грошей Российская Империя» остаются польскими)
    const byUnit = parsed.world.country;
    country = land || (byUnit && other && other !== 'Россия' && other !== byUnit && !named(byUnit, ttl) ? other : byUnit) || other || landOf(title, sectionPath);
  } else {
    const t = norm(title);
    for (const [u, re] of UNITS) {
      const m = t.match(re);
      if (!m) continue;
      unit = u;
      const frac = m[1].match(/^1\s*\/\s*(\d+)$/);
      value = frac ? 1 / parseInt(frac[1], 10) : parseFloat(m[1].replace(',', '.'));
      break;
    }
    country = other || landOf(title, sectionPath);
  }
  if (nfld && country === 'Канада') country = 'Ньюфаундленд';
  if (!unit || !(value > 0)) return { why: parsed.year ? 'номинал не разобран' : 'нет номинала и года', country: country || landOf(title, sectionPath), year: parsed.year || null };
  if (!parsed.year) return { why: 'нет года', country: country || landOf(title, sectionPath), unit, value: Math.round(value * 10000) / 10000 };
  if (parsed.year < FROM_YEAR) return { why: `до ${FROM_YEAR} года` };
  value = Math.round(value * 10000) / 10000;
  if (!country) return { why: 'нет страны', unit, value, year: parsed.year };
  return { key: `${country}|${unit}|${value}|${parsed.year}`, country, unit, value, year: parsed.year };
}

const smallWhy = (k) => (!MINOR.has(k.unit) ? null : k.value < 50 && k.year >= 1970 ? 'разменная монета после 1970 года'
  : k.value <= 2 && k.year >= 1900 ? 'мелкая разменная монета (1–2 единицы)' : null);
// title — заголовок лота: слова о пруфе или капсуле правило снимают (тогда решает справочник и фото)
const small = (k, title = '') => Boolean(smallWhy(k)) && !PROOF.test(title || '');

// ---- состояние процесса ----
const refs = new Map();       // ключ → { verdict, variants, base }
const decisions = new Map();  // номер лота → { metal: silver|gold|base|unknown, by, mark, fineGrams, basis }
const asking = new Map();     // ключ → { k, tries }: ждут вопроса к модели
const waiting = new Map();    // ключ → [карточки ленты]: ждут ответа справочника
const ready = [];             // карточки, которые ленте пора открыть: справочник ответил или фото подтвердило металл
const restored = [];          // карточки, которые ждали справочник, страницу или фото до перезапуска (из журнала)
// причины отсева, когда справочник или фото выключены: после включения такие лоты разбираются заново (load)
const OFF_REASONS = {
  ref: ['нет в справочнике (вопросы модели выключены)', 'страна не названа в заголовке (справочник пуст и выключен)'],
  photo: ['по справочнику может быть драгоценной; сверка по фото выключена'],
};
const photoJobs = [];
const queuedPhoto = new Set();
const used = { day: null, ref: 0, photo: 0, usd: 0, fuse: false };
let off = false, loaded = false, asksBusy = false, photoBusy = false, warned = false;

const MINSK = 3 * 3600e3;
const dayStart = (now = Date.now()) => new Date(Math.floor((now + MINSK) / 86400e3) * 86400e3 - MINSK);
function roll() {
  const d = dayStart().getTime();
  if (used.day !== d) { used.day = d; used.ref = 0; used.photo = 0; used.usd = 0; used.fuse = false; }
}
// таблиц нет (миграция 022 не применена) — модуль выключается, лента работает как раньше
function missing(err) {
  if (!err || err.code !== '42P01') return false;
  off = true;
  if (!warned) console.warn('  [Типы] нет таблиц справочника: примените migrations/022_coin_type_metals.sql. До этого разбор по справочнику выключен');
  warned = true;
  return true;
}

// ГДР, 10 и 20 марок: серебро и нейзильбер под одним номиналом и годом, а модель их путает — «всегда серебро» у 10 марок
// 1972 (Бухенвальд) и 20 марок 1983 (Маркс), и фото это «подтвердило» (25.12.2026, лоты 5041488361 и 5041603070).
// Поэтому серебряные выпуски перечислены здесь, и ответ модели по этим ключам не используется. 5 марок серебряными не
// были. 1966–1967 — проба 800, 1968–1979 — 625, с 1980 — 500; серебро 17 г / 31 мм и 20,9 г / 33 мм, нейзильбер 12 и 15 г
const GDR_SILVER = {
  10: { 1966: 'Шинкель', 1967: 'Кольвиц', 1968: 'Гутенберг', 1969: 'Бёттгер', 1970: 'Бетховен', 1971: 'Дюрер', 1972: 'Гейне', 1973: 'Брехт',
    1974: 'Каспар Давид Фридрих', 1975: 'Швейцер', 1976: 'Вебер', 1977: 'Герике', 1978: 'Либих', 1979: 'Фейербах', 1980: 'Шарнхорст', 1981: 'Гегель; 700 лет чеканки в Берлине',
    1982: 'Гевандхаус', 1983: 'Вагнер', 1984: 'Брем', 1985: 'Опера Земпера; Берлинский университет', 1986: 'Шарите', 1987: 'Берлинский театр', 1988: 'Гуттен',
    1989: 'Шадов', 1990: 'Фихте' },
  20: { 1966: 'Лейбниц', 1967: 'Гумбольдт', 1968: 'Маркс', 1969: 'Гёте', 1970: 'Энгельс', 1971: 'Люксембург и Либкнехт', 1972: 'Кранах', 1973: 'Бебель', 1974: 'Кант',
    1975: 'Бах', 1976: 'Вильгельм Либкнехт', 1977: 'Гаусс', 1978: 'Гердер', 1979: 'Лессинг', 1980: 'Аббе', 1981: 'Штейн', 1982: 'Цеткин', 1983: 'Лютер', 1984: 'Гендель',
    1985: 'Арндт', 1986: 'братья Гримм', 1987: 'печать Берлина', 1988: 'Цейс', 1989: 'Мюнцер', 1990: 'Шлютер' },
};
const GDR_BASE = { '10|1972': 'Бухенвальд', '10|1973': 'фестиваль молодёжи', '10|1974': '25 лет ГДР', '10|1975': 'Варшавский договор', '10|1976': 'армия ГДР',
  '10|1978': 'Интеркосмос', '10|1981': 'армия ГДР', '10|1983': 'боевые группы', '10|1985': '40 лет освобождения', '10|1986': 'Тельман', '10|1988': 'спорт',
  '10|1989': '40 лет ГДР; СЭВ', '10|1990': '1 мая', '20|1971': 'Тельман; Генрих Манн', '20|1972': 'Шиллер; Вильгельм Пик', '20|1973': 'Гротеволь',
  '20|1979': '30 лет ГДР', '20|1983': 'Карл Маркс', '20|1990': 'Бранденбургские ворота' };
// Ключи, которые знаем сами: сильнее ответа модели
const FIXED = new Map();
for (const [value, years] of Object.entries(GDR_SILVER)) {
  for (const [year, marks] of Object.entries(years)) {
    const size = value === '10' ? { weight_g: 17, diameter_mm: 31 } : { weight_g: 20.9, diameter_mm: 33 };
    const base = GDR_BASE[`${value}|${year}`];
    FIXED.set(`ГДР|марка|${value}|${year}`, {
      verdict: 'mixed',
      variants: marks.split('; ').map((mark) => ({ mark, metal: 'silver', fineness: year < 1968 ? 800 : year < 1980 ? 625 : 500, ...size, same_design: false })),
      base: { mark: `нейзильбер (без серебра)${base ? `: ${base}` : ''}`, weight_g: value === '10' ? 12 : 15, diameter_mm: size.diameter_mm },
    });
  }
}
// Марки ФРГ и ГДР в заголовке без страны («10 марок 1989») получают один ключ «Германия»: под ним и серебро ФРГ любой темы,
// и монеты ГДР. Ответ модели перечислял одну-две темы, и остальное серебро фото отсеивало (26.12.2026: «800 лет Гамбургу»,
// «Гутенберг»). ФРГ: 5 марок до 1974 года и памятные до 1979 — проба 625, 11,2 г; 10 марок 1972 и 1987–1997 — 625,
// 1998–2001 — 925, 15,5 г
const FRG_5 = { 1975: 'Швейцер; Эберт; охрана памятников', 1976: 'Гриммельсгаузен', 1977: 'Гаусс; Клейст', 1978: 'Штреземан; Нейман', 1979: 'Археологический институт' };
const frg = (mark, value, year) => ({ mark, metal: 'silver', fineness: value === 10 && year >= 1998 ? 925 : 625, ...(value === 10 ? { weight_g: 15.5, diameter_mm: 32.5 } : { weight_g: 11.2, diameter_mm: 29 }), same_design: false });
for (let year = 1951; year <= 1979; year++) {
  const all = year <= 1974;
  FIXED.set(`Германия|марка|5|${year}`, { verdict: 'mixed', variants: [frg(all ? 'ФРГ, любая: обычная с орлом или памятная' : `ФРГ, памятная: ${FRG_5[year]}`, 5, year)],
    base: { mark: all ? 'монета ГДР' : 'обычная монета ФРГ с орлом; монета ГДР', weight_g: 0, diameter_mm: 0 } });
}
for (let year = 1966; year <= 2001; year++) {
  const gdr = FIXED.get(`ГДР|марка|10|${year}`);
  const own = year === 1972 || year >= 1987 ? [frg('ФРГ, памятная, любая тема', 10, year)] : [];
  if (own.length || gdr) FIXED.set(`Германия|марка|10|${year}`, { verdict: gdr ? 'mixed' : 'always', variants: [...own, ...(gdr ? gdr.variants.map((v) => ({ ...v, mark: `ГДР: ${v.mark}` })) : [])], base: gdr ? gdr.base : null });
  const g20 = FIXED.get(`ГДР|марка|20|${year}`);
  if (g20) FIXED.set(`Германия|марка|20|${year}`, g20);
}
// 3 рубля Банка России: 1992–1995 — серебро (34,56 г × 900, 39 мм) и мельхиор (14,35 г, 33 мм), с 1996 года только серебро.
// Модель считала серебряными все, и фото «подтвердило» «Вену» и «Капитуляцию» 1995 года (26.12.2026)
for (let year = 1992; year <= 1995; year++) {
  FIXED.set(`Россия|рубль|3|${year}`, { verdict: 'mixed', variants: [{ mark: 'памятная серебряная: архитектура, балет, история', metal: 'silver', fineness: 900, weight_g: 34.56, diameter_mm: 39, same_design: false }],
    base: { mark: 'мельхиор: космос, Чудское озеро, Северный конвой, август 1991 и монеты к 50-летию Победы (битвы, освобождение городов, капитуляция)', weight_g: 14.35, diameter_mm: 33 } });
}
for (let year = 1996; year <= 2030; year++) {
  FIXED.set(`Россия|рубль|3|${year}`, { verdict: 'always', variants: [{ mark: 'памятная серебряная Банка России', metal: 'silver', fineness: 900, weight_g: 34.56, diameter_mm: 39, same_design: false }], base: null });
}
const fixRefs = () => { for (const [k, v] of FIXED) refs.set(k, v); };
// Решение по фото, принятое по старому ответу модели: такого серебряного варианта у ключа нет — решаем заново
// (у «Германии» темы ФРГ и ГДР теперь записаны общими словами: старое «серебро» 10 марок 1972 «Олимпиада» остаётся верным)
// Обратный случай: до 26.12.2026 «не драгоценная» у марок без страны значила и «такой темы нет в списке» — это забываем
const staleDecision = (key, d) => FIXED.has(key) && d.by === 'фото' && (d.metal === 'silver'
  ? /^(?:ГДР|Россия)\|/.test(key) && !d.offList && !FIXED.get(key).variants.some((v) => v.mark === d.mark)
  : d.metal === 'base' && !(d.v >= 2) && key.startsWith('Германия|'));

// ---- где вопрос модели не нужен ----
// Справочник и фото — только для лотов, в которых бот не уверен (решение пользователя 26.12.2026: из 352 проверок по фото
// 125 ушли на обычные 2 и 25 рублей, ещё десятки — на доллары с президентами и одинаковые лоты одного продавца).
// Слова о пруфе или капсуле (PROOF) эти правила снимают.
const SURE_THEMES = [
  // с 2007 года доллары с президентами, с 2000-го Сакагавея и коренные американцы, с 2018-го «Инновации» — латунь
  [(k) => k.country === 'США' && k.unit === 'доллар' && k.value === 1 && k.year >= 2000, /президент|сакагав|инноваци|коренны\p{L}*\s+(?:америк|индей)/u],
  [(k) => k.country === 'США' && k.unit === 'доллар' && k.value === 1 && k.year >= 1979 && k.year <= 1999, /(?:сьюзен|сюзан)\p{L}*\s+(?:б\.?\s*)?(?:энтони|антони)/u],
  // 10 гривен о Вооружённых силах и областях — цинк и сталь
  [(k) => k.country === 'Украина' && k.unit === 'гривна' && k.value === 10 && k.year >= 2018, /вооруж|(?<!\p{L})(?:всу|зсу|пво)(?!\p{L})|сухопутн|десантн|территориальн\p{L}*\s+оборон|логистик|медицинск\p{L}*\s+сил|национальн\p{L}*\s+гварди|пограничн|служб\p{L}*\s+транспорт|страже\s+жизни|павших\s+защитник|област[ьи](?!\p{L})/u],
  [(k) => k.country === 'Россия' && k.unit === 'рубль' && k.value === 3 && k.year >= 1992 && k.year <= 1995,
    /космос|чудск|северн\p{L}*\s+конво|демократическ\p{L}*\s+сил|сталинград|волг|курск|киев|ленинград|севастопол|втор\p{L}*\s+фронт|партизан|белград|варшав|будапешт|кенигсберг|(?<!\p{L})вен[аыуе](?!\p{L})|берлин|праг|капитуляц|квантун|маньчжур|эльб/u],
];
// Годы, когда Банк России чеканил номинал из недрагоценного металла. В остальные годы он бывал только памятным серебряным
// или золотым («2 рубля 1995 Есенин», «25 рублей 2005»), и такой лот проверяется как обычно
const RU_BASE = { 1: (y) => y <= 1993 || y >= 1997, 2: (y) => y >= 1997, 5: (y) => y <= 1993 || y >= 1997, 10: (y) => y <= 1993 || y >= 2000, 20: (y) => y <= 1993, 25: (y) => y >= 2011, 50: (y) => y <= 1994 || y >= 2024, 100: (y) => y <= 1993 };
// Серебряные темы тех же лет: «Красная книга» 1 рубль, 2 рубля «к 200-летию со дня рождения» (кроме Гагарина 2001 и 1812 года)
const ruSilver = (k, t) => (k.value === 1 && /красн\p{L}*\s+книг/u.test(t)) || (k.value === 2 && ![2001, 2012].includes(k.year) && /рожден/u.test(t));
// Почему спрашивать не о чем: причина отсева или null
function sureWhy(k, title = '') {
  if (PROOF.test(title || '')) return null;
  const t = norm(title);
  if (k.country === 'Россия' && k.unit === 'рубль' && k.year >= 1992 && RU_BASE[k.value] && RU_BASE[k.value](k.year) && !ruSilver(k, t)) return 'современная Россия: обычная монета, металл не назван';
  if (SURE_THEMES.some(([f, re]) => f(k) && re.test(t))) return 'тема в заголовке: недрагоценный выпуск';
  // ответ справочника главнее таблицы: он знает памятные выпуски года
  const ref = refs.get(k.key);
  return (!ref || ref.verdict === 'unknown') && isBase(k) ? 'таблица: драгоценной такой монеты не было' : null;
}
// Серебра в монете меньше 1,5 г (≈ 6 р.: британские 3 пенса, 10 центов оккупации), а бывает она и без серебра — фото не нужно
const TINY_FINE = 1.5;
function tinyWhy(ref) {
  if (!ref || ref.verdict !== 'mixed') return null;
  const vs = (ref.variants || []).filter((v) => !v.same_design);
  return vs.length && vs.every((v) => v.metal === 'silver' && v.weight_g > 0 && v.fineness > 0 && (v.weight_g * v.fineness) / 1000 < TINY_FINE) ? 'серебра в такой монете меньше 1,5 г' : null;
}

// Ответы по фото, которые можно повторить: ключ → [{ words, plain, seller, price, d }]
const answers = new Map();
const COMMON = /^(?:год|монет|серия|серии|тираж|состоя|возмож|обмен|торг|цена|штук|редк|отлич|холдер|минтмарк|республик|королевств|вторая|юбилейн|памятн|биметалл|красив|крупн|коллекц|werty|лот|фото|блеск|елизавет|импери|распродаж|посмотр|смотри|други|сторгуй|предлож|свою|всего)/u;
// Слова темы: без страны, номинала и общих слов; по пять первых букв («пояс Гайавата» = «пояса Гайаваты»)
function themeWords(k, title) {
  const re = (COUNTRIES.find(([c]) => c === k.country) || TERRITORIES.find(([c]) => c === k.country) || [])[1];
  const unit = String(k.unit || '').slice(0, 4);
  return new Set((norm(title).match(/\p{L}{4,}/gu) || []).filter((w) => !COMMON.test(w) && !w.startsWith(unit) && !(re && re.test(w))).map((w) => w.slice(0, 5)));
}
const plainTitle = (title) => norm(title).replace(/[^\p{L}\d]+/gu, ' ').trim();
const nick = (s) => norm(s).trim();
function remember(key, title, seller, price, d) {
  if (!key || d.by !== 'фото' || !['silver', 'gold', 'base'].includes(d.metal)) return;
  const [country, unit] = key.split('|');
  if (!answers.has(key)) answers.set(key, []);
  answers.get(key).push({ words: themeWords({ country, unit }, title), plain: plainTitle(title), seller: nick(seller), price: Number(price) || 0, d });
}
// Та же монета уже проверена по фото: та же тема (два слова и больше, одна целиком входит в другую) или экземпляры одного
// продавца — тот же заголовок и та же цена «купить сейчас». Одного заголовка мало: «10 марок 1989» у продавца бывают
// разными монетами, поэтому для ключей своей таблицы и для аукционов нужна тема. Ответы расходятся — решает новое фото.
function recall(k, title, { seller = null, price = null, saleType = null } = {}) {
  if (PROOF.test(title || '')) return null;
  const list = answers.get(k.key);
  if (!list) return null;
  const words = themeWords(k, title), plain = plainTitle(title), who = saleType === 'buy_now' && !FIXED.has(k.key) && Number(price) > 0 ? nick(seller) : '';
  const same = list.filter((a) => {
    if (who && a.seller === who && a.plain === plain && a.price === Number(price)) return true;
    const [s, l] = a.words.size <= words.size ? [a.words, words] : [words, a.words];
    return s.size >= 2 && [...s].every((w) => l.has(w));
  });
  if (!same.length || same.some((a) => a.d.metal !== same[0].d.metal)) return null;
  const { usd, model, ...d } = same[same.length - 1].d;
  return { ...d, by: 'фото такой же монеты' };
}

async function load() {
  if (loaded || off) return;
  try {
    const t = await pool.query('SELECT type_key, verdict, variants, base FROM listings.coin_type_metals');
    for (const r of t.rows) refs.set(r.type_key, { verdict: r.verdict, variants: r.variants || [], base: r.base || null });
    fixRefs();
    const d = await pool.query(`SELECT external_id, type_key, title, seller, price, decided, detail FROM listings.coin_feed_log WHERE decided IS NOT NULL AND updated_at > now() - interval '${LOG_DAYS} days' ORDER BY updated_at`);
    for (const r of d.rows) {
      const known = { ...(r.detail || {}), metal: r.decided };
      if (staleDecision(r.type_key, known)) continue;
      decisions.set(String(r.external_id), known);
      // «не драгоценная» у ключа, где серебро бывает всегда, до 26.12.2026 могло значить «темы нет в списке»: не повторяем
      const ref = refs.get(r.type_key);
      if (known.metal !== 'base' || known.v >= 2 || (ref && ref.verdict === 'mixed' && !FIXED.has(r.type_key))) remember(r.type_key, r.title, r.seller, r.price, known);
    }
    roll();
    const c = await pool.query(
      `SELECT (SELECT count(*) FROM listings.coin_type_metals WHERE model IS NOT NULL AND asked_at >= $1)::int AS ref,
              (SELECT count(*) FROM listings.coin_feed_log WHERE detail->>'by' = 'фото' AND updated_at >= $1)::int AS photo,
              (SELECT coalesce(sum(cost_usd), 0) FROM listings.coin_type_metals WHERE model IS NOT NULL AND asked_at >= $1)::float8
            + (SELECT coalesce(sum((detail->>'usd')::numeric), 0) FROM listings.coin_feed_log WHERE detail->>'by' = 'фото' AND updated_at >= $1)::float8 AS usd`, [dayStart()]);
    used.ref = c.rows[0].ref; used.photo = c.rows[0].photo; used.usd = Number(c.rows[0].usd) || 0;
    // перезапуск: очереди живут в памяти, поэтому карточки, не дошедшие до решения, лента разберёт заново; и те, что
    // отсеялись только потому, что справочник или фото были выключены, — если теперь включены (22.12.2026: 221 лот за
    // первые два часа после обновления, пока в .env не было COINS_TYPE_REF)
    const again = [...(REF && vision.enabled() ? OFF_REASONS.ref : []), ...(PHOTO ? OFF_REASONS.photo : [])];
    const w = await pool.query(
      `SELECT external_id, url, title, price, seller, card FROM listings.coin_feed_log WHERE updated_at > now() - interval '2 days'
         AND ((verdict IN ('ждёт', 'открыт') AND card IS NOT NULL) OR reason = ANY($1::text[])) ORDER BY seen_at`, [again]);
    for (const r of w.rows) {
      const card = r.card || (r.url ? { id: String(r.external_id), url: r.url, title: r.title || '', price: r.price != null ? Number(r.price) : null, author: r.seller || null } : null);
      if (card && card.id && card.url) restored.push(card);
    }
    loaded = true;
    console.log(`  [Типы] справочник: ключей ${refs.size}, решений по лотам ${decisions.size}, марки и 3 рубля по своей таблице ${FIXED.size}; вопросы модели ${REF ? `${capText(REF_PER_DAY, 'ключей')} (сегодня ${used.ref})` : 'выключены (COINS_TYPE_REF=1)'}, `
      + `сверка по фото ${PHOTO ? `${capText(PHOTO_PER_DAY, 'лотов')} (сегодня ${used.photo})` : 'выключена (COINS_TYPE_PHOTO=1)'}`
      + `; предохранитель ${USD_PER_DAY === Infinity ? 'выключен' : `$${USD_PER_DAY} в сутки`} (сегодня $${used.usd.toFixed(2)})${restored.length ? `; ждали до перезапуска: ${restored.length}` : ''}`);
  } catch (err) { if (!missing(err)) console.warn(`  [Типы] справочник не загружен: ${err.message}`); }
}

// Стоит ли открывать страницу лота с таким ответом справочника
function worthPage(ref, title) {
  if (!ref) return false;
  if (ref.verdict === 'always') return true;
  if (ref.verdict !== 'mixed') return false;
  return (ref.variants || []).some((v) => !v.same_design) || PROOF.test(title || '');
}

const refReason = (ref, title) => (ref.verdict === 'never' ? 'справочник: драгоценной такой монеты не было'
  : ref.verdict === 'unknown' ? 'справочник: модель такой монеты не знает'
  : !worthPage(ref, title) ? 'справочник: драгоценная только того же рисунка (пруф)'
  : ref.verdict === 'always' ? 'справочник: такие монеты драгоценные' : 'справочник: бывает и драгоценной');

// ---- чего-то не хватает: страны, номинала или года ----
// Что известно, ищем в справочнике: монеты с такими страной и номиналом (без года), номиналом и годом (без страны), страной
// и годом (без номинала). Тема из заголовка называет одну монету («20 марок ГДР Гаусс» — 1977) — берём её. Чистый вес у всех
// один — год не нужен. Монет несколько — выбирает модель по фото (vision.identifyCoin), и только у лота, который при своей
// цене может оказаться выгодным. Решение пользователя 27.12.2026
const GUESS_WHY = new Set(['номинал не разобран', 'нет номинала и года', 'нет года', 'нет страны']);
const GUESS_MAX = 14;            // столько монет справочника показываем модели
const GUESS_PRICE = 150;         // без кандидатов: дороже унции серебра с запасом такой лот по металлу не выгоден
const GUESS_BYN_PER_G = 6;       // с кандидатами: цена не больше их серебра по 6 р. за грамм (металл ≈ 3,8, редкая монета дороже)
const fineOf = (v) => (v.weight_g > 0 && v.fineness >= 300 ? (v.weight_g * Math.min(v.fineness, 1000)) / 1000 : 0);
function guess(parsed, title, sectionPath = null) {
  if (!parsed) return null;
  const k = typeOf(parsed, title, sectionPath);
  if (k.key || !GUESS_WHY.has(k.why)) return null;
  const known = [k.country, k.unit, k.year].filter(Boolean).length;
  const good = [];
  if (known >= 2) {
    for (const [key, ref] of refs) {
      const [country, unit, value, year] = key.split('|');
      if ((k.country && country !== k.country) || (k.unit && (unit !== k.unit || Number(value) !== k.value)) || (k.year && Number(year) !== k.year)) continue;
      if ((ref.verdict === 'always' || ref.verdict === 'mixed') && (!parsed.metal || (ref.variants || []).some((v) => v.metal === parsed.metal))) good.push({ key, country, unit, value: Number(value), year: Number(year), ref });
    }
  }
  return { k, known, good };
}
// Тема варианта в заголовке: одна монета справочника — её и берём. Слова общие для многих выпусков темой не считаются
const THEME_SKIP = /^(?:памят|юбил|любая|обычн|монет|сереб|выпус|разны|тема|рисун|пруф|колле|лет|годов|респу|корол|импер)/u;
function byTheme(g, title) {
  const words = new Set((norm(title).match(/\p{L}{4,}/gu) || []).map((w) => w.slice(0, 5)));
  const hits = [];
  for (const c of g.good) for (const v of c.ref.variants || []) {
    const own = (norm(v.mark).match(/\p{L}{4,}/gu) || []).map((w) => w.slice(0, 5)).filter((w) => !THEME_SKIP.test(w) && !norm(c.country).startsWith(w));
    if (own.length && own.some((w) => words.has(w))) hits.push({ c, v });
  }
  return hits.length === 1 ? hits[0] : null;
}
const coinOf = (c) => ({ country: c.country, unit: c.unit, value: c.value, year: c.year });
const coinText = (c) => `${num(c.value)} ${c.unit}, ${c.country}, ${c.year}`;
const themeHint = (h) => ({ ...hintOf(h.v, 'тема в заголовке'), coin: coinOf(h.c) });

// Чистый вес монеты, металл которой назвал продавец: по справочнику. У монет до 1991 года под ключом один и тот же вес;
// у новых под «1 доллар Ниуэ 2012» монеты разные, поэтому нужна отметка exact (таблица, проверенная руками). Проба, вес и диаметр
// из лота отбрасывают лишние варианты; веса расходятся больше чем на 5% — не угадываем
function refContent(variants, parsed, specs = {}) {
  const dia = numberOf(specs['Диаметр']);
  const vs = variants.filter((v) => v.metal === parsed.metal && fits(v, dia, parsed.statedGross) !== false
    && !(parsed.statedPurity && v.fineness && Math.abs(v.fineness / 1000 - parsed.statedPurity) > 0.05));
  if (!vs.length || vs.some((v) => !fineOf(v))) return null;
  const fines = vs.map(fineOf), min = Math.min(...fines);
  if (Math.max(...fines) / min > 1.05) return null;
  const v = vs[fines.indexOf(min)];
  return { fineGrams: Math.round(min * 100) / 100, basis: `по справочнику: ${purityBasis(v.weight_g, v.fineness / 1000)}` };
}
function addWeight(parsed, lot = {}) {
  if (off || !loaded || !needsLookup(parsed)) return parsed;
  const k = typeOf(parsed, lot.title, lot.categoryPath);
  let content = null;
  if (k.key) {
    // разбор взял страну из заголовка («США. Филиппины 1 песо»), раздел лота точнее: таблица весов — по стране ключа
    const w = parsed.world;
    const table = w && w.country !== k.country ? tableContent({ ...parsed, world: { ...w, country: k.country } }) : null;
    const ref = refs.get(k.key);
    if (table && table.basis) content = { fineGrams: table.grams, basis: `по справочнику: ${table.basis}` };
    else if (ref) { if (k.year <= 1991 || (ref.base && ref.base.exact) || FIXED.has(k.key)) content = refContent(ref.variants || [], parsed, lot.specs); }
    else if (REF && vision.enabled() && !asking.has(k.key)) asking.set(k.key, { k, tries: 0, price: Number(lot.price) || 0, at: Date.now() }); // спросим один раз на монету
  } else {
    const g = guess(parsed, lot.title, lot.categoryPath);
    if (g && g.k.unit && g.k.country && new Set(g.good.map((c) => c.key)).size >= 2 && g.good.every((c) => c.year <= 1991)) content = refContent(g.good.flatMap((c) => c.ref.variants || []), parsed, lot.specs);
  }
  if (content) parsed.content = content;
  return parsed;
}

// Лот из серебра или золота (так сказал продавец), монета которого до конца не понятна: спросить по фото?
// { ask } — задание для queuePhoto, { pending: true } — фото уже в очереди, null — решать как есть
function needCoin(externalId, lot, parsed) {
  if (off || !loaded || !PHOTO || !vision.enabled() || !parsed || !parsed.isPrecious || parsed.slab || parsed.weight) return null;
  const id = String(externalId);
  if (decisions.has(id) || (parsed.denomination && parsed.year) || notifyBlocker(parsed, lot.saleType, lot.categoryPath)) return null;
  roll();
  if (used.photo >= PHOTO_PER_DAY || used.usd >= USD_PER_DAY) return null; // денег на сегодня нет — не ждём
  if (queuedPhoto.has(id)) return { pending: true };
  if (Array.isArray(lot.photos) && !lot.photos.length) return null;
  const g = guess(parsed, lot.title, lot.categoryPath);
  if (!g || (g.k.year && g.k.year < FROM_YEAR) || OLD_SECTION.test(lot.categoryPath || '')) return null;
  const price = Number(lot.price) || 0;
  const top = Math.max(0, ...g.good.flatMap((c) => (c.ref.variants || []).map(fineOf)));
  if (price > (top ? Math.max(top * GUESS_BYN_PER_G, 60) : GUESS_PRICE)) return null;
  if (fineContent(parsed) && g.k.year > 1991) return null; // вес и так известен, а похожих продаж у новых монет нет
  return { ask: { k: g.k, guess: g.good.slice(0, GUESS_MAX) } };
}
// монеты до 1800 года: модель их не различает, и металл там цену не решает
const OLD_SECTION = /до 1795|средневек|антик|до 1700|1551-1740|1573-|1633-|1674-/iu;

// Что делать с карточкой ленты, которую лента не взяла по слову или полю: { action, reason, key?, k? }.
// action: open — открыть страницу; page — открыть, чтобы узнать страну из раздела; wait — ждёт ответа справочника;
// drop — отсеять. reason идёт в журнал ленты. id — номер лота: по нему находится решение, принятое раньше.
function triage(parsed, title, id = null) {
  const muted = mutedLand(parsed);
  if (muted) return { action: 'drop', reason: muted };
  if (parsed.metal) return { action: 'drop', reason: `недрагоценная по таблицам разбора (${parsed.metal})` };
  const d = id != null ? decisions.get(String(id)) : null;
  if (d) return d.metal === 'silver' || d.metal === 'gold' ? { action: 'open', reason: `металл установлен раньше: ${d.by}` } : { action: 'drop', reason: `решено раньше: ${d.note || 'не драгоценная'}` };
  const k = typeOf(parsed, title);
  if (!k.key) {
    if (k.why !== 'нет страны') return { action: 'drop', reason: k.why };
    if (small(k, title)) return { action: 'drop', reason: smallWhy(k) };
    // страну даст раздел на странице лота; без справочника открывать страницу незачем
    return (REF && vision.enabled()) || refs.size ? { action: 'page', reason: 'страна не названа в заголовке' } : { action: 'drop', reason: OFF_REASONS.ref[1] };
  }
  if (small(k, title)) return { action: 'drop', reason: smallWhy(k), key: k.key };
  const sure = sureWhy(k, title);
  if (sure) return { action: 'drop', reason: sure, key: k.key };
  const ref = refs.get(k.key);
  if (!ref) return REF && vision.enabled() ? { action: 'wait', reason: 'ждёт справочник', key: k.key, k } : { action: 'drop', reason: OFF_REASONS.ref[0], key: k.key };
  return { action: worthPage(ref, title) ? 'open' : 'drop', reason: refReason(ref, title), key: k.key };
}

// Карточка ждёт ответа справочника по ключу
function hold(k, card) {
  if (!asking.has(k.key)) asking.set(k.key, { k, tries: 0, price: 0, at: 0 });
  const a = asking.get(k.key);
  a.price = Math.max(a.price, Number(card.price) || 0);
  a.at = Date.now();
  if (!waiting.has(k.key)) waiting.set(k.key, []);
  if (!waiting.get(k.key).some((c) => c.id === card.id)) waiting.get(k.key).push(card);
  // переполнение: уходят ключи, которые ждут дольше всех (свежий лот важнее)
  let n = 0;
  for (const list of waiting.values()) n += list.length;
  while (n > WAIT_MAX && asking.size > 1) {
    let old = null;
    for (const x of asking.values()) if (x !== a && (!old || x.at < old.at)) old = x;
    if (!old) break;
    n -= (waiting.get(old.k.key) || []).length;
    asking.delete(old.k.key); waiting.delete(old.k.key);
  }
}
// Порядок вопросов: сначала ключи с лотом от ASK_FIRST_PRICE р. (дешёвая ходячая мелочь подождёт), внутри — свежие первыми
const ASK_FIRST_PRICE = 10;
const askOrder = () => [...asking.values()].sort((x, y) => (y.price >= ASK_FIRST_PRICE) - (x.price >= ASK_FIRST_PRICE) || y.at - x.at);

// Карточки, которые ленте пора открыть (и забыть о них здесь)
const takeReady = (max = 10) => ready.splice(0, max);
const takeRestored = () => restored.splice(0);

const num = (n) => String(Math.round(n * 100) / 100).replace('.', ',');
const metalRu = (m) => (m === 'gold' ? 'золото' : 'серебро');
const variantLine = (v) => `${metalRu(v.metal)}${v.fineness ? ` ${num(v.fineness)}` : ''}${v.weight_g ? `, ${num(v.weight_g)} г` : ''}${v.diameter_mm ? `, ${num(v.diameter_mm)} мм` : ''} — ${v.mark || 'без пометки'}`;

// Вопрос к модели о вариантах: ключ, список драгоценных вариантов и недрагоценный
function variantQuestion(k, ref, title) {
  const lines = [`Заголовок лота: ${String(title || '').slice(0, 200)}`, `Страна, номинал, год: ${k.country}, ${k.value} ${k.unit}, ${k.year}.`, 'Драгоценные варианты:'];
  ref.variants.forEach((v, i) => lines.push(`${i + 1}. ${variantLine(v)}${v.same_design ? ' (рисунок тот же, что у недрагоценной)' : ''}`));
  const base = ref.base || {};
  lines.push(base.mark ? `Недрагоценный вариант: ${base.mark}${base.weight_g ? `, ${num(base.weight_g)} г` : ''}${base.diameter_mm ? `, ${num(base.diameter_mm)} мм` : ''}.`
    : ref.verdict === 'always' ? 'По справочнику все такие монеты драгоценные; если на фото явно другой металл или биметалл, ответь variant 0 и metal base.' : 'Недрагоценный вариант справочник не описал.');
  return lines.join('\n');
}

// Подсказка разбору из варианта справочника: металл и чистый вес (если вариант его знает)
function hintOf(v, by, note = null) {
  const fine = v.weight_g > 0 && v.fineness >= 300 && v.fineness <= 1000 ? Math.round(v.weight_g * v.fineness) / 1000 : null;
  return { metal: v.metal === 'gold' ? 'gold' : 'silver', by, mark: v.mark || null, ...(note ? { note } : {}),
    ...(fine ? { fineGrams: Math.round(fine * 100) / 100, basis: purityBasis(v.weight_g, v.fineness / 1000) } : {}) };
}

const numberOf = (s) => { const m = String(s || '').replace(',', '.').match(/\d+(?:\.\d+)?/); return m ? parseFloat(m[0]) : null; };
const near = (a, b2, tol) => Math.abs(a - b2) <= tol;
// Сходится ли вариант с полями лота: true — все названные продавцом размеры сходятся, false — хоть один расходится,
// null — сравнить нечего. Диаметр ±0,7 мм, вес ±4% (не меньше 0,3 г): продавцы округляют.
function fits(v, dia, w) {
  const checks = [];
  if (dia && v.diameter_mm > 0) checks.push(near(dia, v.diameter_mm, 0.7));
  if (w && v.weight_g > 0) checks.push(near(w, v.weight_g, Math.max(0.3, v.weight_g * 0.04)));
  return checks.length ? checks.every(Boolean) : null;
}

// Решение по полям лота, без модели: { metal: 'base', note } — размеры расходятся со всеми драгоценными вариантами;
// { variant, note } — сходятся с драгоценным и расходятся с недрагоценным; null — поля молчат или не решают
function byFields(ref, specs = {}, parsed = {}) {
  const dia = numberOf(specs['Диаметр']);
  const w = parsed.statedGross || numberOf(specs['Вес монеты'] || specs['Вес'] || specs['Масса']);
  if (!dia && !w) return null;
  const said = [dia ? `${num(dia)} мм` : null, w ? `${num(w)} г` : null].filter(Boolean).join(', ');
  const res = (ref.variants || []).map((v) => fits(v, dia, w));
  if (res.length && res.every((r) => r === false)) return { metal: 'base', note: `поля лота (${said}) расходятся с драгоценными вариантами` };
  const i = res.indexOf(true);
  const base = ref.base || {};
  const baseFit = fits({ diameter_mm: base.diameter_mm || 0, weight_g: base.weight_g || 0 }, dia, w);
  if (i >= 0 && (ref.verdict === 'always' || baseFit === false)) return { variant: ref.variants[i], note: `поля лота (${said}) сходятся с вариантом «${ref.variants[i].mark || ''}»` };
  return null;
}

// Разбор страницы лота, у которого продавец металл не назвал: что известно и что делать дальше.
// { hint } — металл установлен (решение по фото из журнала или поля лота); { base, reason } — не драгоценная;
// { photo: { k, ref } } — решит фото; { wait: k } — ключа нет в справочнике; {} — справочнику сказать нечего.
function settle(externalId, lot, parsed) {
  if (off || !parsed || parsed.metal) return {};
  const muted = mutedLand(parsed, lot.categoryPath);
  if (muted) return { reason: muted };
  const d = decisions.get(String(externalId));
  if (d) return d.metal === 'silver' || d.metal === 'gold' ? { hint: d } : { base: true, reason: d.note || 'решено раньше: не драгоценная' };
  const k = typeOf(parsed, lot.title, lot.categoryPath);
  if (!k.key) return settleGuess(k, lot, parsed);
  if (small(k, lot.title)) return { reason: smallWhy(k), key: k.key };
  const sure = sureWhy(k, lot.title);
  if (sure) return { reason: sure, key: k.key };
  const ref = refs.get(k.key);
  if (!ref) return REF && vision.enabled() ? { wait: k, key: k.key, reason: 'ждёт справочник' } : { key: k.key, reason: OFF_REASONS.ref[0] };
  if (ref.verdict !== 'always' && ref.verdict !== 'mixed') return { key: k.key, reason: refReason(ref, lot.title) };
  const f = byFields(ref, lot.specs || {}, parsed);
  if (f && f.metal === 'base') return { base: true, key: k.key, reason: f.note };
  if (f && f.variant) return { hint: hintOf(f.variant, 'поля лота', f.note), key: k.key, reason: f.note, fresh: true };
  if (!worthPage(ref, lot.title)) return { key: k.key, reason: refReason(ref, lot.title) };
  const tiny = tinyWhy(ref);
  if (tiny) return { key: k.key, reason: tiny };
  const known = recall(k, lot.title, lot);
  if (known && known.metal === 'base') return { base: true, key: k.key, reason: `фото такой же монеты: не драгоценная (${String(known.note || '').slice(0, 100)})` };
  if (known) return { hint: known, key: k.key, reason: `фото такой же монеты: ${metalRu(known.metal)}`, fresh: true };
  return { photo: { k, ref }, key: k.key, reason: PHOTO ? 'ждёт сверки по фото' : OFF_REASONS.photo[0] };
}

// Металл не назван, и монета понятна не до конца: тема из заголовка, иначе фото — если среди подходящих монет есть серебро
function settleGuess(k, lot, parsed) {
  const g = guess(parsed, lot.title, lot.categoryPath);
  if (!g || g.known < 2 || !g.good.length || OLD_SECTION.test(lot.categoryPath || '')) return { reason: k.why };
  const t = byTheme(g, lot.title);
  if (t) return { hint: themeHint(t), key: t.c.key, reason: `тема в заголовке: ${coinText(t.c)}, ${metalRu(t.v.metal)}`, fresh: true };
  if (smallWhy({ ...k, unit: k.unit || '', value: k.value || 0, year: k.year || 1900 })) return { reason: k.why };
  const cands = g.good.filter((c) => worthPage(c.ref, lot.title) && !tinyWhy(c.ref));
  if (!cands.length) return { reason: k.why };
  return { photo: { k, guess: cands.slice(0, GUESS_MAX) }, reason: PHOTO ? 'ждёт сверки по фото' : OFF_REASONS.photo[0] };
}

// Подсказка для разбора лота, известная без запросов: решение из журнала или поля лота. Вызывается при каждом разборе
// страницы и строки базы, чтобы металл не терялся при повторном чтении лота.
function hintFor(externalId, lot, parsed) {
  if (off || !loaded || !parsed) return null;
  if (parsed.isPrecious && !(parsed.denomination && parsed.year)) { // металл назвал продавец, а монету — тема или фото
    const d = decisions.get(String(externalId));
    if (d) return d.coin ? d : null;
    const g = guess(parsed, lot.title, lot.categoryPath), t = g && byTheme(g, lot.title);
    return t ? themeHint(t) : null;
  }
  if (parsed.metal) return null;
  const s = settle(externalId, lot, parsed);
  if (s.hint && s.fresh) saveDecision(externalId, s.hint, 'открыт', s.reason, lot.title).catch(() => {});
  return s.hint || null;
}

// Разбор с подсказкой: металл — как если бы его выбрал продавец, чистый вес — из варианта справочника (если текст
// лота своего не дал); typeRef — откуда металл (в карточке это отдельная строка)
function withHint(parseCoin, args, hint) {
  const own = parseCoin(args);
  const c = hint.coin;
  // монету назвали тема или фото: её номинал, год и страна — первыми в заголовке, остальное читается как обычно
  const title = c ? `${num(c.value)} ${c.unit} ${c.year} ${c.country} · ${args.title}` : args.title;
  const metal = own.isPrecious ? {} : { 'Металл': hint.metal === 'gold' ? 'Золото' : 'Серебро' };
  const parsed = parseCoin({ ...args, title, specs: { ...(args.specs || {}), ...metal } });
  if (parsed.metal !== 'silver' && parsed.metal !== 'gold') return null; // разбор с подсказкой не согласился (не монета и т. п.)
  if (c && !(parsed.denomination && parsed.year)) return null; // такой единицы разбор не знает
  parsed.typeRef = { by: hint.by, mark: hint.mark || null, ...(c ? { coin: coinText(c) } : {}), ...(own.isPrecious ? { named: true } : {}) };
  if (!parsed.content && hint.fineGrams > 0) parsed.content = { fineGrams: hint.fineGrams, basis: hint.basis };
  return parsed;
}

// ---- журнал ленты ----
// rows: [{ id, title, price, seller, key, verdict, reason, url, card }] — по одной записи на лот; повторная запись обновляет
// вердикт. card (карточка ленты) хранится, только пока лот ждёт: по ней лента вернётся к нему после перезапуска
async function log(rows) {
  if (off || !rows.length) return;
  const uniq = [...new Map(rows.map((r) => [String(r.id), r])).values()];
  const vals = [], args = [];
  uniq.forEach((r, i) => {
    const o = i * 9;
    vals.push(`($${o + 1}, $${o + 2}, $${o + 3}, $${o + 4}, $${o + 5}, $${o + 6}, $${o + 7}, $${o + 8}, $${o + 9})`);
    args.push(String(r.id), String(r.title || '').slice(0, 300), Number.isFinite(r.price) ? r.price : null, r.seller || null, r.key || null, r.verdict, String(r.reason || '').slice(0, 300),
      r.url || null, r.verdict === 'ждёт' && r.card ? JSON.stringify(r.card) : null);
  });
  try {
    await pool.query(
      `INSERT INTO listings.coin_feed_log (external_id, title, price, seller, type_key, verdict, reason, url, card) VALUES ${vals.join(', ')}
       ON CONFLICT (external_id) DO UPDATE SET verdict = EXCLUDED.verdict, reason = EXCLUDED.reason, updated_at = now(), card = EXCLUDED.card,
         type_key = COALESCE(EXCLUDED.type_key, listings.coin_feed_log.type_key), price = COALESCE(EXCLUDED.price, listings.coin_feed_log.price),
         url = COALESCE(EXCLUDED.url, listings.coin_feed_log.url), seller = COALESCE(EXCLUDED.seller, listings.coin_feed_log.seller)`, args);
  } catch (err) { if (!missing(err)) console.warn(`  [Типы] журнал ленты: ${err.message}`); }
}

async function saveDecision(externalId, d, verdict, reason, title = null) {
  decisions.set(String(externalId), d);
  const { metal, ...detail } = d;
  try {
    await pool.query(
      `INSERT INTO listings.coin_feed_log (external_id, title, verdict, reason, decided, detail) VALUES ($1, $6, $4, $5, $2, $3)
       ON CONFLICT (external_id) DO UPDATE SET decided = EXCLUDED.decided, detail = EXCLUDED.detail, verdict = EXCLUDED.verdict,
         reason = EXCLUDED.reason, updated_at = now(),
         card = CASE WHEN EXCLUDED.verdict = 'открыт' THEN listings.coin_feed_log.card ELSE NULL END`,
      [String(externalId), metal, JSON.stringify(detail), verdict, String(reason || '').slice(0, 300), title ? String(title).slice(0, 300) : null]);
  } catch (err) { if (!missing(err)) console.warn(`  [Типы] решение по лоту ${externalId} не сохранено: ${err.message}`); }
}

// Что лента уже видела за последние ms (после перезапуска): номер лота → { verdict, at }
async function recentLog(ms) {
  if (off) return new Map();
  try {
    const r = await pool.query('SELECT external_id, verdict, seen_at FROM listings.coin_feed_log WHERE seen_at > now() - $1::interval', [`${Math.round(ms / 1000)} seconds`]);
    return new Map(r.rows.map((x) => [String(x.external_id), { verdict: x.verdict, at: new Date(x.seen_at).getTime() }]));
  } catch (err) {
    if (!missing(err)) console.warn(`  [Типы] журнал ленты не прочитан: ${err.message}`);
    return new Map();
  }
}

async function trimLog() {
  if (off) return;
  await pool.query(`DELETE FROM listings.coin_feed_log WHERE seen_at < now() - interval '${LOG_DAYS} days'`).catch((err) => { missing(err); });
}

// Предохранитель по деньгам: до конца суток (по Минску) справочник и фото молчат, очереди ждут
function fuseBlown() {
  if (used.usd < USD_PER_DAY) return false;
  if (!used.fuse) console.warn(`  [Типы] за сутки потрачено $${used.usd.toFixed(2)} — предохранитель COINS_TYPE_USD_PER_DAY=${USD_PER_DAY}; справочник и фото продолжат завтра`);
  used.fuse = true;
  return true;
}

// ---- вопросы справочнику: одна пачка за вызов, без ожидания со стороны ленты ----
async function askBatch() {
  if (off || !loaded || !REF || asksBusy || !asking.size || !vision.enabled()) return;
  roll();
  if (used.ref >= REF_PER_DAY || fuseBlown()) return;
  asksBusy = true;
  const batch = askOrder().slice(0, Math.min(BATCH, REF_PER_DAY - used.ref));
  try {
    const r = await vision.askTypes(batch.map((a) => a.k));
    if (!r) return;
    used.usd += r.costUsd || 0;
    const tally = {};
    for (const [i, a] of batch.entries()) {
      const it = r.items[i];
      if (!it) { if (++a.tries >= 2) { asking.delete(a.k.key); waiting.delete(a.k.key); } continue; }
      const entry = { verdict: it.verdict, variants: it.precious, base: it.base };
      await pool.query(
        `INSERT INTO listings.coin_type_metals (type_key, country, unit, value, year, verdict, variants, base, model, cost_usd)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (type_key) DO UPDATE SET verdict = EXCLUDED.verdict, variants = EXCLUDED.variants, base = EXCLUDED.base,
           model = EXCLUDED.model, cost_usd = EXCLUDED.cost_usd, asked_at = now()`,
        [a.k.key, a.k.country, a.k.unit, a.k.value, a.k.year, entry.verdict, JSON.stringify(entry.variants), JSON.stringify(entry.base), r.model, r.costUsd != null ? r.costUsd / batch.length : null]);
      refs.set(a.k.key, entry);
      asking.delete(a.k.key);
      used.ref++;
      tally[entry.verdict] = (tally[entry.verdict] || 0) + 1;
      const cards = waiting.get(a.k.key) || [];
      waiting.delete(a.k.key);
      const open = cards.filter((c) => worthPage(entry, c.title));
      ready.push(...open);
      const rest = cards.filter((c) => !open.includes(c));
      if (rest.length) await log(rest.map((c) => ({ id: c.id, title: c.title, price: c.price, url: c.url, key: a.k.key, verdict: 'отсеян', reason: refReason(entry, c.title) })));
    }
    console.log(`  [Типы] справочник: спросили ${batch.length} — ${Object.entries(tally).map(([v, n]) => `${v} ${n}`).join(', ') || 'без ответа'}`
      + ` · ${r.model} ≈ $${r.costUsd != null ? r.costUsd.toFixed(3) : '?'}; сегодня ${used.ref}${REF_PER_DAY < Infinity ? ` из ${REF_PER_DAY}` : ''} ($${used.usd.toFixed(2)}), в очереди ${asking.size}`);
  } catch (err) {
    if (!missing(err)) console.warn(`  [Типы] справочник: ${err.message || err}`);
    for (const a of batch) if (++a.tries >= 3) { asking.delete(a.k.key); waiting.delete(a.k.key); }
  } finally { asksBusy = false; }
}

// ---- сверка по фото: одна за вызов ----
// card — карточка ленты (её вернём ленте, если металл подтвердится), lot — страница, s — settle().photo
function queuePhoto(card, lot, s) {
  const id = String(card.id);
  if (off || !PHOTO || queuedPhoto.has(id) || decisions.has(id) || !(lot.photos || []).length) return false;
  queuedPhoto.add(id);
  photoJobs.push({ guess: s.guess || null, note: parsedNote(s), card, title: lot.title, seller: lot.seller || null, price: lot.price ?? null, saleType: lot.saleType || null, photos: lot.photos, k: s.k, ref: s.ref });
  return true;
}

const parsedNote = (s) => (s.guess ? [s.k.country && `страна: ${s.k.country}`, s.k.unit && `номинал: ${num(s.k.value)} ${s.k.unit}`, s.k.year && `год: ${s.k.year}`].filter(Boolean).join(', ') : null);
// Вопрос о монете, в заголовке которой чего-то нет: что известно и какие монеты справочника подходят
function guessQuestion(job) {
  const lines = [`Заголовок лота: ${String(job.title || '').slice(0, 200)}`, `Из заголовка и раздела понятно: ${job.note || 'только то, что это монета'}.`];
  if (job.guess.length) lines.push('В справочнике подходят (список неполный):', ...job.guess.map((c) => `- ${coinText(c)}: ${(c.ref.variants || []).map(variantLine).join('; ')}`));
  return lines.join('\n');
}
// Ответ → решение. Справочник главнее догадки о металле: «never» по этой монете — не серебро
function coinVerdict(res) {
  const seen = String(res.seen || '').slice(0, 200);
  const c = { country: res.country, unit: norm(res.unit).trim(), value: Number(res.value), year: Number(res.year) };
  const ok = res.confidence !== 'low' && c.country && c.unit && c.value > 0 && c.year >= FROM_YEAR && c.year <= new Date().getFullYear() + 1;
  if (!ok) return { d: { metal: 'unknown', by: 'фото', note: seen, v: 2 }, verdict: 'отсеян', reason: `фото: не определить (${seen.slice(0, 120)})` };
  const ref = refs.get(`${c.country}|${c.unit}|${c.value}|${c.year}`);
  const metal = ref && ref.verdict === 'never' ? 'base' : res.metal;
  if (metal !== 'silver' && metal !== 'gold') return { d: { metal: metal === 'base' ? 'base' : 'unknown', by: 'фото', note: seen, coin: c, v: 2 }, verdict: 'отсеян', reason: `фото: ${coinText(c)}, ${metal === 'base' ? 'не драгоценная' : 'металл не определить'}` };
  const known = ref && refContent(ref.variants || [], { metal }, {});
  const own = { metal, mark: null, weight_g: res.weight_g || 0, fineness: res.fineness || 0 };
  return { d: { ...hintOf(own, 'фото', seen), ...(known || {}), coin: c, v: 2 }, verdict: 'открыт', reason: `фото: ${coinText(c)}, ${metalRu(metal)}` };
}

// Фото не скачались или модель не ответила: лента к лоту сама не вернётся, поэтому задание идёт в конец очереди
function retryPhoto(job, why) {
  const id = String(job.card.id);
  job.tries = (job.tries || 0) + 1;
  if (job.tries < 3) { photoJobs.push(job); console.warn(`  [Типы] [${id}] фото: ${why}; попытка ${job.tries} из 3`); return; }
  queuedPhoto.delete(id);
  if (job.card.again) decisions.set(id, { metal: 'unknown', by: 'фото' }); // лот из базы решится без ответа
  console.warn(`  [Типы] [${id}] фото: ${why}; лот остался без сверки`);
  log([{ id, title: job.title, url: job.card.url, key: job.k.key, verdict: 'отсеян', reason: `фото не проверено: ${String(why).slice(0, 150)}` }]).catch(() => {});
}

// Ответ модели по фото → решение: { d, verdict, reason }. Список вариантов бывает неполным, поэтому монета не из списка
// (variant 0) — не обязательно недрагоценная: металл модель называет отдельно. v: 2 — ответ на вопрос с этим полем.
function photoVerdict(res, ref) {
  const v = res.variant >= 1 ? ref.variants[res.variant - 1] : null;
  const sure = res.confidence !== 'low';
  const seen = String(res.seen || '').slice(0, 200);
  if (sure && v && res.metal !== 'base') return { d: { ...hintOf(v, 'фото', seen), v: 2 }, verdict: 'открыт', reason: `фото: ${metalRu(v.metal)}, вариант «${v.mark || ''}»` };
  if (sure && res.variant === 0 && (res.metal === 'silver' || res.metal === 'gold')) {
    const own = { metal: res.metal, mark: null, weight_g: res.weight_g || 0, fineness: res.fineness || 0 };
    return { d: { ...hintOf(own, 'фото', seen), offList: true, v: 2 }, verdict: 'открыт', reason: `фото: ${metalRu(res.metal)}, рисунка нет в справочнике (${seen.slice(0, 100)})` };
  }
  if (sure && res.metal === 'base' && res.variant >= 0) return { d: { metal: 'base', by: 'фото', note: seen, v: 2 }, verdict: 'отсеян', reason: `фото: не драгоценная (${seen.slice(0, 120)})` };
  return { d: { metal: 'unknown', by: 'фото', note: seen, v: 2 }, verdict: 'отсеян', reason: `фото: не определить (${seen.slice(0, 120)})` };
}

async function photoStep() {
  if (off || !PHOTO || photoBusy || !photoJobs.length || !vision.enabled()) return;
  roll();
  if (used.photo >= PHOTO_PER_DAY || fuseBlown()) return;
  photoBusy = true;
  // как и у вопросов справочнику: сначала лоты от ASK_FIRST_PRICE р., остальные — по очереди
  const first = photoJobs.findIndex((j) => (Number(j.card.price) || 0) >= ASK_FIRST_PRICE);
  const job = photoJobs.splice(Math.max(first, 0), 1)[0];
  const id = String(job.card.id);
  try {
    // пока лот ждал очереди, такую же монету могли уже проверить (продавец выставил пять одинаковых)
    const known = recall(job.k, job.title, job);
    if (known) {
      const good = known.metal !== 'base';
      if (good) ready.push(job.card);
      await saveDecision(id, known, good ? 'открыт' : 'отсеян', `фото такой же монеты: ${good ? metalRu(known.metal) : 'не драгоценная'}`, job.title);
      return;
    }
    const images = await photos.lotImages({ source: 'ayby', photos: photos.facesFirst(job.photos).slice(0, 2) }, 2);
    if (!images.length) { retryPhoto(job, 'фото не скачались'); return; }
    const r = job.guess ? await vision.identifyCoin(images, guessQuestion(job)) : await vision.pickVariant(images, variantQuestion(job.k, job.ref, job.title));
    if (!r) { retryPhoto(job, 'модель не ответила'); return; }
    used.photo++;
    used.usd += r.costUsd || 0;
    const { d, verdict, reason } = job.guess ? coinVerdict(r.result) : photoVerdict(r.result, job.ref);
    Object.assign(d, { model: r.model, usd: r.costUsd });
    if (verdict === 'открыт') ready.push(job.card);
    remember(job.k.key, job.title, job.seller, job.price, d);
    await saveDecision(id, d, verdict, reason, job.title);
    console.log(`  [Типы] [${id}] ${job.title} → ${reason} · ${r.model} ≈ $${r.costUsd != null ? r.costUsd.toFixed(3) : '?'}; сегодня ${used.photo}${PHOTO_PER_DAY < Infinity ? ` из ${PHOTO_PER_DAY}` : ''} ($${used.usd.toFixed(2)})`);
  } catch (err) {
    retryPhoto(job, err.message || String(err));
  } finally { photoBusy = false; }
}

// ---- статистика ленты (бот: /feed) ----
// Группа записи журнала: порядок важен, первая подошедшая
const GROUPS = [
  ['найдены схемой: металл по полям лота или по фото', (v, r, d) => d === 'silver' || d === 'gold' || /; металл: /.test(r)],
  ['Россия до 1992 года: выключено', (v, r) => /Россия до 1992/.test(r)],
  ['полугроши: выключено', (v, r) => /полугроши \(выключено\)/.test(r)],
  ['взяты как раньше: металл в заголовке или в поле', (v) => v === 'взят'],
  ['ждут справочник', (v, r) => v === 'ждёт' && /^ждёт справочник/.test(r)],
  ['ждут страницу или фото', (v) => v === 'ждёт' || v === 'открыт'],
  ['разменная мелочь', (v, r) => /^разменная монета|^мелкая разменная/.test(r)],
  ['без вопросов модели: современная Россия, известная тема, повтор, мало серебра', (v, r) => /^современная Россия|^тема в заголовке|^фото такой же монеты: не|^серебра в такой монете/.test(r)],
  ['таблица обычных монет: драгоценной не бывает', (v, r) => /^таблица: драгоценной/.test(r)],
  ['недрагоценные по таблицам разбора', (v, r) => /^недрагоценная по таблицам|^на странице: недрагоценная/.test(r)],
  ['справочник: драгоценной не бывает', (v, r) => /драгоценной такой монеты не было/.test(r)],
  ['справочник: серебро только в пруфе того же рисунка', (v, r) => /того же рисунка/.test(r)],
  ['справочник: такой монеты не знает', (v, r) => /такой монеты не знает/.test(r)],
  ['фото или поля лота: не драгоценная', (v, r, d) => d === 'base' || /^фото: не драгоценная|расходятся с драгоценными|^решено раньше/.test(r)],
  ['фото: определить не удалось', (v, r, d) => d === 'unknown' || /^фото: не определить|^фото не проверено|нет фото для сверки/.test(r)],
  ['заголовок не понят: номинал не разобран', (v, r) => /^номинал не разобран/.test(r)],
  ['наборы, копии, не монеты', (v, r) => /^несколько монет|^копия|^не монета|^часть монеты/.test(r)],
  ['заголовок не понят: нет года, номинала или страны; до 1800 года', (v, r) => /^нет номинала и года|^нет года|^до \d{4} года|^страна не названа|^нет страны|^нет разбора/.test(r)],
  ['справочник или сверка по фото выключены', (v, r) => /выключен/.test(r)],
];
const feedGroup = (verdict, reason, decided = null) => (GROUPS.find(([, f]) => f(verdict, String(reason || ''), decided)) || ['прочее'])[0];

// Что стало с новыми лотами ленты за days суток, расход на справочник и фото, найденные схемой лоты
async function stats(days = 1) {
  const d = Math.max(1, Math.min(30, Math.round(days) || 1));
  const since = `${d * 24} hours`;
  const [log, ref, all, photo, found] = await Promise.all([
    pool.query('SELECT verdict, reason, decided, count(*)::int AS n FROM listings.coin_feed_log WHERE seen_at > now() - $1::interval GROUP BY 1, 2, 3', [since]),
    pool.query('SELECT verdict, count(*)::int AS n, coalesce(sum(cost_usd), 0)::float AS usd FROM listings.coin_type_metals WHERE model IS NOT NULL AND asked_at > now() - $1::interval GROUP BY 1', [since]),
    pool.query('SELECT count(*)::int AS n FROM listings.coin_type_metals'),
    pool.query(`SELECT decided, count(*)::int AS n, coalesce(sum((detail->>'usd')::numeric), 0)::float AS usd FROM listings.coin_feed_log WHERE detail->>'by' = 'фото' AND updated_at > now() - $1::interval GROUP BY 1`, [since]),
    pool.query(`SELECT title, price, url, detail FROM listings.coin_feed_log WHERE decided IN ('silver', 'gold') AND updated_at > now() - $1::interval ORDER BY updated_at DESC LIMIT 10`, [since]),
  ]);
  const groups = new Map();
  for (const r of log.rows) { const g = feedGroup(r.verdict, r.reason, r.decided); groups.set(g, (groups.get(g) || 0) + r.n); }
  return { days: d, total: log.rows.reduce((s, r) => s + r.n, 0), groups: [...groups.entries()].sort((a, b2) => b2[1] - a[1]), ref: ref.rows, keys: all.rows[0].n, photo: photo.rows, found: found.rows };
}

const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const usd = (n) => `$${(Math.round(n * 100) / 100).toFixed(2).replace('.', ',')}`;
const VERDICT_RU = { never: 'не бывает', always: 'всегда', mixed: 'бывает', unknown: 'не знает' };
const DECIDED_RU = { silver: 'серебро', gold: 'золото', base: 'не драгоценная', unknown: 'не определить' };
// Текст для Telegram (HTML)
function formatStats(s) {
  const period = s.days === 1 ? 'за сутки' : `за ${s.days} сут.`;
  if (!s.total) return `📊 Лента ay.by ${period}: записей в журнале нет.`;
  const pct = (n) => `${(Math.round((n / s.total) * 1000) / 10).toFixed(1).replace('.', ',')}%`;
  const lines = [`📊 <b>Лента ay.by ${period}</b>: новых лотов ${s.total}`, ...s.groups.map(([g, n]) => `${pct(n)} (${n}) ${g}`)];
  const asked = s.ref.reduce((x, r) => x + r.n, 0);
  lines.push('', `<b>Справочник</b>: всего ключей ${s.keys}; ${period} спросили ${asked}${asked ? ` (≈ ${usd(s.ref.reduce((x, r) => x + r.usd, 0))}): ${s.ref.map((r) => `${VERDICT_RU[r.verdict] || r.verdict} ${r.n}`).join(', ')}` : ''}`);
  const shots = s.photo.reduce((x, r) => x + r.n, 0);
  lines.push(`<b>Фото</b> ${period}: ${shots}${shots ? ` (≈ ${usd(s.photo.reduce((x, r) => x + r.usd, 0))}): ${s.photo.map((r) => `${DECIDED_RU[r.decided] || r.decided} ${r.n}`).join(', ')}` : ''}`);
  if (s.found.length) {
    lines.push('', '<b>Найдено схемой</b> (металл назвал не продавец):');
    for (const f of s.found) {
      const det = f.detail || {};
      const name = esc(String(f.title || 'лот').slice(0, 70));
      lines.push(`• ${f.url ? `<a href="${esc(f.url)}">${name}</a>` : name}${f.price != null ? `, ${num(Number(f.price))} р.` : ''}: ${esc(det.by || '')}${det.mark ? `, «${esc(det.mark)}»` : ''}`);
    }
  }
  return lines.join('\n');
}

// Фоновые шаги: вызывается из ленты без ожидания
function pump() {
  askBatch().catch((err) => console.warn(`  [Типы] ${err.message || err}`));
  photoStep().catch((err) => console.warn(`  [Типы] ${err.message || err}`));
}

module.exports = { load, typeOf, small, triage, hold, takeReady, takeRestored, settle, hintFor, withHint, byFields, sureWhy, tinyWhy, remember, recall, photoVerdict, worthPage, variantQuestion, hintOf, log, saveDecision,
  guess, byTheme, addWeight, refContent, needCoin, isPending: (id) => queuedPhoto.has(String(id)) && !decisions.has(String(id)) && used.usd < USD_PER_DAY, coinVerdict, guessQuestion, queuePhoto, pump, trimLog, recentLog, askOrder, feedGroup, stats, formatStats, isOff: () => off, isOn: () => loaded && !off, refs, decisions, FIXED, fixRefs, staleDecision, FROM_YEAR, REF, PHOTO };
