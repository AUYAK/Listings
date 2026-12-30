// Выставить монету из «Моих монет» (coins/stock.js) на Kufar — форма https://www.kufar.by/ain/create под аккаунтом
// из kufar-session.json (node kufar-login.js). Категория «Хобби, спорт и туризм › Коллекционирование», тип «Монеты»,
// статус «Частное лицо». Название — до 50 знаков. «Куфар Рассрочка» Kufar включает сам (комиссия 8–21% с продавца) —
// выключаем. Торг: KUFAR_BARGAIN=1 — «Торг уместен», иначе «Без торга». Форма разобрана 20.11.2026 без отправки.

const fs = require('fs');
const os = require('os');
const path = require('path');
const stock = require('./stock');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';
const MAX_PHOTOS = 9;
const BARGAIN = process.env.KUFAR_BARGAIN === '1';

async function downloadPhotos(urls, dir) {
  fs.mkdirSync(dir, { recursive: true });
  const files = [];
  for (const [i, url] of urls.slice(0, MAX_PHOTOS).entries()) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30000) });
      if (!res.ok) continue;
      const file = path.join(dir, `${i + 1}.jpg`);
      fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
      files.push(file);
    } catch { /* без этого фото */ }
  }
  return files;
}

const visible = (page, re) => page.getByText(re).filter({ visible: true }).first();

// page — страница в контексте с сессией Kufar (kufar-account.newContext)
async function post(page, s, { dryRun = false, shotDir = null } = {}) {
  const dir = path.join(os.tmpdir(), 'coins-sell', `kufar-${s.id}`);
  const files = await downloadPhotos(stock.photosOf(s), dir);
  if (!files.length) throw new Error('фото из лота покупки не скачались');
  try {
    await page.goto('https://www.kufar.by/ain/create', { waitUntil: 'networkidle', timeout: 45000 }).catch(() => {});
    if (!(await page.locator('#subject').count())) throw new Error(/login|auth/.test(page.url()) ? 'сессия Kufar не активна — node kufar-login.js --cdp 9223' : `форма не открылась (${page.url()})`);
    await page.fill('#subject', stock.listingTitle(s, 'kufar'));
    await visible(page, 'Выбрать категорию').click();
    await page.waitForTimeout(1000);
    await visible(page, /^Хобби, спорт и туризм$/).click();
    await page.waitForTimeout(800);
    await visible(page, /^Коллекционирование$/).click();
    await page.waitForTimeout(1500);
    await visible(page, /^Частное лицо$/).click().catch(() => {});
    await page.locator('text=Тип*').locator('xpath=following::*[contains(normalize-space(.),"Выберите")][1]').click();
    await page.waitForTimeout(800);
    await visible(page, /^Монеты/).click();
    await page.waitForTimeout(800);
    await page.locator('#imageLoaderDropzone').setInputFiles(files);
    // загрузка: «Загружено N из 9»
    let uploaded = 0;
    for (let i = 0; i < 40; i++) {
      uploaded = parseInt((await page.evaluate(() => (document.body.innerText.match(/Загружено (\d+) из/) || [])[1])) || '0', 10);
      if (uploaded >= files.length) break;
      await page.waitForTimeout(500);
    }
    if (!uploaded) throw new Error('фото не загрузились в форму');
    await page.fill('#body', stock.description(s));
    await page.locator('#common').click().catch(() => {}); // «Цена» (а не договорная)
    await page.fill('input[name=price]', String(s.kufar_price).replace(',', '.'));
    await visible(page, BARGAIN ? /^Торг уместен$/ : /^Без торга$/).click().catch(() => {});
    // «Куфар Рассрочка» — выключить: [data-name=halva] [role=switch]
    const halva = page.locator('[data-name="halva"] [role=switch]').first();
    if (await halva.count() && (await halva.getAttribute('aria-checked')) === 'true') await halva.click();
    if (await halva.count() && (await halva.getAttribute('aria-checked')) === 'true') throw new Error('не удалось выключить «Куфар Рассрочку» (комиссия с продавца) — не отправляю');
    await visible(page, /^Звонки и сообщения$/).click().catch(() => {});
    if (shotDir) await page.screenshot({ path: path.join(shotDir, `kufar-${s.id}-form.png`), fullPage: true }).catch(() => {});
    if (dryRun) return { ok: true, url: null, note: `проверка без отправки: фото ${uploaded}, название «${stock.listingTitle(s, 'kufar')}»` };
    await page.locator('button[type=submit]:has-text("Подать объявление")').click();
    // после отправки: страница объявления / «объявление на проверке» / ошибки формы
    for (let i = 0; i < 30 && /\/ain\/create/.test(page.url()); i++) await page.waitForTimeout(1000);
    await page.waitForTimeout(2000);
    if (shotDir) await page.screenshot({ path: path.join(shotDir, `kufar-${s.id}-after.png`), fullPage: true }).catch(() => {});
    if (/\/ain\/create/.test(page.url())) {
      const errors = await page.evaluate(() => [...document.querySelectorAll('[class*=error], [class*=Error]')].map((e) => e.innerText.trim()).filter((t) => t && t.length < 200).slice(0, 5).join('; '));
      throw new Error(`Kufar не принял форму${errors ? `: ${errors}` : ''}`);
    }
    const id = (page.url().match(/\/item\/(\d+)/) || [])[1]
      || await page.evaluate(() => { const a = [...document.querySelectorAll('a[href*="/item/"]')].map((x) => x.href.match(/\/item\/(\d+)/)).find(Boolean); return a ? a[1] : null; });
    return { ok: true, url: id ? `https://www.kufar.by/item/${id}` : null, note: id ? null : 'ссылку не прочитал (объявление могло уйти на проверку) — смотрите «Мои объявления» на Kufar' };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// Смена цены: /ain/update/<id> (та же форма), «Сохранить изменения». Рассрочку не включаем, если Kufar включил её сам.
async function reprice(page, s, { dryRun = false, shotDir = null } = {}) {
  const id = (String(s.kufar_url || '').match(/\/item\/(\d+)/) || [])[1];
  if (!id) throw new Error('нет ссылки на объявление Kufar');
  await page.goto(`https://www.kufar.by/ain/update/${id}`, { waitUntil: 'networkidle', timeout: 45000 }).catch(() => {});
  if (!(await page.locator('input[name=price]').count())) throw new Error(/login|auth/.test(page.url()) ? 'сессия Kufar не активна — node kufar-login.js --cdp 9223' : `форма редактирования не открылась (${page.url()})`);
  await page.fill('input[name=price]', String(s.kufar_price).replace(',', '.'));
  const halva = page.locator('[data-name="halva"] [role=switch]').first();
  if (await halva.count() && (await halva.getAttribute('aria-checked')) === 'true') await halva.click();
  if (shotDir) await page.screenshot({ path: path.join(shotDir, `kufar-${s.id}-reprice.png`), fullPage: true }).catch(() => {});
  if (dryRun) return { ok: true, note: `проверка без сохранения: объявление ${id}, цена ${s.kufar_price}` };
  await page.locator('button[type=submit]:has-text("Сохранить")').click();
  for (let i = 0; i < 30 && /\/ain\/update/.test(page.url()); i++) await page.waitForTimeout(1000);
  if (/\/ain\/update/.test(page.url())) {
    const errors = await page.evaluate(() => [...document.querySelectorAll('[class*=error], [class*=Error]')].map((e) => e.innerText.trim()).filter((t) => t && t.length < 200).slice(0, 5).join('; '));
    throw new Error(`Kufar не сохранил изменения${errors ? `: ${errors}` : ''}`);
  }
  return { ok: true };
}

// Деактивировать объявление (монета продана на другой площадке): /account/my_ads/deactivate_ad?adId=N,
// причина «Продал(а) на другом сайте» (продана на Kufar — «Уже продал(а) на Куфаре»), «Деактивировать объявление»
async function close(page, s, { shotDir = null } = {}) {
  const id = (String(s.kufar_url || '').match(/\/item\/(\d+)/) || [])[1];
  if (!id) throw new Error('нет ссылки на объявление Kufar');
  await page.goto(`https://www.kufar.by/account/my_ads/deactivate_ad?adId=${id}`, { waitUntil: 'networkidle', timeout: 45000 }).catch(() => {});
  await page.evaluate(() => document.querySelectorAll('[class*=shepherd]').forEach((e) => e.remove()));
  const button = page.getByText(/^Деактивировать объявление$/).filter({ visible: true }).last();
  if (!(await button.count())) throw new Error(/login|auth/.test(page.url()) ? 'сессия Kufar не активна — node kufar-login.js --cdp 9223' : 'страница деактивации не открылась (объявление уже неактивно?)');
  await visible(page, s.sold_where === 'kufar' ? /^Уже продал\(а\) на Куфаре$/ : /^Продал\(а\) на другом сайте$/).click().catch(() => {});
  await button.click();
  for (let i = 0; i < 20 && /deactivate_ad/.test(page.url()); i++) await page.waitForTimeout(1000);
  if (shotDir) await page.screenshot({ path: path.join(shotDir, `kufar-${s.id}-close.png`), fullPage: true }).catch(() => {});
  if (/deactivate_ad/.test(page.url())) throw new Error('Kufar не деактивировал объявление');
  return { ok: true };
}

module.exports = { post, reprice, close };
