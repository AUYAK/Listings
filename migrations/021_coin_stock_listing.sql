-- Применять от lo_admin (владелец схемы listings), как и предыдущие миграции.
-- «Мои монеты»: название и текст объявления, которые пишет модель при первом предпросмотре (coins/stock.js ensureListing):
-- { title, text, model, costUsd, at }. Один текст на ay.by и Kufar; «🔄 Другой текст» в предпросмотре пишет заново.
ALTER TABLE listings.coin_stock ADD COLUMN IF NOT EXISTS listing JSONB;
