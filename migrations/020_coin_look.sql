-- Применять от lo_admin (владелец схемы listings), как и предыдущие миграции.
-- Вид монеты по фото (coins/look.js): ответ модели для карточки ay.by, цена по виду, цена лота и ориентир на момент
-- оценки. Только информация, на отбор и ставки не влияет; нужно, чтобы сверить прогноз с итогом торгов.
ALTER TABLE listings.coin_lots ADD COLUMN IF NOT EXISTS look JSONB;
ALTER TABLE listings.coin_lots ADD COLUMN IF NOT EXISTS look_at TIMESTAMPTZ;
