-- Add MACD columns to trades table
ALTER TABLE trades ADD COLUMN IF NOT EXISTS macd_value DOUBLE PRECISION;
ALTER TABLE trades ADD COLUMN IF NOT EXISTS macd_signal_value DOUBLE PRECISION;

-- Add daily MACD state keys
INSERT INTO bot_state (key, value) VALUES ('daily_macd_bull', 'false') ON CONFLICT (key) DO NOTHING;
INSERT INTO bot_state (key, value) VALUES ('long_macd_above', 'false') ON CONFLICT (key) DO NOTHING;
