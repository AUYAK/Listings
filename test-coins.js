// Офлайн-проверка разбора монет (coins/parse.js) и разбора карточек ay.by. Запуск: node test-coins.js
const assert = require('assert');
// скидку на завышенное состояние проверяет отдельный тест (gradeDiscount), остальные — по заявленному состоянию
process.env.COINS_GRADE_DISCOUNT = '0';
// монеты России до 1992 года по умолчанию выключены (parse.mutedLand); здесь включены, чтобы работали проверки карточек
process.env.COINS_OLD_RUSSIA = '1';
// вопросы справочнику и сверка по фото выключены, что бы ни стояло в .env: проверки не ходят к модели и не зависят от сервера
process.env.COINS_TYPE_REF = '0';
process.env.COINS_TYPE_PHOTO = '0';
const { parseCoin, groupKeys, denominationFrom, gradeFromTitle, gradeFromAyby, metalFrom, refreshParsed, germanLand } = require('./coins/parse');
const { parseTimeLeft, parsePrice } = require('./coins/ayby');
const { decideOutcome, worthNotifying, notifyTiming, AUCTION_NOTIFY_HOURS } = require('./coins');

let passed = 0;
const check = (name, fn) => {
  try { fn(); passed++; console.log('  ok  ' + name); }
  catch (e) { console.error('  FAIL ' + name + ': ' + e.message); process.exitCode = 1; }
};

console.log('номинал:');
check('копейки, рубли, словесные названия', () => {
  assert.strictEqual(denominationFrom('50 копеек 1912 ЭБ аUNC Сохран!!!'), 50);
  assert.strictEqual(denominationFrom('25 копеек 1896 год.'), 25);
  assert.strictEqual(denominationFrom('Рубль 300 лет дому Романовых'), 100);
  assert.strictEqual(denominationFrom('1 рубль 1898 АГ'), 100);
  assert.strictEqual(denominationFrom('Полтина 1859 СПБ ФБ'), 50);
  assert.strictEqual(denominationFrom('Полуполтинник 1765'), 25);
  assert.strictEqual(denominationFrom('Полтинник 1924 ПЛ'), 50);
  assert.strictEqual(denominationFrom('1,5 рубля 10 злотых 1836'), 150);
});
check('дробные номиналы не путаются с целыми', () => {
  assert.strictEqual(denominationFrom('1/2 копейки 1898, UNC, Штемпельный блеск'), 0.5);
  assert.strictEqual(denominationFrom('1/4 копейки 1910'), 0.25);
  assert.strictEqual(denominationFrom('2 копейки 1851 ЕМ'), 2);
});

check('иностранный номинал сразу после запятой; дроби с запятой — как раньше', () => {
  const sp = 'Монеты › Америка Северная и Центральная Америка Канада Памятные';
  const t = 'КАНАДА,1 доллар, Конная полиция Канады 1973(СЕРЕБРО 0,500) С рубля!';
  assert.strictEqual(parseCoin({ title: t, sectionPath: sp }).denomination, '1 доллар (Канада)');
  assert.strictEqual(parseCoin({ title: 'Германия 2,5 марки 1990', sectionPath: null }).denomination, '2,5 марка (Германия)');
  assert.strictEqual(parseCoin({ title: 'США.1/2 доллара 1964', sectionPath: null }).denomination, '0,5 доллар (США)');
  // сохранённый в базе разбор v2 без номинала дочитывается по заголовку, флаги v2 не трогаются
  const { refreshParsed } = require('./coins/parse');
  const old = { v: 2, denomKop: null, foreign: null, world: null, denomination: null, year: 1973, flags: ['отверстие'] };
  const p = refreshParsed(old, t, sp);
  assert.strictEqual(p.denomination, '1 доллар (Канада)');
  assert.deepStrictEqual(p.flags, ['отверстие']);
  assert.strictEqual(p.v, 12);
});

check('флорин: в Австро-Венгрии гульден, в Британии и Австралии 2 шиллинга', () => {
  const d = (title, sectionPath = null) => parseCoin({ title, sectionPath }).denomination;
  assert.strictEqual(d('1 флорин 1879 год.Франц Иосиф.Австро-Венгрия.Серебро.С рубля'), '1 гульден (Австрия)');
  assert.strictEqual(d('1 гульден 1879 Австрия'), '1 гульден (Австрия)'); // та же монета — тот же тип
  assert.strictEqual(d('2 флорина 1879 Австрия'), '2 гульден (Австрия)');
  assert.strictEqual(d('С РУБЛЯ! Флорин 1879 года, СЕРЕБРО', 'Монеты › Европа Австрия 1867-1918'), '1 гульден (Австрия)');
  assert.strictEqual(d('Венгрия 1 флорин 1881'), '1 форинт (Венгрия)');
  assert.strictEqual(d('Великобритания флорин 1937'), '2 шиллинг (Великобритания)');
  assert.strictEqual(d('Австралия 1 Флорин 1954,Серебро,500-я проба'), '2 шиллинг (Австралия)');
  const { fineContent } = require('./coins/metal');
  assert.strictEqual(fineContent(parseCoin({ title: '1 флорин 1879 Австрия', sectionPath: null })).grams, 11.12);
  const { refreshParsed } = require('./coins/parse');
  const old = { v: 3, foreign: null, denomKop: null, world: { unit: 'шиллинг', value: 2, country: 'Австрия' }, denomination: '2 шиллинг (Австрия)', flags: [] };
  assert.strictEqual(refreshParsed(old, '1 флорин 1879 год.Франц Иосиф.Австро-Венгрия', null).denomination, '1 гульден (Австрия)');
});

console.log('разбор лота:');
check('полтина Николая II из раздела «Серебро (полтины)»', () => {
  const p = parseCoin({ title: '50 копеек 1912 ЭБ аUNC Сохран!!!', sectionPath: 'Монеты › Россия › Российская Империя (до 1917) › 1894-1917 (Николай II) › Серебро (полтины)', conditionText: 'II+ (Как новое, AU)' });
  assert.strictEqual(p.denomKop, 50);
  assert.strictEqual(p.year, 1912);
  assert.strictEqual(p.mintmaster, 'ЭБ');
  assert.strictEqual(p.ruler, 'Николай II');
  assert.strictEqual(p.metal, 'silver');
  assert.strictEqual(p.conditionCode, 'II+');
  assert.strictEqual(p.grade, 'AU');
  assert.strictEqual(p.gradeSource, 'ayby');
  assert.strictEqual(p.titleGrade, 'AU');
});
check('состояние ay.by главнее заголовка', () => {
  const p = parseCoin({ title: '25 копеек 1896 год. UNC!', sectionPath: 'Серебро (копейки)', conditionText: 'III (Коллекционное, VF)' });
  assert.strictEqual(p.grade, 'VF');
  assert.strictEqual(p.titleGrade, 'UNC');
  assert.deepStrictEqual(gradeFromAyby('0 (Полировка, Proof)'), { code: '0', grade: 'PF' });
  assert.deepStrictEqual(gradeFromAyby('I (Новое, Unc)'), { code: 'I', grade: 'UNC' });
  assert.deepStrictEqual(gradeFromAyby('IV (Обращение, F)'), { code: 'IV', grade: 'F' });
});
check('подсказки из заголовка', () => {
  assert.strictEqual(gradeFromTitle('15 копеек 1912, aUNC, Штемпельный блеск!'), 'AU');
  assert.strictEqual(gradeFromTitle('5 копеек 1788 КМ, UNC, Отличная!'), 'UNC');
  assert.strictEqual(gradeFromTitle('10 копеек 1913 ВС. Состояние. БЕЗ МЦ'), null);
  assert.strictEqual(gradeFromTitle('1 рубль 1898 Франц Иосиф'), null); // «анц» внутри слова — не UNC
  assert.strictEqual(gradeFromTitle('Полтина 1859 XF+'), 'XF');
  // F после года у немецких марок — монетный двор, а не сохранность
  assert.strictEqual(gradeFromTitle('Вюртемберг 3 марки 1914 F.Германская империя Вильгельм II.Серебро.'), null);
  assert.strictEqual(gradeFromTitle('2 рейхс марки 1926 год. F .Серебро .С рубля'), null);
  assert.strictEqual(gradeFromTitle('5 марок 1975 F VF'), 'VF');
  assert.strictEqual(gradeFromTitle('20 копеек 1915 F'), 'F');
});
check('металл: раздел, год и знак двора', () => {
  assert.strictEqual(metalFrom('5 копеек 1784 ЕМ, aUNC', null, 5, 1784), 'copper');
  assert.strictEqual(metalFrom('5 копеек 1784', 'Медь', 5, 1784), 'copper');
  assert.strictEqual(metalFrom('15 копеек 1925г Федорин 33', 'СССР › 1921-1941 › 15 копеек', 15, 1925), 'silver');
  assert.strictEqual(metalFrom('20 копеек 1932', 'СССР › 1921-1941 › 20 копеек', 20, 1932), 'base');
  assert.strictEqual(metalFrom('Полтинник 1924 ПЛ', 'СССР › 1921-1941 › Полтинники', 50, 1924), 'silver');
  assert.strictEqual(metalFrom('1 рубль 1898 АГ', null, 100, 1898), 'silver');
  // поле «Металл» лота главнее всего
  assert.strictEqual(metalFrom('5 копеек 1784 ЕМ', 'Медь', 5, 1784, 'Серебро'), 'silver');
  assert.strictEqual(parseCoin({ title: '20 копеек 1932', sectionPath: null, specs: { 'Металл': 'Медно-никель' } }).metal, 'base');
});
check('флаги и правитель', () => {
  const p = parseCoin({ title: '25 пенни 1916 s, лот из 9 шт! UNC! Кладовые', sectionPath: 'Русско-финские' });
  assert.ok(p.flags.includes('несколько монет'));
  const c = parseCoin({ title: '1 рубль 1912 КОПИЯ', sectionPath: null });
  assert.ok(c.flags.includes('копия'));
  // стартовая ставка «с 1 рубля» — не номинал; набор из нескольких монет — флаг
  const set = parseCoin({ title: 'С 1 РУБЛЯ! ОДНИМ ЛОТОМ 3 МОНЕТЫ РОССИЙСКАЯ ИМПЕРИЯ 20 15 10 КОПЕЕК 1875 1867 1910 ГОД СЕРЕБРО', sectionPath: null });
  assert.notStrictEqual(set.denomKop, 100);
  assert.ok(set.flags.includes('несколько монет'));
  assert.strictEqual(parseCoin({ title: 'От 1 руб. 50 копеек 1912 ЭБ', sectionPath: null }).denomKop, 50);
  assert.strictEqual(parseCoin({ title: 'Старт 1 р. Полтинник 1924 ПЛ', sectionPath: null }).denomKop, 50);
  assert.strictEqual(parseCoin({ title: 'Рубль 1913 с рубля', sectionPath: null }).denomKop, 100);
  const isSet = (t) => parseCoin({ title: t, sectionPath: null }).flags.includes('несколько монет');
  assert.strictEqual(isSet('3 монеты 1921-1931 серебро'), true);
  assert.strictEqual(isSet('1 и 2 копейки 1913'), true);
  assert.strictEqual(isSet('Лот 5 копеек 1899 и 10 копеек 1913'), true);
  assert.strictEqual(isSet('7 рублей 50 копеек 1897'), false);
  assert.strictEqual(isSet('1/2 копейки 1912'), false);
  assert.strictEqual(isSet('1 рубль 1924 ПЛ цена 90 руб'), false);
  assert.strictEqual(isSet('Монета 1 рубль 1912 300 лет 1613-1913'), false);
  assert.strictEqual(parseCoin({ title: '1 рубль 1768 СПБ', sectionPath: null }).ruler, 'Екатерина II');
  assert.strictEqual(parseCoin({ title: 'Полтинник 1924 ПЛ', sectionPath: 'СССР' }).ruler, 'СССР');
});
check('ключи группировки от узкого к широкому', () => {
  const p = parseCoin({ title: '1 рубль 1898 АГ', sectionPath: 'Серебро (рубли)' });
  assert.deepStrictEqual(groupKeys(p).map((k) => k.key), ['100|1898|АГ', '100|1898', '100|Николай II']);
  assert.strictEqual(groupKeys(p)[0].label, '1 рубль 1898 АГ');
  assert.deepStrictEqual(groupKeys(parseCoin({ title: 'Монета старинная', sectionPath: null })), []);
});

console.log('карточки и итоги:');
check('время до конца и цена из карточки', () => {
  assert.strictEqual(parseTimeLeft('6 д'), 6 * 86400e3);
  assert.strictEqual(parseTimeLeft('1 д 3 ч'), 86400e3 + 3 * 3600e3);
  assert.strictEqual(parseTimeLeft('23 мин'), 23 * 60e3);
  assert.strictEqual(parseTimeLeft('12 ч 24 м'), 12 * 3600e3 + 24 * 60e3);
  assert.strictEqual(parseTimeLeft('6  д'), 6 * 86400e3);
  assert.strictEqual(parseTimeLeft(''), null);
  assert.strictEqual(parsePrice('1 250,00'), 1250);
  assert.strictEqual(parsePrice('890,00 бел. руб.'), 890);
});
check('итог торгов и фильтр уведомлений', () => {
  assert.strictEqual(decideOutcome({ bids: 0 }, { statusText: 'Лот продан', bids: 0 }), 'sold');
  assert.strictEqual(decideOutcome({ bids: 2 }, { statusText: null, bids: 2 }), 'sold');
  assert.strictEqual(decideOutcome({ bids: 0 }, { statusText: 'Торги завершены без ставок', bids: 0 }), 'unsold');
  const monitor = { metals: ['silver'] };
  assert.strictEqual(worthNotifying(monitor, { isSilver: true, metal: 'silver', flags: [] }, { ended: false }), true);
  assert.strictEqual(worthNotifying(monitor, { isSilver: false, metal: 'copper', flags: [] }, { ended: false }), false);
  assert.strictEqual(worthNotifying(monitor, { isSilver: true, metal: 'silver', flags: ['копия'] }, { ended: false }), false);
  assert.strictEqual(worthNotifying(monitor, { isSilver: true, metal: 'silver', flags: [] }, { ended: true }), false);
});
check('когда слать: фикс-цена сразу, аукцион (и с «купить сейчас») — за ≤12 ч до конца', () => {
  const monitor = { metals: ['silver'] };
  const silver = { isSilver: true, metal: 'silver', flags: [] };
  const h = (n) => new Date(Date.now() + n * 3600e3);
  assert.strictEqual(notifyTiming(monitor, silver, { ended: false, saleType: 'buy_now', endsAt: h(72) }), 'now');
  // ставка за дни до конца — не цена; цену выкупа considerLot сравнивает сразу
  assert.strictEqual(notifyTiming(monitor, silver, { ended: false, saleType: 'auction_buynow', endsAt: h(72) }), 'closing');
  assert.strictEqual(notifyTiming(monitor, silver, { ended: false, saleType: 'auction_buynow', endsAt: h(20) }), 'quiet');
  assert.strictEqual(notifyTiming(monitor, silver, { ended: false, saleType: 'auction_buynow', endsAt: h(AUCTION_NOTIFY_HOURS - 1) }), 'now');
  assert.strictEqual(notifyTiming(monitor, silver, { ended: false, saleType: 'auction', endsAt: h(72) }), 'closing');
  assert.strictEqual(notifyTiming(monitor, silver, { ended: false, saleType: 'auction', endsAt: h(AUCTION_NOTIFY_HOURS - 1) }), 'now');
  assert.strictEqual(notifyTiming(monitor, { isSilver: false, metal: 'copper', flags: [] }, { ended: false, saleType: 'auction', endsAt: h(1) }), 'never');
});
check('фильтр монет для Kufar по заголовку', () => {
  const { parseCoin } = require('./coins/parse');
  const ok = (t) => { const p = parseCoin({ title: t, sectionPath: null }); return p.isSilver && !p.flags.includes('копия') && !p.flags.includes('несколько монет'); };
  assert.strictEqual(ok('1 рубль 1898 АГ Николай II серебро'), true);
  assert.strictEqual(ok('Полтинник 1924 ПЛ'), true);
  assert.strictEqual(ok('Монеты разных стран очень дешево'), false);
  assert.strictEqual(ok('5 копеек 1784 ЕМ'), false);
  assert.strictEqual(ok('Рубль 1912 копия'), false);
  assert.strictEqual(ok('Набор 10 шт 20 копеек 1925'), false);
  // Нацбанк РБ: 20 рублей серебро, 1 рубль медно-никель
  assert.strictEqual(ok('Памятная монета 20 рублей НБ РБ Беларусь серебро 2010'), true);
  assert.strictEqual(ok('20 рублей Беларусь Слуцкие пояса'), true);
  assert.strictEqual(ok('УНОВИС. Редкая монета НБ РБ. 1 рубль.'), false);
});

check('русско-финские: пенни и марки — серебро/золото до 1917, ключ рынка', () => {
  const { parseCoin } = require('./coins/parse');
  const { fineContent } = require('./coins/metal');
  const sp = 'Монеты › Россия › Российская Империя (до 1917) › 1894-1917 (Николай II) › Русско-финские';
  const p = parseCoin({ title: '25 pennia 1916 года-1.', sectionPath: sp });
  assert.strictEqual(p.metal, 'silver');
  assert.strictEqual(fineContent(p).grams, 0.96);
  assert.deepStrictEqual(groupKeys(p).map((k) => k.key), ['W|Финляндия|пенни25|1916']);
  assert.strictEqual(parseCoin({ title: '1 марка 1915', sectionPath: sp }).metal, 'silver');
  assert.strictEqual(parseCoin({ title: '20 марок 1913 Финляндия', sectionPath: null }).metal, 'gold');
  assert.strictEqual(parseCoin({ title: '25 пенни 1921', sectionPath: null }).metal, null); // после 1917 — медно-никель
  assert.strictEqual(parseCoin({ title: '2 марки 1911 Бавария', sectionPath: null }).foreign.unit, 'марка'); // германские — как были
});

check('все разделы ay.by: карточки только серебро/золото, без копий', () => {
  const { cardWanted } = require('./coins');
  const { MONITORS } = require('./config');
  const silver = MONITORS.find((m) => m.key === 'coins-silver');
  const gold = MONITORS.find((m) => m.key === 'coins-gold');
  assert.ok(!silver.sections.some((s) => /kopii/.test(s.url)) && silver.sections.length >= 10);
  assert.strictEqual(cardWanted(silver, { title: '25 pennia 1916 года-1.', short: 'Серебро, 1916' }), true);
  assert.strictEqual(cardWanted(silver, { title: 'Талер 1765 Австрия', short: 'Серебро, 1765' }), true); // металл из карточки
  assert.strictEqual(cardWanted(silver, { title: '1 рубль 1898 АГ', short: '' }), true);                 // по заголовку
  assert.strictEqual(cardWanted(silver, { title: '2 копейки 1964 года СССР', short: '' }), false);
  assert.strictEqual(cardWanted(silver, { title: 'Рубль 1898 копия', short: 'Серебро, 1898' }), false);
  assert.strictEqual(cardWanted(gold, { title: '10 гульденов 1912 Нидерланды', short: 'Золото, 1912' }), true);
  assert.strictEqual(cardWanted(gold, { title: '1 рубль 1898 АГ', short: '' }), false);
  // сертификат без монеты (ay.by 5040457095): не серебро, хотя в карточке «Серебро»
  assert.strictEqual(cardWanted(silver, { title: 'Сертификат к памятной монете Церковь–крепость Сынковичи. Серия "Памятники архитектуры Беларуси" 20 рублей 2000 год', short: 'Серебро, 2000' }), false);
  assert.strictEqual(cardWanted(silver, { title: 'Футляр и сертификат для монеты 20 рублей Полоцк 1998', short: 'Серебро' }), false);
  assert.strictEqual(cardWanted(silver, { title: 'Буклет к монете 20 рублей 2000, без монеты', short: 'Серебро' }), false);
  // ay.by 5041540156: «Буклеты разные к серии …» и раздел «Буклеты, сертификаты»
  assert.strictEqual(cardWanted(silver, { title: 'Буклеты разные к серии Праваслаўныя цудатворныя іконы. 20 рублей и 500 р. Серебро .', short: 'Серебро' }), false);
  assert.ok(parseCoin({ title: '20 рублей 2010 Икона', sectionPath: 'Монеты › Беларусь (после 1991) › Буклеты, сертификаты' }).flags.includes('не монета'));
  assert.ok(!parseCoin({ title: '20 рублей 2010 Икона', sectionPath: 'Монеты › Беларусь (после 1991) › Серебро' }).flags.includes('не монета'));
  // ay.by 5041929853: «Серебро 999.Унция» — унция чистого серебра
  const congo = parseCoin({ title: '240 франков Республики Конго 2013года.Китайский лунный календарь-Год змеи. Серебро 999.Унция .', sectionPath: null });
  assert.strictEqual(congo.content && congo.content.fineGrams, 31.1);
  assert.strictEqual(parseCoin({ title: 'Панда 2015 серебро 999 унция', sectionPath: null }).content.fineGrams, 31.1);
  assert.strictEqual(parseCoin({ title: 'Британия 1 / 2 унции серебро 2020', sectionPath: null }).content.fineGrams, 15.55);
  assert.strictEqual(cardWanted(silver, { title: '20 рублей 1998 Полоцк в капсуле с сертификатом', short: 'Серебро, 1998' }), true);
  // «1 / 2 марки» с пробелами — половина марки (2,5 г серебра), не 2 марки (ay.by 5041902713)
  const half = parseCoin({ title: 'Германия 1 / 2 марки 1914 А ( серебро ) Состояние СУПЕР', sectionPath: null });
  assert.strictEqual(half.foreign.value, 0.5);
  assert.strictEqual(half.foreign.mint, 'A');
  assert.strictEqual(half.denomination, '½ марки');
  assert.strictEqual(parseCoin({ title: 'Германия 1914 2 марки A', sectionPath: null }).foreign.value, 2);
  // обратная косая черта (ay.by 5038444213): «1 \ 2 марки» — тоже половина
  assert.strictEqual(parseCoin({ title: 'Германия 1 \\ 2 марки 1907 А ( отличное состояние )', sectionPath: null }).foreign.value, 0.5);
  assert.strictEqual(parseCoin({ title: '1\\2 копейки 1899', sectionPath: null }).denomKop, 0.5);
  const { notifyBlocker } = require('./coins/parse');
  assert.strictEqual(notifyBlocker(parseCoin({ title: 'Коробка для монеты 20 рублей 2000', sectionPath: null }), 'buy_now'), 'не монета (сертификат, футляр)');
});

check('Kufar: оценивается только конкретная монета из серебра или золота', () => {
  const { coinListingBlocker } = require('./listings');
  const why = (title, description = '') => coinListingBlocker(parseCoin({ title, sectionPath: null, description }), title);
  // конкретные монеты — оцениваются
  for (const title of ['Монета рубль серебро 1924 г.', 'Один полтинник 1924г', 'Монета 2 марки 1901 серебро Пруссия', '3 марки 1909', 'Серебряная монета НБРБ "Телец"']) assert.strictEqual(why(title), null, title);
  // россыпь, подборки, лоты на вес, общие заголовки
  for (const title of ['монеты СССР. серебро. цена за всё', '20 копеек разных годов ссср серебро', 'монеты РИ (серебро) 5 шт', 'Серебряные монеты НБРБ 2008 г.в.',
    'Солнечная система. Комплект серебряных монет РБ', 'Серебро лом 500 гр', 'Коллекция серебряных монет', 'Рубли серебро одним лотом']) assert.strictEqual(why(title), 'россыпь / несколько монет', title);
  assert.strictEqual(why('Монеты иностранные см.описание и фото', '50 копеек 1924г. 25р.'), 'не серебро и не золото');
  assert.strictEqual(why('Монеты СССР'), 'не серебро и не золото');
  assert.strictEqual(why('Копия 1 рубль 1924 серебро'), 'копия');
  // медный пятак Екатерины II — не серебро; серебряные 5 копеек 1882–1910 (медных тогда не было) — серебро;
  // 1867–1881 чеканили и медные пятаки, и серебряные 5 копеек — без слова «серебро» металл неизвестен
  assert.strictEqual(why('5 копеек 1778'), 'не серебро и не золото');
  assert.strictEqual(why('монета 5 копеек 1890г Александра 3'), null);
  assert.strictEqual(why('монета 5 копеек 1880г Александра 2'), 'не серебро и не золото');
  assert.strictEqual(why('монета 5 копеек 1880г серебро'), null);
});
check('перевыставленный «купить сейчас» без покупателя по той же цене — не выгодный лот', () => {
  const { staleBuyNow } = require('./coins');
  const noBuyer = { outcome: 'unsold', final_bids: 0, bids: 0, start_price: 18, last_price: 18 };
  assert.strictEqual(staleBuyNow(18, [noBuyer]), true);
  assert.strictEqual(staleBuyNow(20, [noBuyer]), true);
  assert.strictEqual(staleBuyNow(15, [noBuyer]), false); // цену снизили — смотреть заново
  assert.strictEqual(staleBuyNow(18, []), false);
  assert.strictEqual(staleBuyNow(18, [{ outcome: 'unsold', final_bids: 4, last_price: 50, start_price: 1 }]), false); // были ставки — другой случай
  assert.strictEqual(staleBuyNow(18, [{ outcome: 'sold', final_bids: 0, start_price: 18 }]), false);
});
check('пара монет с номиналом у каждой («1/2 марки 1915 G и 1 марка 1915 A») — подборка; и у сохранённых раньше продаж', () => {
  const { flagsFrom, refreshParsed } = require('./coins/parse');
  for (const t of ['С рубля без мц! 1/2 марки 1915 G и 1 марка 1915 A Германия - серебро - ms 65 IGC', '25 пенни 1917 s и 50 пенни 1917 русская Финляндия - ms 66 HGC', '50 и 25 пенни 1917 MS 66 HGC! Парой!', '1 доллар 1965 + 1 доллар 1966 Канада']) {
    assert.ok(flagsFrom(t, '').includes('несколько монет'), t);
    assert.ok(refreshParsed({ v: 11, flags: [], metal: 'silver', isPrecious: true }, t).flags.includes('несколько монет'), t);
  }
  for (const t of ['1/4 талера, 8 шиллингов 1622 год Люнебург', '2 талера (3 1/2 гульдена) 1841', '3 марки 1913 Пруссия и сертификат', 'С 1 рубля! 1 марка 1914 и подарок', '5 марок 1913 Вильгельм и 25 лет правления']) assert.ok(!flagsFrom(t, '').includes('несколько монет'), t);
});
check('подборки по годам: «сборный лот», «погодовка», список годов; годы события на памятной монете — нет', () => {
  const { flagsFrom } = require('./coins/parse');
  const multi = (title) => flagsFrom(title, '').includes('несколько монет');
  for (const title of ['Сборный лот монет 10 копеек. 1924, 1925, 1927, 1928', 'Монеты СССР 10 копеек 1924-1957 погодовка', 'С рубля без мц! 10 копеек 1924, 27 и 30', '15 копеек 1925, 1927', '10 копеек 1895г и 1899г',
    'С рубля без мц! 1/2 и 1 марки 1915 Германия - яркий штемпельный блеск! Серебро!', 'Пруссия 2 и 3 марки 1913', '1, 2, 5 марок 1875',
    'Комплект монет "Верховный суд"', '700 штук по 10 рублей 2000 года', 'Монеты РИ, РП, 102 штуки, без буратин+ чутка серебра.']) assert.strictEqual(multi(title), true, title);
  for (const title of ['Германия 1 марка 1915 G .38', '3 марки 1913, Пруссия', '1/2 марки 1915 A', 'С 1,5 рубля! 1 марка 1915', '5 марок 1935, 1 марка 1915 в описании', 'Канада 1 доллар 1972, 2 фото',
    'Рысь . Lynx . Золото-Брильянты. Золотая, проба золота: 999 , 50 рублей , 7.78 грамма', 'Курляндия, Эрнст Иоганн Бирон (1737-1740, 1763-1769), 3 гроша 1764 г.']) assert.strictEqual(multi(title), false, title);
  // тираж и чужие списки годов в описании — не число монет в лоте
  for (const d of ['Качество: Proof.\nТираж: 5000 шт.', 'серебро 900/ 10 г, Биткин #196, тираж 244 562 шт.', 'Выпущено всего 1199 шт', 'Ограниченным тиражом 500 монет',
    'Покупаю ПЭВМ (ЕС 1840, 1841, ДВК-2М)', 'Вставка Бриллиант 2 шт.', 'МИР глазами детей. 599шт.', 'Цена указана за 1 шт!!', 'рутений с позолотой, 99 шт. на весь мир',
    'Отличный экземпляр для погодовки или коллекции']) assert.strictEqual(flagsFrom('Фиджи 1 доллар 2020', d).includes('несколько монет'), false, d);
  for (const d of ['В лоте 3 шт.', 'Продаю 5 монет одним лотом', 'Полугрош. 1/2 гроша .Сигизмунд||.Вильно.5 шт.']) assert.strictEqual(flagsFrom('Серебро', d).includes('несколько монет'), true, d);
  for (const title of ['СССР 10 копеек 1924', '1 рубль 1965 20 лет Победы 1941-1945', '3 марки 1913 Саксония. Битва народов 1813-1913', 'Рубль 1913 300 лет дома Романовых, 1613-1913', '1 рубль 1924, СССР, серебро']) assert.strictEqual(multi(title), false, title);
});
check('Kufar: названа ли монета в заголовке (иначе — опознание по фото)', () => {
  const { coinNamed } = require('./listings');
  const named = (title) => coinNamed(parseCoin({ title, sectionPath: null }));
  for (const title of ['Монета рубль серебро 1924 г.', '3 марки 1909', 'Канада 1 доллар 1987г серебро']) assert.strictEqual(named(title), true, title);
  for (const title of ['Монета. Серебро.', 'Памятная монета НБРБ СЕРЕБРО', 'серебряная монета Швеции', 'Рубль серебро', 'МОНЕТА СЕРЕБРО 1910']) assert.strictEqual(named(title), false, title);
});
check('«не копия» в описании — не копия', () => {
  const { flagsFrom } = require('./coins/parse');
  assert.strictEqual(flagsFrom('1 рубль 1924', 'Оригинал, не копия, не подделка').includes('копия'), false);
  assert.strictEqual(flagsFrom('1 рубль 1924', 'копия хорошего качества').includes('копия'), true);
  assert.strictEqual(flagsFrom('1 рубль 1924', 'не оригинал').includes('копия'), true);
});

check('завершённый лот ay.by: «Завершён … Лот продан за …» → продан, итоговая цена, дата окончания', () => {
  const { interpretLot, parseEndedAt } = require('./coins/ayby');
  const base = { title: '1/2 копейки 1899 СПБ.', timerSeconds: 0, priceText: '3,50 руб.', bidsText: '1 сделка', hasBidButton: false, hasBuyNow: false, bargain: false, specs: { 'Состояние': 'III (Коллекционное, VF)' }, photos: [], titleAreaText: '1/2 копейки 1899 СПБ. Завершён26 октября в 16:09:04', categoryPath: 'Монеты › Россия Российская Империя (до 1917) 1894-1917 (Николай II) Медь 1/2 копейки 1899 СПБ.' };
  const sold = interpretLot({ ...base, endedAtText: '26 октября в 16:09:04', soldText: 'Лот продан за 3,50 бел. руб. 26 октября в 16:09:04, победитель Wolf71', unsoldText: null, statusHint: 'Лот продан за 3,50 бел' }, 200);
  assert.strictEqual(sold.ended, true);
  assert.strictEqual(sold.sold, true);
  assert.strictEqual(sold.finalPrice, 3.5);
  assert.strictEqual(sold.price, 3.5);
  assert.strictEqual(sold.endsAt, null);
  assert.strictEqual(sold.saleType, 'buy_now'); // «1 сделка» — выкуплен, а не аукцион с одной ставкой
  assert.strictEqual(sold.categoryPath, 'Монеты › Россия Российская Империя (до 1917) 1894-1917 (Николай II) Медь');
  assert.strictEqual(sold.endedAt.toISOString(), `${new Date().getUTCFullYear()}-10-26T13:09:04.000Z`); // минское 16:09 = 13:09 UTC
  assert.strictEqual(decideOutcome({ bids: 0 }, sold), 'sold');
  const auction = interpretLot({ ...base, priceText: '261,00 руб.', bidsText: '16 ставок', endedAtText: '28 октября в 22:19:02', soldText: 'Лот продан за 261,00 бел. руб. 28 октября в 22:19:02, победитель Кирилл', unsoldText: null, statusHint: null }, 200);
  assert.strictEqual(auction.bids, 16);
  assert.strictEqual(auction.finalPrice, 261);
  const unsold = interpretLot({ ...base, timerSeconds: null, endedAtText: '28 октября в 22:19:02', soldText: null, unsoldText: 'Торги завершены без ставок', statusHint: null }, 200);
  assert.strictEqual(unsold.ended, true);
  assert.strictEqual(unsold.sold, false);
  assert.strictEqual(decideOutcome({ bids: 0 }, unsold), 'unsold');
  // продавец снял лот раньше срока: итог известен сразу (coins.js notifyClosingSoon не держит его в очереди до старого срока)
  const pulled = interpretLot({ ...base, timerSeconds: 0, endedAtText: '22 декабря в 18:27:05', soldText: null, unsoldText: 'Снят с торгов продавцом 22 декабря в 18:27:05', statusHint: null }, 200);
  assert.deepStrictEqual([pulled.ended, Boolean(pulled.endedAt), pulled.sold, /снят/i.test(pulled.statusText)], [true, true, false, true]);
  // вес из ответа модели о другом лоте с тем же номиналом и годом — без названия чужой монеты
  const { forTitle } = require('./coins/content');
  const guess = { fineGrams: 16.67, basis: 'по модели: Пруссия, 1 талер 1866 г., «Победа в войне», 18,52 г × проба 900 — проверьте вес' };
  const tp = { denomination: '1 талер (Германия)', year: 1866 };
  assert.strictEqual(forTitle(guess, 'Пруссия. Талер', 'Ганновер. Георг V', tp).basis, 'по модели, вес другого лота «1 талер (Германия) 1866»: 18,52 г × проба 900 — проверьте вес');
  assert.strictEqual(forTitle(guess, 'Пруссия. Талер', 'Пруссия. Талер', tp).basis, guess.basis);
  const live = interpretLot({ ...base, timerSeconds: 3600, endedAtText: null, soldText: null, unsoldText: null, statusHint: null }, 200);
  assert.strictEqual(live.ended, false);
  assert.ok(live.endsAt instanceof Date);
  assert.strictEqual(parseEndedAt('5 января 2025 в 9:05').toISOString(), '2025-01-05T06:05:00.000Z');
  assert.strictEqual(parseEndedAt('когда-нибудь'), null);
});

console.log('оценка:');
const cm = require('./coins/market');
const row = (title, grade, price, o = {}) => ({ id: o.id || Math.random(), source: o.source || 'ayby', status: o.status || 'active', sale_type: o.sale || 'buy_now', grade, current_price: price, final_price: o.final ?? (o.outcome === 'sold' ? price : null), outcome: o.outcome ?? null, bids: o.bids ?? 0, parsed: parseCoin({ title, sectionPath: 'Серебро' }) });
const SOLD = { outcome: 'sold', sale: 'auction' };
const rows = [
  row('1 рубль 1898 АГ', 'VF', 120, SOLD), row('Рубль 1898 АГ', 'VF', 130, SOLD), row('1 рубль 1898 АГ', 'VF', 110, { ...SOLD, final: 100 }),
  row('1 рубль 1898 АГ', 'VF', 400), row('1 рубль 1898 АГ', 'VF', 450, { source: 'kufar', status: 'inactive' }), // просят — не ориентир
  row('1 рубль 1898 АГ', 'XF', 300, SOLD), row('1 рубль 1898 АГ', 'XF', 320, SOLD), row('1 рубль 1898 АГ', 'XF', 280, SOLD),
  row('1 рубль 1899 ФЗ', 'VF', 125), row('1 рубль 1897 АГ', 'VF', 115, { sale: 'auction', bids: 0 }), // старт без ставок — не цена
  row('1 рубль 1898 АГ копия', 'VF', 20), // копии в оценку не идут
];
check('наша оценка: та же группа и то же состояние, медиана продаж ay.by; цены «просят» отдельно', () => {
  const p = parseCoin({ title: '1 рубль 1898 АГ', sectionPath: 'Серебро', conditionText: 'III (Коллекционное, VF)' });
  const m = cm.marketEstimate(rows, p);
  assert.strictEqual(m.label, '1 рубль 1898 АГ');
  assert.strictEqual(m.soldN, 3);
  assert.strictEqual(m.refMedian, 120);
  assert.strictEqual(m.askN, 2);
  assert.strictEqual(m.askMedian, 425);
  const x = cm.marketEstimate(rows, parseCoin({ title: 'Рубль 1898 АГ XF', sectionPath: 'Серебро', conditionText: 'II (Эстетическое, XF)' }));
  assert.strictEqual(x.refMedian, 300);
  assert.strictEqual(cm.marketEstimate(rows, parseCoin({ title: '1 рубль 1898 АГ', sectionPath: 'Серебро' })), null); // без состояния — нет оценки
  assert.strictEqual(cm.marketEstimate(rows, parseCoin({ title: 'Полтина 1898', sectionPath: 'Серебро', conditionText: 'III (Коллекционное, VF)' })), null);
});
check('ориентир — самый низкий из источников, порог выгоды 30%', () => {
  const p = parseCoin({ title: '1 рубль 1898 АГ', sectionPath: 'Серебро', conditionText: 'III (Коллекционное, VF)' });
  const catalog = { source: 'numista', title: '1 Rouble - Nicholas II', prices: { F: 60, VF: 150, XF: 400 } };
  const e = cm.assess({ parsed: p, price: 100, rows: [], catalog }); // только каталог
  assert.strictEqual(e.referenceSource, 'numista');
  assert.strictEqual(e.reference, 150);
  assert.strictEqual(e.deviationPct, -33);
  assert.strictEqual(e.isBargain, true);
  const both = cm.assess({ parsed: p, price: 100, rows, catalog }); // каталог 150, наша медиана 120 → берём 120
  assert.strictEqual(both.referenceSource, 'market');
  assert.strictEqual(both.reference, 120);
  assert.strictEqual(both.isBargain, false);
  const e2 = cm.assess({ parsed: p, price: 100, rows }); // без каталога — наша медиана 120
  assert.strictEqual(e2.referenceSource, 'market');
  assert.strictEqual(e2.deviationPct, -17);
  assert.strictEqual(e2.isBargain, false);
  const e3 = cm.assess({ parsed: parseCoin({ title: 'Полтина 1898', sectionPath: 'Серебро', conditionText: 'III (Коллекционное, VF)' }), price: 50, rows });
  assert.strictEqual(e3.reference, null);
  assert.strictEqual(e3.isBargain, false);
  // состояние AU, каталог знает только до XF → ближайшее ниже
  const au = cm.assess({ parsed: parseCoin({ title: '1 рубль 1898 АГ', sectionPath: 'Серебро', conditionText: 'II+ (Как новое, AU)' }), price: 200, rows, catalog });
  assert.strictEqual(au.catalog.grade, 'XF');
  assert.strictEqual(au.catalog.exact, false);
});
check('строки оценки в карточке', () => {
  const p = parseCoin({ title: '1 рубль 1898 АГ', sectionPath: 'Серебро', conditionText: 'III (Коллекционное, VF)' });
  const notSimilar = (l) => !l.startsWith('🧾') && !l.startsWith(' • '); // похожие продажи проверяет свой тест
  const lines = cm.formatEstimateLines(cm.assess({ parsed: p, price: 100, rows, catalog: { source: 'numista', prices: { VF: 150 } } })).filter(notSimilar);
  assert.deepStrictEqual(lines, ['📚 Numista (VF): 150 р.', '📊 Наша база (1 рубль 1898 АГ, VF): 120 р. по 3 продажам; просят 425 р. (2 лот.) — не ориентир', '🟡 На 17% (20 р.) ниже нашей базы',
    '💡 Рекомендуемая цена покупки: до 86 р. (ориентир 120 р. × 0,72)',
    // шесть продаж того же рубля в любом заявленном состоянии — три группы по цене
    '🎚 Цена покупки по трём ценовым группам (продаж той же монеты: 6): дешёвые до 79 р. (продажи 100–120) · средние до 147 р. (продажи 130–280) · дорогие до 223 р. (продажи 300–320)']);
  assert.deepStrictEqual(cm.formatEstimateLines(cm.assess({ parsed: p, price: 100, rows: [] })), ['📊 Наша база: похожих лотов в этом состоянии ещё не было', '⚪ Ориентира пока нет: ни каталога, ни трёх продаж на ay.by']);
  // несколько источников — каждый своей строкой, вердикт по самому низкому (Numista 140), редкость из справочника типа
  const multi = cm.assess({ parsed: p, price: 100, rows: [], coinType: { konros: 'R1+', mintage: 1100002 },
    catalogs: [{ source: 'gdenashel', prices: { VF: 150, XF: 400 }, samples: { VF: 42, XF: 17 }, windowYears: 3 }, { source: 'numista', prices: { VF: 140 } }] });
  assert.strictEqual(multi.reference, 140);
  assert.strictEqual(multi.referenceSource, 'numista');
  assert.strictEqual(multi.catalogs.length, 2);
  assert.deepStrictEqual(cm.formatEstimateLines(multi), [
    '📚 gdenashel.ru, аукционы РФ (VF, 42 прох. за 3 г.): 150 р.',
    '📚 Numista (VF): 140 р.',
    '📊 Наша база: похожих лотов в этом состоянии ещё не было',
    '💎 Редкость: эпическая 🟣 · Конрос R1+ · тираж 1 100 002 · 59 прох. за 3 г.',
    '🟡 На 29% (40 р.) ниже Numista', // 29% < 30% и 40 р. < 50 р. — ещё не выгода
    '💡 Рекомендуемая цена покупки: до 100 р. (ориентир 140 р. × 0,72)',
  ]);
  // слабы MS64+ из архива РФ: не ориентир для UNC-лота, только строка для справки; ориентир — наша база
  const unc = parseCoin({ title: '15 копеек 1908', sectionPath: 'Серебро', conditionText: 'I (Новое, Unc)' });
  const uncRows = [row('15 копеек 1908', 'UNC', 100, SOLD), row('15 копеек 1908', 'UNC', 110, SOLD), row('15 копеек 1908', 'UNC', 90, SOLD)];
  const slab = cm.assess({ parsed: unc, price: 9, rows: uncRows,
    catalogs: [{ source: 'gdenashel', prices: { 'MS64+': 458, XF: 40 }, samples: { 'MS64+': 4, XF: 6 }, windowYears: 3 }] });
  assert.strictEqual(slab.catalog.grade, 'XF'); // ближайшее состояние ниже UNC, MS64+ не в шкале
  assert.strictEqual(slab.reference, 100); // точное состояние есть только у нашей базы → она ориентир, а не «ближайший XF»
  assert.strictEqual(slab.referenceSource, 'market');
  const slabLines = cm.formatEstimateLines(slab);
  assert.ok(slabLines.includes('🏛 gdenashel.ru, слабы MS64+, 4 прох. за 3 г.: 458 р. — для справки, не ориентир'), slabLines.join('\n'));
  assert.ok(slabLines.at(-2).startsWith('🟢 На 91% (91 р.) ниже нашей базы'), slabLines.join('\n'));
  // точного состояния нет ни у кого → ближайшее ниже из каталога
  const nearest = cm.assess({ parsed: unc, price: 9, rows: [], catalogs: [{ source: 'gdenashel', prices: { XF: 40 } }] });
  assert.strictEqual(nearest.reference, 40);
  assert.strictEqual(nearest.catalog.exact, false);
  // ставка идущего аукциона — не цена для нашей базы; итог торгов и фикс-цена — да
  assert.strictEqual(cm.usablePrice({ sale_type: 'auction', current_price: 9, bids: 5, outcome: null }), null);
  assert.deepStrictEqual(cm.usablePrice({ sale_type: 'auction', current_price: 9, final_price: 120, bids: 12, outcome: 'sold' }), { price: 120, sold: true });
  assert.deepStrictEqual(cm.usablePrice({ sale_type: 'buy_now', current_price: 95, outcome: null }), { price: 95, sold: false });
  // пропавшее объявление Kufar — не продажа: могли снять и так
  assert.deepStrictEqual(cm.usablePrice({ source: 'kufar', status: 'inactive', current_price: 60, outcome: null }), { price: 60, sold: false });
});
check('ориентир не из цен «купить сейчас»: 20 копеек 1862 AU за 99 р. при 8 лотах «просят 160» и одной продаже', () => {
  const p = parseCoin({ title: '20 копеек 1862', sectionPath: 'Серебро', conditionText: 'II+ (Как новое, AU)' });
  const ask = (t, price) => ({ id: Math.random(), source: 'ayby', sale_type: 'buy_now', grade: 'AU', current_price: price, outcome: null, title: t, parsed: parseCoin({ title: t, sectionPath: 'Серебро' }) });
  const base = [ask('20 копеек 1861', 150), ask('20 копеек 1863', 160), ask('20 копеек 1867', 170), ask('20 копеек 1870', 160), ask('20 копеек 1875', 155),
    { ...ask('20 копеек 1879', 140), sale_type: 'auction', final_price: 140, outcome: 'sold' }];
  const e = cm.assess({ parsed: p, price: 99, rows: base, catalogs: [{ source: 'numista', prices: { AU: 173 } }] });
  assert.strictEqual(e.market.level, 'ruler');
  assert.strictEqual(e.market.refMedian, null);
  assert.strictEqual(e.reference, 173); // Numista, а не медиана «просят» по всем годам
  assert.ok(cm.formatEstimateLines(e).includes('📊 Наша база (20 копеек, Александр II, AU): продаж 1 (140 р.), все годы; просят 160 р. (5 лот.) — не ориентир'), cm.formatEstimateLines(e).join('\n'));
  // три продажи того же года — ориентир, «просят» по-прежнему только для справки
  const sold = (price) => ({ ...ask('20 копеек 1862', price), sale_type: 'auction', final_price: price, outcome: 'sold' });
  const y = cm.assess({ parsed: p, price: 99, rows: [...base, sold(120), sold(130), sold(110), ask('20 копеек 1862', 300)] });
  assert.strictEqual(y.market.label, '20 копеек 1862');
  assert.strictEqual(y.market.refMedian, 120);
  assert.strictEqual(y.reference, 120);
});
check('состояние со слов продавца: каталоги на ступень ниже, слабам и фото верим', () => {
  const numista = { source: 'numista', prices: { F: 40, VF: 60, XF: 95, AU: 173 } };
  const p = parseCoin({ title: '20 копеек 1862', sectionPath: 'Серебро', conditionText: 'II+ (Как новое, AU)' });
  const e = cm.assess({ parsed: p, price: 99, rows: [], catalogs: [numista], gradeDiscount: 1 });
  assert.strictEqual(e.catalog.grade, 'XF');
  assert.strictEqual(e.reference, 95);
  assert.strictEqual(e.isBargain, false); // 99 при 95 — не выгодно, а при AU 173 было бы «−43%»
  assert.ok(cm.formatEstimateLines(e).includes('📉 Каталоги — по XF, а не AU: без слаба состояние обычно завышено'), cm.formatEstimateLines(e).join('\n'));
  // фото, слаб, предположение F для Kufar — без скидки; G ниже не уходит
  assert.strictEqual(cm.catalogGrade({ ...p, gradeSource: 'photo' }, 1), 'AU');
  assert.strictEqual(cm.catalogGrade({ ...p, gradeSource: null }, 1), 'AU');
  assert.strictEqual(cm.catalogGrade({ ...p, slab: { bucket: null } }, 1), 'AU');
  assert.strictEqual(cm.catalogGrade({ ...p, grade: 'G' }, 1), 'G');
  assert.strictEqual(cm.catalogGrade(parseCoin({ title: '1 рубль 1924 XF', sectionPath: 'Серебро' }), 1), 'VF');
  assert.strictEqual(cm.catalogGrade(p, 0), 'AU');
});
check('редкость: шкала Конроса, иначе частота проходов', () => {
  assert.strictEqual(cm.rarityTier({}).name, 'обычная');
  assert.strictEqual(cm.rarityTier({ konros: 'R' }).name, 'редкая');
  assert.strictEqual(cm.rarityTier({ konros: 'R1+' }).name, 'эпическая');
  assert.strictEqual(cm.rarityTier({ konros: 'R2' }).name, 'легендарная');
  assert.strictEqual(cm.rarityTier({ konros: 'R3' }).name, 'реликвия');
  assert.strictEqual(cm.rarityTier({ konros: 'R4' }).level, 4);
  assert.strictEqual(cm.rarityTier({ passes: 5, windowYears: 3 }).name, 'редкая');   // < 3 проходов в год
  assert.strictEqual(cm.rarityTier({ passes: 40, windowYears: 3 }).name, 'обычная');
  assert.strictEqual(cm.rarityTier({ passes: 40, windowYears: 3, mintage: 1000 }).reason, 'тираж 1 000 · 40 прох. за 3 г.');
});
check('выгода: 50 р. с дорогого лота достаточно, 30% с дешёвого — только если это ≥10 р.', () => {
  const o = { bargainPct: 30, bargainByn: 50, minByn: 10 };
  assert.strictEqual(cm.isBargain({ price: 250, reference: 300, ...o }), true);   // 17%, но 50 р.
  assert.strictEqual(cm.isBargain({ price: 260, reference: 300, ...o }), false);  // 13%, 40 р.
  assert.strictEqual(cm.isBargain({ price: 12, reference: 20, ...o }), false);    // 40%, но 8 р.
  assert.strictEqual(cm.isBargain({ price: 30, reference: 45, ...o }), true);     // 33%, 15 р.
  assert.strictEqual(cm.isBargain({ price: 1, reference: 300, ...o }), false);    // «с рубля» без ставок — не цена
  assert.strictEqual(cm.isBargain({ price: 100, reference: null, ...o }), false);
  const e = cm.assess({ parsed: parseCoin({ title: '1 рубль 1898 АГ', sectionPath: 'Серебро', conditionText: 'III (Коллекционное, VF)' }), price: 400, rows: [], catalog: { source: 'gdenashel', prices: { VF: 460 } }, ...o });
  assert.strictEqual(e.deviationPct, -13);
  assert.strictEqual(e.gainByn, 60);
  assert.strictEqual(e.isBargain, true);
});

console.log('архив проходов gdenashel.ru:');
const gd = require('./coins/gdenashel');
check('состояния источника → наша шкала: числовой грейд — корзина слаба, буквенный — сырая монета', () => {
  assert.strictEqual(gd.normalizeGrade('MS64'), 'MS64');
  assert.strictEqual(gd.normalizeGrade('MS67'), 'MS66+');
  assert.strictEqual(gd.normalizeGrade('MS63'), 'MS63');
  assert.strictEqual(gd.normalizeGrade('MS61'), 'MS60-62');
  assert.strictEqual(gd.normalizeGrade('MS 65'), 'MS65');
  assert.strictEqual(gd.normalizeGrade('MS62BN'), 'MS60-62');
  assert.strictEqual(gd.normalizeGrade('UNC'), 'UNC');
  assert.strictEqual(gd.normalizeGrade('UNC PL'), 'UNC');
  assert.strictEqual(gd.normalizeGrade('AU58'), 'AU50-58');
  assert.strictEqual(gd.normalizeGrade('AU-58'), 'AU50-58');
  assert.strictEqual(gd.normalizeGrade('AU'), 'AU');
  assert.strictEqual(gd.normalizeGrade('AU DETAILS'), null); // проблемный слаб — не в ориентир
  assert.strictEqual(gd.normalizeGrade('XF'), 'XF');
  assert.strictEqual(gd.normalizeGrade('XF45'), 'XF40-45');
  assert.strictEqual(gd.normalizeGrade('VF25'), 'VF20-35');
  assert.strictEqual(gd.normalizeGrade('F15'), 'F12-15');
  assert.strictEqual(gd.normalizeGrade('PROOF'), 'PF');
  assert.strictEqual(gd.normalizeGrade('PF63'), 'PF60-64');
  assert.strictEqual(gd.normalizeGrade('PF69'), 'PF68+');
  assert.strictEqual(gd.normalizeGrade('PF55'), 'PF');  // вне корзин — буквенное состояние, а не потеря прохода
  assert.strictEqual(gd.normalizeGrade('AU45'), 'AU');
  assert.strictEqual(gd.normalizeGrade('VF10'), 'VF');
  assert.strictEqual(gd.normalizeGrade(''), null);
});
check('страница номинала: монета, буквы, разновидность, ссылка на проходы', () => {
  const html = `
    <tr class="coinTableAdapt-v2__row">
      <td class="coinTableAdapt-v2__cell coinTableAdapt-v2__cell--name  text-center"  rowspan="2" "><a href="https://gdenashel.ru/coins/imperiya/nikolay-ii/serebro/1-rubl/1-rubl-1895-14898">1 рубль 1895</a></td>
      <td class="coinTableAdapt-v2__cell" ></td>
      <td class="coinTableAdapt-v2__cell coinTableAdapt-v2__cell--link" onclick="x"><span>Г:</span> Гладкий</td>
      <td class="coinTableAdapt-v2__cell coinTableAdapt-v2__cell--price">&nbsp;<br>&nbsp;</td>
    </tr>
    <tr class="coinTableAdapt-v2__row">
      <td class="coinTableAdapt-v2__cell" >АГ</td>
      <td class="coinTableAdapt-v2__cell coinTableAdapt-v2__cell--link" onclick="x"></td>
      <td class="coinTableAdapt-v2__cell coinTableAdapt-v2__cell--price"><a href="https://gdenashel.ru/coins/imperiya/nikolay-ii/serebro/1-rubl/1-rubl-1895-14898?child_id=1663#sales">13 000 руб.<br><small>(209 результатов торгов)</small></a></td>
    </tr>`;
  const rows = gd.parseListHtml(html);
  assert.strictEqual(rows.length, 1);
  assert.deepStrictEqual({ ...rows[0] }, {
    coinUrl: 'https://gdenashel.ru/coins/imperiya/nikolay-ii/serebro/1-rubl/1-rubl-1895-14898', name: '1 рубль 1895', year: 1895, denomKop: 100,
    letters: 'АГ', variety: null, childId: '1663', salesUrl: 'https://gdenashel.ru/coins/imperiya/nikolay-ii/serebro/1-rubl/1-rubl-1895-14898?child_id=1663#sales', passes: 209, avgRub: 13000,
  });
  // монета без разновидностей: ссылка на проходы без child_id; пробные выпуски пропускаются
  const simple = `
    <tr class="coinTableAdapt-v2__row"><td class="coinTableAdapt-v2__cell coinTableAdapt-v2__cell--name  text-center" "><a href="https://gdenashel.ru/coins/imperiya/nikolay-ii/serebro/25-kopeek/25-kopeek-1895-3754">25 копеек 1895</a></td>
      <td class="coinTableAdapt-v2__cell coinTableAdapt-v2__cell--price"><a href="https://gdenashel.ru/coins/imperiya/nikolay-ii/serebro/25-kopeek/25-kopeek-1895-3754#sales">14 000 руб.<br><small>(527 результатов торгов)</small></a></td></tr>
    <tr class="coinTableAdapt-v2__row"><td class="coinTableAdapt-v2__cell coinTableAdapt-v2__cell--name  text-center" "><a href="https://gdenashel.ru/coins/imperiya/nikolay-ii/serebro/25-kopeek/25-kopeek-1916-9999">25 копеек 1916 Пробные</a></td>
      <td class="coinTableAdapt-v2__cell coinTableAdapt-v2__cell--price"><a href="https://gdenashel.ru/coins/imperiya/nikolay-ii/serebro/25-kopeek/25-kopeek-1916-9999#sales">1 000 000 руб.<br><small>(1 результат торгов)</small></a></td></tr>`;
  const s = gd.parseListHtml(simple);
  assert.strictEqual(s.length, 1);
  assert.strictEqual(s[0].childId, null);
  assert.strictEqual(s[0].passes, 527);
  assert.strictEqual(gd.salesPageUrl(s[0].salesUrl, 1), 'https://gdenashel.ru/coins/imperiya/nikolay-ii/serebro/25-kopeek/25-kopeek-1895-3754');
  assert.strictEqual(gd.salesPageUrl(s[0].salesUrl, 3), 'https://gdenashel.ru/coins/imperiya/nikolay-ii/serebro/25-kopeek/25-kopeek-1895-3754?page=3');
  assert.strictEqual(gd.salesPageUrl(rows[0].salesUrl, 2), 'https://gdenashel.ru/coins/imperiya/nikolay-ii/serebro/1-rubl/1-rubl-1895-14898?child_id=1663&page=2');
});
check('страница проходов: дата, дом, состояние, слаб, цена, фото, число страниц', () => {
  const row = (id, date, grade, slab, price) => `
    <div class="row coin-sales__row" onclick="window.location.href = 'https://gdenashel.ru/sale/${id}';">
      <div class="col-12 col-md-4 coin-sales__cell coin-sales__cell--image"><img class="coin-sales__image lozad" data-src="https://gdenashel.ru/storage/resized/200x/sale/a/${id}-1.jpg" src="x"><img class="lozad" data-src="https://gdenashel.ru/storage/resized/200x/sale/a/${id}-2.jpg" src="x"></div>
      <div class="col-12 col-md coin-sales__cell coin-sales__cell--info d-flex"><a href="https://gdenashel.ru/sale/${id}" style="color: black;"><strong style="display: inline-block;">1 рубль 1895 года</strong><br><strong>${date}</strong><br><span>Конрос Аукцион 1 Лот №22</span></a></div>
      <div class="col-6 col-md coin-sales__cell coin-sales__cell--grade-slab-safety d-flex"><div><strong class="grade-cost">${grade}</strong>${slab ? `<br><span class="slab-cost">${slab}</span>` : ''}</div></div>
      <div class="col-6 col-md coin-sales__cell coin-sales__cell--price d-flex"><div><strong>${price}</strong></div></div>
    </div>`;
  const html = row('11111111-1111-1111-1111-111111111111', '29.01.2025', 'VF', '', '16 500 RUB') + row('22222222-2222-2222-2222-222222222222', '03.10.2026', 'MS64', 'ННР', '&mdash; &mdash;')
    + '<ul class="pagination"><a href="?child_id=1663&amp;page=2">2</a><a href="?child_id=1663&amp;page=7">7</a></ul>';
  const r = gd.parseSalesHtml(html);
  assert.strictEqual(r.pages, 7);
  assert.strictEqual(r.sales.length, 2);
  assert.deepStrictEqual(r.sales[0], { saleId: '11111111-1111-1111-1111-111111111111', title: '1 рубль 1895 года', soldOn: '2025-01-29', house: 'Конрос Аукцион 1 Лот №22', gradeRaw: 'VF', grade: 'VF', slab: null, priceRub: 16500, photos: ['https://gdenashel.ru/storage/resized/200x/sale/a/11111111-1111-1111-1111-111111111111-1.jpg', 'https://gdenashel.ru/storage/resized/200x/sale/a/11111111-1111-1111-1111-111111111111-2.jpg'] });
  assert.strictEqual(r.sales[1].priceRub, null);
  assert.strictEqual(r.sales[1].grade, 'MS64');
  assert.strictEqual(r.sales[1].slab, 'ННР');
});

check('страница монеты: тираж и Конрос для типа и разновидностей', () => {
  const html = `<h1>1 рубль 1895 года</h1><strong>Тираж:</strong> 1 100 002<br>
    <div class="anchorFixed" id="coin-1663"></div><h3 class="coinView__child-title">1 рубль 1895 года АГ </h3>
    <strong>Тираж:</strong> 1 100 002<br><strong>Конрос:</strong> R1+<br>
    <div class="anchorFixed" id="coin-1664"></div><h3 class="coinView__child-title">1 рубль 1895 года  Гурт: Гладкий</h3><strong>Конрос:</strong> R3<br>`;
  const c = gd.parseCoinPageHtml(html);
  assert.strictEqual(c.mintage, 1100002);
  assert.strictEqual(c.konros, null);
  assert.deepStrictEqual(c.variants['1663'], { title: '1 рубль 1895 года АГ', mintage: 1100002, konros: 'R1+', bitkin: null });
  assert.deepStrictEqual(c.variants['1664'], { title: '1 рубль 1895 года Гурт: Гладкий', mintage: null, konros: 'R3', bitkin: null });
  assert.deepStrictEqual(gd.parseCoinPageHtml('<h1>25 копеек 1895</h1><strong>Тираж:</strong> 1 000 004').variants, {});
  // тираж не указан числом (рубль 1730: «неизвестен», пусто) → null, а не NaN
  assert.strictEqual(gd.parseCoinPageHtml('<strong>Тираж:</strong> неизвестен<br>').mintage, null);
  assert.strictEqual(gd.parseCoinPageHtml('<strong>Тираж:</strong> \n<br><strong>Конрос:</strong> R2<br>').mintage, null);
  assert.strictEqual(gd.parseCoinPageHtml('<strong>Тираж:</strong> —<br>').mintage, null);
});

console.log('фото лотов на диске:');
check('лимит папки: сначала удаляются непроданные, потом старые; проданные — последними', () => {
  const fs = require('fs'), path = require('path'), os = require('os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coin-photos-'));
  process.env.COINS_PHOTO_DIR = dir;
  process.env.COINS_PHOTO_MAX_MB = String(5 / 1024); // 5 КБ
  delete require.cache[require.resolve('./coins/photos')];
  const ph = require('./coins/photos');
  fs.mkdirSync(path.join(dir, '2026-09'));
  fs.mkdirSync(path.join(dir, '2026-10'));
  const put = (rel, kb, ageSec) => { const f = path.join(dir, rel); fs.writeFileSync(f, Buffer.alloc(kb * 1024)); const t = (Date.now() - ageSec * 1000) / 1000; fs.utimesSync(f, t, t); };
  put('2026-09/111_1.jpg', 2, 3000); // старый, продан
  put('2026-09/222_1.jpg', 2, 2000); // старый, не продан
  put('2026-10/333_1.jpg', 2, 1000); // новый, не продан
  put('2026-10/444_1.jpg', 2, 10);   // новый, продан
  assert.strictEqual(ph.inventory().bytes, 8 * 1024);
  const r = ph.enforceLimit(new Set(['111', '444']));
  assert.ok(r.bytes <= 5 * 1024 * 0.9 + 1, `занято ${r.bytes}`);
  assert.deepStrictEqual([...r.removedIds].sort(), ['222', '333']);
  assert.ok(fs.existsSync(path.join(dir, '2026-09/111_1.jpg')) && fs.existsSync(path.join(dir, '2026-10/444_1.jpg')));
  assert.strictEqual(ph.enforceLimit(new Set()).removed, 0); // уже в лимите — ничего не трогаем
  fs.rmSync(dir, { recursive: true, force: true });
});
check('цена по группам продаж: три ценовые трети той же монеты, кнопки, выборка для фото; стороны монеты — первыми в архив', () => {
  const cm = require('./coins/market');
  const title = 'Полтинник 1924 ПЛ СССР';
  const sold = (id, price, photos = true) => ({ id, external_id: String(5042000000 + id), source: 'ayby', title, outcome: 'sold', final_price: price, final_bids: 5,
    ended_at: new Date(Date.UTC(2026, 10, id)), grade: 'VF', parsed: parseCoin({ title, sectionPath: null }), url: `https://ay.by/lot/x-${id}.html`, has_photos: photos });
  const lot = parseCoin({ title, sectionPath: null, conditionText: 'III (Коллекционное, VF)' });
  const prices = [60, 62, 66, 70, 72, 75, 80, 90, 110, 160];
  const rows = prices.map((p, i) => sold(i + 1, p, i !== 1));
  const s = cm.similarSales(rows, lot);
  // 10 продаж: 3 + 4 + 3; цена покупки — медиана группы × 0,72
  assert.deepStrictEqual(s.bands.map((b) => [b.name, b.n, b.low, b.high, b.ref, b.bid]),
    [['дешёвые', 3, 60, 66, 62, 44], ['средние', 4, 70, 80, 73.5, 52], ['дорогие', 3, 90, 160, 110, 79]]);
  assert.strictEqual(cm.similarSales(rows.slice(0, 5), lot).bands, null); // меньше шести продаж — групп нет
  // вид по фото (coins/look.js): 1–4 — дешёвая треть, 5–6 — средняя, 7–10 — дорогая; ответ на карточку
  const { formatLook, lookBand, lookLabel, pickPhotos } = require('./coins/look');
  const ph8 = Array.from({ length: 8 }, (_, i) => `https://x/a_${i}.jpg`);
  assert.deepStrictEqual(pickPhotos(ph8).map((x) => x.slice(-5, -4)), ['0', '1', '4', '7']); // 4 фото одной стороны, затем 4 другой
  assert.deepStrictEqual(pickPhotos(ph8.slice(0, 3)), ph8.slice(0, 3));
  const lookEst = { similar: s };
  assert.deepStrictEqual([3, 4, 5, 6, 7, 10].map((e) => lookBand(lookEst, e).key), [0, 0, 1, 1, 2, 2]);
  assert.strictEqual(lookBand({ ...lookEst, tooCheap: true }, 6), null);
  const look = { photo_ok: false, grade: 'XF', luster: 'partial', problems: ['scratches'], eye_appeal: 6, category: 'typical', note: 'Мелкие <царапины>' };
  assert.strictEqual(formatLook(look, lookEst, 'claude-opus-5-5'), [
    '🤖 <b>Opus по фото</b> · для информации, на отбор и ставки не влияет',
    'Вид <b>6 из 10</b>: обычный экземпляр · XF · блеск местами · царапины',
    '<i>Мелкие &lt;царапины&gt;</i>',
    '⚠️ По этим фото уверенно не судить (не видна одна из сторон, мелко или нерезко)',
    '💡 По виду ближе к средней трети продаж той же монеты (70–80 р., медиана 73,5 р.) → до <b>52 р.</b>',
  ].join('\n'));
  assert.ok(formatLook({ ...look, photo_ok: true }, { similar: { ...s, bands: null } }, 'claude-opus-5-5').endsWith('\nПродаж той же монеты меньше шести, цену по виду не считаю'));
  assert.strictEqual(lookLabel(parseCoin({ title: '1 рубль 1924 UNC блеск!', sectionPath: null }), 'x'), '1 рубль 1924, СССР'); // без слов продавца
  const slab = (id, price) => ({ ...sold(id, price), title: `${title} слаб ННР MS63`, parsed: parseCoin({ title: `${title} слаб ННР MS63`, sectionPath: null }) });
  assert.strictEqual(cm.similarSales(prices.map((p, i) => slab(i + 1, p)), parseCoin({ title: `${title} слаб ННР MS63`, sectionPath: null })).bands, null); // слабы — по грейду, не по группам
  // выборка для фото: только с архивом, равномерно по группе, от дешёвой к дорогой
  assert.deepStrictEqual(cm.bandSample(s.bands[0], 6).map((f) => f.price), [60, 66]);
  const many = cm.conditionBands(Array.from({ length: 36 }, (_, i) => ({ price: 100 + i, at: i, archived: true, externalId: String(i) })));
  assert.deepStrictEqual(cm.bandSample(many[0], 6).map((f) => f.price), [101, 103, 105, 107, 109, 111]);
  const est = cm.assess({ parsed: lot, price: 40, rows });
  const line = cm.formatEstimateLines(est).find((l) => l.startsWith('🎚'));
  assert.strictEqual(line, '🎚 Цена покупки по трём ценовым группам (продаж той же монеты: 10): дешёвые до 44 р. (продажи 60–66) · средние до 52 р. (продажи 70–80) · дорогие до 79 р. (продажи 90–160)');
  assert.deepStrictEqual(cm.bandKeyboard(est), { inline_keyboard: [[{ text: '📷 Дешёвые: до 44 р. (60–66)', callback_data: 'bd:0' }],
    [{ text: '📷 Средние: до 52 р. (70–80)', callback_data: 'bd:1' }], [{ text: '📷 Дорогие: до 79 р. (90–160)', callback_data: 'bd:2' }]] });
  assert.strictEqual(cm.bandKeyboard(cm.assess({ parsed: lot, price: 40, rows: rows.slice(0, 5) })), null);
  assert.strictEqual(cm.bandKeyboard(null), null);
  // галерея ay.by отдаёт обложку (_0) последней: стороны монеты — _0 и _1, а не первые два по порядку страницы
  const ph = require('./coins/photos');
  const u = (n) => `https://s2-gallery.aystatic.by/650/602/115/5042/5042115602_${n}.jpg`;
  assert.deepStrictEqual(ph.facesFirst([u(1), u(2), u(3), u(0)]), [u(0), u(1), u(2), u(3)]);
  assert.deepStrictEqual(ph.facesFirst([u(2), u(4), u(6), u(7), u(1)]).slice(0, 2), [u(1), u(2)]);
  assert.deepStrictEqual(ph.facesFirst([u(1), u(0)]), [u(0), u(1)]);
  const kufar = ['https://rms.kufar.by/v1/gallery/adim1/b.jpg', 'https://rms.kufar.by/v1/gallery/adim1/a.jpg'];
  assert.deepStrictEqual(ph.facesFirst(kufar), kufar); // без номеров — порядок как есть
  assert.deepStrictEqual(ph.facesFirst(null), []);
});

check('архив: фото лота по номеру; 📷 у похожей продажи — ссылка на бота', () => {
  const fs = require('fs'), path = require('path'), os = require('os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coin-photos-'));
  process.env.COINS_PHOTO_DIR = dir;
  delete require.cache[require.resolve('./coins/photos')];
  const ph = require('./coins/photos');
  fs.mkdirSync(path.join(dir, '2026-10'));
  fs.mkdirSync(path.join(dir, '2026-11'));
  for (const rel of ['2026-10/5041982494_2.jpg', '2026-10/5041982494_1.jpg', '2026-11/15041982494_1.jpg', 'note.txt']) fs.writeFileSync(path.join(dir, rel), 'x');
  assert.deepStrictEqual(ph.archived('5041982494').map((f) => path.relative(dir, f).replace(/\\/g, '/')), ['2026-10/5041982494_1.jpg', '2026-10/5041982494_2.jpg']);
  assert.deepStrictEqual(ph.archived('4982494'), []); // номер — целиком, не хвост чужого
  fs.rmSync(dir, { recursive: true, force: true });
  assert.deepStrictEqual(ph.archived('5041982494'), []); // папки нет — пусто, без ошибки
  // лот ведут два монитора, фото записаны у второго: продажа одна и с 📷; без фото — без значка
  const cm = require('./coins/market');
  const sold = (id, ext, photos) => ({ id, external_id: ext, source: 'ayby', title: '1 доллар 1991 Канада Фронтенак серебро', outcome: 'sold', final_price: 125, final_bids: 4,
    ended_at: new Date('2026-12-01'), grade: 'PF', parsed: parseCoin({ title: '1 доллар 1991 Канада Фронтенак серебро', sectionPath: null }), url: `https://ay.by/lot/x-${ext}.html`, has_photos: photos });
  const lot = parseCoin({ title: 'Канада 1 доллар 1991 Фронтенак, серебро', sectionPath: null, conditionText: '0 (Пруф, PF)' });
  const s = cm.similarSales([sold(1, '5042090612', false), sold(2, '5042090612', true), sold(3, '5041000001', false)], lot);
  assert.strictEqual(s.n, 2);
  const text = cm.similarLines(s).join('\n');
  assert.ok(text.includes('125 р.</a> <a href="archive:5042090612">📷</a> · 01.12'), text);
  assert.ok(!text.includes('archive:5041000001'), text);
  const { archiveLinks } = require('./telegram');
  assert.ok(archiveLinks(text, 'CoinBot').includes('<a href="https://t.me/CoinBot?start=p5042090612">📷</a>'));
  assert.ok(!/archive:|📷/.test(archiveLinks(text, null)) && archiveLinks(text, null).includes('125 р.</a> · 01.12'));
});

console.log('золото и металл:');
check('золотые номиналы и металл по году', () => {
  assert.strictEqual(denominationFrom('7 рублей 50 копеек 1897'), 750);
  assert.strictEqual(denominationFrom('Чевонец Сеятель 1982 год! Золото!'), 1000);
  assert.strictEqual(denominationFrom('Полуимпериал 1896'), 500);
  const gold = (t) => parseCoin({ title: t, sectionPath: null });
  assert.strictEqual(gold('10 рублей 1899 года АГ Николай 2').metal, 'gold');
  assert.strictEqual(gold('5 рублей 1902г. NGC AU58').isGold, true);
  assert.strictEqual(gold('3 рубля 1875').metal, 'gold');
  assert.strictEqual(gold('Червонец 1923').metal, 'gold');
  assert.strictEqual(gold('1 рубль 1898 АГ').isPrecious, true);
  assert.strictEqual(gold('1 рубль 1898 АГ').isGold, false);
  assert.strictEqual(gold('10 рублей 2005 Беларусь серебро').metal, 'silver'); // НБ РБ: 10 рублей — серебро, не золотой империал
  assert.strictEqual(gold('20 лир 1863 Италия. Золотая монета').denomKop, null);
});
check('содержание металла и стоимость по НБРБ', () => {
  const { fineContent, metalValue } = require('./coins/metal');
  const P = { gold: 366.94, silver: 4.51 };
  const v = (t) => metalValue(parseCoin({ title: t, sectionPath: null }), P);
  assert.deepStrictEqual(fineContent(parseCoin({ title: '1 рубль 1898 АГ', sectionPath: null })), { metal: 'silver', grams: 18 });
  assert.strictEqual(v('1 рубль 1898 АГ').value, 81.18);
  assert.strictEqual(v('Полтинник 1924 ПЛ').grams, 9);
  assert.strictEqual(v('15 копеек 1908').grams, 1.35);
  assert.strictEqual(v('20 копеек 1861').grams, 3);        // до 1867 — 750/868 проба
  assert.strictEqual(v('10 рублей 1899 АГ').value, 2840.12);
  assert.strictEqual(v('10 рублей 1894 АГ').grams, 11.61);  // до 1897 — 12,9 г
  assert.strictEqual(v('5 рублей 1902').grams, 3.87);
  assert.strictEqual(v('Червонец Сеятель 1979 ЛМД').grams, 7.74);
  assert.strictEqual(v('20 копеек 1932'), null);            // не драгметалл
  assert.strictEqual(v('1 рубль 1965'), null);
  assert.strictEqual(metalValue(parseCoin({ title: '1 рубль 1898', sectionPath: null }), null), null);
});
check('оценка: металл — нижняя планка, не ориентир; подозрительно дёшево', () => {
  const rub = parseCoin({ title: '1 рубль 1898 АГ', sectionPath: 'Серебро', conditionText: 'III (Коллекционное, VF)' });
  const metal = { metal: 'silver', grams: 18, pricePerG: 4.51, value: 81.18 };
  // ориентир 150 (VF), лот 100: выше металла, ниже ориентира на 33% → выгодно по ориентиру; металл не ориентир
  const a = cm.assess({ parsed: rub, price: 100, rows: [], catalog: { source: 'gdenashel', prices: { VF: 150 } }, metal });
  assert.strictEqual(a.reference, 150);
  assert.strictEqual(a.metal.below, false);
  assert.strictEqual(a.isBargain, true);
  // ориентира нет, лот 100 выше металла 81 → не выгодно, без красной строки
  const b = cm.assess({ parsed: rub, price: 100, rows: [], metal });
  assert.strictEqual(b.reference, null);
  assert.strictEqual(b.isBargain, false);
  const bl = cm.formatEstimateLines(b);
  assert.ok(bl.includes('⚖️ Металл: 18 г серебра ≈ 81 р. (НБРБ 4,51 р./г)'), bl.join('\n'));
  assert.ok(bl.includes('⚪ Ориентира по состоянию нет, лот выше стоимости металла'), bl.join('\n'));
  // лот 25 р. ниже металла на 56 р. → выгодно при любом состоянии, даже без ориентира
  const c = cm.assess({ parsed: rub, price: 25, rows: [], metal });
  assert.strictEqual(c.isBargain, true);
  assert.strictEqual(c.metal.below, true);
  assert.ok(cm.formatEstimateLines(c).includes('🟢 На 56 р. ниже стоимости металла — выгодно при любом состоянии'));
  // золото: 10 рублей 1899 за 2 500 при металле 2 840 → ниже металла на 340 → выгодно
  const ten = parseCoin({ title: '10 рублей 1899 АГ', sectionPath: null, conditionText: 'II (Эстетическое, XF)' });
  const g = cm.assess({ parsed: ten, price: 2500, rows: [], metal: { metal: 'gold', grams: 7.74, pricePerG: 366.94, value: 2840.12 } });
  assert.strictEqual(g.isBargain, true);
  assert.ok(cm.formatEstimateLines(g).includes('⚖️ Металл: 7,74 г золота ≈ 2 840 р. (НБРБ 366,94 р./г)'));
  // подозрительно дёшево: фикс-цена 15 р. при ориентире 150 → флаг; та же цена как ставка аукциона — без флага
  const s = cm.assess({ parsed: rub, price: 15, rows: [], catalog: { source: 'gdenashel', prices: { VF: 150 } }, fixedPrice: true });
  assert.strictEqual(s.suspect, true);
  assert.ok(cm.formatEstimateLines(s).some((l) => l.startsWith('⚠️ Подозрительно дёшево')));
  assert.strictEqual(cm.assess({ parsed: rub, price: 15, rows: [], catalog: { source: 'gdenashel', prices: { VF: 150 } } }).suspect, false);
  assert.strictEqual(cm.assess({ parsed: rub, price: 15, rows: [], catalog: { source: 'gdenashel', prices: { VF: 60 } }, fixedPrice: true }).suspect, false); // дешёвый тип — не копируют
});
check('монитор: металл и страна по пути раздела', () => {
  const { matchesMonitor } = require('./coins');
  const goldMon = { metals: ['gold'], countries: [/Росси/i, /СССР/i] };
  const ten = parseCoin({ title: '10 рублей 1899 АГ', sectionPath: null });
  assert.strictEqual(matchesMonitor(goldMon, ten, 'Монеты › Россия › Российская Империя (до 1917) › 1894-1917 (Николай II)'), true);
  assert.strictEqual(matchesMonitor(goldMon, parseCoin({ title: 'Червонец Сеятель 1980', sectionPath: null }), 'Монеты › СССР › 1961-1991'), true);
  assert.strictEqual(matchesMonitor(goldMon, parseCoin({ title: 'Соверен 1883', sectionPath: null, specs: { 'Металл': 'Золото' } }), 'Монеты › Европа › Великобритания'), false);
  assert.strictEqual(matchesMonitor(goldMon, parseCoin({ title: '1 рубль 1898 АГ', sectionPath: null }), 'Монеты › Россия'), false); // серебро — не для золотого монитора
  assert.strictEqual(matchesMonitor({ metals: ['silver'] }, parseCoin({ title: '1 рубль 1898 АГ', sectionPath: null })), true);
});

check('аккаунт ay.by: включён при логине или сессии; в избранное лоты не добавляются', () => {
  const { buildCaption } = require('./coins');
  const favorites = require('./coins/favorites');
  assert.strictEqual(favorites.enabled(), favorites.hasCredentials() || favorites.hasSession());
  assert.strictEqual(favorites.add, undefined);
  const lot = { title: '10 рублей 1899 АГ', price: 2500, saleType: 'buy_now', url: 'https://ay.by/lot/x-1.html', photos: [] };
  assert.ok(!buildCaption({ name: 'Монеты (золото)', emoji: '🥇' }, lot, parseCoin({ title: lot.title, sectionPath: null })).includes('⭐'));
});

check('снайп: история торгов — принята ли ставка', () => {
  const { parseHistory, countMine } = require('./coins/bid');
  // окно «История торгов» ay.by 5042110965 (02.12.2026), сокращено до двух строк
  const row = (id, nick, price, at) => `<tr class="b-history-table__row"> <td class="b-history-table__td"> <table class="b-history-table__table-inner"> <tbody class="b-history-table__tbody-inner"> <tr class="b-history-table__row-inner"> <td class="b-history-table__cell b-history-table__cell_name"> <div class="b-history-table__cell-inner"> <span class="b-history-table__sup-item"> <a href="/whoiswho.phtml?id=${id}" class="b-history-table__link">${nick}</a> <span class="b-history-table__rating-count">3048</span> </span> </div> </td> <td class="b-history-table__cell b-history-table__cell_price"> <div class="b-history-table__cell-inner"> <span class="b-history-table__inline">${price}</span> бел. руб. </div> </td> <td class="b-history-table__cell b-history-table__cell_time"> <div class="b-history-table__cell-inner"> <span class="b-history-table__inline b-history-table__inline_to-hide">${at}</span> </div> </td> </tr> </tbody> </table> </td> </tr>`;
  const html = `<div class="b-history"><table class="b-history-table"><tbody class="b-history-table__tbody">${row(296190, 'Димич', '150,00', '2&nbsp;декабря в&nbsp;21:46:57')}${row(19707059, 'Pfaza', '105,00', '30&nbsp;ноября в&nbsp;22:51:07')}</tbody></table></div>`;
  const h = parseHistory(html);
  assert.deepStrictEqual(h, [{ nick: 'Димич', amount: 150, at: '2 декабря в 21:46:57' }, { nick: 'Pfaza', amount: 105, at: '30 ноября в 22:51:07' }]);
  assert.strictEqual(countMine(h, 'wolf71'), 0);
  assert.strictEqual(countMine(parseHistory(html + row(1, 'Wolf71', '161,07', '2&nbsp;декабря в&nbsp;21:46:56')), 'wolf71'), 1);
  assert.deepStrictEqual(parseHistory(''), []);
});
check('снайп: разбор ответа в Telegram', () => {
  const { parseBidReply } = require('./coins/bid');
  assert.deepStrictEqual(parseBidReply('150'), { max: 150 });
  assert.deepStrictEqual(parseBidReply('150 р.'), { max: 150 });
  assert.deepStrictEqual(parseBidReply('Макс 150,50 руб'), { max: 150.5 });
  assert.deepStrictEqual(parseBidReply('мц 120'), { max: 120 });
  // ставка по ссылке: номер лота из ссылки с хвостом ?from=main
  const { LOT_LINK } = require('./poll');
  const lm = 'https://ay.by/lot/240-frankov-respubliki-kongo-2013goda-kitajskij-lunnyj-kalendar-god-zmei-serebro-999-unciya-5041929853.html?from=main мц 120'.match(LOT_LINK);
  assert.strictEqual(lm[1], '5041929853');
  assert.deepStrictEqual(parseBidReply(lm.input.replace(lm[0], ' ').trim()), { max: 120 });
  assert.deepStrictEqual(parseBidReply('до 2 500'), { max: 2500 });
  assert.deepStrictEqual(parseBidReply('отмена'), { cancel: true });
  assert.deepStrictEqual(parseBidReply('0'), { cancel: true });
  assert.strictEqual(parseBidReply('спасибо'), null);
  assert.strictEqual(parseBidReply('1898 АГ хорошая'), null);
  assert.strictEqual(parseBidReply(''), null);
});

console.log('слабы, лоты на вес, марки:');
const { slabFrom, weightFrom } = require('./coins/parse');
check('слаб: фирма и корзина грейда из заголовков ay.by', () => {
  const b = (t) => { const s = slabFrom(t); return s && `${s.company}|${s.bucket}`; };
  assert.strictEqual(b('5 рублей 1902 АР, Николай II. В слабе NGC MS65'), 'NGC|MS65');
  assert.strictEqual(b('1 рубль 1924 MS-64 NGC'), 'NGC|MS64');
  assert.strictEqual(b('3 марки 1911 Вюртемберг - свадьба - ms 66 ННР - патина!'), 'ННР|MS66+');
  assert.strictEqual(b('10 рублей 1903г.  NGC  AU-58'), 'NGC|AU50-58');
  assert.strictEqual(b('Германия 5 марок 1934 года. Буква F. Шиллер. Состояние aUNC. В слабе NGC 58'), 'NGC|AU50-58'); // только число
  assert.strictEqual(b('10 долларов 1910 США Слаб PCGC=MS61="Индеец"'), 'PCGS|MS60-62'); // опечатка в фирме
  assert.strictEqual(b('Полтинник 1924 ПЛ МС-64 слаб'), 'null|MS64'); // кириллическое «МС»
  assert.strictEqual(b('2 копейки 1974 в слабе ННР PL 64'), 'ННР|MS64'); // PL из банковских наборов
  assert.strictEqual(b('Польша. 200 злотых 1983 года MW "Ян Собесский" слаб NCG PR69 ULTRA CAMEO'), 'NGC|PF68+');
  assert.strictEqual(b('Доллар Моргана 1880. Крупное серебро! Слаб NGC!'), 'NGC|null'); // слаб без грейда
  const det = slabFrom('5 копеек 1971 UNC DET в мини-слабе ННР');
  assert.ok(det.details && det.bucket === null);
  // не слабы
  assert.strictEqual(slabFrom('5 марок 1898 Саксония. Монета уровня MS-61. Вынута из слаба RNGA'), null);
  assert.strictEqual(slabFrom('15 копеек 1915 слабый чекан'), null);
  assert.strictEqual(slabFrom('1 рубль 1898 АГ'), null);
  assert.strictEqual(slabFrom('1 рубль 1898 АГ', 'Монета не в слабе, можно слабировать'), null);
  assert.strictEqual(slabFrom('5 рублей 1902', 'Монета в слабе NGC MS64').bucket, 'MS64'); // описание: фирма + грейд
  assert.ok(!parseCoin({ title: '15 копеек 1915 слабый чекан', sectionPath: null }).flags.includes('слаб'));
  assert.ok(parseCoin({ title: '1 рубль 1924 MS-64 NGC', sectionPath: null }).flags.includes('слаб'));
  // «из набора» — одна монета, не подборка
  assert.ok(!parseCoin({ title: '10 копеек 1974 ННР PL 63 из набора ГБ СССР', sectionPath: null }).flags.includes('несколько монет'));
});
check('«c рубля» с латинской c — старт, а не номинал', () => {
  assert.strictEqual(parseCoin({ title: 'ФРГ 5,серебро, MS64.1968 c рубля', sectionPath: null }).denomKop, null);
  assert.strictEqual(parseCoin({ title: 'Рубль 1924 ПЛ c рубля без мц', sectionPath: null }).denomKop, 100);
});
check('земля Германии — первая по тексту заголовка', () => {
  assert.strictEqual(parseCoin({ title: '2 марки 1906 Баден. 50 лет свадьбе Фридриха I и Луизы Прусской. БЕЗ МЦ!', sectionPath: null }).foreign.state, 'Баден');
  assert.strictEqual(parseCoin({ title: 'Германия (Пруссия), 3 марки 1910 года', sectionPath: null }).foreign.state, 'Пруссия');
});
check('мои монеты: заголовок без рекламы, описание, цена ответом, кнопки', () => {
  const stock = require('./coins/stock');
  assert.strictEqual(stock.cleanTitle('С рубля без мц! 2 доллара 2010 Ниуэ - унция серебра чистоты! Идеал!'), '2 доллара 2010 Ниуэ - унция серебра чистоты!');
  assert.strictEqual(stock.cleanTitle('Канада 1 доллар 1972, Вояжёр (Voyageur)'), 'Канада 1 доллар 1972, Вояжёр (Voyageur)');
  assert.strictEqual(stock.cleanTitle('С РУБЛЯ! 6 пенсов 1940 года, СЕРЕБРО! ХОРОШИЕ!'), '6 пенсов 1940 года, СЕРЕБРО! ХОРОШИЕ!');
  for (const [t, v] of [['120', 120], ['85,5', 85.5], ['120 р.', 120], [' 95 ', 95], ['сто', null], ['12 34', 1234]]) assert.strictEqual(stock.parsePrice(t), v, t);
  const s = { id: 7, status: 'stock', title: 'С рубля без мц! 3 марки 1912 Пруссия - серебро!', parsed: parseCoin({ title: '3 марки 1912 Пруссия серебро', sectionPath: null }),
    photos: ['https://x/1.jpg', 'https://x/2.jpg'], bought_price: 62, ayby_price: 110, lot_specs: { 'Состояние': 'II (Эстетическое, XF)' }, category_path: 'Монеты › Европа › Германия › 1871-1918 › Пруссия' };
  // без текста модели — шаблон: заголовок лота, характеристики по нашей базе, подарок, условия, теги
  const d = stock.description(s);
  assert.ok(d.startsWith('3 марки 1912 Пруссия - серебро!'), d);
  assert.ok(d.includes('Металл: серебро 900 пробы\nВес: 16,67 г, чистого серебра 15 г'), d);
  assert.ok(d.includes('Отличный подарок коллекционеру, а заодно вложение в серебро.'), d);
  assert.ok(d.includes('после предоплаты (доставку оплачивает покупатель)'), d);
  assert.ok(/\nТеги: монета, монеты, серебро, серебряная монета, .*Ag 900, серебро 900$/.test(d), d);
  // текст модели: порядок блоков, пустой двор пропущен, тире заменены, теги без повторов
  const g = { title: '3 марки 1912 Пруссия Вильгельм II, серебро', story: 'Монета Пруссии — при Вильгельме II.', sides: 'На аверсе портрет, на реверсе орёл.',
    nominal: '3 марки, Германская империя (Пруссия), 1912 год', metal: 'серебро', weight: '', diameter: '33 мм', mint: '', gift_topic: 'истории Германии',
    tags: ['3 марки', 'drei mark', 'Пруссия', 'серебро', 'монета 1912', '1912'] };
  const t = stock.listingText(s, g);
  assert.ok(!/[—–]/.test(t), t);
  assert.ok(t.startsWith('Монета Пруссии - при Вильгельме II.\n\nНа аверсе портрет, на реверсе орёл.\n\nНоминал: 3 марки, Германская империя (Пруссия), 1912 год\nМеталл: серебро 900 пробы\nВес: 16,67 г, чистого серебра 15 г\nДиаметр: 33 мм\n\n'), t);
  assert.ok(!t.includes('Монетный двор'), t);
  assert.ok(t.includes('Диаметр: 33 мм\n\nПродаётся именно та монета, что на фото. Состояние оценивайте по фотографиям.\n\nОтличный подарок'), t);
  assert.ok(t.includes('Отличный подарок коллекционеру и любителю истории Германии, а заодно вложение в серебро.'), t);
  assert.ok(t.includes('Теги: монета, монеты, серебро, серебряная монета, 3 марки, drei mark, Пруссия, монета 1912, 1912, нумизматика,'), t);
  // тип фото по байтам: PNG с заголовком image/jpeg API модели не примет
  const { imageType } = require('./coins/photos');
  assert.strictEqual(imageType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]), 'image/jpeg'), 'image/png');
  assert.strictEqual(imageType(Buffer.from([0xff, 0xd8, 0xff, 0xe0]), 'image/png'), 'image/jpeg');
  const sl = { ...s, listing: { title: g.title, text: t } };
  assert.strictEqual(stock.description(sl), t);
  assert.strictEqual(stock.listingTitle(sl, 'kufar'), '3 марки 1912 Пруссия Вильгельм II, серебро');
  assert.strictEqual(stock.listingTitle(s, 'ayby'), '3 марки 1912 Пруссия - серебро!');
  assert.strictEqual(stock.aybyGrade(s), 'II (Эстетическое, XF)');
  const pv = stock.previewText(s, 'ayby');
  assert.ok(pv.includes('Цена: <b>110 р.</b>, фиксированная, 30 дней'), pv);
  assert.ok(pv.includes('Раздел: как у лота покупки (Германия › 1871-1918 › Пруссия)'), pv);
  assert.ok(pv.includes('Фото: 2 из лота покупки'), pv);
  const card = stock.cardText({ ...s, ayby_state: 'listed', ayby_url: 'https://ay.by/lot/x-1.html', kufar_state: 'failed', kufar_note: 'нет входа' }, { price: 105, why: 'медиана 9 похожих продаж ay.by' });
  assert.ok(card.includes('📊 Рекомендую 105 р. — медиана 9 похожих продаж ay.by'), card);
  assert.ok(card.includes('ay.by: <a href="https://ay.by/lot/x-1.html">✅ выставлена</a> за 110 р.'), card);
  assert.ok(card.includes('Kufar: ⚠️ не выставилась — нет входа'), card);
  // Kufar: название до 50 знаков, пояснения в скобках — первыми, без «(Трон» на обрезке
  assert.strictEqual(stock.kufarTitle('Канада 1 доллар 1977, Серебряный юбилей (Трон Сената)'), 'Канада 1 доллар 1977, Серебряный юбилей');
  assert.strictEqual(stock.kufarTitle('Канада 1 доллар 1972, Вояжёр (Voyageur)'), 'Канада 1 доллар 1972, Вояжёр (Voyageur)');
  assert.ok(stock.kufarTitle('С рубля без мц! 1 доллар 2011 острова Кука - 1/2 унции - серебро - исполнение! Редкая!').length <= 50);
  assert.ok(stock.previewText({ ...s, kufar_price: 120 }, 'kufar').includes('«Куфар Рассрочка» выключена'));
  // список одним сообщением: номер, цена покупки, площадки со ссылками и значками
  const lt = stock.listText([{ ...s, ayby_state: 'listed', ayby_price: 150, ayby_url: 'https://ay.by/lot/x-1.html', kufar_state: 'reprice', kufar_price: 140 },
    { id: 8, title: '20 копеек 1869', bought_price: 23 }], [{ sold_price: 120, bought_price: 85, sold_where: 'ayby' }], 0);
  assert.ok(lt.includes('<b>🗃 Мои монеты: 2</b> · вложено 85 р. · выставлено 1'), lt);
  assert.ok(lt.includes('💰 Продано: 1, прибыль 30,2 р.'), lt);
  assert.ok(lt.includes('<b>1.</b> 3 марки 1912 Пруссия - серебро!\n     куплена 62 р. · <a href="https://ay.by/lot/x-1.html">ay 150 ✅</a> · Kufar 140 ✏️'), lt);
  assert.ok(lt.includes('<b>2.</b> 20 копеек 1869\n     куплена 23 р. · не выставлена'), lt);
  assert.ok(stock.BOUGHT_REPLY.test('купил 85') && stock.BOUGHT_REPLY.test('Купил') && !stock.BOUGHT_REPLY.test('купил бы за 85, но дорого'));
});
check('лот на вес: серебро по весу и пробе, вес одной монеты и год — не вес лота', () => {
  const w = (t, d = '') => parseCoin({ title: t, sectionPath: null, description: d }).weight;
  assert.deepStrictEqual(w('Серебро 500 гр'), { grams: 500, purity: 0.5, purityAssumed: true, fineGrams: 250 });
  assert.deepStrictEqual(w('Лом серебра 875 пр. 100 г'), { grams: 100, purity: 0.875, purityAssumed: false, fineGrams: 87.5 });
  assert.strictEqual(w('Набор 10 монет, серебро 900, общий вес 100 гр').fineGrams, 90);
  assert.strictEqual(w('Серебряные монеты 1 кг').grams, 1000);
  assert.strictEqual(w('Лом серебра', 'Общий вес 34,5 г, проба 875').fineGrams, 30.2);
  assert.strictEqual(w('1 рубль 1898 АГ серебро 20 г'), null);          // одна монета
  assert.strictEqual(w('20 копеек 1925 г серебро'), null);              // «1925 г» — год
  assert.strictEqual(w('Монеты мира 4 кг., без СССР'), null);           // не серебро
  const p = parseCoin({ title: 'Набор 10 монет, серебро 900, общий вес 100 гр', sectionPath: null });
  assert.strictEqual(p.metal, 'silver');
  assert.ok(p.flags.includes('несколько монет')); // подборка, но с весом серебра — её оценивает металл
  assert.strictEqual(weightFrom('Серебро 925', '', { denomKop: null }), null); // веса нет
});
check('Германия: марки, буква двора, земля, металл; нотгельды и марки почты — не монеты', () => {
  const p = parseCoin({ title: '3 марки 1911 A Пруссия. Университет Бреслау', sectionPath: null });
  assert.deepStrictEqual(p.foreign, { unit: 'марка', value: 3, key: 'M3', mint: 'A', state: 'Пруссия', variant: 'университет' });
  // земля: написания с двумя «т» и с опечаткой, имя на монете; в разбор пишется только названная
  const DE = 'Монеты › Европа › Германия › 1871-1918';
  const fr = (title, sectionPath = DE) => parseCoin({ title, sectionPath }).foreign;
  assert.strictEqual(fr('5 марок 1908 ВЮРТТЕМБЕРГ', null).state, 'Вюртемберг');
  assert.strictEqual(fr('3 марки 1911 Вюнтерберг MS65 штемпельный люстр').state, 'Вюртемберг');
  assert.deepStrictEqual([fr('3 марки 1911 F года 25-летие свадьбы Вильгельма и Шарлоты').state, fr('Германия 3 марки 1914 года, А. Серебро!').state], [null, null]);
  // земля для сравнения продаж: названная, иначе по букве двора, иначе Пруссия — у монет с портретом (от 2 марок, Империя)
  const land = (title, sectionPath = DE) => germanLand(parseCoin({ title, sectionPath }));
  assert.deepStrictEqual(['3 марки 1911 F года 25-летие свадьбы Вильгельма и Шарлоты', 'Германия 3 марки 1914 года, А. Серебро!', '5 марок 1876 без МЦ', '3 марки 1913 года. 100 лет объявлению войны против Франции', 'Гессен 3 марки 1910 A'].map((x) => land(x)),
    ['Вюртемберг', 'Пруссия', 'Пруссия', 'Пруссия', 'Гессен']);
  assert.deepStrictEqual([land('2 марки 1904 свадьба'), land('Германская империя 1 марка 1914 года F (Штутгарт).'), land('3 рейхсмарки 1925 A Германия', 'Монеты › Европа › Германия › 1919-1945')], [null, null, null]);
  assert.deepStrictEqual([fr('3 марки 1909 "Зондерхаузен "Тираж 70к не частый!').state, fr('3 марки 1912 года. Серебро, Отто I').state, fr('3 марки 1911 - Луитпольд - ms 65').state], ['Шварцбург', 'Бавария', 'Бавария']);
  assert.deepStrictEqual(['АНХАЛЬТ  3 марки 1909 г.', '5 марок 1908 Саксен Веймар Йенский университет', '2 марки 1908 Йенский университет', '3 марки 1913 Битва под Лейпцигом', '3 марки 1911 года Университет Бреслау'].map((x) => fr(x).state),
    ['Ангальт', 'Саксен-Веймар', 'Саксен-Веймар', 'Саксония', 'Пруссия']);
  // памятные марки: тема из заголовка; «мундир» у 5 марок 1913–1914 — обычный тип, у 2 и 3 марок 1913 — юбилейная
  const theme = (title) => fr(title).variant;
  assert.deepStrictEqual(['3 марки 1913 A. "Мундир". Ярчайшая!', '3 марки 1913 Пруссия - битва народов - толпа', '2 марки 1906 Баден. 50 лет свадьбе Фридриха I и Луизы Прусской',
    '2 марки 1902 Баден - 50 лет правлению', '3 марки 1910 А, 100 лет берлинскому университету', '2 марки 1901 Пруссия - династия', '2 марки 1911 Бавария. 90 лет со дня рождения'].map(theme),
  ['юбилей правления', '1813', 'свадьба', 'юбилей правления', 'университет', '200 лет Пруссии', 'Луитпольд']);
  assert.deepStrictEqual(['Пруссия победные 3 марки 1913', '2 марки 1901 Пруссия - битва народов - династия', 'Баден, 2 марки 1902 г., 50 лет царствования'].map(theme), ['1813', '200 лет Пруссии', 'юбилей правления']);
  assert.deepStrictEqual(['5 марок 1913 Пруссия - мундир - 25 лет правлению Вильгельма 2', '5 марок 1914 Пруссия - мундир', '3 марки 1908 Пруссия Вильгельм II, годы правления 1888-1918', '1 марка 1913 битва'].map(theme),
    [undefined, undefined, undefined, undefined]);
  // ходячая и памятная в один год с разной ценой: заголовок без темы — «обычная»; там, где у земли одна монета, — нет
  assert.deepStrictEqual(['3 марки 1910 Пруссия Вильгельм II', '3 марки 1911', 'БАВАРИЯ 3 марки 1911 г.', '3 марки 1913 Саксония', 'САКСЕН-ВЕЙМАР-ЭЙЗЕНАХ 3 марки 1910 г.', '3 марки 1913', '2 марки 1901 Пруссия'].map(theme),
    ['обычная', 'обычная', 'обычная', 'обычная', undefined, undefined, undefined]);
  // лот, сохранённый до этих полей: земля и тема дополняются по заголовку
  const kept = refreshParsed({ v: 5, year: 1911, metal: 'silver', foreign: { unit: 'марка', value: 3, key: 'M3', mint: null, state: null }, flags: [] }, '3 марки 1911 Вюнтерберг. Свадьба', DE);
  assert.deepStrictEqual([kept.foreign.state, kept.foreign.variant, kept.v], ['Вюртемберг', 'свадьба', 12]);
  assert.strictEqual(p.metal, 'silver');
  assert.strictEqual(p.denomination, '3 марки');
  assert.deepStrictEqual(groupKeys(p).map((k) => k.key), ['M3|1911|A|Пруссия', 'M3|1911|A', 'M3|1911']);
  assert.strictEqual(parseCoin({ title: 'С рубля без мц! 2 марки 1911 Луитпольд Баварский - блеск!', sectionPath: null }).foreign.state, 'Бавария');
  assert.strictEqual(parseCoin({ title: '5 марок 1934 года. Буква F. Шиллер', sectionPath: 'Монеты › Европа › Германия › 1919-1945' }).foreign.mint, 'F');
  assert.strictEqual(parseCoin({ title: 'Германия 25 пфеннигов 1910 год, " F ", Раскол штемпеля', sectionPath: null }).foreign.mint, 'F');
  assert.strictEqual(parseCoin({ title: '2 рейхс марки 1926 год. F .Серебро .С рубля', sectionPath: 'Монеты › Европа › Германия' }).foreign.mint, 'F');
  assert.strictEqual(parseCoin({ title: '1 марка 1914 год.Серебро .С рубля', sectionPath: 'Монеты › Европа › Германия' }).foreign.mint, null);
  assert.strictEqual(parseCoin({ title: '20 марок 1913 A Пруссия', sectionPath: null }).metal, 'gold');
  assert.strictEqual(parseCoin({ title: '1 рейхсмарка 1937 A Германия', sectionPath: null }).metal, 'base'); // 1933–1939 — никель
  assert.strictEqual(parseCoin({ title: 'Германия. 3 рейх марки 1928 D. слаб CPRC MS63', sectionPath: null }).foreign.key, 'M3');
  assert.deepStrictEqual([parseCoin({ title: '1/2 марка 1907 Германия - ms 65 IGC - нечастый год!', sectionPath: null }).slab.company, parseCoin({ title: '1/2 марки 1907 A', sectionPath: 'Монеты › Европа › Германия' }).slab], ['ICG', null]);
  assert.strictEqual(parseCoin({ title: 'Нотгельд 50 пфеннигов 1921 год Ганновер. Веймарская республика', sectionPath: null }).foreign, null);
  assert.strictEqual(parseCoin({ title: 'Беляев в космосе! СССР 1965 год 1 марка', sectionPath: null }).foreign, null);
  // без Германии в заголовке и разделе: серебряный номинал своего года — германская марка (так пишут на Kufar)
  assert.strictEqual(parseCoin({ title: '1 марка 1914 D MS-67 PCGS', sectionPath: null }).foreign.mint, 'D');
  assert.strictEqual(parseCoin({ title: 'СССР 1925 год 1 марка', sectionPath: null }).foreign, null);
  assert.strictEqual(parseCoin({ title: '1 марка 1914 D MS-67 PCGS', sectionPath: 'Монеты › Европа › Германия › 1871-1918' }).foreign.mint, 'D');
});
check('«без МЦ» из заголовка', () => {
  const f = (t) => parseCoin({ title: t, sectionPath: null }).noReserve;
  assert.strictEqual(f('5 копеек 1852 года (Е.М.). СОСТОЯНИЕ! Старт с 1 рубля!!! Без МЦ.'), true);
  assert.strictEqual(f('1 рубль 2013г. Аукцион 5 дней с 1 рубля без мнц.'), true);
  assert.strictEqual(f('2 марки 1901 Любек. АУКЦИОН С 1 РУБЛЯ БЕЗ МПЦ!!!'), true);
  assert.strictEqual(f('Америго Веспуччи 20 рублей 2010. С 1 рубля, Без мин.цены!'), true);
  assert.strictEqual(f('Турция 5 лир, 1975. С 20 копеек. Распродажа коллекции.'), false);
  assert.strictEqual(f('20 копеек 1925 без минусов'), false);
});
check('ревью: номинал после фирмы — не грейд; одна монета и ложка — не лот на вес; общее правило отсева', () => {
  const { notifyBlocker } = require('./coins/parse');
  assert.strictEqual(slabFrom('NGC 15 копеек 1915 ВС').bucket, null);
  assert.strictEqual(slabFrom('Слаб ННР 20 копеек 1923').bucket, null);
  assert.strictEqual(slabFrom('PCGS 50 копеек 1924 ПЛ UNC').bucket, null);
  assert.strictEqual(slabFrom('PCGS 63 50 копеек 1924').bucket, 'MS63');
  assert.strictEqual(parseCoin({ title: '2 марки 1876 A Пруссия серебро 11,1 г', sectionPath: null }).weight, null);
  assert.strictEqual(parseCoin({ title: 'Ложка серебро 875 пр. 50 г', sectionPath: null }).weight, null);
  assert.strictEqual(parseCoin({ title: 'Множество монет серебро 500 гр', sectionPath: null }).weight.grams, 500); // «нож» внутри слова — не ложка
  const p = (t) => parseCoin({ title: t, sectionPath: null });
  assert.strictEqual(notifyBlocker(p('1 рубль 1912 копия'), 'auction'), 'копия');
  assert.strictEqual(notifyBlocker(p('Набор 10 шт 20 копеек 1925'), 'auction'), 'подборка / несколько монет');
  assert.strictEqual(notifyBlocker(p('Набор 10 монет, серебро 900, общий вес 100 гр'), 'auction'), null);
  assert.ok(notifyBlocker(p('1 рубль 1924 MS-64 NGC'), 'buy_now'));
  assert.ok(notifyBlocker(p('1 рубль 1924 MS-64 NGC'), 'fixed'));
  assert.strictEqual(notifyBlocker(p('1 рубль 1924 MS-64 NGC'), 'auction_buynow'), null);
  // фильтр монитора СССР 1961–1991 UNC
  const f = require('./config').MONITORS.find((m) => m.key === 'coins-ussr-unc').titleFilter;
  assert.strictEqual(f.test('15 копеек 1980 UNC #1 Супер!'), true);
  assert.strictEqual(f.test('3 копейки 1977 aUNC #K'), true);
  assert.strictEqual(f.test('50 копеек 1990 Люкс!'), true);
  assert.strictEqual(f.test('20 копеек 1966 MS-64 в мини-слабе ННР'), true);
  assert.strictEqual(f.test('1 рубль 1970 штемпельный блеск'), true);
  assert.strictEqual(f.test('20 копеек 1961 штемпель 1.2'), false);
  assert.strictEqual(f.test('5 копеек 1961 слабый удар'), false);
  assert.strictEqual(f.test('10 копеек 1975'), false);
});
check('ревью: свежие продажи «за правление» не заменяют цену года; одна продажа из двух мониторов — один раз', () => {
  const p = parseCoin({ title: '1 рубль 1899', sectionPath: 'Серебро', conditionText: 'III (Коллекционное, VF)' });
  const day = (n) => new Date(Date.now() - n * 86400e3);
  const sold = (title, price, o = {}) => ({ id: Math.random(), source: 'ayby', external_id: o.ext ?? String(Math.random()), sale_type: 'auction', grade: 'VF', current_price: price, final_price: price, outcome: o.outcome ?? 'sold', ended_at: day(10), title, parsed: parseCoin({ title, sectionPath: 'Серебро' }) });
  const otherYears = [sold('1 рубль 1897', 500), sold('1 рубль 1898', 500), sold('1 рубль 1900', 500)];
  const e = cm.assess({ parsed: p, price: 300, rows: otherYears, catalog: { source: 'gdenashel', prices: { VF: 250 } } });
  assert.strictEqual(e.market.level, 'ruler');
  assert.strictEqual(e.referenceRecent, false);
  assert.strictEqual(e.reference, 250);
  assert.strictEqual(e.isBargain, false);
  // одна и та же продажа в двух мониторах (раздел и продавец) — один голос; копия без итога уступает копии с итогом
  const dup = [sold('1 рубль 1899', 100, { ext: '501' }), sold('1 рубль 1899', 100, { ext: '501', outcome: null }), sold('1 рубль 1899', 300, { ext: '502' }), sold('1 рубль 1899', 300, { ext: '503' })];
  const m = cm.marketEstimate(dup, p);
  assert.strictEqual(m.n, 3);
  assert.strictEqual(m.soldN, 3);
  assert.strictEqual(m.refMedian, 300);
});

console.log('оценка слабов, свежих продаж, тихих лотов:');
check('слаб: ориентир — слабы той же корзины, сырые и слабы в нашей базе не смешиваются', () => {
  const ms64 = parseCoin({ title: '1 рубль 1924 MS-64 NGC', sectionPath: 'Серебро', conditionText: 'I (Новое, Unc)' });
  const cat = { source: 'gdenashel', prices: { UNC: 204, MS63: 548, MS64: 447, MS65: 892 }, samples: { UNC: 36, MS64: 8 }, windowYears: 3, period: { from: '2022-01-10', to: '2025-10-30' } };
  const e = cm.assess({ parsed: ms64, price: 300, rows: [], catalogs: [cat] });
  assert.strictEqual(e.reference, 447);
  assert.strictEqual(e.catalog.grade, 'MS64');
  assert.strictEqual(e.isBargain, true); // 300 при 447: −33%, 147 р.
  assert.ok(cm.formatEstimateLines(e).includes('📚 gdenashel.ru, аукционы РФ (слаб MS64, 8 прох., 2022–2025): 447 р.'), cm.formatEstimateLines(e).join('\n'));
  // в нашей базе: три сырых UNC по 200 и три слаба MS64 по 600 — для слаба считаются только слабы, для сырой — только сырые
  const r = (t, cond, price) => ({ id: Math.random(), source: 'ayby', sale_type: 'auction', grade: 'UNC', current_price: price, final_price: price, outcome: 'sold', title: t, parsed: parseCoin({ title: t, sectionPath: 'Серебро', conditionText: cond }) });
  const base = [r('1 рубль 1924', 'I (Новое, Unc)', 200), r('1 рубль 1924', 'I (Новое, Unc)', 210), r('1 рубль 1924', 'I (Новое, Unc)', 190),
    r('1 рубль 1924 NGC MS64', 'I (Новое, Unc)', 600), r('1 рубль 1924 MS-64 ННР', 'I (Новое, Unc)', 620), r('1 рубль 1924 слаб NGC MS 64', 'I (Новое, Unc)', 580)];
  assert.strictEqual(cm.marketEstimate(base, ms64).refMedian, 600);
  assert.strictEqual(cm.marketEstimate(base, parseCoin({ title: '1 рубль 1924', sectionPath: 'Серебро', conditionText: 'I (Новое, Unc)' })).refMedian, 200);
  // старые строки базы без поля slab: слаб восстанавливается по заголовку
  const legacy = base.map((x) => ({ ...x, parsed: { ...x.parsed, slab: undefined } }));
  assert.strictEqual(cm.marketEstimate(legacy, ms64).refMedian, 600);
  // нижняя корзина без слабов в архиве → сырая монета того же уровня
  const ms61 = parseCoin({ title: '1 рубль 1924 NGC MS61', sectionPath: 'Серебро', conditionText: 'I (Новое, Unc)' });
  const low = cm.assess({ parsed: ms61, price: 100, rows: [], catalogs: [{ source: 'gdenashel', prices: { UNC: 204 }, samples: { UNC: 36 } }] });
  assert.strictEqual(low.reference, 204);
  assert.ok(cm.formatEstimateLines(low)[0].includes('UNC без слаба — слабов MS60-62 в архиве нет'));
  // MS65 без слабов этой корзины — ориентира нет (сырая UNC его не заменяет)
  const ms65 = cm.assess({ parsed: parseCoin({ title: '1 рубль 1924 MS-65 ННР', sectionPath: 'Серебро' }), price: 100, rows: [], catalogs: [{ source: 'gdenashel', prices: { UNC: 204 } }] });
  assert.strictEqual(ms65.reference, null);
  // слаб дешёвой монеты: ориентир < 60 р. — не выгодно, сколько бы ни стоил лот
  const cheap = cm.assess({ parsed: parseCoin({ title: '15 копеек 1915 ВС MS-65 ННР', sectionPath: 'Серебро' }), price: 10, rows: [], catalogs: [{ source: 'gdenashel', prices: { MS65: 56 } }] });
  assert.strictEqual(cheap.slabCheap, true);
  assert.strictEqual(cheap.isBargain, false);
  // details — не с чем сравнить
  const det = cm.assess({ parsed: parseCoin({ title: 'Рубль 1913 NGC UNC det', sectionPath: 'Серебро', conditionText: 'I (Новое, Unc)' }), price: 100, rows: base, catalogs: [cat] });
  assert.strictEqual(det.reference, null);
  // слаб без грейда — как сырая монета того же состояния (слаб не дешевле сырой)
  const nograde = cm.assess({ parsed: parseCoin({ title: '1 рубль 1924 UNC слаб ННР', sectionPath: 'Серебро', conditionText: 'I (Новое, Unc)' }), price: 100, rows: [], catalogs: [cat] });
  assert.strictEqual(nograde.reference, 204);
});
check('свежие продажи нашей базы (12 мес., ≥3) — основной ориентир, даже если архив дешевле', () => {
  const p = parseCoin({ title: '1 рубль 1898 АГ', sectionPath: 'Серебро', conditionText: 'III (Коллекционное, VF)' });
  const day = (n) => new Date(Date.now() - n * 86400e3);
  const sold = (price, ago) => ({ id: Math.random(), source: 'ayby', sale_type: 'auction', grade: 'VF', current_price: price, final_price: price, outcome: 'sold', ended_at: day(ago), title: '1 рубль 1898 АГ', parsed: parseCoin({ title: '1 рубль 1898 АГ', sectionPath: 'Серебро' }) });
  const recent = [sold(180, 10), sold(170, 40), sold(190, 100)];
  const e = cm.assess({ parsed: p, price: 120, rows: recent, catalog: { source: 'gdenashel', prices: { VF: 150 } } });
  assert.strictEqual(e.reference, 180);
  assert.strictEqual(e.referenceRecent, true);
  assert.ok(cm.formatEstimateLines(e).includes('📊 Наша база (1 рубль 1898 АГ, VF): 180 р. по 3 продажам за 12 мес. — основной ориентир'));
  // старые продажи (больше года) — обычный порядок: самый низкий источник
  const old = [sold(180, 400), sold(170, 500), sold(190, 600)];
  const o = cm.assess({ parsed: p, price: 120, rows: old, catalog: { source: 'gdenashel', prices: { VF: 150 } } });
  assert.strictEqual(o.reference, 150);
  assert.strictEqual(o.referenceRecent, false);
  assert.strictEqual(cm.periodLabel({ from: '2025-02-01', to: '2025-11-01' }), '2025');
});
check('лот на вес: стоимость серебра — ориентир, ниже неё — выгодно', () => {
  const { metalValue } = require('./coins/metal');
  const p = parseCoin({ title: 'Серебро 500 гр', sectionPath: null });
  const m = metalValue(p, { silver: 4.5, gold: 360 });
  assert.deepStrictEqual(m, { metal: 'silver', grams: 250, bulk: { grams: 500, purity: 0.5, purityAssumed: true }, pricePerG: 4.5, value: 1125 });
  const e = cm.assess({ parsed: p, price: 700, rows: [], metal: m });
  assert.strictEqual(e.isBargain, true);
  assert.ok(cm.formatEstimateLines(e).includes('⚖️ Металл: вес лота 500 г × проба 0,5 (не указана, считаем билон) = 250 г серебра ≈ 1 125 р. (НБРБ 4,5 р./г)'), cm.formatEstimateLines(e).join('\n'));
});
check('тихий лот: аукцион без конкуренции за сутки до конца, разумный максимум', () => {
  const p = parseCoin({ title: '1 рубль 1898 АГ. С 1 рубля без МЦ', sectionPath: 'Серебро', conditionText: 'III (Коллекционное, VF)' });
  const est = cm.assess({ parsed: p, price: 1, rows: [], catalog: { source: 'gdenashel', prices: { VF: 150 } } });
  assert.strictEqual(est.isBargain, false); // 1 р. без ставок — не цена
  const now = Date.now();
  const lot = (o) => ({ saleType: 'auction', price: 1, bids: 0, endsAt: new Date(now + 10 * 3600e3), reserve: null, ...o });
  assert.deepStrictEqual(cm.quietLot(est, lot(), { now }), { ref: 150, max: 108, refSource: 'gdenashel', hoursLeft: 10 }); // как в карточке: × 0,72
  assert.ok(cm.quietLot(est, lot({ bids: 1, price: 60 }), { now }));
  assert.strictEqual(cm.quietLot(est, lot({ bids: 2 }), { now }), null);                     // уже торгуются
  assert.strictEqual(cm.quietLot(est, lot({ reserve: 'not_met' }), { now }), null);          // минимальная цена не пройдена
  assert.strictEqual(cm.quietLot(est, lot({ endsAt: new Date(now + 40 * 3600e3) }), { now }), null); // рано
  assert.strictEqual(cm.quietLot(est, lot({ saleType: 'buy_now' }), { now }), null);
  assert.strictEqual(cm.quietLot(est, lot({ price: 120, bids: 1 }), { now }), null);         // уже дороже разумного максимума
  const small = cm.assess({ parsed: p, price: 1, rows: [], catalog: { source: 'gdenashel', prices: { VF: 20 } } });
  assert.strictEqual(cm.quietLot(small, lot(), { now }), null);                              // ориентир < 30 р.
});
check('аукцион под конец: безнадёжный отсеивается по базе, остальным открывается страница', () => {
  const now = Date.now();
  const p = parseCoin({ title: '2 доллара 2010 Ниуэ - унция серебра 999', sectionPath: null });
  const metal = { metal: 'silver', grams: 31.1, pricePerG: 3.81, value: 118.49 };
  const run = (o, m = metal) => { const lot = { saleType: 'auction', bids: 0, price: 1, reserve: null, endsAt: new Date(now + 8 * 3600e3), ...o.lot };
    return cm.closingHopeless(cm.assess({ parsed: p, price: cm.closingFloor(lot.price, lot.bids), rows: [], metal: m }), lot, { now, quietOnly: o.quietOnly }); };
  assert.strictEqual(run({ lot: {} }), false);                                  // с рубля: может быть выгодно
  assert.strictEqual(run({ lot: { price: 60, bids: 5 } }), false);              // 60 р. при пределе 159
  assert.strictEqual(run({ lot: { price: 200, bids: 5 } }), true);              // уже дороже предела
  assert.strictEqual(run({ lot: { price: 200 } }), false);                      // без ставок продавец мог снизить старт
  assert.strictEqual(run({ lot: {} }, null), true);                             // ориентира и металла нет
  assert.strictEqual(run({ lot: { reserve: 'not_met' } }), false);
  const far = { endsAt: new Date(now + 20 * 3600e3) };                          // до окна карточек: только тихий лот
  assert.strictEqual(run({ lot: { ...far, bids: 1 }, quietOnly: true }), false);
  assert.strictEqual(run({ lot: { ...far, price: 60, bids: 5 }, quietOnly: true }), true);
  assert.strictEqual(run({ lot: { ...far, price: 60, bids: 5, saleType: 'auction_buynow' }, quietOnly: true }), false); // цену выкупа знает страница
});
check('сом, драм и монета без номинала — не серебро на вес; серебро НБРБ — по продажам номинала и веса', () => {
  const { metalValue } = require('./coins/metal');
  const prices = { silver: 3.81 };
  // 24.12.2026: ay.by 5042234702, ставка 89,5 р. — без ориентира, потому что «сом» разбор не знал
  const som = parseCoin({ title: 'С рубля без мц! 10 сом 2009 Кыргызстан - идеал! 28,28 г серебро 925 пр', sectionPath: 'Монеты › Азия Другое' });
  assert.deepStrictEqual([som.weight, som.denomination, som.content.fineGrams], [null, '10 сом (Киргизия)', 26.16]);
  const se = cm.assess({ parsed: som, price: 89.5, rows: [], metal: metalValue(som, prices) });
  assert.deepStrictEqual([se.referenceSource, se.reference, se.bid, se.isBargain], ['modern', 186, 134, true]);
  const owl = parseCoin({ title: 'Серебро! Филин! 2010! 31,1 грамма 999 пробы! Старт с 1 рубля!', sectionPath: null });
  assert.deepStrictEqual([owl.weight, owl.content.fineGrams], [null, 31.07]);
  // слиток, россыпь, лот без года — по-прежнему на вес
  for (const t of ['Слиток серебра 2015 31,1 г 999 проба', 'Серебро 500 г 925 пробы', 'Серебро лом 2010 100 г 925 пробы']) assert.ok(parseCoin({ title: t, sectionPath: null }).weight, t);
  // сохранённый раньше разбор дополняется
  const old = { v: 7, metal: 'silver', year: 2009, denomKop: null, foreign: null, world: null, flags: [], weight: { grams: 28.28, purity: 0.925, fineGrams: 26.2 }, content: null };
  refreshParsed(old, '10 сом 2009 Кыргызстан - 28,28 г серебро 925 пр');
  assert.deepStrictEqual([old.weight, old.content.fineGrams, old.world.unit], [null, 26.16, 'сом']);
  // Беларусь: раздел или номинал; Россия — нет
  const BY = 'Монеты › Беларусь (после 1991) Серебро';
  const by = (title, sectionPath = BY) => parseCoin({ title, sectionPath, specs: { 'Металл': 'Серебро' } });
  assert.ok(by('20 рублей 2006 года София Гольшанская').belarus && by('20 рублей 2006 София Гольшанская', null).belarus);
  assert.ok(!by('3 рубля 2008 Россия - вулканы Камчатки', 'Монеты › Россия Российская Федерация (с 1992)').belarus);
  const rows = [240, 255, 270, 290, 310].map((p, i) => ({ id: i + 1, external_id: String(i + 1), source: 'ayby', sale_type: 'auction', outcome: 'sold', final_price: p, grade: 'PF', fine_g: 26.1,
    ended_at: new Date(), title: `20 рублей 200${i + 4} года`, category_path: BY, parsed: by(`20 рублей 200${i + 4} года`) }));
  const at = (price, title = '20 рублей 2007 Глеб Минский', r = rows) => { const p = by(title); return cm.assess({ parsed: p, price, rows: r, metal: metalValue(p, prices) }); };
  assert.deepStrictEqual([at(180).referenceSource, at(180).reference, at(180).isBargain], ['similar', 270, true]);
  assert.strictEqual(at(215).isBargain, false); // дешевле на 55 р., но это 20%: под номиналом разные монеты
  assert.strictEqual(at(100, '10 рублей 2009 Союзное государство').reference, null); // другой номинал — не продажи
});
check('современные выпуски — по металлу; монеты дешевле 30 р. — не выгода', () => {
  const metalOf = (p) => metalValue(p, { silver: 4.18 });
  const { metalValue } = require('./coins/metal');
  // Ниуэ 2 доллара 2010, унция 999: ориентир 31,1 × 4,18 × 1,87 = 243 р., брать до × 1,35 = 175 р.
  const niue = parseCoin({ title: '2 доллара 2010 Ниуэ - унция серебра 999', sectionPath: null });
  assert.strictEqual(cm.modernIssue(niue), true);
  const m = metalOf(niue);
  assert.strictEqual(m.grams, 31.1);
  const cheap = cm.assess({ parsed: niue, price: 170, rows: [], metal: m });
  assert.deepStrictEqual([cheap.reference, cheap.referenceSource, cheap.bid, cheap.isBargain], [243, 'modern', 175, true]);
  const dear = cm.assess({ parsed: niue, price: 200, rows: [], metal: m });
  assert.strictEqual(dear.isBargain, false); // на 18% ниже обычной цены, но дороже × 1,35 металла
  const text = cm.formatEstimateLines(dear).join('\n');
  assert.ok(text.includes('💿 Современный выпуск: на ay.by такие идут почти по металлу — обычно ×1,87 скупки НБРБ ≈ 243 р.'), text);
  assert.ok(text.includes('🟡 На 18% ниже обычной цены, дороже ×1,35 металла (175 р.)'), text);
  assert.ok(text.includes('💡 Рекомендуемая цена покупки: до 175 р. (металл по НБРБ × 1,35)'), text);
  // вес угадан моделью — ни «современный выпуск», ни «ниже металла»: 10 евро «Гарри Поттер» 2021 (модель 19,98 г, на деле 5,66 г)
  const hp = parseCoin({ title: 'Франция. 10 евро, 2021. Гарри Поттер - Дары Смерти. Часть 1', sectionPath: null, specs: { 'Металл': 'Серебро', 'Вес монеты': '13 г' } });
  assert.strictEqual(hp.statedGross, 13);
  const guessed = { metal: 'silver', grams: 19.98, pricePerG: 4.11, value: 82, basis: 'по модели: France 10 Euro 2021, 22,2 г × проба 900 — проверьте вес' };
  const hpEst = cm.assess({ parsed: hp, price: 75, rows: [], metal: guessed, fixedPrice: true });
  assert.deepStrictEqual([hpEst.modern, hpEst.isBargain, hpEst.metal.below, hpEst.metal.guessed], [null, false, false, true]);
  // рубли, СССР, старые монеты и слабы — не «современный выпуск»
  for (const t of ['Беларусь 20 рублей 2013 серебро', 'Канада 1 доллар 1977 серебро', '1 рубль 1924', '2 доллара 2010 Ниуэ NGC PF70']) assert.strictEqual(cm.modernIssue(parseCoin({ title: t, sectionPath: null })), false, t);
  // монета дешевле 30 р.: «на 40% ниже» — не выгода, рекомендации нет
  const small = parseCoin({ title: '10 копеек 1915', sectionPath: null, conditionText: 'III (Коллекционное, VF)' });
  const se = cm.assess({ parsed: small, price: 12, rows: [], catalog: { source: 'numista', prices: { VF: 25 } } });
  assert.deepStrictEqual([se.isBargain, se.bid, se.tooCheap], [false, null, true]);
  assert.ok(cm.formatEstimateLines(se).includes('⚪ Мелочь: покупать пришлось бы дешевле 30 р. — заработать на ней нечего'));
  // мелочь и по рекомендуемой цене: ориентир 40 р. → покупать до 28 р. — ни выгоды, ни тихого лота; 45 р. → до 32 р. — есть
  const at = (ref, price) => cm.assess({ parsed: small, price, rows: [], catalog: { source: 'numista', prices: { VF: ref } } });
  assert.deepStrictEqual([at(40, 20).isBargain, at(40, 20).bid, at(40, 20).tooCheap], [false, null, true]);
  assert.deepStrictEqual([at(45, 28).isBargain, at(45, 28).bid, at(45, 28).tooCheap], [true, 32, false]);
  const quietAt = (ref) => cm.quietLot(at(ref, 5), { saleType: 'auction', bids: 0, price: 5, endsAt: new Date(Date.now() + 3600e3) });
  assert.deepStrictEqual([quietAt(40), quietAt(45) && quietAt(45).max], [null, 32]);
});
check('монитор: тихое окно, слаб по фикс-цене, лот на вес, сбор цен без уведомлений', () => {
  // срок вышел, лот идёт: продление на минуты — тот же раунд, конец через неделю — ay.by перевыставил, лот решается заново
  assert.deepStrictEqual([cm.isNewRound('2026-12-15T12:41:00+03:00', '2026-12-22T12:41:00+03:00'), cm.isNewRound('2026-12-15T12:41:00+03:00', '2026-12-15T12:51:00+03:00'),
    cm.isNewRound(new Date('2026-12-15T12:41:00+03:00'), new Date('2026-12-16T12:41:00+03:00')), cm.isNewRound(null, '2026-12-22T12:41:00+03:00'), cm.isNewRound('2026-12-15T12:41:00+03:00', null)], [true, false, true, false, false]);
  const { notifyTiming: nt, worthNotifying: wn, buildCaption, endsAtNight } = require('./coins');
  const mon = { metals: ['silver'] };
  const silver = parseCoin({ title: '1 рубль 1898 АГ', sectionPath: null });
  const h = (n) => new Date(Date.now() + n * 3600e3);
  assert.strictEqual(nt(mon, silver, { ended: false, saleType: 'auction', endsAt: h(20) }), 'quiet');
  assert.strictEqual(nt(mon, silver, { ended: false, saleType: 'auction', endsAt: h(30) }), 'closing');
  const slab = parseCoin({ title: '1 рубль 1924 MS-64 NGC', sectionPath: null });
  assert.strictEqual(wn(mon, slab, { ended: false, saleType: 'buy_now' }), false);
  assert.strictEqual(wn(mon, slab, { ended: false, saleType: 'auction' }), true);
  assert.strictEqual(wn(mon, parseCoin({ title: 'Набор 10 монет, серебро 900, общий вес 100 гр', sectionPath: null }), { ended: false, saleType: 'auction' }), true);
  assert.strictEqual(wn(mon, parseCoin({ title: 'Набор 10 монет серебро 1924', sectionPath: null }), { ended: false, saleType: 'auction' }), false);
  assert.strictEqual(wn({ ...mon, notify: false }, silver, { ended: false, saleType: 'auction' }), false);
  assert.strictEqual(endsAtNight(new Date('2026-11-10T22:00:00Z')), true);  // 01:00 Минск
  assert.strictEqual(endsAtNight(new Date('2026-11-10T12:00:00Z')), false); // 15:00 Минск
  const lot = { title: '1 рубль 1924 MS-64 NGC', price: 1, bids: 0, saleType: 'auction', endsAt: new Date('2026-11-10T22:00:00Z'), url: 'https://ay.by/lot/x-1.html', photos: [], seller: 'Новичок', sellerRating: 3 };
  const cap = buildCaption({ name: 'Монеты (серебро)', emoji: '🪙' }, lot, { ...slab, noReserve: true }, false, null, { ref: 447, max: 312 });
  assert.ok(cap.includes('🤫 Тихий лот — Монеты (серебро)'), cap);
  assert.ok(cap.includes('🏛 Слаб NGC MS64'), cap);
  assert.ok(cap.includes('🤫 Тихий лот: ставок нет, без МЦ, заканчивается ночью. Разумный максимум ≈ 312 р. (ориентир 447 р. минус 30%)'), cap);
  assert.ok(cap.includes('👤 Новичок, рейтинг 3 — ⚠️ мало отзывов, выше риск подделки (слабы тоже подделывают)'), cap);
});
check('страница лота: продавец с рейтингом, победитель, минимальная цена', () => {
  const { interpretLot } = require('./coins/ayby');
  const base = { title: '15 копеек 1921 РСФСР', timerSeconds: 3600, priceText: '100,00 руб.', bidsText: '2 ставки', hasBidButton: true, hasBuyNow: false, bargain: false, specs: {}, photos: [], titleAreaText: '', categoryPath: null,
    seller: 'DimaMinsk', sellerNick: 'DimaMinsk', sellerId: '33853463', sellerRating: 241, winner: null, winnerId: null, reserveText: 'Минимальная цена не пройдена' };
  const live = interpretLot(base);
  assert.deepStrictEqual([live.seller, live.sellerId, live.sellerRating, live.reserve], ['DimaMinsk', '33853463', 241, 'not_met']);
  assert.strictEqual(interpretLot({ ...base, reserveText: 'Минимальная цена пройдена' }).reserve, 'met');
  assert.strictEqual(interpretLot({ ...base, reserveText: null }).reserve, null);
  const sold = interpretLot({ ...base, timerSeconds: 0, reserveText: null, soldText: 'Лот продан за 2,50 бел. руб. 8 октября в 21:15:02, победитель Литовец', winner: 'Литовец', winnerId: '8923151' });
  assert.deepStrictEqual([sold.sold, sold.winner, sold.winnerId], [true, 'Литовец', '8923151']);
  assert.strictEqual(interpretLot({ ...base, timerSeconds: 0, soldText: 'Лот продан за 2,50 бел. руб. 8 октября в 21:15:02, победитель Литовец' }).winner, 'Литовец'); // без ссылки — из текста
});

console.log('серебро и золото всех стран, Kufar, лента ay.by:');
check('содержание металла: таблицы стран, текст лота, памятные — нижняя планка', () => {
  const { fineContent } = require('./coins/metal');
  const fc = (title, sectionPath, specs = {}, description = '') => {
    const r = fineContent(parseCoin({ title, sectionPath, specs, description }));
    return r ? r.grams : null;
  };
  const S = { 'Металл': 'Серебро' }, G = { 'Металл': 'Золото' };
  assert.strictEqual(fc('1 доллар 1921 Морган', 'Монеты › Америка', S), 24.06);
  assert.strictEqual(fc('США 50 центов 1967 года . Кенеди.Серебро', 'Монеты › Америка США', { ...S, 'Номинал': '50 центов' }), 4.6);
  assert.strictEqual(fc('С рубля! 1 доллар 2013 США - шагающая свобода - Унция серебра чистоты!', 'Монеты › Америка США', S), 31.1);
  // памятные доллары США — 26,73 г 900, а не унция; Silver Eagle — по заголовку и без слова «унция»
  assert.strictEqual(fc('Серебро! 1 доллар 1992 США XXV летние Олимпийские Игры, Барселона 1992! Серебро 925 проба!', 'Монеты › Америка США', S), 24.06);
  assert.strictEqual(fc('США 1 доллар 1986 года. 100 лет Статуе Свободы Серебро Proof S', 'Монеты › Америка США', S), 24.06);
  assert.strictEqual(fc('США. Доллар 2023. Морган.', 'Монеты › Америка США', S), 26.7);
  assert.strictEqual(fc('США 1 доллар 1991 года, Шагающая Свобода', 'Монеты › Америка США', S), 31.1);
  assert.strictEqual(fc('США 1 доллар 2013 год Американский серебряный орёл', 'Монеты › Америка США', S), 31.1);
  assert.strictEqual(fc('50 центов 1942 Шагающая Свобода', 'Монеты › Америка США', S), 11.25);
  assert.strictEqual(fc('Соверен 1912 Георг V', 'Монеты › Европа', G), 7.32);
  assert.strictEqual(fc('20 франков 1910 Франция', 'Монеты › Европа', G), 5.8);
  assert.strictEqual(fc('5 марок 1936 A Гинденбург', 'Монеты › Европа › Германия', S), 12.5);
  assert.strictEqual(fc('5 злотых 1934 Пилсудский', 'Монеты › Европа › Польша', S), 8.25);
  assert.strictEqual(fc('3 рубля 1995 Ag 900 34,88 г', 'Монеты › Россия', S), 31.39);       // текст важнее таблицы
  assert.strictEqual(fc('20 рублей 2019 Европейские игры', 'Беларусь (после 1991) Серебро', S), 26.1); // нижний из весов
  assert.strictEqual(fc('Белая синица. 10 рублей. Серебро.', 'Беларусь', S), 15.5);           // без года
  assert.strictEqual(fc('Монета 1/2 oz серебро 999', null, S), 15.55);
  assert.strictEqual(fc('Медаль', null, S, 'Ag 925, вес монеты 28,28 г'), 26.16);
  assert.strictEqual(fc('20 лир 1970 Италия', 'Европа', {}), null);                          // металл неизвестен — не золото
  assert.strictEqual(fc('1 рубль 1898 АГ', null), 18);                                       // Империя — по-прежнему таблица
  const p = parseCoin({ title: '20 франков 1910', sectionPath: 'Европа', specs: G });
  assert.strictEqual(p.ruler, null); // иностранная монета — не «Николай II»
});
check('после 1991: ни нашей медианы, ни архивов по номиналу и году (под ними разные памятные)', () => {
  const { catalogKeys } = require('./coins/store');
  const by = parseCoin({ title: '20 рублей 2018 Финансовая система Беларуси серебро', sectionPath: null });
  assert.deepStrictEqual(groupKeys(by), []);
  assert.deepStrictEqual(catalogKeys(by), []);
  assert.ok(groupKeys(parseCoin({ title: '1 рубль 1898 АГ', sectionPath: null })).length > 0);
});
check('ay.by: ник продавца из карточки, страницы продавца, сортировка «Новые»', () => {
  const { authorNick, sellerPageUrl } = require('./coins/ayby');
  assert.strictEqual(authorNick('maybach - 888 99.8%'), 'maybach - 888');
  assert.strictEqual(authorNick('onos 100%'), 'onos');
  assert.strictEqual(sellerPageUrl('6332437'), 'https://ay.by/whoiswho.phtml?id=6332437&show=auction_active&auctions_limit=100');
  assert.strictEqual(sellerPageUrl('6332437', 3), 'https://ay.by/whoiswho.phtml?id=6332437&show=auction_active&auctions_limit=100&page=3');
  const { listUrl } = require('./coins');
  assert.strictEqual(listUrl('https://coins.ay.by/sssr/1921-1941/'), 'https://coins.ay.by/sssr/1921-1941/?order=create');
  assert.strictEqual(listUrl('https://coins.ay.by/topic.phtml?f=1&ti1=6', 2), 'https://coins.ay.by/topic.phtml?f=1&ti1=6&order=create&page=2');
});
check('лента: какие карточки открывать и каким мониторам отдавать лот', () => {
  const { feedCandidate, feedOwners } = require('./coins');
  const nicks = new Set(['onos']);
  assert.strictEqual(feedCandidate({ title: '2 гривны 2005г. Песчаный слепыш', author: 'Panas 100%' }, nicks), false);
  assert.strictEqual(feedCandidate({ title: 'Обыкновенная горлица. 10 рублей. Серебро.', author: 'x 99%' }, nicks), true);
  assert.strictEqual(feedCandidate({ title: 'Рубль 1892 (АГ)', author: 'x 99%' }, nicks), true);     // металл по номиналу и году
  assert.strictEqual(feedCandidate({ title: '1 копейка 1937', author: 'onos 100%' }, nicks), true); // продавец из списка
  const silver = parseCoin({ title: '5 злотых 1934', sectionPath: 'Европа › Польша', specs: { 'Металл': 'Серебро' } });
  const keys = (lot, p) => feedOwners(lot, p).map((m) => m.key);
  assert.ok(keys({ sellerId: '1', categoryPath: 'Монеты › Европа › Польша' }, silver).includes('coins-silver'));
  assert.ok(!keys({ sellerId: '1', categoryPath: 'Монеты › Европа › Польша' }, silver).includes('coins-sellers'));
  assert.ok(keys({ sellerId: '6332437', categoryPath: 'Монеты › СССР' }, parseCoin({ title: '1 копейка 1937', sectionPath: null })).includes('coins-sellers'));
  assert.ok(!keys({ sellerId: '1', categoryPath: 'Монеты › Европа' }, silver).includes('coins-germany')); // сбор цен — без ленты
});

check('лента дочитывает всплеск: следующая страница, пока на странице есть невиденные лоты', () => {
  const { listGoesOn } = require('./coins');
  const page = (ids) => ids.map((id) => ({ id }));
  const listed = new Set(['a', 'b', 'c']);
  const base = new Set(['k1', 'k2']);
  const seen = (id) => listed.has(id), known = (id) => base.has(id);
  assert.strictEqual(listGoesOn(page(['n1', 'a', 'b']), seen, known, true), true);   // новые лоты есть — дальше
  assert.strictEqual(listGoesOn(page(['n1', 'n2', 'n3']), seen, known, true), true); // вся страница новая (всплеск 23.12.2026)
  assert.strictEqual(listGoesOn(page(['a', 'k1', 'b']), seen, known, true), false);  // дошли до прошлого прохода
  assert.strictEqual(listGoesOn(page(['k1', 'k2']), seen, known, true), true);       // одни перевыставленные лоты базы
  assert.strictEqual(listGoesOn(page(['k1', 'k2']), seen, known), false);            // список «Металл»: лоты базы — норма
});

check('раздел ay.by «Копии, новоделы» — копия, даже без слова в заголовке; в нашу медиану не идёт', () => {
  const { notifyBlocker } = require('./coins/parse');
  const p = parseCoin({ title: '1 1/2 рубля 1836 год', sectionPath: 'Монеты › Копии, новоделы Российская Империя', conditionText: 'III (Коллекционное, VF)' });
  assert.ok(p.flags.includes('копия'));
  assert.strictEqual(notifyBlocker(p, 'buy_now'), 'копия');
  assert.ok(!parseCoin({ title: 'Рубль 1898 АГ', sectionPath: 'Монеты › Россия › Российская Империя (до 1917)' }).flags.includes('копия'));
  // старая строка базы без пометки, но из раздела копий: не попадает в медиану
  const sold = (title, price, cat = null) => ({ id: Math.random(), source: 'ayby', sale_type: 'auction', grade: 'VF', current_price: price, final_price: price, outcome: 'sold', title, category_path: cat, parsed: parseCoin({ title, sectionPath: 'Серебро' }) });
  const pv = parseCoin({ title: 'Рубль 1898 АГ', sectionPath: 'Серебро', conditionText: 'III (Коллекционное, VF)' });
  const rows = [sold('Рубль 1898 АГ', 300), sold('Рубль 1898 АГ', 320), sold('Рубль 1898 АГ', 310), sold('Рубль 1898 АГ', 20, 'Монеты › Копии, новоделы Российская Империя')];
  assert.strictEqual(cm.marketEstimate(rows, pv).soldN, 3);
});

console.log('СССР: медь и мельхиор 1921–1958, разновидности 1961–1991:');
check('15 коп. 1935 мельхиор — монитор coins-ussr-base, а не «не серебро»; полкопейки — номинал', () => {
  const { matchesMonitor } = require('./coins');
  const { MONITORS } = require('./config');
  const base = MONITORS.find((m) => m.key === 'coins-ussr-base');
  const silver = MONITORS.find((m) => m.key === 'coins-silver');
  const p = parseCoin({ title: '15 КОПЕЕК 1935 СОХРАН!', sectionPath: 'Монеты › СССР › 1921-1941 › 15 копеек', specs: { 'Металл': 'Медно-никелевый сплав' } });
  assert.deepStrictEqual([p.denomKop, p.year, p.metal], [15, 1935, 'base']);
  assert.strictEqual(matchesMonitor(base, p), true);
  assert.strictEqual(matchesMonitor(silver, p), false);
  assert.strictEqual(matchesMonitor(base, parseCoin({ title: '15 копеек 1927', sectionPath: null, specs: { 'Металл': 'Серебро' } })), false); // серебро — coins-silver
  assert.strictEqual(denominationFrom('Полкопейки 1925'), 0.5);
});
check('таблица разновидностей 1961–1991 и сбор лотов ay.by без уведомлений', () => {
  const { ussrVariety } = require('./coins/parse');
  const v = (t) => ussrVariety(parseCoin({ title: t, sectionPath: null }));
  assert.match(v('20 копеек 1991'), /без буквы/);
  assert.match(v('5 копеек 1990'), /буква М/);
  assert.match(v('3 копейки 1990'), /белая/);
  assert.strictEqual(v('2 копейки 1975'), null);
  assert.strictEqual(v('Рубль 1924'), null); // серебро, не 1961–1991
  const { MONITORS } = require('./config');
  const m = MONITORS.find((x) => x.key === 'coins-ussr-unc');
  assert.strictEqual(m.notify, false);
  assert.deepStrictEqual(['20 копеек 1991', '2 копейки 1975 UNC', '2 копейки 1975', 'штемпель 1.2 3 копейки 1975'].map((t) => m.titleFilter.test(t)), [true, true, false, false]);
});
check('ответ «буква»: буква, цвет, что искать у этого номинала', () => {
  const { formatLetterCheck } = require('./coins/vision');
  const text = formatLetterCheck({ result: { denomination: '20 копеек', year: '1991', letter: 'none', letter_confidence: 'medium', where: 'под гербом справа', color: 'белый', color_ok: true }, model: 'm', usage: null, costUsd: null }, 'без буквы; Л на кружке 15 коп.');
  assert.ok(text.includes('Буква двора: нет буквы') && text.includes('ищут: без буквы') && text.includes('посмотрите фото сами'), text);
  const odd = formatLetterCheck({ result: { denomination: '3 копейки', year: '1990', letter: 'M', letter_confidence: 'high', where: '', color: 'белый', color_ok: false }, model: 'm', usage: null, costUsd: null });
  assert.ok(odd.includes('возможна перепутка'), odd);
});

console.log('оценка по фото (без вызова API):');
check('подпись: цена, а не год и не номинал', () => {
  const { captionPrice } = require('./coins/vision');
  assert.strictEqual(captionPrice('50 копеек 1925, просят 60'), 60);
  assert.strictEqual(captionPrice('рубль 1898 за 120'), 120);
  assert.strictEqual(captionPrice('полтинник 1924 — 45 р.'), 45);
  assert.strictEqual(captionPrice('20 копеек 1914'), null);
  assert.strictEqual(captionPrice(''), null);
});
check('сколько предложить: доля ориентира, не меньше металла, не больше максимума', () => {
  const { offerFor } = require('./coins/vision');
  assert.deepStrictEqual(offerFor({ reference: 75, metal: { value: 43 } }), { offer: 43, max: 52, byMetal: false }); // металл выше 55%
  assert.deepStrictEqual(offerFor({ reference: 200, metal: { value: 87 } }), { offer: 110, max: 140, byMetal: false });
  assert.deepStrictEqual(offerFor({ reference: null, metal: { value: 150.4 } }), { offer: 150, max: 150, byMetal: true });
  assert.strictEqual(offerFor({ reference: null, metal: null }), null);
});
check('ответ модели → разбор монеты и текст отчёта', () => {
  const { parsedFromVision, formatReport } = require('./coins/vision');
  const coin = { title: '50 копеек 1925', country: 'СССР', metal: 'silver', grade: 'VF', grade_range: 'VF–XF', confidence: 'medium', problems: ['царапина на реверсе'], copy_risk: 'none', copy_signs: [], notes: 'гурт не виден' };
  const p = parsedFromVision(coin);
  assert.deepStrictEqual([p.denomKop, p.year, p.metal, p.grade, p.gradeSource], [50, 1925, 'silver', 'VF', 'photo']);
  const est = { reference: 75, referenceSource: 'market', deviationPct: null, catalogs: [], metal: { metal: 'silver', grams: 9, value: 43, pricePerG: 4.83 }, market: null };
  const graded = { result: { coins: [coin], photo_quality: 'fair', need_more: ['гурт'], summary: 'Обычный полтинник.' }, model: 'claude-opus-5-5', usage: { input_tokens: 5000, output_tokens: 1000 }, costUsd: 0.04 };
  const [text] = formatReport(graded, [{ coin, est }], 40);
  assert.ok(text.includes('<b>1. 50 копеек 1925</b> · серебро · 📷 VF (VF–XF), уверенность средняя'), text);
  assert.ok(text.includes('⚠️ царапина на реверсе'), text);
  assert.ok(text.includes('чистку по фото не определить'), text);
  assert.ok(text.includes('💬 Предложить ≈ 43 р., максимум 52 р. · просят 40 р. — можно брать'), text);
  assert.ok(text.includes('Дозапросить: гурт'), text);
  assert.ok(text.includes('5000 + 1000 токенов ≈ $0.040'), text);
  const risky = formatReport(graded, [{ coin: { ...coin, copy_risk: 'high', copy_signs: ['литьё'] }, est }])[0];
  assert.ok(risky.includes('⛔ Высокий риск копии'), risky);
  assert.ok(!risky.includes('💬'), risky);
});
check('«фото» на карточку лота: состояние по фото против продавца, максимум для снайпа', () => {
  const { formatLotRegrade, lotHint } = require('./coins/vision');
  const coin = { title: '20 копеек 1862 СПБ МИ', country: 'Россия', metal: 'silver', grade: 'VF', grade_range: 'F–VF', confidence: 'medium', problems: ['следы чистки по полю', 'забоина на гурте'], copy_risk: 'none', copy_signs: [], notes: '' };
  const graded = { result: { coins: [coin], photo_quality: 'good', need_more: [], summary: '' }, model: 'claude-opus-5-5', usage: { input_tokens: 3000, output_tokens: 500 }, costUsd: 0.022 };
  const p = parseCoin({ title: '20 копеек 1862', sectionPath: 'Серебро', conditionText: 'II+ (Как новое, AU)' });
  const numista = [{ source: 'numista', prices: { F: 40, VF: 60, XF: 95, AU: 173 } }];
  const before = cm.assess({ parsed: p, price: 99, rows: [], catalogs: numista, gradeDiscount: 0 });
  const after = cm.assess({ parsed: { ...p, grade: 'VF', gradeSource: 'photo' }, price: 99, rows: [], catalogs: numista, gradeDiscount: 1 });
  assert.strictEqual(after.reference, 60); // фото — без скидки на завышение
  const [text] = formatLotRegrade(graded, { lot: { current_price: 99 }, declared: 'AU', before, after, auction: true });
  assert.ok(text.includes('📷 <b>Состояние по фото: VF (F–VF)</b>, уверенность средняя · продавец: AU'), text);
  assert.ok(text.includes('⚠️ забоина на гурте') && !text.includes('чистки по полю'), text); // чистку по фото не пишем, даже если модель упомянула
  assert.ok(text.includes('🎯 Разумный максимум по VF: ≈ 42 р. (по AU было бы 121 р.)'), text);
  const [fixed] = formatLotRegrade(graded, { lot: { current_price: 99 }, declared: null, before: null, after, auction: false });
  assert.ok(fixed.includes('продавец: не указал') && fixed.includes('💬 Предложить ≈ 33 р., максимум 42 р. · просят 99 р. — дорого'), fixed);
  assert.ok(!lotHint('20 копеек 1862').includes('AU')); // заявленное состояние модели не подсказываем
});
check('ответ модели без строгой схемы: обёртка ```json, текст вокруг, «VF+»', () => {
  const { parseResult } = require('./coins/vision');
  const body = '{"coins":[{"title":"20 копеек 1862","grade":"VF+","cleaned":false}],"photo_quality":"good","summary":"ок"}';
  const r = parseResult('```json\n' + body + '\n```');
  assert.strictEqual(r.coins[0].grade, 'F'); // «VF+» → VF → поправка по сверке с экспертами → F
  assert.strictEqual(r.coins[0].grade_model, 'VF');
  assert.deepStrictEqual(r.coins[0].problems, []);
  assert.deepStrictEqual(r.need_more, []);
  assert.strictEqual(parseResult('Вот оценка:\n' + body + '\nУдачи!').coins.length, 1);
  assert.strictEqual(parseResult(body.replace('VF+', 'EF-AU')).coins[0].grade, 'XF');
  assert.throws(() => parseResult('не могу оценить'), /не по формату/);
  // поправка: F → VG, XF и выше без изменений
  assert.deepStrictEqual(['F', 'XF', 'AU', 'VG'].map((g) => parseResult(body.replace('VF+', g)).coins[0].grade), ['VG', 'XF', 'AU', 'VG']);
  const { formatLotRegrade } = require('./coins/vision');
  const shown = formatLotRegrade({ result: { coins: [{ ...r.coins[0], grade_range: 'VF–XF', confidence: 'medium' }], photo_quality: 'good', need_more: [] }, model: 'm', usage: null, costUsd: null }, { lot: {} })[0];
  assert.ok(shown.includes('Состояние по фото: F (модель видит VF–XF, −1 по сверке с экспертами)'), shown);
});
check('злотые — Польша и без раздела: серебро считается по таблице', () => {
  const { fineContent } = require('./coins/metal');
  const p = parseCoin({ title: '5 злотых 1934 серебро', sectionPath: 'Монеты' });
  assert.strictEqual(p.world.country, 'Польша');
  assert.deepStrictEqual(fineContent(p), { metal: 'silver', grams: 8.25 });
});
check('Олимпиада-80: 5 и 10 рублей — серебро, «Сеятель» — золото', () => {
  const { fineContent } = require('./coins/metal');
  // ay.by 5041865834: считался золотом на 2 876 р.
  const oly = parseCoin({ title: '10 рублей 1978 прыжки с шестом', sectionPath: null });
  assert.strictEqual(oly.metal, 'silver');
  assert.strictEqual(fineContent(oly).grams, 30);
  assert.strictEqual(parseCoin({ title: '5 рублей 1977 Олимпиада Москва', sectionPath: null }).metal, 'silver');
  assert.strictEqual(parseCoin({ title: '10 рублей 1978 Сеятель', sectionPath: null }).metal, 'gold');
  assert.strictEqual(parseCoin({ title: 'Червонец 10 рублей 1977', sectionPath: null }).metal, 'gold');
  assert.strictEqual(parseCoin({ title: '10 рублей 1976', sectionPath: null }).metal, 'gold');
  assert.strictEqual(parseCoin({ title: '100 рублей 1978 Олимпиада', sectionPath: null }).metal, 'gold');
});
check('Великобритания до 1946: вес из таблицы с пробой, без модели; с 1947 — не серебро', () => {
  const { fineContent } = require('./coins/metal');
  const { needsLookup } = require('./coins/content');
  // ay.by 5042027770: 7,07 г пришли «по модели — проверьте вес», без пробы
  const hc = parseCoin({ title: 'С рубля без мц! 1/2 кроны 1944 Великобритания - Георг 6 - UNC - серебро! Блестящая!', sectionPath: null });
  assert.deepStrictEqual(fineContent(hc), { metal: 'silver', grams: 7.07, basis: '14,14 г × проба 500 (билон)' });
  assert.strictEqual(needsLookup(hc), false);
  const fl = parseCoin({ title: 'Флорин 1914 Англия Георг V', sectionPath: null });
  assert.strictEqual(fl.metal, 'silver');
  assert.deepStrictEqual(fineContent(fl), { metal: 'silver', grams: 10.46, basis: '11,31 г × проба 925' });
  assert.strictEqual(fineContent(parseCoin({ title: 'Великобритания 1 шиллинг 1943', sectionPath: null })).grams, 2.83);
  assert.strictEqual(fineContent(parseCoin({ title: 'Half crown 1937 Великобритания', sectionPath: null })).grams, 7.07);
  assert.notStrictEqual(parseCoin({ title: '1/2 кроны 1950 Великобритания', sectionPath: null }).metal, 'silver');
});
check('«0.375 troy oz» и «чистого серебра 11,66 г» — не унция', () => {
  // ay.by 5041988499: Канада 1 доллар 1972, металл считался по 1 унции (31,1 г вместо 11,66 г)
  const { contentFrom } = require('./coins/parse');
  const desc = 'Металл: Серебро 500 пробы\nОбщая масса: 23,33 г\nЧистого серебра (в чистоте): 11,66 г (0.375 troy oz)\nДиаметр: 36,07 мм';
  assert.strictEqual(contentFrom('Канада 1 доллар 1972, Вояжёр (Voyageur)', desc).fineGrams, 11.66);
  assert.strictEqual(contentFrom('Монета', 'вес 0.5 troy oz серебра').fineGrams, 15.55);
  assert.strictEqual(contentFrom('2 доллара Ниуэ 1 oz серебро 999', '').fineGrams, 31.1);
});
check('Канада: доллары и центы по таблице', () => {
  const { fineContent } = require('./coins/metal');
  const fc = (title, specs = {}) => fineContent(parseCoin({ title, sectionPath: null, specs }));
  assert.deepStrictEqual(fc('Канада 1 доллар 1965 год, AU. Елизавета II. Индейцы. Каноэ.'), { metal: 'silver', grams: 18.66, basis: '23,33 г × проба 800' });
  assert.strictEqual(fc('Канада 1 доллар 1977, Серебряный юбилей', { 'Металл': 'Серебро' }).grams, 11.66);
  assert.strictEqual(fc('Канада 1 доллар 1973'), null); // никель, серебро не указано
  assert.strictEqual(fc('Канада 50 центов (1/2 доллар) 1964 год, AU').grams, 9.33);
  assert.strictEqual(parseCoin({ title: 'Канада 1 доллар 1958 год. Королева Великобритании', sectionPath: null }).world.country, 'Канада');
});
check('колонии — не метрополия; «старт с 2-х рублей»; номинал 2000 — не год (алерты 25.11.2026)', () => {
  const p = (title) => parseCoin({ title, sectionPath: null });
  // ay.by 5037784463: медно-никель, а пришёл как серебро Франции 50 франков 1974–1980 (27 г)
  const afar = p('Французские афар и исса 50 франков 1975 г. В холдере');
  assert.strictEqual(afar.world.country, null);
  assert.notStrictEqual(afar.metal, 'silver');
  assert.notStrictEqual(p('Британская Западная Африка 1 шиллинг 1938').metal, 'silver');
  assert.strictEqual(p('Нидерландские Антильские острова 1 гульден 1970').world.country, 'Нидерландские Антилы'); // своя страна, не Нидерланды
  assert.strictEqual(p('Франция 10 франков 1965 Геракл').world.country, 'Франция');
  assert.strictEqual(p('Англия флорин 1914').world.country, 'Великобритания');
  // ay.by 5041851915: «2 пфеннинга 1912г. Старт с 2-х рублей» пришёл как рубль 1912 «на 68 р. ниже металла»
  const pf = p('2 пфеннинга 1912г. Старт с 2-х рублей. Смотрите другие лоты, много интересного.');
  assert.strictEqual(pf.denomKop, null);
  assert.strictEqual(pf.isPrecious, false);
  assert.strictEqual(p('1 рубль 1898 старт с двух рублей').denomKop, 100);
  // ay.by 5042075690: год 1996, а не номинал 2000
  assert.strictEqual(p('С рубля без мц! 2000 песет 1996 Испания - Хуан Карлос - 18 г. серебро 925 пр!').year, 1996);
  assert.strictEqual(p('1000 лир 1970 Италия серебро').year, 1970);
  assert.strictEqual(p('Рубль 2000 года').year, 2000);
});
check('почтовые марки и банкноты от продавцов — не монеты', () => {
  const stamp = parseCoin({ title: 'Британские колонии - Маврикий - 1877г. - королева Виктория, надп. Cancelled - 1 марка - гашёная [Mi 58 А]', sectionPath: null });
  assert.ok(stamp.flags.includes('не монета'));
  assert.strictEqual(stamp.isPrecious, false);
  assert.ok(parseCoin({ title: 'Испанские колонии - Пуэрто-Рико - 1891/92г. - 1 марка', sectionPath: null, specs: { 'Тип марки': 'Гашеная' } }).flags.includes('не монета'));
  const note = parseCoin({ title: '1 рубль 1898', sectionPath: 'Коллекционирование Банкноты. Ценные бумаги Европа Российская Империя (до 1917) 1 рубль' });
  assert.strictEqual(note.isPrecious, false);
  assert.strictEqual(parseCoin({ title: '1 рубль 1898', sectionPath: 'Монеты › Россия Российская Империя (до 1917) 1894-1917 (Николай II)' }).isPrecious, true);
  assert.strictEqual(parseCoin({ title: '1 марка 1914 A', sectionPath: 'Монеты › Европа Германия' }).isPrecious, true);
});
check('серебро без поля «Металл»: старые номиналы, США, Польша, пфенниги (выборка ay.by «Не указан» 26.11.2026)', () => {
  const { fineContent } = require('./coins/metal');
  const p = (title) => parseCoin({ title, sectionPath: null });
  for (const t of ['Орт 1754', 'Трояк 1594', 'Шостак 6 грошей. 1683. Ян Собесский', 'Тымф 1663 г', 'Полторак 1620 г. Сиг.3', 'Полугрош 1513 ВКЛ Жигимонт Старый',
    'Денарий 1622 г. с полной датой R7', 'Грош сигизмунда 3', 'Грош 1537 г. Пруссия', '6 грошей 1755 года', 'Пруссия 1/6 талера 1817', 'Германия Баден 6 крейцеров 1843',
    '1SILBER GROSCHEN 1865 год.', 'Германия 50 пфеннигов 1877 A Редкая', 'Германия 20 пфеннигов 1876 D', 'Германия 1 марка 1924 F', '2 злотых 1936 кораблик!',
    'Нидерланды, 25 центов 1849 В', 'США 1/2 доллара 1921 - 100 лет штату Миссури', '1/2 доллара 1967г яркийштемпельный блеск. Unc',
    'ФРГ 10 марок 1972 J XX летние Олимпийские Игры', 'Южная Африка Британский доминион 6 пенсов 1952 Георг VI']) assert.strictEqual(p(t).metal, 'silver', t);
  // медь, никель, цинк тех же названий — не серебро
  for (const t of ['3 гроша 1766 г.', 'Королевство Польша. 1 грош 1775.', 'Боратинка 1663 тура', 'Шеляг 1616г', 'Германия Бавария 1 крейцер 1865',
    'РАСПРОДАЖА!!! - ГЕРМАНИЯ 1 марка 1934 год "J"', 'Польша 1 злотый 1929', 'Нидерланды, 10 центов 1942', '10 центов (дайм) США 1967 г.', 'ЮАР 20 центов, 1965',
    'Германия 50 пфеннигов 1950', 'Портрет сорта']) assert.notStrictEqual(p(t).metal, 'silver', t);
  assert.strictEqual(p('Трояк 1594').year, 1594);
  assert.strictEqual(p('1/2 доллара 1967').world.country, 'США');
  const g = (t) => (fineContent(p(t)) || {}).grams;
  assert.strictEqual(g('США 1/2 доллара 1921'), 11.25);
  assert.strictEqual(g('1/2 доллара 1967'), 4.6);
  assert.strictEqual(g('Германия 50 пфеннигов 1877 A'), 2.5);
  assert.strictEqual(g('Германия 1 марка 1924 F'), 2.5);
  assert.strictEqual(g('Нидерланды, 25 центов 1849'), 2.29);
  assert.strictEqual(g('Южная Африка 6 пенсов 1952'), 1.41);
});
check('единицы иностранных монет, дроби, золото по названию (21% драгметалла было без номинала, 26.11.2026)', () => {
  const p = (title, specs = {}) => parseCoin({ title, sectionPath: null, specs });
  const w = (t) => { const x = p(t).world; return x && `${x.value} ${x.unit}${x.country ? ` ${x.country}` : ''}`; };
  assert.strictEqual(w('25 эре 1958 года Швеция серебро'), '25 эре Швеция');
  assert.strictEqual(w('2 лата 1926 года. Латвия'), '2 лат Латвия');
  assert.strictEqual(w('10 евро 2004 Сан-Марино'), '10 евро Сан-Марино');
  assert.strictEqual(p('5 крон 1901 г. Швеция, Оскар II').metal, 'gold'); // 5 крон Швеции 1881–1920 — золото
  assert.strictEqual(w('Шостак 6 грошей 1683'), '6 грош');
  assert.strictEqual(w('Трояк 1594'), '3 грош');
  assert.strictEqual(w('2 1/2 доллара 1911 индеец'), '2.5 доллар');  // было 1/2 — «полдоллара», серебро
  assert.strictEqual(w('Пруссия 1/6 талера 1817').startsWith('0.16'), true);
  assert.strictEqual(w('Пол кроны 1921'), '0.5 крона');
  assert.strictEqual(p('2 пары монет').world, null);
  for (const t of ['2 1/2 доллара 1911 индеец', 'Соверен 1911', 'Иран 1 азади 2007 года', 'Дукат 1650 г. Нюрнберг', '20 франков 1910', 'Монета 100 крон 1908', 'Наполеондор 1859'])
    assert.strictEqual(p(t).metal, 'gold', t);
  for (const t of ['1 червонец. И.В.Сталин', '20 франков 1933 Франция', '10 крон 1930 Чехословакия', 'Крюгерранд 2018 серебро 1 унция']) assert.notStrictEqual(p(t).metal, 'gold', t);
  for (const t of ['1 лат 1924г.', '10 лит 1936 год.Витовт', 'Венгрия 1 пенго 1938', 'Япония 100 йен 1964', 'Нидерландская Индия 1 гульден 1943 г', '3/4 рубля 5 злотых 1836 MW',
    'Чешуйка Петра I', '20 франков 1933 Франция', '10 крон 1930 Чехословакия']) assert.strictEqual(p(t).metal, 'silver', t);
  // серебряная монета на тему почтовой марки — монета, не «не монета»
  assert.strictEqual(p('Ниуэ 1 доллар 2013г. "Первая Польская почтовая марка', { 'Металл': 'Серебро' }).metal, 'silver');
  assert.strictEqual((require('./coins/metal').fineContent(p('Крюгерранд 1/10 унции')) || {}).grams, 3.11);
  // покрытие и сплавы — не драгметалл; серебро с позолотой — серебро
  for (const t of ['Набор разменных монет Банка России 2017 ММД (4 шт.)+ Жетон ФСБ. Нейзильбер.', '100 тугриков 2007. Монголия. Инь и ян. Посеребрение. Капсула',
    'Луайоте. 500 франков 2025 год UNUSUAL Материал: Посеребренная латунь', 'Jersey 50 pence 2011 gold plated', 'Дилижанс * Stagecoach Silver plated * Troy ounce',
    'Конго - ДРК 5 франков, 2000 Визит Леди Дианы в Индию посеребрение! AU*UNC']) assert.strictEqual(p(t).isPrecious, false, t);
  assert.strictEqual(p('Слиток посеребренный 100 г').weight, null);
  // аудит 27.11.2026: раздел продавца и слова не о металле больше не решают за справочник
  const ps = (title, sectionPath) => parseCoin({ title, sectionPath }).metal;
  assert.strictEqual(ps('1 копейка 1822 года', 'Монеты › Россия › Российская Империя (до 1917) › 1801-1825 (Александр I) › Серебро'), 'copper');
  assert.strictEqual(ps('20 копеек 1883', 'Монеты › Россия › Российская Империя (до 1917) › 1881-1894 (Александр III) › Медь'), 'silver');
  assert.strictEqual(ps('Германия 20 марок, 1888', 'Монеты › Европа › Германия › 1871-1918 › Общенациональные эмиссии › Серебро, золото'), 'gold');
  assert.strictEqual(ps('Германия. 5 пфенингов  1918 года.', 'Монеты › Европа › Германия › 1871-1918 › Общенациональные эмиссии › Серебро, золото'), 'base');
  assert.strictEqual(ps('5 копееек, 1871 год, ЕМ, AU.', 'Монеты › Россия › Российская Империя (до 1917) › 1855-1881 (Александр II) › Серебро'), 'copper');
  for (const t of ['2 копейки 1977 года СССР. Красивая жёлто-золотистая родная патина!', '1 франк 1921 года Франция. Красивая золотистая патина!',
    'Великобритания 25 пенсов 1972 серебряная свадьба', 'Беларусь 1 рубль, 2003 Браславские озера - Чайка серебристая.', 'ЮАР 1 рэнд 1999. Протея - Золотодобыча',
    '5 золотых. Польша', 'Швеция 25 эре 1947', 'Россия, Калининград. 1 талер 2021 год "Парусник Крузенштерн"']) assert.ok(!['silver', 'gold'].includes(ps(t, null)), t);
  assert.strictEqual(ps('Полтинник 1925 СССР - штемпельный блеск! Золотистый!', null), 'silver');
  assert.strictEqual(ps('Золото! 10 рублей 2005, Белорусский балет, Au 999, 1.24 г', null), 'gold');
  assert.strictEqual(ps('Польша. 20 злотых 1995 г. 55 лет Катынской трагедии (Катынь, Медное, Харьков)', 'Монеты › Европа › Польша › После 1991 › Серебро'), 'silver');
  assert.strictEqual(ps('Крюгерранд 2024 год', null), null); // с 2017 бывают серебряные
  assert.strictEqual(ps('Крюгерранд 1978', null), 'gold');
  assert.strictEqual(ps('Швейцария 5 франков 1968 г', 'Монеты › Европа › Швейцария'), null); // с 1968 — медно-никель
  assert.strictEqual(ps('Швейцария 5 франков 1967', null), 'silver');
  // Германия, срез раздела 27.11.2026: лоты с полем «Серебро», которых карточка не показывала, а разбор не узнавал
  for (const t of ['Талер (10 марок) 1813 г. Вестфалия (Германия), Жером Бонапарт', '2/3 талера (32 шиллинга) 1738 г. Любек (Германия), Адольф Фридрих',
    'Флорин  (2/3 талера, 28 стьюверов) 1618 г., Священная Римская империя', 'Бавария 2 гульдена 1848 год Людвиг l', '16 грошей 1834 г. Ганновер (Германия), Вильгельм IV',
    'Гамбург 1 шиллинг 1855г', 'Пруссия 1 зильбенгрошен 1829г', 'Драйпёлькер 1626г. Георг Вильгельм (1619-1640 гг.)', 'Бавария 3 крейцера 1843г',
    '5 марок 1955 г. Людвиг маркграф Бадена (редкая)', '5 марок 1964 г. Фиште (не частая)', '5 марок 1971 г. 500 лет со дня рождения Альбрехта Дюрера.', '10 марок 1997 Гейнэ',
    'НЕМЕЦКАЯ ВОСТОЧНАЯ АФРИКА  1 рупия 1906 г.']) assert.strictEqual(ps(t, null), 'silver', t);
  // срез ay.by по фильтру «Металл: Серебро» 27.11.2026: другие разделы
  for (const t of ['Бельгия 5 франков 1868', 'Италия 5 лир 1874', 'Мексика 8 реалов 1892', '1 песо 1894 г. Гватемала', '8 солей 1863 г. Боливия',
    '5 франков 1828 г. Франция', '5 франков 1883 г. Швейцария, Нума Дроз', '30 копеек 2 злотых 1837 года. MW', '1 доллар 1925 Мирный NGC MS65', 'Греция, 1 драхма 1910 г.',
    'Антониниан. Император ГОРДИАН 3-й 238 - 244 гг. н.э.', 'Силиква. Констанций 2 (337-361 гг. н.э.)', 'Сасанидский Иран. Йездигерд I (399-420 гг.). Драхма.',
    'Денга 1359-1389 г. Московское Княжество, Дмитрий Донской']) assert.strictEqual(ps(t, null), 'silver', t);
  for (const t of ['Денга 1789 года.', 'Греция 10 драхм 1959', 'Аргентина 1 песо 1960', 'Франция 1 франк 1960']) assert.notStrictEqual(ps(t, null), 'silver', t);
  // остальные разделы того же среза: юбилейные рубли, Польша, Европа, Америка, Азия, Африка
  for (const t of ['Рубль 1913 г. Российская империя, Николай II. "300 лет дому Романовых', 'РУБЛЬ КОРОНАЦИЯ НИКОЛАЯ 2.', '10 грошей 1840 мw', '5 грошей 1811',
    '2 злотых 1821 год', '1 Флорин 1869', '5 крон 1910 г. Лихтенштейн', 'Австро-Венгрия 5 крейцеров 1820г', '3 крейцера 1635 Фердинанд II', 'Солид 1614 г Редкий',
    'Экю 1793 Луи 16', 'Ватикан(Папская область) 1 скудо 1780 год', '120 гранов 1856 г. Сицилия', 'ЛОМБАРДИЯ 5 лир 1848 г.', 'Папская область 1 лира 1866 г.',
    'Канада 5 центов 1906 г.', 'Ньюфаундленд 50 центов 1917 г.', '50 центов 1925 г.', '1 доллар 1904 г.', 'Япония 50 сен(1873-1905)г.', '50 сен 1899 г. 32 год эпохи Мэйдзи',
    'Египет (королевство). Ахмед Фуад. 10 пиастров 1923 г.', '1 пиастр 1906 г. Индокитай (Франция)', 'Болгария 100 лева 1934', 'Болгария 1 лев 1891 год.',
    'Румыния 500 лей 1944г', 'Венгрия 5 форинтов 1947 Кошут', 'Бельгия 20 франков 1934 года', 'Бельгийское Конго 50 франков 1944 слон', 'Люксембург 100 франков 1946',
    '25 сантимов 1845 г. Франция', '50 сентимо 1882 г. Испания', 'Греция 20 драхм 1930', '400 реалов 1815 г. Португалия', '1 эскудо 1916 г. Португалия.',
    'ЮАР 2,5 шилинга Оранжевая республика 1896', 'Южная Африка(Трасвааль) 6 пенсов 1894', '6 пенсов 1892 года', 'Нидерланды 5 центов 1850 год', '2.5 гульдена 1854 г. Нидерланды',
    '20 к 1930 г', 'Калхидка.', 'Чворак 1567 г. Вильно', 'Шесть грошей для пруссии']) assert.strictEqual(ps(t, null), 'silver', t);
  for (const t of ['Солид 1663 боратинка', 'Бразилия 100 рейс 1910', '3 крейцера 1851 Австрия', 'Румыния 500 лей 1946', 'Болгария 50 лева 1940', 'Франция 20 франков 1952',
    '1 рубль Александр Невский 2008', '10 центов Восточная Африка 1937']) assert.notStrictEqual(ps(t, null), 'silver', t);
  for (const t of ['3 гроша 1789', 'Бавария 1/2 крейцера 1850', '6 пфеннигов 1800 г. Мекленбург', '10 марок 1987 года 750 лет Берлину', 'Германия 1 рупия 1950',
    '1 пфениг1828 трехсотая часть талера', '1 грош 1797 Пруссия - Польша.'])
    assert.notStrictEqual(ps(t, null), 'silver', t);
  // старинное серебро ВКЛ и Речи Посполитой без номинала в заголовке
  for (const t of ['Олькуши 1599ые года!Приятные! Цена за 1 единицу!', 'Данская марка 1614г. с бонусом', 'Обол 1547 г.']) assert.strictEqual(ps(t, null), 'silver', t);
  // «HGC» — капсула продавца, не NGC: сырая монета, не слаб
  assert.strictEqual(parseCoin({ title: 'С рубля без мц! 1 доллар 1973 s США - Эйзенхауэр - ms 68 HGC - крупное серебро!', sectionPath: null }).slab, null);
  assert.strictEqual(p('Ниуэ 2 доллара 2012, серебро 999 с позолотой').metal, 'silver');
});
check('Европа, Австралия, ФРГ: серебро по таблице (лоты kupava 24.11.2026 приходили без металла)', () => {
  const { fineContent } = require('./coins/metal');
  const silver = { 'Металл': 'Серебро' };
  const fc = (title, specs = {}) => fineContent(parseCoin({ title, sectionPath: null, specs }));
  assert.strictEqual(fc('Австрия 2 кроны 1913', silver).grams, 8.35);
  assert.strictEqual(fc('Австрия 2 кроны 1913').grams, 8.35); // металл по году — только серебро
  assert.strictEqual(fc('Испания 2 песеты 1882 г.', silver).grams, 8.35);
  assert.strictEqual(fc('2 песеты 1869').grams, 8.35); // песета — Испания и без названия страны
  assert.strictEqual(fc('Австралия один флорин 1960', silver).grams, 5.66);
  assert.strictEqual(fc('Австралия флорин 1943').grams, 10.46);
  assert.strictEqual(fc('Швеция 5 крон 1966г', silver).grams, 7.2);
  assert.strictEqual(fc('ФРГ 5 марок 1975', silver).grams, 7);
  assert.strictEqual(fc('ФРГ 5 марок 1969').grams, 7); // разменные и памятные до 1974 — только серебро
  assert.strictEqual(fc('ФРГ 5 марок 1976'), null); // 1975–1978 бывают медно-никелевые: металл только из лота
  // памятные — серебро и без поля «Металл»: сюжет в заголовке
  for (const t of ['Германия 5 марок 1978 г. 225 лет со дня смерти Иоганна Бальтазара Неймана', '5 марок 1975 Фридрих Эберт', 'ФРГ 5 марок 1977 G 200 лет со дня рождения'])
    assert.strictEqual(parseCoin({ title: t, sectionPath: null }).metal, 'silver', t);
  assert.strictEqual(fc('Германия 5 марок 1978 г. 225 лет со дня смерти Иоганна Бальтазара Неймана').grams, 7);
  assert.strictEqual(fc('ФРГ 5 марок 1985', silver), null); // медно-никелевая, хоть продавец и пишет «серебро»
  assert.strictEqual(parseCoin({ title: 'ФРГ 5 марок 1985', sectionPath: null, specs: silver }).metal, 'base');
  assert.strictEqual(parseCoin({ title: 'ФРГ 2 марки 1970', sectionPath: null, specs: silver }).metal, 'base');
  assert.strictEqual(fc('Германия - ГДР 5 марок 1969', silver), null);
  // 10 марок 1972 и 1987–1990, 5 марок 1968–1974 чеканила и ГДР (нейзильбер): серебро по таблице — только с признаком ФРГ в заголовке
  const fs = 'Монеты › Европа › Германия › 1946-2001 ФРГ › Юбилейные';
  assert.notStrictEqual(parseCoin({ title: 'Германия 10 марок 1972 г Бухенвальд', sectionPath: fs }).metal, 'silver');
  assert.notStrictEqual(parseCoin({ title: 'Германия 10 марок 1980', sectionPath: null }).metal, 'silver'); // ФРГ 10 марок в 1973–1986 не чеканила
  for (const t of ['10 марок 1972 ФРГ, Олимпиада,Мюнхен', 'Германия 10 марок 1972 F', 'Германия 5 марок 1971 J Дюрер', 'Германия 10 марок 1995'])
    assert.strictEqual(parseCoin({ title: t, sectionPath: fs }).metal, 'silver', t);
  assert.notStrictEqual(parseCoin({ title: 'Германия 10 марок 1972 J. 1540', sectionPath: null }).metal, 'silver');
  assert.strictEqual(fc('Франция 10 франков 1965 Геракл').grams, 22.5);
  assert.strictEqual(fc('Швейцария 5 франков 1966').grams, 12.52);
  assert.strictEqual(fc('Нидерланды 2,5 гульдена 1960', silver).grams, 10.8);
  assert.strictEqual(fc('Италия 500 лир 1961', silver).grams, 9.18);
  assert.strictEqual(fc('Италия 500 лир 1985'), null); // биметалл
  assert.strictEqual(parseCoin({ title: 'Австро-Венгрия 1 крона 1915', sectionPath: null }).world.country, 'Австрия');
  assert.strictEqual(parseCoin({ title: 'Австралия 1 шиллинг 1960 Елизавета II', sectionPath: null }).world.country, 'Австралия');
});
check('«Завершен неудачно»: ставки были, минимальная цена не пройдена — не продажа', () => {
  const { interpretLot } = require('./coins/ayby');
  const raw = { title: '3 марки 1908', timerSeconds: 0, priceText: null, bidsText: '3 ставки', hasBidButton: false, hasBuyNow: false, specs: {}, photos: [], titleAreaText: '3 марки 1908 Завершён10 ноября в 21:00:00',
    endedAtText: '10 ноября в 21:00:00', soldText: null, unsoldText: 'Завершен неудачно', reserveText: 'Минимальная цена не была преодолена.', statusHint: null };
  const lot = interpretLot(raw, 200);
  assert.strictEqual(lot.sold, false);
  assert.strictEqual(lot.reserve, 'not_met');
  assert.strictEqual(decideOutcome({ bids: 3 }, lot), 'unsold');
  assert.strictEqual(decideOutcome({ bids: 3 }, { ...lot, statusText: '3 марки 1908 Завершён10 ноября', reserve: 'not_met' }), 'unsold');
  // продавец снял лот со ставками: «Снят с торгов продавцом …» — не продажа
  const pulled = interpretLot({ ...raw, bidsText: '4 ставки', unsoldText: 'Снят с торгов продавцом 17 декабря в 18:33:12 4 ставки', reserveText: null }, 200);
  assert.strictEqual(decideOutcome({ bids: 4 }, pulled), 'unsold');
});
check('некруглый довесок к максимуму: размер, круглые и некруглые числа, предохранитель', () => {
  const { oddAmount } = require('./coins/bid');
  assert.deepStrictEqual([3, 7, 9.5, 10, 13, 33, 49.5].map(oddAmount), [3.07, 7.07, 9.57, 10.57, 13.57, 33.57, 50.07]);
  assert.deepStrictEqual([50, 85, 130, 190, 2876].map(oddAmount), [51.07, 86.07, 131.07, 191.07, 2877.07]);
  // некруглое число от человека не трогаем; мусор не превращается в ставку
  assert.deepStrictEqual([81.58, 13.03, 0, -5].map(oddAmount), [81.58, 13.03, 0, -5]);
  assert.strictEqual(oddAmount('85'), 86.07);
  // предохранитель: довесок никогда не больше 1,07 р. и 6% максимума, ставка не ниже максимума
  for (let m = 0.5; m <= 5000; m += 0.5) {
    const a = oddAmount(m);
    assert.ok(a >= m && a - m <= 1.0701 && a - m <= m * 0.06 + 1e-6, `${m} → ${a}`);
  }
  assert.strictEqual(oddAmount(1), 1); // 0,07 от рубля — больше 6%
});
check('похожие продажи: уровень сходства, ближайшие по состоянию и цене, ориентир', () => {
  const cm = require('./coins/market');
  const sold = (id, title, price, cc, extra = {}) => {
    const parsed = parseCoin({ title, sectionPath: null, conditionText: cc });
    return { id, external_id: String(id), source: 'ayby', title, outcome: 'sold', final_price: price, final_bids: 5, ended_at: new Date('2026-11-10'), grade: parsed.grade, parsed, url: `https://ay.by/lot/x-${id}.html`, ...extra };
  };
  const VF = 'III (Коллекционное, VF)', UNC = 'I (Новое, Unc)';
  const rows = [
    sold(1, '3 марки 1912 Пруссия', 125, VF), sold(2, '3 марки 1909 Пруссия', 70, VF), sold(3, '3 марки 1910 Пруссия', 90, VF),
    sold(4, '3 марки 1911 Пруссия', 100, VF), sold(5, '3 марки 1908 Пруссия', 110, VF), sold(6, '3 марки 1913 Пруссия', 600, UNC),
    sold(7, '3 марки 1929 Германия Веймар', 220, VF), // другой период — не та серия
    sold(8, '3 марки 1912 Пруссия слаб ННР MS63', 400, UNC), // слаб с сырой монетой не сравнивается
    sold(9, 'Канада 1 доллар 1965', 120, VF, { fine_g: 18.66 }),
  ];
  const lot = parseCoin({ title: '3 марки 1912 Пруссия Вильгельм', sectionPath: null, conditionText: VF });
  // та же монета есть — показывается она
  // та же монета продана один раз — мало: считается вместе с серией, но в списке она первая; ориентир — эта продажа
  // пополам с медианой серии (125 и 100), состояние со слов продавца не учитывается
  const same = cm.similarSales(rows, lot, { excludeId: 99 });
  assert.strictEqual(same.tier, 1);
  assert.strictEqual(same.items[0].price, 125);
  assert.deepStrictEqual([same.n, same.sameGradeN, same.sameCoinN, same.ref, same.mixed], [6, 6, 1, 112.5, true]);
  assert.ok(cm.similarLines(same)[0].includes('ориентир 113 р.: продажа той же монеты пополам с медианой серии'), cm.similarLines(same)[0]);
  // слаб той же монеты в медиану не входит, но показывается отдельной строкой с пометкой
  assert.deepStrictEqual([same.other.tier, same.other.n, same.other.items[0].price, same.other.items[0].grade], [0, 1, 400, 'слаб ННР MS63']);
  const sameText = cm.similarLines(same).join('\n');
  assert.ok(sameText.includes('🏛 В слабах — той же монеты: 1 (для справки, в медиану не входят)'), sameText);
  assert.ok(sameText.includes('400 р.</a> · 10.11 · слаб ННР MS63'), sameText);
  // три продажи той же монеты в том же состоянии — хватает их самих, серия не подмешивается
  const three = cm.similarSales([...rows, sold(11, '3 марки 1912 Пруссия', 130, VF), sold(12, '3 марки 1912 A Пруссия', 115, VF)], lot);
  assert.deepStrictEqual([three.tier, three.n, three.ref], [0, 3, 125]);
  // без неё — серия: 3 марки Империи; сначала VF, ближайшие к медиане 95, UNC за 600 — последним
  const series = cm.similarSales(rows.filter((r) => r.id !== 1), lot);
  assert.strictEqual(series.tier, 1);
  assert.strictEqual(series.n, 5);
  assert.deepStrictEqual([series.ref, series.low, series.high], [100, 90, 110]);
  assert.deepStrictEqual(series.items.map((i) => i.price), [100, 110, 90, 70, 600]); // ближайшие к медиане — первыми
  // трёх продаж в том же состоянии ещё нет — ориентиром не становится; с третьей — становится
  const few = cm.assess({ parsed: lot, price: 50, rows: rows.filter((r) => ![1, 4, 5, 6].includes(r.id)) });
  assert.strictEqual(few.reference, null);
  assert.strictEqual(cm.SIMILAR_MIN, 3);
  const more = cm.assess({ parsed: lot, price: 50, rows: [...rows.filter((r) => r.id !== 1), sold(10, '3 марки 1914 Пруссия', 95, VF)] });
  assert.strictEqual(more.referenceSource, 'similar');
  assert.strictEqual(more.reference, 97.5);
  assert.strictEqual(more.isBargain, true);
  const text = cm.formatEstimateLines(more).join(' | ');
  assert.ok(text.includes('🧾 Похожие продажи ay.by — того же номинала и серии: 6, медиана 98 р., половина продаж 90–110 р.'), text);
  assert.ok(text.includes('<a href="https://ay.by/lot/x-10.html">95 р.</a> · 10.11 · VF · 5 ст. · 3 марки 1914 Пруссия'), text);
  assert.ok(text.includes('ниже медианы похожих продаж — сравните фото: состояние не учтено'), text);
  assert.ok(!text.includes('ещё не было'));
  // минимальная цена продавца не пройдена — карточка с предупреждением
  const { buildCaption } = require('./coins');
  const cap = buildCaption({ name: 'Монеты (серебро)', emoji: '🪙' }, { title: '3 марки 1912 Пруссия', price: 50, saleType: 'auction', bids: 3, reserve: 'not_met', url: 'https://ay.by/lot/x-11.html', photos: [] }, lot, true, more);
  assert.ok(cap.includes('⚠️ Минимальная цена продавца не пройдена'), cap);
  assert.ok(cap.includes('ниже медианы похожих продаж — сравните фото'), cap);
  // аукцион с выгодной ценой выкупа — заголовок про выкуп и обе цены в строке цены
  const bnCap = buildCaption({ name: 'Монеты (серебро)', emoji: '🪙' }, { title: '3 марки 1912 Пруссия', price: 20, buyNowPrice: 70, buyNowDeal: true, saleType: 'auction_buynow', bids: 2, url: 'https://ay.by/lot/x-12.html', photos: [] }, lot, false, more);
  assert.ok(bnCap.includes('🛒 Выгодно купить сейчас за 70 р.'), bnCap);
  assert.ok(bnCap.includes('💰 ставка 20 р. · 2 ставки · купить сейчас 70 р. · аукцион + купить сейчас'), bnCap);
  // серия с другим весом серебра — не та монета: полдоллара 1952 (11,25 г) и Кеннеди 1968 (4,6 г)
  const half = parseCoin({ title: '50 центов 1952 США Карвер серебро', sectionPath: null, conditionText: UNC });
  const halves = [sold(20, '50 центов 1968 США Кеннеди серебро', 50, UNC, { fine_g: 4.6 }), sold(21, '50 центов 1964 США Кеннеди серебро', 90, UNC, { fine_g: 11.25 })];
  assert.deepStrictEqual(cm.similarSales(halves, half, { fine: 11.25 }).items.map((i) => i.price), [90]);
  // «MS66» в уточнении к состоянию — слаб, сравнивается только со слабами
  const slabbed = parseCoin({ title: '50 центов 1952 США Карвер серебро', sectionPath: null, conditionText: UNC, specs: { 'Состояние: уточнение': 'MS66' } });
  assert.strictEqual(slabbed.slab.grade, 'MS66');
  // слабов нет — медианы нет; обычные продажи той же серии — для справки
  const slabSim = cm.similarSales(halves, slabbed, { fine: 11.25 });
  assert.deepStrictEqual([slabSim.items.length, slabSim.ref, slabSim.other.items.map((i) => i.price)], [0, null, [90]]);
  assert.ok(cm.similarLines(slabSim)[0].startsWith('🪙 Без слаба — того же номинала и серии: 1'), cm.similarLines(slabSim)[0]);
  assert.strictEqual(cm.assess({ parsed: slabbed, price: 50, rows: halves }).referenceSource !== 'similar', true);
  assert.strictEqual(parseCoin({ title: '50 центов 1952 США', sectionPath: null, specs: { 'Состояние: уточнение': 'небольшие царапины' } }).slab, null);
  // ни типа, ни серии — серебро того же веса
  const world = cm.similarSales(rows, parseCoin({ title: 'Австралия 1 флорин 1950 серебро', sectionPath: null, conditionText: VF }), { fine: 18 });
  assert.strictEqual(world.tier, 2);
  assert.deepStrictEqual(world.items.map((i) => i.price), [120]);
});
check('ориентир без завышения: грейд числом и другой выпуск — в справке', () => {
  const cm = require('./coins/market');
  const p = (title, cc = 'I (Новое, Unc)', sectionPath = null) => parseCoin({ title, sectionPath, conditionText: cc });
  const sold = (id, title, price, extra = {}) => {
    const parsed = p(title);
    return { id, external_id: String(id), source: 'ayby', title, outcome: 'sold', final_price: price, final_bids: 3, ended_at: new Date('2026-12-01'), grade: parsed.grade, parsed, ...extra };
  };
  assert.deepStrictEqual(['50 центов 1964 MS 66 HGC', '3 марки 1911 Вюртемберг MS65', '100 шиллингов 1975 Австрия - pf 66 HGC', '50 центов 1966 США Кеннеди UNC', '5 марок 1908 слаб NGC MS63'].map((t) => p(t).graded || null),
    ['MS66', 'MS65', null, null, null]);
  assert.deepStrictEqual(['США 50 центов 1963 год Франклин', '1/2 доллара 1961 США', '50 центов 1952 США - Карвер и Букер', '50 центов 1964 США', '5 лир 1939 Ватикан - вакантный престол', 'Ватикан 5 лир 1930 Папа Пий IX - отличная!',
    '1 доллар 1971 США', 'США 1 доллар 1990 года, Шагающая Свобода', '50 центов 1942 США - шагающая свобода', 'Канада 1 доллар 1967'].map((t) => p(t).design || null),
  ['Франклин', 'Франклин', 'Карвер и Букер', 'Кеннеди', 'вакантный престол', null, 'Эйзенхауэр', 'серебряный орёл', 'шагающая свобода', null]);
  // карточка 26.12.2026: Франклин 1963 с ориентиром 115 р. по двум Кеннеди MS66 и Карверу. «Пол доллара» — те же 50 центов
  const lot = p('США 50 центов 1963 год Франклин Серебро 0.900 _состояние aUNC/UNC');
  const halves = [sold(1, 'С рубля без мц! 50 центов 1964 MS 66 HGC! Ярчайшее серебро США!', 118, { fine_g: 11.25 }), sold(2, '50 центов 1964 США MS 66 серебро 0.900', 112, { fine_g: 11.25 }),
    sold(3, 'С рубля без мц 50 центов 1952 США - Карвер и Букер', 139, { fine_g: 11.25 }), sold(4, '50 центов 1961 США замечательная! Серебро 0.900', 90.5, { fine_g: 11.25 }), sold(5, 'Пол доллара 1961 серебро', 73.5, { fine_g: 11.25 })];
  const s = cm.similarSales(halves, lot, { fine: 11.25 });
  assert.deepStrictEqual([s.ref, s.thin, s.items.map((i) => i.price).sort((a, b) => a - b), s.other.n], [82, true, [73.5, 90.5], 3]);
  assert.ok(cm.similarLines(s).some((l) => l.startsWith('🏛 В слабах, с грейдом или другой выпуск')), cm.similarLines(s).join('\n'));
  const e = cm.assess({ parsed: lot, price: 80, rows: halves });
  assert.deepStrictEqual([e.reference, e.isBargain], [82, false]);
  assert.strictEqual(cm.assess({ parsed: lot, price: 50, rows: halves }).isBargain, true); // дешёвый лот по-прежнему виден
  // 5 лир 1930 с ориентиром 220 р. по «Вакантному престолу» 1939
  const vat = p('Ватикан 5 лир 1930 Папа Пий IX - отличная! серебро');
  const popes = [sold(6, 'С рубля без мц! 5 лир 1939 Ватикан - вакантный престол - серебро', 220), sold(7, '5 лир 1939 Ватикан - Вакантный Престол - Серебро!', 220), sold(8, 'С рубля без мц! 5 лир 1940 Ватикан - папа Пий 12 - серебро!', 156)];
  assert.deepStrictEqual([cm.assess({ parsed: vat, price: 150, rows: popes }).reference, cm.assess({ parsed: vat, price: 150, rows: popes }).isBargain], [156, false]);
  // тот же год: Пий XII 1939 — не «Вакантный престол»; а «королевский визит» 1939 — тот же доллар, просто не назван
  assert.strictEqual(cm.similarSales(popes, p('5 лир 1939 Ватикан папа Пий XII серебро')).ref, 156);
  assert.strictEqual(cm.similarSales([sold(9, '1 доллар 1939 Канада - королевский визит - серебро', 159)], p('Канада 1 доллар 1939 г. серебро')).sameCoinN, 1);
  // продаж без грейда нет совсем — ориентир остаётся, цена с грейдом уменьшена
  const only = cm.similarSales([1, 2, 3].map((i) => sold(20 + i, `500 лир 1970 Ватикан - ms 66 - серебро! ${i}`, 120)), p('500 лир 1970 Ватикан серебро'));
  assert.deepStrictEqual([only.asideOnly, only.ref], [true, 78]);
  // медиана базы: «MS65» не цена монеты без грейда; старый разбор дополняется по заголовку
  const old = sold(30, '3 марки 1911 Вюртемберг MS65 штемпельный люстр', 300);
  delete old.parsed.graded; old.parsed.v = 9;
  const de = [old, sold(31, '3 марки 1911 Вюртемберг', 195), sold(32, '3 марки 1911 F Вюртемберг', 190), sold(33, '3 марки 1911 Вюртемберг F', 200)];
  const m = cm.marketEstimate(de, p('3 марки 1911 Вюртемберг'), null, new Date('2026-12-20').getTime());
  assert.deepStrictEqual([m.soldN, m.refMedian], [3, 195]);
});
check('ориентир не от той монеты: грош-«талер», памятные рубли, 2 злотых, половинки и дырки, пруф, та же монета, сен', () => {
  const cm = require('./coins/market');
  const { fineContent } = require('./coins/metal');
  const p = (title, cc = 'III (Коллекционное, VF)', description = '') => parseCoin({ title, sectionPath: null, conditionText: cc, description });
  const sold = (id, title, price, cc = 'III (Коллекционное, VF)', extra = {}) => {
    const parsed = p(title, cc);
    return { id, external_id: String(id), source: 'ayby', title, outcome: 'sold', final_price: price, final_bids: 3, ended_at: new Date('2026-11-20'), grade: parsed.grade, parsed, ...extra };
  };
  // ½ гроша: «60 часть талера» больше не делает его талером, «Пруссия» — Германия
  const gr = p('1/2 серебряных гроша 1863 Пруссия, 60 часть талера').world;
  assert.deepStrictEqual([gr.unit, gr.value, gr.country], ['грош', 0.5, 'Германия']);
  assert.deepStrictEqual([p('1 зильбергрош 1858 Пруссия').world.unit, p('1 зильбергрош 1858 Пруссия').world.value], ['грош', 1]);
  // памятный рубль — своя группа: коронационный 1896 не среди обычных рублей 1896, в каталог и Numista не идёт
  const cor = p('1 рубль 1896 Коронация Николая II АГ');
  assert.strictEqual(cor.commem, 'коронация');
  assert.deepStrictEqual(groupKeys(cor).map((k) => k.key), ['100|1896|коронация']);
  assert.strictEqual(p('Рубль 1913 300 лет дома Романовых').commem, '300 лет Романовых');
  assert.strictEqual(p('1 рубль 1896 АГ').commem, undefined);
  const rub = cm.similarSales([sold(1, '1 рубль 1896 коронация', 600), sold(2, '1 рубль 1896 АГ', 90), sold(3, '1 рубль 1896 *', 95)], p('1 рубль 1896 АГ'));
  assert.deepStrictEqual(rub.items.map((i) => i.price).sort(), [90, 95]);
  // база хранит старый разбор без пометки — дополняется по заголовку
  const old = sold(4, '1 рубль 1896 коронационный', 700);
  delete old.parsed.commem; delete old.parsed.v;
  assert.ok(!cm.similarSales([old, sold(2, '1 рубль 1896 АГ', 90)], p('1 рубль 1896 *')).items.some((i) => i.price === 700));
  // 2 злотых 1934: Пилсудский и женская голова — разные монеты; две близкие продажи той же — ориентир
  assert.strictEqual(p('2 злотых 1934 Пилсудский серебро').world.variant, 'Пилсудский');
  assert.strictEqual(p('2 злотых 1934 Польша, женская голова').world.variant, 'женская голова');
  const zl = cm.similarSales([sold(5, '2 злотых 1934 Польша женская голова', 30), sold(6, '2 злотых 1934 Пилсудский', 60), sold(7, '2 злоты 1934 Пилсудский', 66)],
    p('2 злотых 1934 Пилсудский'), { fine: 3.3 });
  assert.deepStrictEqual([zl.tier, zl.sameCoinN, zl.ref, zl.items.map((i) => i.price).sort()], [0, 2, 63, [60, 66]]);
  // 100 крон 1949: «Сталин» и «700 лет праву добычи серебра» — разные монеты; продажи Сталина — не ориентир ни как
  // та же монета, ни как серия. У продаж из базы вариант дополняется по заголовку (страна там — из раздела)
  // единица без числа — одна монета; «доллара», «долларов» и несклоняемые «песо» без числа номиналом не считаются
  const w1 = (title, sectionPath = null) => { const w = parseCoin({ title, sectionPath }).world; return w ? `${w.value} ${w.unit} ${w.country || ''}`.trim() : null; };
  assert.deepStrictEqual(['Канада, доллар 1936 г., серебро 0.800, Георг V (1910-1936)', 'Доллар Канада 1981 год в коллекцию с рубля', 'Канада один доллар 1983', 'С РУБЛЯ! шиллинг 1916 года, СЕРЕБРО, Великобритания',
    'Британская Индия, рупия 1906 г., серебро 0.917', 'КАНАДА,1 доллар, Ванкувер 1986(СЕРЕБРО 0,500)', 'Канада 5 долларов 1976 Олимпиада'].map((x) => w1(x)),
  ['1 доллар Канада', '1 доллар Канада', '1 доллар Канада', '1 шиллинг Великобритания', '1 рупия Британская Индия', '1 доллар Канада', '5 доллар Канада']);
  assert.deepStrictEqual([w1('Курс доллара 1998, жетон'), w1('Мексика, песо серебро'), w1('50 центов (полдоллара) 1964 США')], [null, null, '50 цент США']);
  const jih = p('100 крон 1949 Чехословакия 700 лет праву добычи серебра');
  assert.strictEqual(jih.world.variant, 'Йиглава');
  const stalin = sold(8, '100 крон 1949 год Сталин 70 лет со дня рождения серебро', 150);
  stalin.parsed = { ...stalin.parsed, v: 4, world: { unit: 'крона', value: 100, country: 'Чехословакия' } };
  const kr = cm.similarSales([stalin, sold(9, '100 крон 1949 Чехословакия. Сталины, серебро', 165), sold(10, '100 крон 1948 Чехословакия серебро', 55)], jih, { fine: 7 });
  assert.deepStrictEqual([kr.tier, kr.n, kr.sameCoinN, kr.items.map((i) => i.price)], [1, 1, 0, [55]]);
  assert.strictEqual(cm.similarSales([stalin], p('100 крон 1949 Чехословакия Сталин серебро')).sameCoinN, 1);
  // «30 лет Компартии» 1951 — тоже своя монета: две продажи Сталина ей не серия (карточка «на 37% ниже медианы» при 95 р.)
  const kpc = p('100 крон 1951 года. Чехословакия - 30 лет Коммунистической партии. Серебро 500. Монета не чищена. 40.');
  assert.strictEqual(kpc.world.variant, 'Компартия');
  const kp = cm.similarSales([stalin, sold(9, '100 крон 1949 Чехословакия. Сталины, серебро', 165), sold(10, '100 крон 1948 Чехословакия серебро', 55)], kpc, { fine: 7 });
  assert.deepStrictEqual([kp.tier, kp.n, kp.items.map((i) => i.price)], [1, 1, [55]]);
  assert.deepStrictEqual(['50 крон 1947 года. Чехословакия - 3 года Словацкому восстанию', '50 крон 1948 Чехословакия - 3 года Пражскому восстанию', '100 крон 1948 Чехословакия. 600 лет Карлову университету',
    'Чехословакия 100 крон 1955 10 лет освобождения', 'Чехословакия 100 крон 1951 г. Клемент Готвальд', '10 крон 1932 Чехословакия'].map((x) => p(x).world.variant || null),
  ['Словацкое восстание', 'Пражское восстание', 'Карлов университет', 'освобождение', 'Компартия', null]);
  // марки Империи: памятная и обычная того же года и земли — разные монеты и в похожих продажах, и в медиане базы
  const de = [sold(30, '3 марки 1910 Пруссия - Берлинский университет', 365), sold(31, '3 марки 1910 А, университет', 431), sold(32, '3 марки 1910 A Пруссия. 100 лет университету', 400),
    sold(33, '3 марки 1910 Пруссия Вильгельм II', 160), sold(34, 'Германия (Пруссия), 3 марки 1910 года', 136), sold(35, '3 марки, ПРУССИЯ 1910', 165), sold(36, '3 марки 1910 Саксен-Веймар - свадьба', 480)];
  const plain = cm.similarSales(de, p('3 марки 1910 A Пруссия'));
  assert.deepStrictEqual([plain.tier, plain.sameCoinN, plain.ref], [0, 3, 160]);
  const uni = cm.similarSales(de, p('Пруссия 3 марки 1910 университет Берлин'));
  assert.deepStrictEqual([uni.tier, uni.sameCoinN, uni.ref], [0, 3, 400]);
  assert.strictEqual(cm.marketEstimate(de, p('3 марки 1910 A Пруссия')).refMedian, 160);
  assert.strictEqual(cm.marketEstimate(de, p('3 марки 1910 Вюртемберг')), null); // раньше — 365 р. по чужим монетам того же года
  // у Саксен-Веймара в 1910 году одна монета — «свадьба»: лот без темы сравнивается с её продажами
  assert.strictEqual(cm.similarSales([...de, sold(37, '3 марки 1910 Саксен-Веймар-Эйзенах - свадьба - блеск', 430)], p('САКСЕН-ВЕЙМАР-ЭЙЗЕНАХ 3 марки 1910 г.')).sameCoinN, 2);
  // продажа без земли и буквы двора — Пруссия: вюртембергской монете она не «та же», прусской — та же
  const de9 = [sold(40, '3 марки Германия 1909 год.', 70), sold(41, '3 марки 1909 Пруссия серебро', 160), sold(42, 'Германия 3 марки 1909 A', 165)];
  assert.deepStrictEqual([cm.similarSales(de9, p('3 марки 1909 Вюртемберг')).sameCoinN, cm.similarSales(de9, p('3 марки. Пруссия. 1909')).sameCoinN], [0, 3]);
  // половинка разрезанного рубля и монета с отверстием: ориентир — только металл (у половинки — половина)
  assert.strictEqual(denominationFrom('Пол рубля 1924'), 50);
  const half = p('1 рубль 1924 пол рубля', 'IV (Обращение, F)');
  assert.ok(half.flags.includes('часть монеты'), half.flags.join());
  const rows24 = [100, 110, 120, 130].map((v, i) => sold(10 + i, '1 рубль 1924 ПЛ', v, 'IV (Обращение, F)'));
  const metal = { metal: 'silver', grams: 18, value: 74, pricePerG: 4.1 };
  const eh = cm.assess({ parsed: half, price: 30, rows: rows24, metal, catalogs: [{ source: 'gdenashel', prices: { F: 250 } }] });
  assert.deepStrictEqual([eh.reference, eh.similar, eh.metal.value, eh.metal.below], [null, null, 37, false]);
  assert.ok(cm.formatEstimateLines(eh).join('\n').includes('🕳 часть монеты: каталоги и продажи целых монет не ориентир, цена по металлу'));
  assert.ok(p('1 рубль 1898 АГ с ушком').flags.includes('отверстие'));
  assert.ok(p('Рубль 1898 АГ', undefined, 'запаяно отверстие').flags.includes('отверстие'));
  for (const [t, d] of [['3 рубля 1999 Пушкин серебро', 'в капсуле на подушке, потёртость на макушке'], ['1 рубль 1898 АГ', 'монета в запайке']]) {
    assert.ok(!p(t, undefined, d).flags.includes('отверстие'), t);
  }
  // продажа с отверстием — не в медиане целых
  const holed = cm.similarSales([sold(20, '1 рубль 1924 ПЛ с дыркой', 40, 'IV (Обращение, F)'), ...rows24], p('1 рубль 1924 ПЛ', 'IV (Обращение, F)'));
  assert.ok(!holed.items.some((i) => i.price === 40));
  // пруф — только с пруфом; две близкие продажи той же монеты сильнее правила современных (металл × 1,87)
  const PF = '0 (Пруф, PF)';
  const can = p('Канада 1 доллар 1991 Фронтенак серебро', PF);
  const canRows = [sold(30, '1 доллар 1991 Канада Фронтенак серебро', 125, PF), sold(31, 'Канада 1 доллар 1991 серебро', 110, PF), sold(32, 'Канада 1 доллар 1991 серебро', 60, 'I (Новое, Unc)')];
  const canMetal = { metal: 'silver', grams: 23.3, value: 51, pricePerG: 2.2 };
  const ec = cm.assess({ parsed: can, price: 70, rows: canRows, metal: canMetal });
  assert.deepStrictEqual([ec.referenceSource, ec.reference, ec.modern, ec.bid, ec.similar.proof], ['similar', 117.5, null, 84, true]);
  assert.ok(cm.formatEstimateLines(ec).join('\n').includes('🧾 Похожие продажи ay.by — той же монеты, пруф: 2, медиана 118 р.'));
  // одна продажа — ещё правило современных
  assert.strictEqual(cm.assess({ parsed: can, price: 70, rows: canRows.slice(1), metal: canMetal }).referenceSource, 'modern');
  // японские сены: страна и вес серебра
  const sen = p('50 сен Японии 1898 года 31 год эпохи Мейдзи серебро 800пр');
  assert.deepStrictEqual([sen.world.unit, sen.world.value, sen.world.country, fineContent(sen).grams], ['сен', 50, 'Япония', 10.78]);
  assert.strictEqual(fineContent(p('50 сен 1912 Япония серебро')).grams, 8.1);
});
check('металл лота для базы: чистый вес, проба, вес монеты, источник', () => {
  const { contentRecord } = require('./coins/metal');
  const rec = (title, description = '') => contentRecord(parseCoin({ title, sectionPath: null, description }));
  assert.deepStrictEqual(rec('1/2 кроны 1944 Великобритания серебро'), { metal: 'silver', fineG: 7.07, purity: 0.5, grossG: 14.14, source: 'table', basis: '14,14 г × проба 500 (билон)', mismatch: null });
  const m = rec('3 марки 1912 Пруссия');
  assert.deepStrictEqual([m.fineG, m.purity, m.grossG, m.source], [15, 0.9, 16.67, 'table']);
  const k = rec('20 копеек 1915 ВС');
  assert.deepStrictEqual([k.fineG, k.purity, k.grossG], [1.8, 0.5, 3.6]);
  assert.strictEqual(rec('Рубль 1842 СПБ АЧ').purity, null); // проба у рублей до 1885 другая — не выдумываем
  const lot = rec('2 доллара Ниуэ 2010 серебро', 'Вес 31,1 г, проба 999');
  assert.deepStrictEqual([lot.source, lot.purity, lot.grossG], ['lot', 0.999, 31.1]);
  assert.strictEqual(contentRecord({ ...parseCoin({ title: '5000 форинтов 2007 Венгрия серебро', sectionPath: null }), content: { fineGrams: 11.7, basis: 'по Numista: Hungary, 5000 Forint, 18 г × проба 650' } }).source, 'numista');
  assert.strictEqual(rec('5000 форинтов 2007 Венгрия серебро'), null);
  assert.strictEqual(rec('50 эскудо 1968 Португалия серебро').grossG, 18); // coins/coinage.js
  const kr = rec('1 крюгерранд 2018 г. Южно-Африканская республика. Унция чистого серебра');
  assert.deepStrictEqual([kr.fineG, kr.purity, kr.grossG, kr.source], [31.07, 0.999, 31.1, 'table']);
});
check('Kufar: германские марки без слова «Германия»', () => {
  const { fineContent } = require('./coins/metal');
  const k = (title) => parseCoin({ title, sectionPath: null });
  assert.strictEqual(fineContent(k('3 марки 1909')).grams, 15);
  assert.strictEqual(fineContent(k('1/2 марки 1913 года. Серебро.')).grams, 2.5);
  assert.strictEqual(fineContent(k('Монета 5 марок 1907')).grams, 25);
  assert.strictEqual(k('2 марки 1888 года').metal, 'silver');
  // другая страна, другой год, раздел другой страны — не Германия
  assert.strictEqual(k('монета 2 марки 1874 Финляндия, серебро').foreign, null);
  assert.strictEqual(k('Шведская серебряная монета 2 марки 1905').foreign, null);
  assert.strictEqual(k('1 марка 1961').foreign, null);
  assert.strictEqual(k('10 марок 1923 Польша').foreign, null);
  assert.strictEqual(parseCoin({ title: '1 марка 1890', sectionPath: 'Монеты › Европа Финляндия' }).foreign, null);
  assert.strictEqual(parseCoin({ title: '3 марки 1911', sectionPath: 'Монеты › Европа Германия 1871-1918' }).foreign.value, 3);
});
check('«С 20 копеек» — стартовая ставка, а не номинал', () => {
  // распродажи Kukarzinio: иностранная мелочь попадала в серебро как «20 копеек 1923»
  const d = parseCoin({ title: 'Данциг 10 пфеннигов, 1923. С 20 копеек. Распродажа коллекции. Смотрите другие лоты.', sectionPath: null });
  assert.strictEqual(d.denomKop, null);
  assert.notStrictEqual(d.metal, 'silver');
  assert.notStrictEqual(parseCoin({ title: 'Великобритания 1 фартинг, 1927. С 20 копеек. Распродажа коллекции.', sectionPath: null }).metal, 'silver');
  assert.strictEqual(parseCoin({ title: 'Старт 50 коп! 15 копеек 1925', sectionPath: null }).denomKop, 15);
  // настоящие 20 копеек остаются
  const k = parseCoin({ title: '20 копеек 1923. С 20 копеек. Распродажа коллекции.', sectionPath: null });
  assert.strictEqual(k.denomKop, 20);
  assert.strictEqual(k.metal, 'silver');
  assert.strictEqual(parseCoin({ title: 'С рубля! 20 копеек 1915 ВС', sectionPath: null }).denomKop, 20);
});
check('«копейки серебром» 1839–1848 — медь, а не серебро', () => {
  // ay.by 5032544116: «1/2 серебром 1840 СПМ» за 5 р. пришёл как серебро на 39 р. (вес придумала модель)
  const half = parseCoin({ title: '1/2 серебром 1840 СПМ', sectionPath: null });
  assert.strictEqual(half.metal, 'copper');
  assert.strictEqual(half.denomKop, 0.5);
  assert.strictEqual(half.isPrecious, false);
  assert.strictEqual(parseCoin({ title: '2 копейки серебром 1842 ЕМ', sectionPath: null }).metal, 'copper');
  assert.strictEqual(parseCoin({ title: '3 копейки серебром 1840', sectionPath: null, specs: { 'Металл': 'Серебро' } }).metal, 'copper');
  // настоящее серебро тех же лет не задето
  assert.strictEqual(parseCoin({ title: '20 копеек 1840 СПБ НГ серебро', sectionPath: null }).metal, 'silver');
  assert.strictEqual(parseCoin({ title: 'Рубль 1842 СПБ АЧ', sectionPath: null }).metal, 'silver');
});
check('история продаж: какие сделки из отзывов открывать', () => {
  const { historyCandidate } = require('./coins');
  assert.strictEqual(historyCandidate('С рубля без мц! 50 эскудо 1968 Португалия - Кабрал - серебро!'), true);
  assert.strictEqual(historyCandidate('3 марки 1911 Пруссия'), true); // серебро по таблице, слова «серебро» нет
  assert.strictEqual(historyCandidate('Шри-Ланка 10 рупий 2013'), false);
  assert.strictEqual(historyCandidate('Сертификат к монете 20 рублей 2008 серебро'), false);
  assert.strictEqual(historyCandidate('Копия 1 рубль 1924 серебро'), false);
});
check('расхождение лота с таблицей стандартов: считаем по таблице, отметка в разборе и карточке', () => {
  const { fineContent } = require('./coins/metal');
  const cm = require('./coins/market');
  const p = parseCoin({ title: 'Канада 1 доллар 1965 Вояжёр', sectionPath: null, description: 'Чистого серебра: 31,1 г' });
  assert.deepStrictEqual(p.contentMismatch, { table: 18.66, stated: 31.1, statedBasis: 'указано 31,1 г чистого металла' });
  assert.strictEqual(fineContent(p).grams, 18.66);
  const est = cm.assess({ parsed: p, price: 100, metal: { ...fineContent(p), pricePerG: 4.37, value: 81.5 } });
  assert.ok(cm.formatEstimateLines(est).some((l) => l.startsWith('⚠️ Расхождение: по лоту 31,1 г') && l.includes('по стандарту монеты 18,66 г')));
  // под «1 доллар США 1983+» бывает и памятный доллар 24,06 г, и унция (Silver Eagle): строка нестрогая, главнее текст лота
  const us = parseCoin({ title: 'США 1 доллар 1987 серебро Конституция', sectionPath: null, description: 'Вес 26,73 г. Проба 900' });
  assert.strictEqual(us.contentMismatch, undefined);
  assert.strictEqual(fineContent(us).grams, 24.06);
  assert.deepStrictEqual(fineContent(parseCoin({ title: 'США 1 доллар 1990 серебро Шагающая Свобода', sectionPath: null })), { metal: 'silver', grams: 31.1, basis: 'Silver Eagle: 1 унц.' });
  // совпадает с таблицей — отметки нет
  assert.strictEqual(parseCoin({ title: 'Канада 1 доллар 1965', sectionPath: null, description: 'Чистого серебра: 18,66 г' }).contentMismatch, undefined);
});
check('«без забоин», «отсутствуют… следы износа», «не чищена» — не дефект', () => {
  const { flagsFrom } = require('./coins/parse');
  // ay.by 5041988554, 5041988499: «⚠️ повреждения» по заверениям продавца
  assert.deepStrictEqual(flagsFrom('Канада 1 доллар 1977', 'Отсутствуют грубые дефекты, забоины или следы износа. Отчеканена в Оттаве.'), []);
  assert.deepStrictEqual(flagsFrom('Канада 1 доллар 1972', 'Отличное состояние, без забоин и следов обращения.'), []);
  assert.deepStrictEqual(flagsFrom('1 рубль 1924', 'Монета не чищена.'), []);
  assert.deepStrictEqual(flagsFrom('1 рубль 1924', 'Нет коробки, есть царапины.'), ['повреждения']);
  assert.deepStrictEqual(flagsFrom('1 рубль 1924 царапины', ''), ['повреждения']);
  assert.deepStrictEqual(flagsFrom('1 рубль 1924', 'Без коробки. Забоина на гурте.'), ['повреждения']);
  assert.deepStrictEqual(flagsFrom('1 рубль 1924', 'Без коробки, царапина на аверсе'), ['повреждения']);
  // «без мц» в заголовке — не отрицание дефекта
  assert.deepStrictEqual(flagsFrom('1 рубль 1898 без мц с отверстием', ''), ['отверстие']);
  assert.deepStrictEqual(flagsFrom('Полтинник 1924 без мц чищен', ''), ['чистка']);
  assert.deepStrictEqual(flagsFrom('С рубля без мц 1 рубль 1924 царапины', ''), ['повреждения']);
  assert.deepStrictEqual(flagsFrom('1 рубль 1924', 'Отсутствует сертификат, есть следы обращения'), ['повреждения']);
  assert.deepStrictEqual(flagsFrom('1 рубль 1924', 'Без грубых забоин'), []);
  assert.deepStrictEqual(flagsFrom('20 копеек 1925 чищеная', ''), ['чистка']);
});
check('СССР 20 копеек: 1930 — серебро, 1931 — никель, если серебро не указано', () => {
  const { fineContent } = require('./coins/metal');
  const c1930 = parseCoin({ title: '20 копеек 1930 года, СССР', sectionPath: null });
  assert.strictEqual(c1930.metal, 'silver');
  assert.strictEqual(fineContent(c1930).grams, 1.8);
  assert.strictEqual(parseCoin({ title: '20 копеек 1931 СССР', sectionPath: null }).metal, 'base');
  assert.strictEqual(parseCoin({ title: '15 копеек 1931 серебро', sectionPath: null }).metal, 'silver');
});
check('годы до/нашей эры и диапазон лет — не граммы', () => {
  // ay.by 2026-11-16: «Коммод 177-192 г.н.э Денарий серебро» считался лотом серебра на вес 192 г
  assert.strictEqual(parseCoin({ title: 'Коммод 177-192 г.н.э Денарий серебро Рим Римская империя', sectionPath: null }).weight, null);
  assert.strictEqual(parseCoin({ title: 'Драхма серебро 336-323 г. до н.э. Александр', sectionPath: null }).weight, null);
  assert.strictEqual(parseCoin({ title: 'Денарий серебро 200 г. н. э.', sectionPath: null }).weight, null);
  // настоящий вес по-прежнему читается
  assert.strictEqual(parseCoin({ title: 'Серебро лом 875 пр. 192 г', sectionPath: null }).weight.grams, 192);
  assert.strictEqual(parseCoin({ title: 'Серебро россыпь 150 г.', sectionPath: null }).weight.grams, 150);
});
check('перевыставленный лот: прошлые раунды в карточке', () => {
  const { roundsLine } = require('./coins');
  assert.strictEqual(roundsLine([]), null);
  const r1 = { ended_at: '2026-11-09T16:35:00Z', outcome: 'unsold', final_bids: 4, last_price: 50, reserve: 'not_met', start_price: 1 };
  assert.strictEqual(roundsLine([r1]), '🔁 Перевыставлен: 09.11 — 4 ставки до 50 р., мин. цена не пройдена');
  const r0 = { ended_at: '2026-11-02T16:35:00Z', outcome: 'unsold', final_bids: 0, bids: 0, last_price: 60, start_price: 60 };
  assert.strictEqual(roundsLine([r0, r1]), '🔁 Перевыставлен (2-й раз): 09.11 — 4 ставки до 50 р., мин. цена не пройдена; 02.11 — без ставок, старт 60 р.');
  assert.ok(roundsLine([{ ended_at: '2026-11-09T16:35:00Z', outcome: 'sold', final_price: 120, final_bids: 7 }]).includes('продан за 120 р. (видимо, не выкупили)'));
});
check('вес металла без таблицы: когда искать, ключ кэша, проба из Numista', () => {
  const { needsLookup, modelWorthAsking, cacheKey, fitsGross } = require('./coins/content');
  const { fineFromType } = require('./coins/numista');
  // модель о весе — только монетам с годом от 1800: о полугрошах и лотах без года она почти всегда отвечает «не знаю»
  assert.deepStrictEqual(['1 доллар 2015 Ниуэ Год козы серебро', '1 флорин 1862 Австро-Венгрия', 'Полугрош 1561, Жигимонт Август, Вильно', 'ЮАР 3 цента серебро']
    .map((t) => modelWorthAsking(parseCoin({ title: t, sectionPath: null }))), [true, true, false, false]);
  // серебро без таблицы и без веса в тексте — искать; с унцией в тексте, по таблице, копия, сертификат — нет
  const niue = parseCoin({ title: '1 доллар 2015 Ниуэ Год козы серебро', sectionPath: null });
  assert.strictEqual(needsLookup(niue), true);
  assert.strictEqual(needsLookup(parseCoin({ title: '240 франков Конго 2013 Серебро 999.Унция', sectionPath: null })), false);
  assert.strictEqual(needsLookup(parseCoin({ title: '1 рубль 1898 АГ', sectionPath: null })), false);
  assert.strictEqual(needsLookup(parseCoin({ title: '1 доллар 2015 Ниуэ серебро копия', sectionPath: null })), false);
  assert.strictEqual(needsLookup(parseCoin({ title: '2 копейки 1964', sectionPath: null })), false);
  // вес монеты в заголовке без пробы — искать, но чистого не больше веса монеты (в базе была унция 31,1 г, на деле 28 г × 640)
  const huf = parseCoin({ title: 'С 10р без мц! 500 форинтов 1984 Венгрия - олимпиада брусья - 28 г серебро', sectionPath: null });
  assert.deepStrictEqual([needsLookup(huf), huf.statedGross], [false, 28]); // вес теперь в таблице: 28 г × 640
  assert.strictEqual(fitsGross(huf, { fineGrams: 31.1 }, 'тест'), false);
  assert.strictEqual(fitsGross(huf, { fineGrams: 17.92 }, 'тест'), true);
  assert.strictEqual(fitsGross(niue, { fineGrams: 31.1 }, 'тест'), true); // веса в лоте нет — не с чем сверять
  // проба, написанная продавцом, против пробы источника: модель ответила 16,67 г × проба 1000 на «проба 100»
  const mex = parseCoin({ title: 'Мексика 1 песо 1960 год серебро проба 100 С рубля', sectionPath: null });
  assert.strictEqual(mex.statedPurity, 0.1);
  assert.strictEqual(fitsGross(mex, { fineGrams: 16.67, basis: 'по модели: Mexico 1 Peso 1960, 16,67 г × проба 1000 — проверьте вес' }, 'тест'), false);
  assert.strictEqual(fitsGross(mex, { fineGrams: 1.6, basis: 'по Numista: Mexico, 1 Peso, 16 г × проба 100 (билон)' }, 'тест'), true);
  assert.strictEqual(fitsGross(parseCoin({ title: '1 доллар 1994 Канада серебро 925', sectionPath: null }), { fineGrams: 23.29, basis: 'по Numista: Canada, 25,18 г × проба 925' }, 'тест'), true);
  // с весом и пробой в лоте чистого не больше веса × пробу; «серебро 100 лет» — не проба
  assert.strictEqual(fitsGross({ statedGross: 16, statedPurity: 0.1 }, { fineGrams: 12 }, 'тест'), false);
  assert.strictEqual(parseCoin({ title: '5 марок 1913 Пруссия серебро 100 лет', sectionPath: null }).statedPurity, undefined);
  assert.strictEqual(parseCoin({ title: '2 рубля 2016 Ag 925 17 г', sectionPath: null }).statedPurity, 0.925);
  const { statedPurityFrom } = require('./coins/parse');
  assert.deepStrictEqual(['1 песо 1960 300 пробы', 'серебро пр. 100', 'проба 100 г'].map(statedPurityFrom), [0.3, 0.1, null]);
  const { basisPurity } = require('./coins/metal');
  assert.deepStrictEqual(['16 г × проба 100 (билон)', '31,1 г × проба 1000', '31,1 г × проба 9999', 'без пробы'].map(basisPurity), [0.1, 1, 0.9999, null]);
  // ключ: страна известна — номинал и год; неизвестна — заголовок
  assert.strictEqual(cacheKey(parseCoin({ title: '10 злотых 1995 серебро', sectionPath: null }), 'x'), 'content|silver|Польша|злотый|10|1995');
  assert.strictEqual(cacheKey(niue, '1 доллар 2015 Ниуэ «Год козы», серебро!'), 'content|silver|1 доллар 2015 ниуэ год козы серебро');
  // проба из состава Numista
  assert.strictEqual(fineFromType({ weight: 31.1, composition: { text: 'Silver (.999)' } }, 'silver'), 31.07);
  assert.strictEqual(fineFromType({ weight: 28.28, composition: { text: 'Silver (.925)' } }, 'silver'), 26.16);
  assert.strictEqual(fineFromType({ weight: 7.98, composition: { text: 'Gold (.9167)' } }, 'gold'), 7.32);
  assert.strictEqual(fineFromType({ weight: 20, composition: { text: 'Silver 900' } }, 'silver'), 18);
  assert.strictEqual(fineFromType({ weight: 20, composition: { text: 'Silver' } }, 'silver'), null);
  assert.strictEqual(fineFromType({ weight: 20, composition: { text: 'Copper-nickel' } }, 'silver'), null);
});

// листы 2×2 для модели — асинхронно (sharp)
console.log('Россия до 1992 года выключена; статистика ленты:');
{
  const { isOldRussia, mutedLand, notifyBlocker } = require('./coins/parse');
  const types = require('./coins/types');
  const p = (title, section = null) => parseCoin({ title, sectionPath: section, specs: {} });
  check('Империя, РСФСР и СССР — да; РФ, Беларусь и другие страны — нет', () => {
    assert.strictEqual(isOldRussia(p('1 рубль 1898 АГ')), true);
    assert.strictEqual(isOldRussia(p('50 копеек 1924 ПЛ')), true);
    assert.strictEqual(isOldRussia(p('5 рублей 1988 Киев. Софийский собор')), true);
    assert.strictEqual(isOldRussia(p('Полтина')), true);
    assert.strictEqual(isOldRussia(p('3 рубля 1995 Россия серебро')), false);
    assert.strictEqual(isOldRussia(p('20 рублей 2008 Беларусь серебро')), false);
    assert.strictEqual(isOldRussia(p('Канада 1 доллар 1982')), false);
    assert.strictEqual(isOldRussia(p('Германия 2 марки 1888')), false);
  });
  check('раздел лота главнее заголовка', () => {
    // монета без номинала в заголовке, раздел СССР
    const at = (title, section) => isOldRussia(p(title, section), section);
    assert.strictEqual(at('Олимпиада-80. Москва. Серебро', 'Монеты › СССР Юбилейные Из драгоценных металлов'), true);
    assert.strictEqual(at('Чешуя Иван Грозный', 'Монеты › Россия Российское царство (1547-1682) 1547-1598 (Рюриковичи)'), true);
    assert.strictEqual(at('3 рубля серебро', 'Монеты › Россия Российская Федерация Юбилейные, памятные'), false);
    // рубль в разборе при разделе другой страны — ошибка чтения заголовка, не монета России
    assert.strictEqual(isOldRussia({ denomKop: 100, year: 1876 }, 'Монеты › Европа Германия 1871-1918 Общенациональные'), false);
    // сквозной раздел страну не называет: решает номинал и год
    assert.strictEqual(isOldRussia(p('1 рубль 1924'), 'Монеты › Монеты с браком'), true);
  });
  check('выключатель: причина при выключенных, null при включённых (COINS_OLD_RUSSIA=1)', () => {
    assert.strictEqual(mutedLand(p('1 рубль 1898 АГ'), null, false), 'Россия до 1992 года (выключено)');
    assert.strictEqual(mutedLand(p('1 рубль 1898 АГ'), null, true), null);
    assert.strictEqual(mutedLand(p('Канада 1 доллар 1982'), null, false), null);
    // в этом файле монеты России включены: общий запрет их не трогает
    assert.strictEqual(notifyBlocker(p('1 рубль 1898 АГ'), 'auction', 'Монеты › Россия Российская Империя (до 1917) 1894-1917 (Николай II)'), null);
  });
  check('полугроши выключены в любом написании; полтораки, трояки и гроши — нет (COINS_HALF_GROSZ=1 возвращает)', () => {
    for (const t of ['Полугрош 1512', '1/2 гроша 1520 Вильно', 'Полгроша 1509, Сигизмунд', 'пол гроша 1547', 'Полу-грош 1510', 'Полугроши Александра 3 шт', 'Польша 1/2 гроша 1923']) {
      assert.strictEqual(mutedLand(p(t)), 'полугроши (выключено)', t);
      assert.strictEqual(mutedLand(p(t), null, true, true), null, t);
    }
    for (const t of ['1 1/2 гроша 1622', 'Полторак 1/24 талера 1620', '3 гроша 1597', 'Грош 1610', 'Солид 1649 Рига', 'Денарий 1558']) assert.strictEqual(mutedLand(p(t)), null, t);
    assert.strictEqual(notifyBlocker(p('Полугрош 1512'), 'auction', 'Монеты › ВКЛ'), 'полугроши (выключено)');
    assert.strictEqual(types.feedGroup('взят', 'в базу без карточки: полугроши (выключено)'), 'полугроши: выключено');
  });
  check('группы журнала ленты', () => {
    const g = types.feedGroup;
    assert.strictEqual(g('взят', 'металл в заголовке или продавец из списка; мониторы: Монеты (серебро)'), 'взяты как раньше: металл в заголовке или в поле');
    assert.strictEqual(g('взят', 'справочник или фото: пора открыть; мониторы: Монеты (серебро); металл: фото', 'silver'), 'найдены схемой: металл по полям лота или по фото');
    assert.strictEqual(g('открыт', 'фото: серебро, вариант «100 лет Реджайне»', 'silver'), 'найдены схемой: металл по полям лота или по фото');
    assert.strictEqual(g('взят', 'в базу без карточки: Россия до 1992 года (выключено)'), 'Россия до 1992 года: выключено');
    assert.strictEqual(g('отсеян', 'Россия до 1992 года (выключено)'), 'Россия до 1992 года: выключено');
    assert.strictEqual(g('ждёт', 'ждёт справочник'), 'ждут справочник');
    assert.strictEqual(g('ждёт', 'страна не названа в заголовке: откроем страницу'), 'ждут страницу или фото');
    assert.strictEqual(g('отсеян', 'разменная монета после 1970 года'), 'разменная мелочь');
    assert.strictEqual(g('отсеян', 'недрагоценная по таблицам разбора (copper)'), 'недрагоценные по таблицам разбора');
    assert.strictEqual(g('отсеян', 'справочник: драгоценной такой монеты не было'), 'справочник: драгоценной не бывает');
    assert.strictEqual(g('отсеян', 'фото: не драгоценная (никель, Конституция)', 'base'), 'фото или поля лота: не драгоценная');
    assert.strictEqual(g('отсеян', 'фото: не определить (заглушка вместо фото)', 'unknown'), 'фото: определить не удалось');
    assert.strictEqual(g('отсеян', 'несколько монет'), 'наборы, копии, не монеты');
    assert.strictEqual(g('отсеян', 'нет в справочнике (вопросы модели выключены)'), 'справочник или сверка по фото выключены');
    assert.strictEqual(g('отсеян', 'лота уже нет'), 'прочее');
  });
  check('текст статистики для бота', () => {
    const text = types.formatStats({ days: 1, total: 200, keys: 340, groups: [['ждут справочник', 62], ['разменная мелочь', 46], ['найдены схемой: металл по полям лота или по фото', 1]],
      ref: [{ verdict: 'never', n: 110, usd: 0.41 }, { verdict: 'mixed', n: 22, usd: 0.13 }], photo: [{ decided: 'silver', n: 1, usd: 0.011 }, { decided: 'base', n: 6, usd: 0.066 }],
      found: [{ title: 'Канада 1 доллар 1982 <UNC>', price: '65', url: 'https://ay.by/lot/x-1.html', detail: { by: 'фото', mark: '100 лет Реджайне' } }] });
    assert.ok(text.includes('новых лотов 200') && text.includes('31,0% (62) ждут справочник') && text.includes('0,5% (1) найдены схемой'));
    assert.ok(text.includes('всего ключей 340; за сутки спросили 132 (≈ $0,54): не бывает 110, бывает 22'));
    assert.ok(text.includes('<b>Фото</b> за сутки: 7 (≈ $0,08): серебро 1, не драгоценная 6'));
    assert.ok(text.includes('<a href="https://ay.by/lot/x-1.html">Канада 1 доллар 1982 &lt;UNC&gt;</a>, 65 р.: фото, «100 лет Реджайне»'));
    assert.strictEqual(types.formatStats({ days: 7, total: 0, groups: [], ref: [], photo: [], found: [], keys: 0 }), '📊 Лента ay.by за 7 сут.: записей в журнале нет.');
  });
}

console.log('справочник типов монет (coins/types.js):');
{
  const types = require('./coins/types');
  const key = (title, section = null) => types.typeOf(parseCoin({ title, sectionPath: section, specs: {} }), title, section);
  const CANADA = 'Монеты › Америка Северная и Центральная Америка Канада Памятные';
  check('ключ: страна, номинал, год', () => {
    assert.strictEqual(key('Канада 1 доллар 1982 115 лет конституции Канады').key, 'Канада|доллар|1|1982');
    assert.strictEqual(key('5 копеек 1879 СПБ НФ').key, 'Россия|копейка|5|1879');
    // рубли после 1991 года чеканят Россия, Беларусь и Приднестровье: без страны в заголовке её даёт раздел лота
    assert.strictEqual(key('20 рублей 2026. Отец (Бацька). Дерево жизни.').why, 'нет страны');
    assert.strictEqual(key('20 рублей 2026. Отец (Бацька). Дерево жизни.', 'Монеты › Беларусь (после 1991) Серебро После 2006').key, 'Беларусь|рубль|20|2026');
    assert.strictEqual(key('3 рубля 1995', 'Монеты › Россия Российская Федерация Юбилейные, памятные').key, 'Россия|рубль|3|1995');
    assert.strictEqual(key('3 рубля 1995 Россия').key, 'Россия|рубль|3|1995');
    assert.strictEqual(key('Приднестровье 2026 3 рубля Носорог UNC').key, 'Приднестровье|рубль|3|2026');
    assert.strictEqual(key('США 1/4 доллара, 2015 -P- Бомбай-Хук').key, 'США|доллар|0.25|2015');
    // номиналы и страны, которых разбор заголовка не знает
    assert.strictEqual(key('Греция 30 драхм 1964').key, 'Греция|драхма|30|1964');
    assert.strictEqual(key('Югославия 1 динар 1965 г.').key, 'Югославия|динар|1|1965');
    assert.strictEqual(key('5 евроцентов 2007 Греция').key, 'Греция|евроцент|5|2007');
  });
  check('ключ: владение главнее метрополии, раздел главнее заголовка', () => {
    assert.strictEqual(key('Британская Восточная Африка, 1 шиллинг 1924 г., Георг V').country, 'Британская Восточная Африка');
    assert.strictEqual(key('Реюньон. "Колония Франции" 50 сантимов 1896 года').country, 'Реюньон');
    assert.strictEqual(key('Ватикан 500 лир 1985 г. В холдере', 'Монеты › Европа Италия Ватикан').country, 'Ватикан');
    // страна в заголовке — часть сюжета: на странице лота её даёт раздел
    assert.strictEqual(key('10 юаней 1997 Возвращение Гонконга', 'Монеты › Азия Китай Народная Республика (после 1949)').country, 'Китай');
  });
  check('ключа нет: причина; без страны в заголовке её даёт раздел лота', () => {
    assert.strictEqual(key('1 Доллара 1961 Индейцы. Каноэ').why, 'нет страны');
    assert.strictEqual(key('1 Доллара 1961 Индейцы. Каноэ', CANADA).key, 'Канада|доллар|1|1961');
    assert.strictEqual(key('Солид 1599').why, 'номинал не разобран');
    assert.strictEqual(key('Швеция, 1 эре 1668 г.').why, 'до 1800 года');
    assert.strictEqual(key('Набор монет Сербии').why, 'несколько монет');
    assert.strictEqual(key('Монета неизвестного происхождения').why, 'нет номинала и года');
  });
  check('разменная мелочь справочнику не задаётся: с 1970 года и монеты в 1–2 единицы с 1900', () => {
    assert.strictEqual(types.small(key('США 25 центов (квотер) 2006 г. P.')), true);
    assert.strictEqual(types.small(key('ЮАР 10 центов 1972 г.')), true);
    assert.strictEqual(types.small(key('Нидерланды 1 цент 1901')), true);
    // серебряная мелочь: Австралия и Канада до 1960-х, грош Пруссии
    assert.strictEqual(types.small(key('Австралия 6 пенсов 1955')), false);
    assert.strictEqual(types.small(key('Канада 10 центов 1947')), false);
    assert.strictEqual(types.small(key('Пруссия 1 грош 1863')), false);
    assert.strictEqual(types.small(key('Канада 50 центов 1998')), false);
    assert.strictEqual(types.small(key('Франция 50 сантимов 1976')), false);
    // пруф в капсуле: серебряный вариант того же рисунка возможен — решают справочник и фото
    const t = 'Канада 10 центов 2015г. Шхуна Bluenose. Монета в капсуле';
    assert.deepStrictEqual([types.small(key(t)), types.small(key(t), t)], [true, false]);
  });
  check('очередь к справочнику: недешёвые и свежие лоты первыми', () => {
    const k = (id) => ({ key: id, country: 'X', unit: 'доллар', value: 1, year: 1990 });
    types.hold(k('дешёвый'), { id: 'q1', price: 2 });
    types.hold(k('дорогой старый'), { id: 'q2', price: 65 });
    types.hold(k('дорогой новый'), { id: 'q3', price: 40 });
    const order = types.askOrder().map((a) => a.k.key);
    assert.ok(order.indexOf('дешёвый') > order.indexOf('дорогой старый'));
    assert.strictEqual(order.find((x) => x.startsWith('дорогой')), order[0]);
  });
  const REGINA = { verdict: 'mixed', variants: [{ metal: 'silver', fineness: 500, weight_g: 23.3, diameter_mm: 36, mark: '100 лет Реджайне', same_design: false }],
    base: { mark: 'никель, Конституция или каноэ', weight_g: 15.62, diameter_mm: 32.13 } };
  const QUARTER = { verdict: 'mixed', variants: [{ metal: 'silver', fineness: 900, weight_g: 6.25, diameter_mm: 24.3, mark: 'пруф, тот же рисунок', same_design: true }], base: { mark: 'медно-никель', weight_g: 5.67, diameter_mm: 24.3 } };
  check('поля лота против вариантов справочника', () => {
    // 22.12.2026, лот 5030997351: продавец указал 32 мм и медно-никель, серебряный доллар — 36 мм
    assert.strictEqual(types.byFields(REGINA, { 'Диаметр': '32 мм' }).metal, 'base');
    assert.strictEqual(types.byFields(REGINA, { 'Диаметр': '36 мм', 'Вес монеты': '23,3' }).variant.mark, '100 лет Реджайне');
    assert.strictEqual(types.byFields(REGINA, { 'Состояние': 'I (Новое, Unc)' }), null);
    // вес сходится и с серебряной, и с никелевой — поля не решают
    assert.strictEqual(types.byFields(QUARTER, { 'Диаметр': '24,3 мм' }), null);
  });
  check('карточка ленты: открыть, отсеять или подождать', () => {
    types.refs.set('Канада|доллар|1|1982', REGINA);
    types.refs.set('США|цент|25|1975', QUARTER);
    types.refs.set('Великобритания|крона|0.5|1947', { verdict: 'never', variants: [], base: null });
    types.refs.set('Сан-Марино|лира|1000|2000', { verdict: 'always', variants: [{ metal: 'silver', fineness: 835, weight_g: 14.6, diameter_mm: 31.4, mark: 'памятная', same_design: false }], base: null });
    const t = (title) => types.triage(parseCoin({ title, sectionPath: null, specs: {} }), title);
    assert.strictEqual(t('Канада 1 доллар 1982').action, 'open');
    assert.strictEqual(t('Сан-Марино 1000 лир 2000 г.').action, 'open');
    assert.deepStrictEqual([t('Великобритания 1/2 кроны 1947').action, t('Великобритания 1/2 кроны 1947').reason], ['drop', 'справочник: драгоценной такой монеты не было']);
    // серебро только того же рисунка: без слова «пруф» страницу не открываем
    assert.strictEqual(t('США 25 центов 1975').action, 'drop');
    assert.strictEqual(t('США 25 центов 1975 пруф').action, 'open');
    assert.strictEqual(t('1 Доллара 1961 Индейцы. Каноэ').action, 'page');
    assert.deepStrictEqual([t('3 копейки 1986г.').action, t('Набор монет Сербии').action], ['drop', 'drop']);
    assert.strictEqual(t('Канада 1 доллар 1975').reason, 'нет в справочнике (вопросы модели выключены)');
  });
  check('10 и 20 марок ГДР: серебро и нейзильбер по своей таблице, а не по ответу модели', () => {
    // 25.12.2026, лоты 5041488361 (Бухенвальд) и 5041603070 (Маркс): модель сказала «всегда серебро», фото подтвердило
    types.refs.set('ГДР|марка|20|1983', { verdict: 'always', variants: [{ metal: 'silver', fineness: 625, weight_g: 20.9, diameter_mm: 33, mark: 'Мартин Лютер; Карл Маркс', same_design: false }], base: null });
    types.fixRefs();
    const ref = types.refs.get('ГДР|марка|20|1983');
    assert.deepStrictEqual([ref.verdict, ref.variants.map((v) => v.mark), ref.variants[0].fineness, ref.base.mark], ['mixed', ['Лютер'], 500, 'нейзильбер (без серебра): Карл Маркс']);
    assert.strictEqual(types.byFields(ref, { 'Вес монеты': '15 г' }).metal, 'base');
    assert.strictEqual(types.byFields(types.refs.get('ГДР|марка|10|1972'), { 'Вес монеты': '17 г' }).variant.mark, 'Гейне');
    assert.strictEqual(types.staleDecision('ГДР|марка|10|1972', { metal: 'silver', by: 'фото', mark: 'Мемориал Бухенвальд' }), true);
    assert.strictEqual(types.staleDecision('ГДР|марка|10|1972', { metal: 'silver', by: 'фото', mark: 'Гейне' }), false);
    assert.strictEqual(types.staleDecision('Канада|доллар|1|1982', { metal: 'silver', by: 'фото', mark: '100 лет Реджайне' }), false);
  });
  check('марки без страны и 3 рубля 1992–1995: своя таблица', () => {
    const get = (key) => types.refs.get(key);
    // 26.12.2026: «10 марок 1989» с Гамбургом за 85 р. и «5 марок» с Гутенбергом отсеялись: тем не было в ответе модели
    assert.deepStrictEqual([get('Германия|марка|10|1989').verdict, get('Германия|марка|10|1989').variants.map((v) => v.mark)], ['mixed', ['ФРГ, памятная, любая тема', 'ГДР: Шадов']]);
    assert.deepStrictEqual([get('Германия|марка|10|1999').verdict, get('Германия|марка|10|1999').variants[0].fineness, get('Германия|марка|10|1982').variants[0].mark], ['always', 925, 'ГДР: Гевандхаус']);
    assert.deepStrictEqual([get('Германия|марка|5|1969').variants[0].weight_g, get('Германия|марка|5|1977').variants[0].mark, get('Германия|марка|5|1980')], [11.2, 'ФРГ, памятная: Гаусс; Клейст', undefined]);
    assert.strictEqual(types.byFields(get('Россия|рубль|3|1995'), { 'Диаметр': '33 мм' }).metal, 'base');
    assert.strictEqual(types.byFields(get('Россия|рубль|3|1995'), { 'Диаметр': '39 мм' }).variant.metal, 'silver');
    assert.strictEqual(types.staleDecision('Германия|марка|10|1972', { metal: 'silver', by: 'фото', mark: 'Олимпиада в Мюнхене 1972' }), false);
    assert.strictEqual(types.staleDecision('Германия|марка|10|1989', { metal: 'base', by: 'фото' }), true);
    assert.strictEqual(types.staleDecision('Германия|марка|10|1989', { metal: 'base', by: 'фото', v: 2 }), false);
    assert.strictEqual(get('Россия|рубль|3|2010').verdict, 'always');
    assert.strictEqual(types.staleDecision('Россия|рубль|3|1995', { metal: 'silver', by: 'фото', mark: 'памятные серебряные выпуски 1995 года' }), true);
  });
  check('без вопросов модели: современная Россия, известная тема, мало серебра', () => {
    const t = (title) => types.triage(parseCoin({ title, sectionPath: null, specs: {} }), title).reason;
    for (const x of ['Россия 25 рублей 2021 Умка', 'Россия 2 рубля 2000 Тула', '100 рублей 1993 Россия']) assert.ok(/^современная Россия/.test(t(x)), x);
    for (const x of ['США 1 доллар 2008 г. 7-ой президент США Эндрю Джексон', 'США. 1 доллар 2019. Американские инновации N5', '1 доллар США 2010 г. Сакагавея - пояс (D)',
      'Украина 10 гривен 2021 г. Сухопутные войска Вооруженных Сил Украины', '3 рубля 1995 Капитуляция Германии Россия', '3 рубля 1995 Вена Россия']) assert.ok(/^тема в заголовке/.test(t(x)), `${x}: ${t(x)}`);
    // не уверены — правило молчит
    for (const x of ['США 1 доллар 2008', '1 доллар 1987 Канада', 'Россия 3 рубля 1993 Большой театр', 'Россия 25 рублей 2021 пруф', 'Россия 2 рубля 1995 Есенин', 'Россия 25 рублей 2005', 'Россия 1 рубль 2005 Красная книга', 'Россия 2 рубля 2009 200 лет со дня рождения Гоголя', 'США 1 доллар 1997 Ботанический сад']) assert.ok(!/^современная Россия|^тема в заголовке/.test(t(x)), `${x}: ${t(x)}`);
    const v = (o) => ({ metal: 'silver', same_design: false, ...o });
    assert.ok(types.tinyWhy({ verdict: 'mixed', variants: [v({ weight_g: 1.41, fineness: 500 })] }));
    for (const r of [{ verdict: 'always', variants: [v({ weight_g: 1.36, fineness: 600 })] }, { verdict: 'mixed', variants: [v({ weight_g: 1.41, fineness: 500 }), v({ weight_g: 11, fineness: 835 })] }, { verdict: 'mixed', variants: [v({ weight_g: 0, fineness: 925 })] }]) assert.strictEqual(types.tinyWhy(r), null);
  });
  check('таблица обычных монет: без вопроса справочнику, памятные серебряные годы и пруф не трогает', () => {
    const { isBase, BASE } = require('./coins/base-coins');
    const k = (s) => { const [country, unit, value, year] = s.split('|'); return { country, unit, value: Number(value), year: Number(year) }; };
    for (const x of ['Венгрия|форинт|10|1985', 'Канада|цент|25|1975', 'Испания|песета|25|1957', 'Германия|марка|1|1970', 'Италия|евроцент|20|2002']) assert.ok(isBase(k(x)), x);
    // под тем же номиналом бывало серебро или золото: решает справочник
    for (const x of ['Венгрия|форинт|5|1947', 'Канада|цент|25|1967', 'США|цент|25|1964', 'США|цент|50|1976', 'США|цент|5|1943', 'США|цент|3|1866', 'Югославия|динар|50|1968', 'Финляндия|марка|10|1971', 'Израиль|шекель|1|1981',
      'Колумбия|песо|100|1973', 'Мексика|песо|50|1985', 'Канада|доллар|1|1983', 'Украина|гривна|2|2006', 'Украина|гривна|1|2015', 'Казахстан|тенге|1|2012', 'Испания|песета|100|1966', 'Швейцария|франк|5|1969', 'Литва|лит|5|2002', 'Ватикан|лира|100|1957']) assert.ok(!isBase(k(x)), x);
    for (const [key, s] of Object.entries(BASE)) assert.ok(/^(?:(?:\*|[\d.]+(?:,[\d.]+)*) \d{4}-(?:\d{4})?(?:,\d{4}-(?:\d{4})?)*(?:; |$))+$/.test(s), `${key}: ${s}`);
    const t = (title) => types.triage(parseCoin({ title, sectionPath: null, specs: {} }), title).reason;
    assert.ok(/^таблица: драгоценной/.test(t('Чехословакия 5 крон 1975')), t('Чехословакия 5 крон 1975'));
    assert.ok(!/^таблица/.test(t('Чехословакия 5 крон 1975 пруф')));
    assert.strictEqual(types.feedGroup('отсеян', 'таблица: драгоценной такой монеты не было'), 'таблица обычных монет: драгоценной не бывает');
  });
  check('ответ по фото повторяется только для той же монеты', () => {
    const k = { key: 'Канада|доллар|1|1984', country: 'Канада', unit: 'доллар', value: 1, year: 1984 };
    const base = { metal: 'base', by: 'фото', note: 'никель, Жак Картье', usd: 0.007, model: 'x', v: 2 };
    types.remember(k.key, 'Канада 1 доллар 1984 450 лет с момента открытия Гаспе', 'Werty71', 17, base);
    const r = types.recall(k, 'Канада 1 доллар, 1984 450 лет с момента открытия Гаспе', { seller: 'другой', price: 15, saleType: 'auction' });
    assert.deepStrictEqual([r.metal, r.by, r.usd], ['base', 'фото такой же монеты', undefined]);
    assert.strictEqual(types.recall(k, 'Канада 1 доллар 1984 150 лет Торонто', { seller: 'Werty71', price: 17, saleType: 'buy_now' }), null);
    assert.strictEqual(types.recall(k, 'Канада 1 доллар 1984 450 лет открытия Гаспе пруф', {}), null);
    // заголовок без темы: только экземпляры одного продавца по одной цене «купить сейчас»
    const g = { key: 'Великобритания|фунт|2|2011', country: 'Великобритания', unit: 'фунт', value: 2, year: 2011 };
    types.remember(g.key, 'Великобритания 2 фунта 2011г', 'Продавец', 12, base);
    const two = (o) => types.recall(g, 'Великобритания 2 фунта 2011г', { seller: 'Продавец', price: 12, saleType: 'buy_now', ...o });
    assert.strictEqual(two({}).metal, 'base');
    assert.deepStrictEqual([two({ price: 40 }), two({ seller: 'Другой' }), two({ saleType: 'auction' })], [null, null, null]);
    // «10 марок 1989» одного продавца — разные монеты
    const m = { key: 'Германия|марка|10|1989', country: 'Германия', unit: 'марка', value: 10, year: 1989 };
    types.remember(m.key, '10 марок 1989', 'Шрам', 85, base);
    assert.strictEqual(types.recall(m, '10 марок 1989', { seller: 'Шрам', price: 85, saleType: 'buy_now' }), null);
    // ответы разошлись — решает новое фото
    types.remember(g.key, 'Великобритания 2 фунта 2011г', 'Продавец', 12, { ...base, metal: 'silver' });
    assert.strictEqual(two({}), null);
  });
  check('ответ модели по фото: серебро не из списка не теряется, никель под видом серебра не проходит', () => {
    const v = (o) => types.photoVerdict({ variant: 0, metal: 'base', weight_g: 0, fineness: 0, confidence: 'high', seen: 'x', ...o }, REGINA);
    const a = v({ variant: 0, metal: 'silver', weight_g: 28, fineness: 900 });
    assert.deepStrictEqual([a.verdict, a.d.metal, a.d.fineGrams, a.d.offList], ['открыт', 'silver', 25.2, true]);
    assert.deepStrictEqual([v({ variant: 1, metal: 'silver' }).d.mark, v({ variant: 1, metal: 'base' }).d.metal, v({}).d.metal], ['100 лет Реджайне', 'base', 'base']);
    assert.deepStrictEqual([v({ metal: 'unknown' }).d.metal, v({ variant: -1, metal: 'silver' }).d.metal, v({ metal: 'silver', confidence: 'low' }).d.metal], ['unknown', 'unknown', 'unknown']);
  });
  check('страна ключа: антилопа не Антилы, Экваториальная Гвинея не Гвинея; «20 евро центов» не 20 евро', () => {
    const k = (title) => types.typeOf(parseCoin({ title, sectionPath: null }), title).key;
    assert.strictEqual(k('Камерун. 100 франков 1983 год KM#17 "Африканская антилопа"'), 'Камерун|франк|100|1983');
    assert.strictEqual(k('Нидерландские Антилы 5 центов 1965'), 'Нидерландские Антилы|цент|5|1965');
    assert.strictEqual(k('Экваториальная Гвинея. 25 франков 1985 год'), 'Экваториальная Гвинея|франк|25|1985');
    assert.strictEqual(k('Гвинея 25 франков 1987'), 'Гвинея|франк|25|1987');
    assert.strictEqual(k('Папуа Новая Гвинея 1 кина 1975'), 'Папуа — Новая Гвинея|кина|1|1975');
    assert.strictEqual(k('Британская новая Гвинея 3 пенса 1944 год'), 'Новая Гвинея|пенс|3|1944');
    assert.strictEqual(k('Федеративные Штаты Микронезии. 1/2 доллара 2012 год "Парусник"'), 'Микронезия|доллар|0.5|2012');
    assert.strictEqual(k('20 евро центов 2002г. Австрия'), 'Австрия|евроцент|20|2002');
    assert.strictEqual(k('Австрия 20 евро 2002'), 'Австрия|евро|20|2002');
  });
  check('страна из заголовка важнее страны, угаданной по валюте', () => {
    const key = (title) => types.typeOf(parseCoin({ title, sectionPath: null, specs: {} }), title).key;
    assert.strictEqual(key('Мальдивы 25 лари 1996'), 'Мальдивы|лари|25|1996');
    assert.strictEqual(key('Бруней 20 сен 1967'), 'Бруней|сен|20|1967');
    assert.strictEqual(key('1 сом Узбекистан 2000 год'), 'Узбекистан|сом|1|2000');
    assert.strictEqual(key('10 грошей Российская Империя 1840 год'), 'Польша|грош|10|1840');
    assert.strictEqual(key('10 сен 1935 Япония'), 'Япония|сен|10|1935');
    assert.strictEqual(key('Ньюфаундленд (Канада) 5 центов 1929 Георг V'), 'Ньюфаундленд|цент|5|1929');
    assert.strictEqual(key('Республика Сахара 500 песет 1993 слон'), 'Западная Сахара|песета|500|1993');
    assert.strictEqual(key('Южная Корея 500 вон 1989'), 'Корея|вона|500|1989');
    assert.strictEqual(key('Северная Корея 500 вон 1989'), 'Северная Корея|вона|500|1989');
  });
  check('медный пфенниг с долей талера — не талер', () => {
    // ay.by 5042264690: «1 ПФЕННИГ 1866 A 1/360 ТАЛЕРА» за 20 р. пришёл карточкой серебра
    const PRUSSIA = 'Монеты › Европа Германия До 1870 Пруссия 1801-1870';
    const p = (title) => parseCoin({ title, sectionPath: PRUSSIA });
    for (const t of ['ГЕРМАНИЯ ПРУССИЯ 1 ПФЕННИГ 1866 А A 1/360 ТАЛЕРА', '3 пфеннига 1855 Пруссия 1/120 талера', '1/360 талера 1866 Пруссия']) assert.strictEqual(p(t).metal, 'copper', t);
    assert.strictEqual(p('1 ПФЕННИГ 1866 А A 1/360 ТАЛЕРА').world.unit, 'пфенниг');
    for (const [t, v] of [['Талер 1866 г. Пруссия', 1], ['1/6 талера 1851 F. Саксония', 1 / 6], ['Грошен (1/24 талера) 1614 года', 1 / 24]]) assert.deepStrictEqual([p(t).metal, p(t).world.unit, p(t).world.value], ['silver', 'талер', v], t);
    const old = require('./coins/parse').refreshParsed({ v: 8, metal: 'silver', isSilver: true, isPrecious: true, flags: [], year: 1866, world: { unit: 'талер', value: 1, country: 'Германия' } }, '1 ПФЕННИГ 1866 А A 1/360 ТАЛЕРА ПРУССИЯ');
    assert.deepStrictEqual([old.metal, old.isPrecious, old.world.unit], ['copper', false, 'пфенниг']);
  });
  check('Ватикан — не Италия, хотя раздел ay.by общий', () => {
    const c = (title, sectionPath) => parseCoin({ title, sectionPath, specs: { 'Металл': 'Серебро' } }).world.country;
    assert.strictEqual(c('500 лир 1969 Ватикан', 'Монеты › Европа Италия Ватикан'), 'Ватикан');
    assert.strictEqual(c('500 лир 1958 Италия - кораблик', 'Монеты › Европа Италия 1946-2001'), 'Италия');
    assert.strictEqual(c('Папская область 1 лира 1866', 'Монеты › Европа Италия Ватикан'), 'Италия');
    const { refreshParsed } = require('./coins/parse');
    assert.strictEqual(refreshParsed({ v: 8, metal: 'silver', flags: [], year: 1969, world: { unit: 'лира', value: 500, country: 'Италия' } }, '500 лир 1969 Ватикан - Павел VI').world.country, 'Ватикан');
  });
  check('страница лота: решение из журнала, поля, фото', () => {
    const page = (title, specs = {}) => ({ lot: { title, categoryPath: CANADA, specs }, parsed: parseCoin({ title, sectionPath: CANADA, specs }) });
    const a = page('Канада 1 доллар 1982', { 'Диаметр': '32 мм' });
    assert.strictEqual(types.settle('1', a.lot, a.parsed).base, true);
    const b = page('Канада 1 доллар 1982', { 'Диаметр': '36 мм' });
    assert.deepStrictEqual([types.settle('2', b.lot, b.parsed).hint.metal, types.settle('2', b.lot, b.parsed).hint.by], ['silver', 'поля лота']);
    const c = page('Канада 1 доллар 1982');
    assert.strictEqual(types.settle('3', c.lot, c.parsed).photo.k.key, 'Канада|доллар|1|1982');
    // фото уже решило: повторного вопроса нет
    types.decisions.set('3', { metal: 'silver', by: 'фото', mark: '100 лет Реджайне', fineGrams: 11.65, basis: '23,3 г × проба 500 (билон)' });
    assert.strictEqual(types.settle('3', c.lot, c.parsed).hint.by, 'фото');
    types.decisions.set('4', { metal: 'base', by: 'фото', note: 'никель, Конституция' });
    assert.strictEqual(types.settle('4', c.lot, c.parsed).base, true);
    // металл от продавца — справочник не вмешивается
    const d = page('Канада 1 доллар 1982', { 'Металл': 'Никель' });
    assert.deepStrictEqual(types.settle('5', d.lot, d.parsed), {});
  });
  check('неполный заголовок: валюта по стране, тема и вес по справочнику, вопрос по фото', () => {
    const one = (title, specs = {}, sectionPath = null) => parseCoin({ title, sectionPath, specs });
    // ay.by 5042232707 ушёл за 92 р. без карточки: в заголовке нет слова «марок»
    const de = one('Германия 5 , серебро. 1935 с рубля');
    assert.deepStrictEqual([de.denomination, require('./coins/metal').fineContent(de).grams], ['5 марок', 12.5]);
    assert.strictEqual(one('Гривенник 2 монеты серебро 1935 Германия').denomination === '2 марки', false);
    assert.deepStrictEqual([one('Канада 1967 доллар').year, one('Канада 1967 доллар').world.value], [1967, 1]);
    assert.strictEqual(one('Корея 10 000 вон 1983 серебро').world.value, 10000);
    // год не назван, тема есть у одной монеты справочника — это она
    const t = 'ГДР 20 марок Мартин Лютер';
    const g = types.guess(one(t), t);
    assert.strictEqual(g.k.why, 'нет года');
    assert.strictEqual(types.byTheme(g, t).c.key, 'ГДР|марка|20|1983');
    assert.strictEqual(types.byTheme(g, 'ГДР 20 марок'), null);
    // вес: варианты расходятся — не угадываем, вес лота лишнее отбрасывает
    const v = (weight_g, fineness) => ({ metal: 'silver', weight_g, fineness, mark: '' });
    assert.strictEqual(types.refContent([v(25, 900), v(12.5, 900)], { metal: 'silver' }), null);
    assert.strictEqual(types.refContent([v(25, 900), v(12.5, 900)], { metal: 'silver', statedGross: 12.4 }).fineGrams, 11.25);
    // ответ по фото: монета из справочника «never» — не серебро, неуверенный ответ — отсев
    const say = (x) => types.coinVerdict({ country: 'США', unit: 'цент', value: 25, year: 1960, metal: 'silver', weight_g: 6.25, fineness: 900, confidence: 'high', seen: '', ...x });
    assert.strictEqual(say({}).verdict, 'открыт');
    assert.strictEqual(say({ confidence: 'low' }).verdict, 'отсеян');
    assert.strictEqual(say({ country: 'Великобритания', unit: 'крона', value: 0.5, year: 1947 }).verdict, 'отсеян');
  });
  check('вес из поля лота без пробы; вес Numista только своей страны; мельхиор — не серебро', () => {
    const { contentRecord } = require('./coins/metal');
    const rec = (title, w, sectionPath = null) => contentRecord(parseCoin({ title, sectionPath, specs: { 'Металл': 'Серебро', ...(w ? { 'Вес монеты': w } : {}) } }));
    assert.deepStrictEqual([rec('1 доллар Ниуэ 2012 Охота', '28,28 г').fineG, rec('1 доллар Ниуэ 2012 Охота', '28,28 г').source], [25.45, 'lot']);
    assert.strictEqual(rec('2 доллара 2020 Соломоновы острова', '31,1 г').purity, 0.999);
    assert.strictEqual(rec('5000 форинтов 2007 Венгрия', '31,46 г'), null); // памятное серебро ниже 900 — не угадываем
    assert.strictEqual(rec('200 крон 1996 Словакия серебро 20 г 750 пр!').fineG, 15);
    const { sameIssuer } = require('./coins/numista');
    assert.deepStrictEqual([sameIssuer('Португалия', 'Portugal'), sameIssuer('Португалия', 'Mozambique')], [true, false]);
    for (const t of ['10 сен 1922 Япония', 'Чили 1 песо 1942', 'Литва 50 центов 1925']) assert.strictEqual(parseCoin({ title: t, sectionPath: null }).metal, 'base', t);
    assert.strictEqual(parseCoin({ title: '50 сен 1922 Япония', sectionPath: null }).metal, 'silver');
  });
  check('разбор с подсказкой: металл и пометка, откуда он', () => {
    const args = { title: 'Сан-Марино 1000 лир 2000 г.', sectionPath: 'Монеты › Европа Сан-Марино До 2001', specs: { 'Номинал': '1000 лир' } };
    assert.strictEqual(parseCoin(args).metal, null);
    const p = types.withHint(parseCoin, args, types.hintOf({ metal: 'silver', fineness: 835, weight_g: 14.6, mark: 'памятная' }, 'фото'));
    assert.deepStrictEqual([p.metal, p.isSilver, p.typeRef.by, p.content.fineGrams], ['silver', true, 'фото', 12.19]);
    // характеристики продавца не меняются: подсказка живёт только в разборе
    assert.strictEqual(args.specs['Металл'], undefined);
    const q = types.variantQuestion({ country: 'Канада', unit: 'доллар', value: 1, year: 1982 }, REGINA, 'Канада 1 доллар 1982');
    assert.ok(q.includes('1. серебро 500, 23,3 г, 36 мм — 100 лет Реджайне') && q.includes('Недрагоценный вариант: никель'));
    const cap = require('./coins').buildCaption({ name: 'Серебро', emoji: '🥈' }, { title: args.title, price: 18, saleType: 'buy_now', url: 'https://ay.by/lot/x-1.html' }, p);
    assert.ok(cap.includes('Металл назвал не продавец: фото, вариант «памятная»'));
  });
}

const sheetsCheck = (async () => {
  const { toSheets } = require('./coins/vision');
  let sharp = null;
  try { sharp = require('sharp'); } catch { return; } // без sharp склейки нет — проверять нечего
  const img = async (w, h) => ({ data: (await sharp({ create: { width: w, height: h, channels: 3, background: '#888' } }).jpeg().toBuffer()).toString('base64'), mediaType: 'image/jpeg' });
  const five = await Promise.all([img(650, 650), img(700, 690), img(1280, 960), img(400, 600), img(650, 650)]);
  const r = await toSheets(five);
  assert.strictEqual(r.sheets, true);
  assert.strictEqual(r.images.length, 2); // 4 в лист + 1 отдельно
  const meta = await sharp(Buffer.from(r.images[0].data, 'base64')).metadata();
  assert.deepStrictEqual([meta.width, meta.height], [1536, 1536]);
  const two = await toSheets(five.slice(0, 2));
  const m2 = await sharp(Buffer.from(two.images[0].data, 'base64')).metadata();
  assert.deepStrictEqual([two.images.length, m2.width, m2.height], [1, 1536, 768]);
  assert.strictEqual((await toSheets(five.slice(0, 1))).sheets, false);
})().then(() => { passed++; console.log('  ok  листы 2×2: 5 фото → 2 картинки, 2 фото → одна 1536×768'); },
  (e) => { console.error('  FAIL листы 2×2: ' + e.message); process.exitCode = 1; });

// карточка с кнопками: фото уходят альбомом, текст с кнопками — следом; адресов у карточки два (первое фото и текст)
const cardCheck = sheetsCheck.then(async () => {
  const realFetch = global.fetch;
  const calls = [];
  let nextId = 100;
  global.fetch = async (url, opts) => {
    const method = String(url).split('/').pop();
    const body = JSON.parse(opts.body);
    calls.push([method, body]);
    const one = () => ({ message_id: ++nextId });
    return { json: async () => ({ ok: true, result: method === 'sendMediaGroup' ? body.media.map(one) : one() }) };
  };
  try {
    const { sendCard } = require('./telegram');
    const kb = { inline_keyboard: [[{ text: '📷 Дешёвые: до 44 р. (60–66)', callback_data: 'bd:0' }]] };
    const also = [];
    const id = await sendCard('1', 'Рубль 1924', ['a.jpg', 'b.jpg', 'c.jpg'], kb, also);
    assert.deepStrictEqual([id, also], [104, [101]]);
    assert.deepStrictEqual(calls.map((c) => c[0]), ['sendMediaGroup', 'sendMessage']);
    assert.deepStrictEqual(calls[1][1].reply_markup, kb);
    // без кнопок короткая карточка — подписью к альбому, как раньше: адрес один, первое фото
    calls.length = 0;
    const also2 = [];
    assert.deepStrictEqual([await sendCard('1', 'Рубль 1924', ['a.jpg', 'b.jpg'], null, also2), also2], [105, []]);
    assert.deepStrictEqual([calls.map((c) => c[0]), calls[0][1].media[0].caption], [['sendMediaGroup'], 'Рубль 1924']);
    // одно фото и кнопки — одним сообщением с кнопками
    calls.length = 0;
    assert.strictEqual(await sendCard('1', 'Рубль 1924', ['a.jpg'], kb), 107);
    assert.deepStrictEqual([calls.map((c) => c[0]), calls[0][1].reply_markup], [['sendPhoto'], kb]);
  } finally { global.fetch = realFetch; }
}).then(() => { passed++; console.log('  ok  карточка с кнопками: альбом, затем текст; сохраняются оба адреса'); },
  (e) => { console.error('  FAIL карточка с кнопками: ' + e.message); process.exitCode = 1; });

cardCheck.then(() => console.log(`\nпроверок пройдено: ${passed}`));
