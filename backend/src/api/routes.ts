import { Router, Request, Response } from 'express';
import { supabase } from '../db/client';
import { getRecentTrades } from '../db/trades';

const router = Router();

router.get('/health', (_req: Request, res: Response) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
  });
});

router.get('/status', async (_req: Request, res: Response) => {
  const { data, error } = await supabase
    .from('bot_state')
    .select('key, value, updated_at');

  if (error) {
    res.status(500).json({ error: error.message });
    return;
  }

  const state: Record<string, string> = {};
  for (const row of data ?? []) {
    state[row.key] = row.value;
  }

  res.json({ state });
});

router.get('/trades', async (req: Request, res: Response) => {
  const limit = parseInt(req.query.limit as string) || 20;
  const trades = await getRecentTrades(limit);
  res.json({ trades });
});

router.get('/stats', async (_req: Request, res: Response) => {
  const { data, error } = await supabase
    .from('trade_stats')
    .select('*');

  if (error) {
    res.status(500).json({ error: error.message });
    return;
  }

  res.json({ stats: data });
});

export { router as apiRouter };
