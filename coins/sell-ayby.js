// Выставить монету из «Моих монет» (coins/stock.js) на ay.by по фиксированной цене — форма https://ay.by/sell/
// под аккаунтом снайпера (coins/favorites.js). Раздел — как у лота, где монету купили: на его странице ссылка
// «Выставить такой же лот» (/sell/?topic_id=N). Фото — из того же лота. Условия: почта по Беларуси с полной
// предоплатой (доставку платит покупатель), лично в Минске, наличные при встрече, безнал, без возврата; 30 дней
// с автоперевыставлением. Номер будущего лота форма знает заранее (auction_id) — по нему ссылка после отправки.
// Форма разобрана 20.11.2026 (Playwright, без отправки): фикс-цена — #auc_pricecost, состояние монеты — #auc_condition.

const fs = require('fs');
const os = require('os');
const path = require('path');
const stock = require('./stock');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';
const MAX_PHOTOS = 10;
const DELPAY = ['auc_delpay_2', 'auc_delpay_3', 'auc_delpay_8', 'auc_delpay_10', 'auc_delpay_11', 'auc_delpay_6']; // почта, лично, наличные, безнал, без возврата, предоплата
const NAV_TIMEOUT = parseInt(process.env.COINS_NAV_TIMEOUT_MS || '30000', 10);

// Раздел ay.by: ссылка «Выставить такой же лот» на странице лота покупки
async function topicId(lotUrl) {
  if (!lotUrl || !/ay\.by\/lot\//.test(lotUrl)) throw new Error('монета куплена не на ay.by — раздел для ay.by неизвестен');
  const res = await fetch(lotUrl, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) });
  const m = (await res.text()).match(/\/sell\/\?topic_id=(\d+)/);
  if (!m) throw new Error(`на странице лота покупки нет раздела (HTTP ${res.status})`);
  return m[1];
}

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
    } catch { /* фото пропало — без него */ }
  }
  return files;
}

// page — страница в контексте аккаунта ay.by с выполненным входом (favorites.newPage())
async function post(page, s, { dryRun = false, shotDir = null } = {}) {
  const topic = await topicId(s.lot_url);
  const dir = path.join(os.tmpdir(), 'coins-sell', `ayby-${s.id}`);
  const files = await downloadPhotos(stock.photosOf(s), dir);
  if (!files.length) throw new Error('фото из лота покупки не скачались');
  try {
    await page.goto(`https://ay.by/sell/?topic_id=${topic}`, { waitUntil: 'networkidle', timeout: 45000 }).catch(() => {});
    if ((await page.inputValue('#catalog_id').catch(() => '')) !== topic) throw new Error(`форма не приняла раздел ${topic}`);
    const auctionId = await page.inputValue('input[name=auction_id]').catch(() => null);
    await page.fill('#auc_title', stock.listingTitle(s, 'ayby'));
    const grade = stock.aybyGrade(s);
    if (grade) await page.selectOption('#auc_condition', { label: grade }).catch(() => {});
    // подробности: металл и вес монеты (фильтры поиска ay.by)
    const parsed = stock.parsedOf(s);
    const metal = parsed.metal === 'silver' ? 'Серебро' : parsed.metal === 'gold' ? 'Золото' : null;
    if (metal) await page.selectOption('#ti1', { label: metal }).catch(() => {});
    const rec = require('./metal').contentRecord(parsed);
    if (rec && rec.grossG) await page.fill('#i1', String(rec.grossG).replace('.', ',')).catch(() => {});
    await page.locator('input[type=file][id$=_html5]').setInputFiles(files);
    // загрузка фото: миниатюры появляются в #photos-line
    for (let i = 0; i < 40 && (await page.locator('#photos-line li img').count()) < files.length; i++) await page.waitForTimeout(500);
    const uploaded = await page.locator('#photos-line li img').count();
    if (!uploaded) throw new Error('фото не загрузились в форму');
    await page.check('#type_r_fixed');
    await page.waitForTimeout(500);
    await page.fill('#auc_count', '1');
    await page.fill('#auc_pricecost', String(s.ayby_price).replace('.', ','));
    await page.selectOption('#auc_time', '30').catch(() => {});
    // «Автоперевыставлять» — ссылка-переключатель, сам флажок скрыт
    if (!(await page.isChecked('#autoresell').catch(() => true))) await page.click('#autoresell-link').catch(() => {});
    if (!(await page.isChecked('#autoresell').catch(() => true))) {
      await page.evaluate(() => { const c = document.getElementById('autoresell'); if (c) c.checked = true; });
    }
    for (const id of DELPAY) await page.check(`#${id}`).catch(() => {});
    await page.check('#auc_whopay_1').catch(() => {});
    const frame = page.frameLocator('#textareaWidgIframe');
    await frame.locator('body').click();
    await frame.locator('body').fill(stock.description(s));
    if (shotDir) await page.screenshot({ path: path.join(shotDir, `ayby-${s.id}-form.png`), fullPage: true }).catch(() => {});
    if (dryRun) return { ok: true, url: null, note: `проверка без отправки: раздел ${topic}, фото ${uploaded}, лот ${auctionId}` };
    await Promise.all([
      page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT }).catch(() => {}),
      page.click('#img-btn'),
    ]);
    await page.waitForTimeout(2000);
    // окно «Согласен» (правила раздела) — подтвердить
    const agree = page.locator('button:has-text("Согласен"):visible').first();
    if (await agree.count()) {
      await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT }).catch(() => {}), agree.click()]);
      await page.waitForTimeout(2000);
    }
    if (shotDir) await page.screenshot({ path: path.join(shotDir, `ayby-${s.id}-after.png`), fullPage: true }).catch(() => {});
    // остались на форме — ошибки формы
    if (/\/sell\//.test(page.url())) {
      const errors = await page.evaluate(() => [...document.querySelectorAll('.error, .err, .b-error, .lotaddform-error, [class*=error]')]
        .map((e) => e.innerText.trim()).filter((t) => t && t.length < 300).slice(0, 5).join('; '));
      throw new Error(`ay.by не принял форму${errors ? `: ${errors}` : ` (страница ${page.url()})`}`);
    }
    // ссылка на лот: на странице после отправки или по номеру из формы
    let url = page.url().match(/ay\.by\/lot\/[^?#]+\.html/) ? page.url().split(/[?#]/)[0] : null;
    if (!url && auctionId) {
      const res = await fetch(`https://ay.by/lot/x-${auctionId}.html`, { headers: { 'User-Agent': UA }, redirect: 'follow', signal: AbortSignal.timeout(20000) }).catch(() => null);
      url = res && res.ok ? res.url : `https://ay.by/lot/x-${auctionId}.html`;
    }
    return { ok: true, url, note: null };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// Смена цены выставленного лота: форма редактирования /sell/?auction_id=N (та же, что при создании), «Сохранить лот».
// Проверка — цена на странице лота после сохранения.
async function reprice(page, s, { dryRun = false, shotDir = null } = {}) {
  const id = (String(s.ayby_url || '').match(/-(\d+)\.html/) || [])[1];
  if (!id) throw new Error('нет ссылки на лот ay.by');
  await page.goto(`https://ay.by/sell/?auction_id=${id}`, { waitUntil: 'networkidle', timeout: 45000 }).catch(() => {});
  if (!(await page.isVisible('#auc_pricecost').catch(() => false))) throw new Error('форма редактирования не открылась (лот закрыт или продан?)');
  const price = String(s.ayby_price).replace('.', ',');
  await page.fill('#auc_pricecost', price);
  if (shotDir) await page.screenshot({ path: path.join(shotDir, `ayby-${s.id}-reprice.png`), fullPage: true }).catch(() => {});
  if (dryRun) return { ok: true, note: `проверка без сохранения: лот ${id}, цена ${price}` };
  await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT }).catch(() => {}), page.click('#img-btn')]);
  await page.waitForTimeout(2000);
  if (/\/sell\//.test(page.url())) {
    const errors = await page.evaluate(() => [...document.querySelectorAll('.error, .err, .b-error, [class*=error]')].map((e) => e.innerText.trim()).filter((t) => t && t.length < 300).slice(0, 5).join('; '));
    throw new Error(`ay.by не сохранил лот${errors ? `: ${errors}` : ''}`);
  }
  // цена на странице лота
  const html = await (await fetch(`https://ay.by/lot/x-${id}.html`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) })).text().catch(() => '');
  const shown = (html.match(/b-lot-control__main[^>]*>([\s\S]{0,200}?)<\/(?:div|span|p)>/) || [])[1];
  const now = shown ? parseFloat(shown.replace(/<[^>]+>|&nbsp;|\s/g, '').replace(',', '.')) : NaN;
  if (now > 0 && Math.abs(now - Number(s.ayby_price)) > 0.01) throw new Error(`после сохранения на лоте ${now} р.`);
  return { ok: true };
}

// Снять лот с продаж (монета продана на другой площадке): «Мои аукционы» → «Снять» (auction_delete(id, 'active')) →
// окно «Да, снять лот с продаж». Проверка — на странице лота торги закончены.
async function close(page, s, { shotDir = null } = {}) {
  const id = (String(s.ayby_url || '').match(/-(\d+)\.html/) || [])[1];
  if (!id) throw new Error('нет ссылки на лот ay.by');
  await page.goto('https://ay.by/personal/auctions.phtml?show=Selling', { waitUntil: 'networkidle', timeout: 45000 }).catch(() => {});
  if (!(await page.locator(`[onclick*="auction_delete(${id},'active')"]`).count())) return { ok: true, note: 'лота нет среди выставленных — уже снят или продан' };
  await page.evaluate((lotId) => (window.jQuery.auction_delete || window.auction_delete)(Number(lotId), 'active'), id);
  const yes = page.locator('#amb_form_delete button[type=submit]');
  await yes.waitFor({ timeout: 20000 });
  await yes.click();
  await page.waitForTimeout(3000);
  if (shotDir) await page.screenshot({ path: path.join(shotDir, `ayby-${s.id}-close.png`), fullPage: true }).catch(() => {});
  await page.goto('https://ay.by/personal/auctions.phtml?show=Selling', { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
  if (await page.locator(`[onclick*="auction_delete(${id},'active')"]`).count()) throw new Error('лот всё ещё среди выставленных');
  return { ok: true };
}

module.exports = { post, reprice, close, topicId };
