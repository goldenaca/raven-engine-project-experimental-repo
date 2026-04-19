-- ML Meta-Labeling: trades columns + bot_state keys
-- Deprecated keys (long_regime, short_regime, long_macd_above, daily_macd_bull)
-- are intentionally left in bot_state — harmless; no code reads them after this.

ALTER TABLE trades ADD COLUMN IF NOT EXISTS ml_probability DOUBLE PRECISION;
ALTER TABLE trades ADD COLUMN IF NOT EXISTS ml_risk_multiplier DOUBLE PRECISION;
ALTER TABLE trades ADD COLUMN IF NOT EXISTS ml_model_version TEXT;
ALTER TABLE trades ADD COLUMN IF NOT EXISTS ml_features JSONB;

INSERT INTO bot_state (key, value) VALUES ('daily_adx', '0') ON CONFLICT (key) DO NOTHING;
INSERT INTO bot_state (key, value) VALUES ('daily_bbw', '0') ON CONFLICT (key) DO NOTHING;
INSERT INTO bot_state (key, value) VALUES ('daily_atr_p', '0') ON CONFLICT (key) DO NOTHING;
INSERT INTO bot_state (key, value) VALUES ('daily_trend', '0') ON CONFLICT (key) DO NOTHING;
INSERT INTO bot_state (key, value) VALUES ('ml_last_accepted_long', 'false') ON CONFLICT (key) DO NOTHING;
INSERT INTO bot_state (key, value) VALUES ('ml_last_accepted_short', 'false') ON CONFLICT (key) DO NOTHING;
