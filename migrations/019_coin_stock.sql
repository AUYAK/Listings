-- Применять от lo_admin (владелец схемы listings), как и предыдущие миграции.
-- «Мои монеты»: купленные монеты (выигранные снайпом или отмеченные «купил»), их выставление на ay.by и Kufar
-- по фиксированной цене и продажа. Ведёт бот (poll.js, /mine), публикует coins-sniper (sniper.js).

CREATE TABLE IF NOT EXISTS listings.coin_stock (
  id            SERIAL PRIMARY KEY,
  chat_id       TEXT NOT NULL,                    -- чей склад (куда отчитываться)
  listing_id    INT REFERENCES listings.coin_lots(listing_id) ON DELETE SET NULL, -- лот, где купили (фото, раздел, разбор)
  title         TEXT NOT NULL,
  parsed        JSONB,
  photos        JSONB NOT NULL DEFAULT '[]',      -- адреса фото из лота покупки
  bought_price  NUMERIC,
  bought_at     TIMESTAMPTZ,
  bought_where  TEXT,                             -- ayby | kufar | other
  status        TEXT NOT NULL DEFAULT 'stock',    -- stock | sold | removed
  -- ay.by и Kufar: цена, состояние публикации (preview | queued | posting | listed | failed | closed), ссылка, ошибка
  ayby_price    NUMERIC,
  ayby_state    TEXT,
  ayby_url      TEXT,
  ayby_note     TEXT,
  ayby_at       TIMESTAMPTZ,
  kufar_price   NUMERIC,
  kufar_state   TEXT,
  kufar_url     TEXT,
  kufar_note    TEXT,
  kufar_at      TIMESTAMPTZ,
  sold_price    NUMERIC,
  sold_at       TIMESTAMPTZ,
  sold_where    TEXT,
  -- бот задал вопрос («цена для ay.by?») — ответ на это сообщение относится к монете
  ask_msg_id    BIGINT,
  ask_kind      TEXT,                             -- ayby_price | kufar_price | sold_price | buy_price
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_coin_stock_listing ON listings.coin_stock (listing_id) WHERE listing_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_coin_stock_chat ON listings.coin_stock (chat_id, status);
CREATE INDEX IF NOT EXISTS idx_coin_stock_ask ON listings.coin_stock (chat_id, ask_msg_id);
CREATE INDEX IF NOT EXISTS idx_coin_stock_queue ON listings.coin_stock (ayby_state, kufar_state);
