import 'dotenv/config';
import cors from 'cors';
import express from 'express';
import { getHazeSnapshot } from './haze.js';
import { getGymSnapshot } from './gyms.js';

const app = express();
const port = Number(process.env.PORT || 3001);
let cached: { value: Awaited<ReturnType<typeof getHazeSnapshot>>; fetchedAt: number } | null = null;
let inFlight: Promise<Awaited<ReturnType<typeof getHazeSnapshot>>> | null = null;

app.use(cors());
app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
app.get('/api/haze/current', async (_req, res) => {
  try {
    if (cached && Date.now() - cached.fetchedAt < 5 * 60_000) {
      return res.json({ ...cached.value, cached: true, fetchedAt: cached.fetchedAt });
    }
    inFlight ??= getHazeSnapshot(process.env.DATA_GOV_SG_API_KEY);
    const value = await inFlight;
    cached = { value, fetchedAt: Date.now() };
    return res.json({ ...value, cached: false, fetchedAt: cached.fetchedAt });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unable to load air-quality data';
    return res.status(502).json({ error: message });
  } finally {
    inFlight = null;
  }
});

app.get('/api/gyms', async (_req, res) => {
  try {
    return res.json(await getGymSnapshot(process.env.CLOUDFLARE_WORKER_URL));
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unable to load ActiveSG gym capacity';
    return res.status(502).json({ error: message });
  }
});

app.listen(port, () => console.log(`FitCheck SG API listening at http://localhost:${port}`));
