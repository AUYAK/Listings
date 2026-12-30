-- Применять от lo_admin, после 024 и перед перезапуском мониторов.
-- Вес металла посчитать заново: таблица весов выросла (coins/coinage.js), а Numista до 27.12.2026 отдавала вес монеты другой
-- страны (40 ответов из 116). Лоты с content_at IS NULL монитор пересчитывает сам, частями; платного поиска это не добавляет.
UPDATE listings.coin_lots
   SET fine_g = NULL, purity = NULL, gross_g = NULL, content_source = NULL, content_basis = NULL, content_at = NULL
 WHERE content_source IN ('none', 'numista');
