import 'dotenv/config';

const workerUrl = process.env.CLOUDFLARE_WORKER_URL?.replace(/\/$/, '');
const secret = process.env.TELEGRAM_WEBHOOK_SECRET;

if (!workerUrl || !secret) {
  throw new Error('Set CLOUDFLARE_WORKER_URL and TELEGRAM_WEBHOOK_SECRET in .env first.');
}

const response = await fetch(workerUrl + '/api/gyms/refresh', {
  method: 'POST',
  headers: { 'X-FitCheck-Probe-Token': secret },
  signal: AbortSignal.timeout(120_000),
});
const body = await response.text();
console.log('Cloudflare gym refresh returned HTTP ' + response.status + ':');
try {
  console.log(JSON.stringify(JSON.parse(body), null, 2));
} catch {
  console.log(body.slice(0, 1500));
}
if (!response.ok) process.exitCode = 1;
