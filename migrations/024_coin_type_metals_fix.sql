-- Применять от lo_admin, после 023 и перед перезапуском мониторов (справочник читается при запуске).
-- Исправления справочника типов монет: ответы модели, которые не сошлись с каталогами (сверка 26.12.2026). Марки ФРГ и ГДР и
-- 3 рубля Банка России исправлены в коде (coins/types.js, FIXED). Записи становятся внесёнными вручную (model = NULL).
BEGIN;

INSERT INTO listings.coin_type_metals (type_key, country, unit, value, year, verdict, variants, base)
SELECT v.k, split_part(v.k, '|', 1), split_part(v.k, '|', 2), split_part(v.k, '|', 3)::numeric, split_part(v.k, '|', 4)::int, v.verdict, v.variants::jsonb, v.base::jsonb
FROM (VALUES
  ('Армения|драм|100|1996', 'mixed',
    '[{"mark":"шахматная Олимпиада в Ереване, серебро","metal":"silver","fineness":925,"weight_g":28.28,"diameter_mm":38,"same_design":false}]',
    '{"mark":"медно-никель, та же шахматная Олимпиада","weight_g":10.8,"diameter_mm":29.5}'),
  ('Доминиканская Республика|песо|10|1975', 'always',
    '[{"mark":"собрание Межамериканского банка развития (конгресс банкиров)","metal":"silver","fineness":900,"weight_g":28,"diameter_mm":40,"same_design":false},{"mark":"первое серебро рудника Пуэбло-Вьехо, искусство таино","metal":"silver","fineness":900,"weight_g":0,"diameter_mm":0,"same_design":false}]',
    NULL),
  ('Египет|фунт|1|1968', 'always',
    '[{"mark":"Асуанская ГЭС","metal":"silver","fineness":720,"weight_g":25,"diameter_mm":40,"same_design":false}]',
    NULL),
  ('Египет|фунт|1|1976', 'always',
    '[{"mark":"ФАО; Умм Кульсум; король Фейсал; открытие Суэцкого канала","metal":"silver","fineness":720,"weight_g":15,"diameter_mm":35,"same_design":false}]',
    NULL),
  ('Маврикий|рупия|10|1971', 'mixed',
    '[{"mark":"независимость, дронт: пруф, 750 шт.","metal":"silver","fineness":925,"weight_g":20,"diameter_mm":35,"same_design":true}]',
    '{"mark":"медно-никель, независимость, дронт","weight_g":17.6,"diameter_mm":35}'),
  ('Макао|юань|10|1999', 'mixed',
    '[{"mark":"возвращение Макао Китаю, серебро","metal":"silver","fineness":999,"weight_g":31.1,"diameter_mm":40,"same_design":false}]',
    '{"mark":"биметалл, возвращение Макао","weight_g":0,"diameter_mm":0}'),
  ('Нидерландские Антилы|гульден|1|1970', 'never',
    '[]',
    NULL),
  ('Сан-Марино|лира|500|1982', 'mixed',
    '[{"mark":"100 лет со дня смерти Гарибальди","metal":"silver","fineness":835,"weight_g":11,"diameter_mm":29,"same_design":false}]',
    '{"mark":"биметалл","weight_g":6.8,"diameter_mm":25.8}'),
  ('Сан-Марино|лира|500|1983', 'mixed',
    '[{"mark":"памятная серия года","metal":"silver","fineness":835,"weight_g":11,"diameter_mm":29,"same_design":false}]',
    '{"mark":"биметалл","weight_g":6.8,"diameter_mm":25.8}'),
  ('Чехословакия|крона|100|1983', 'always',
    '[{"mark":"Карл Маркс; Ярослав Гашек","metal":"silver","fineness":500,"weight_g":9,"diameter_mm":29,"same_design":false},{"mark":"другая памятная","metal":"silver","fineness":500,"weight_g":0,"diameter_mm":0,"same_design":false}]',
    NULL),
  ('Британская Восточная Африка|шиллинг|1|1921', 'always',
    '[{"mark":"лев на фоне гор","metal":"silver","fineness":250,"weight_g":7.78,"diameter_mm":27.8,"same_design":false}]',
    NULL),
  ('Британская Восточная Африка|шиллинг|1|1922', 'always',
    '[{"mark":"лев на фоне гор","metal":"silver","fineness":250,"weight_g":7.78,"diameter_mm":27.8,"same_design":false}]',
    NULL),
  ('Британская Восточная Африка|шиллинг|1|1923', 'always',
    '[{"mark":"лев на фоне гор","metal":"silver","fineness":250,"weight_g":7.78,"diameter_mm":27.8,"same_design":false}]',
    NULL),
  ('Британская Восточная Африка|шиллинг|1|1924', 'always',
    '[{"mark":"лев на фоне гор","metal":"silver","fineness":250,"weight_g":7.78,"diameter_mm":27.8,"same_design":false}]',
    NULL),
  ('Британская Восточная Африка|шиллинг|1|1925', 'always',
    '[{"mark":"лев на фоне гор","metal":"silver","fineness":250,"weight_g":7.78,"diameter_mm":27.8,"same_design":false}]',
    NULL),
  ('Мексика|песо|1|1957', 'always',
    '[{"mark":"Морелос","metal":"silver","fineness":100,"weight_g":16,"diameter_mm":34.5,"same_design":false}]',
    NULL),
  ('Мексика|песо|1|1958', 'always',
    '[{"mark":"Морелос","metal":"silver","fineness":100,"weight_g":16,"diameter_mm":34.5,"same_design":false}]',
    NULL),
  ('Мексика|песо|1|1959', 'always',
    '[{"mark":"Морелос","metal":"silver","fineness":100,"weight_g":16,"diameter_mm":34.5,"same_design":false}]',
    NULL),
  ('Мексика|песо|1|1960', 'always',
    '[{"mark":"Морелос","metal":"silver","fineness":100,"weight_g":16,"diameter_mm":34.5,"same_design":false}]',
    NULL),
  ('Мексика|песо|1|1961', 'always',
    '[{"mark":"Морелос","metal":"silver","fineness":100,"weight_g":16,"diameter_mm":34.5,"same_design":false}]',
    NULL),
  ('Мексика|песо|1|1962', 'always',
    '[{"mark":"Морелос","metal":"silver","fineness":100,"weight_g":16,"diameter_mm":34.5,"same_design":false}]',
    NULL),
  ('Мексика|песо|1|1963', 'always',
    '[{"mark":"Морелос","metal":"silver","fineness":100,"weight_g":16,"diameter_mm":34.5,"same_design":false}]',
    NULL),
  ('Мексика|песо|1|1964', 'always',
    '[{"mark":"Морелос","metal":"silver","fineness":100,"weight_g":16,"diameter_mm":34.5,"same_design":false}]',
    NULL),
  ('Мексика|песо|1|1965', 'always',
    '[{"mark":"Морелос","metal":"silver","fineness":100,"weight_g":16,"diameter_mm":34.5,"same_design":false}]',
    NULL),
  ('Мексика|песо|1|1966', 'always',
    '[{"mark":"Морелос","metal":"silver","fineness":100,"weight_g":16,"diameter_mm":34.5,"same_design":false}]',
    NULL),
  ('Мексика|песо|1|1967', 'always',
    '[{"mark":"Морелос","metal":"silver","fineness":100,"weight_g":16,"diameter_mm":34.5,"same_design":false}]',
    NULL)
) AS v(k, verdict, variants, base)
ON CONFLICT (type_key) DO UPDATE SET verdict = EXCLUDED.verdict, variants = EXCLUDED.variants, base = EXCLUDED.base, model = NULL;

-- нейзильберные 10 марок «Бухенвальд» и 20 марок «Карл Маркс» записаны серебром по старому ответу справочника
UPDATE listings.coin_feed_log SET decided = 'base', verdict = 'отсеян', reason = 'исправлено вручную: нейзильбер, не серебро',
  detail = jsonb_build_object('by', 'вручную', 'note', 'нейзильбер, не серебро')
WHERE external_id IN ('5041488361', '5041603070');
UPDATE listings.coin_lots SET fine_g = NULL,
  parsed = (parsed - 'content' - 'typeRef') || '{"metal":"base","isSilver":false,"isPrecious":false}'::jsonb
WHERE listing_id IN (SELECT id FROM listings.listings WHERE external_id IN ('5041488361', '5041603070'));

COMMIT;
