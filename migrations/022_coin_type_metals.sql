-- Применять от lo_admin (владелец схемы listings), как и предыдущие миграции.
-- Справочник типов монет (coins/types.js): страна + номинал + год → из какого металла такие монеты чеканили.
-- Ответ даёт модель один раз на ключ: never — драгоценных не было, always — все драгоценные, mixed — были и те и
-- другие, unknown — модель не знает. variants — драгоценные варианты [{ metal, fineness, weight_g, diameter_mm, mark,
-- same_design }], base — недрагоценный вариант { mark, weight_g, diameter_mm }.
CREATE TABLE IF NOT EXISTS listings.coin_type_metals (
  type_key  TEXT PRIMARY KEY,                 -- «Канада|доллар|1|1982»
  country   TEXT NOT NULL,
  unit      TEXT NOT NULL,
  value     NUMERIC NOT NULL,
  year      INTEGER NOT NULL,
  verdict   TEXT NOT NULL,
  variants  JSONB NOT NULL DEFAULT '[]'::jsonb,
  base      JSONB,
  model     TEXT,                             -- кто ответил; NULL — запись внесена вручную
  cost_usd  NUMERIC,
  asked_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Журнал ленты новых лотов (coins.js scanFeed): что стало с каждым лотом и почему. verdict — «взят», «открыт»,
-- «ждёт», «отсеян»; reason — причина словами; decided — металл, установленный по полям лота или по фото (silver, gold,
-- base, unknown), detail — откуда он: { by, mark, note, fineGrams, basis, model }. card — карточка ленты, пока лот ждёт
-- справочник, страницу или фото: по ней лента вернётся к лоту после перезапуска. Записи старше 120 дней удаляются.
CREATE TABLE IF NOT EXISTS listings.coin_feed_log (
  external_id TEXT PRIMARY KEY,
  title       TEXT,
  price       NUMERIC,
  seller      TEXT,
  url         TEXT,
  type_key    TEXT,
  verdict     TEXT NOT NULL,
  reason      TEXT NOT NULL,
  decided     TEXT,
  detail      JSONB,
  card        JSONB,
  seen_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS coin_feed_log_seen_idx ON listings.coin_feed_log (seen_at);
CREATE INDEX IF NOT EXISTS coin_feed_log_key_idx ON listings.coin_feed_log (type_key);
