// PreSwap Shield server: static UI + JSON API. Zero dependencies.
// Binds 127.0.0.1 by default; set HOST=0.0.0.0 for a public demo.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scoreToken } from './lib/risk.mjs';
import {
  getToken, getTokenPools, getPoolInfo,
  getCoinGeckoCoin, searchCoins, getSolanaMintForCoin,
} from './lib/upstream.mjs';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
// Load .env if present (Node >= 20.12). Real environment variables win:
// loadEnvFile does not overwrite variables that are already set, which is
// what hosted demos (PORT/HOST injected by the platform) rely on.
try { process.loadEnvFile(join(ROOT, '.env')); } catch { /* no .env: keyless mode */ }
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '127.0.0.1';
const MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
};

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(payload);
}

async function handleCheck(res, address) {
  if (!MINT_RE.test(address || '')) {
    return sendJson(res, 400, {
      error: 'That does not look like a Solana token address (32–44 base58 characters).',
    });
  }

  let token;
  let pools;
  try {
    [token, pools] = await Promise.all([getToken(address), getTokenPools(address)]);
  } catch (err) {
    const status = err.status === 404 ? 404 : 502;
    return sendJson(res, status, {
      error: status === 404
        ? 'No Solana token found for that address on GeckoTerminal. Double-check the mint address.'
        : 'Market data is temporarily unavailable. Please retry in a minute.',
    });
  }

  // Pools where this token is the base asset describe its own market.
  // Quote-side pools (e.g. USDC quoted in other pairs) would inflate totals,
  // so they are only used when the token has no base pools in the fetched
  // page (stablecoins like USDC are almost always the quote asset).
  // Pools arrive sorted by 24h volume; keep that order for display and for
  // picking the main pool, because reserve-sorting promotes inflated-reserve
  // scam pools (fake name, billions in fake reserve, little real trading).
  const basePools = pools.filter((p) => p.baseTokenAddress === address);
  let marketPools = (basePools.length ? basePools : pools)
    .filter((p) => p.reserveUsd !== null);

  // A single pool cannot credibly hold more reserve than GeckoTerminal's
  // own total across all pools. Pools that claim to are inflated; drop them
  // when credible pools remain.
  if (token.totalReserveUsd) {
    const credible = marketPools.filter(
      (p) => p.reserveUsd <= token.totalReserveUsd * 1.05,
    );
    if (credible.length) marketPools = credible;
  }

  // Main pool = most active by 24h volume (flow/volatility/info source).
  const largest = marketPools[0] || null;
  const poolReserveTotal = marketPools.reduce((sum, p) => sum + (p.reserveUsd || 0), 0);
  const totalReserveUsd = token.totalReserveUsd ?? (poolReserveTotal || null);
  // Concentration = biggest credible pool reserve against the token's total
  // tracked reserve, not just the top-volume pools we fetched — otherwise a
  // token with many pools looks concentrated in whichever pool happened to
  // be in the fetched page.
  const biggestReserve = marketPools.reduce(
    (max, p) => Math.max(max, p.reserveUsd || 0), 0,
  );
  const concentrationBase = Math.max(totalReserveUsd || 0, poolReserveTotal);
  const largestPoolSharePct = marketPools.length && concentrationBase > 0
    ? Math.min(100, (biggestReserve / concentrationBase) * 100)
    : null;

  const createdTimes = marketPools
    .map((p) => (p.createdAt ? Date.parse(p.createdAt) : NaN))
    .filter(Number.isFinite);
  const ageDays = createdTimes.length
    ? (Date.now() - Math.min(...createdTimes)) / 86400000
    : null;

  const [info, coin] = await Promise.all([
    largest ? getPoolInfo(largest.address, address) : Promise.resolve(null),
    getCoinGeckoCoin(token.coingeckoCoinId),
  ]);

  const turnoverH24 = token.volumeH24Usd !== null && totalReserveUsd
    ? token.volumeH24Usd / totalReserveUsd
    : null;

  const risk = scoreToken({
    isHoneypot: info?.isHoneypot ?? null,
    totalReserveUsd,
    largestPoolSharePct,
    ageDays,
    holdersCount: info?.holdersCount ?? null,
    developerHoldingPct: info?.developerHoldingPct ?? null,
    turnoverH24,
    buysH24: largest?.buysH24 ?? null,
    sellsH24: largest?.sellsH24 ?? null,
    priceChangeH1Pct: largest?.priceChangeH1Pct ?? null,
    priceChangeH24Pct: largest?.priceChangeH24Pct ?? null,
    fdvUsd: token.fdvUsd,
    marketCapUsd: token.marketCapUsd,
    gtScore: info?.gtScore ?? null,
  });

  return sendJson(res, 200, {
    checkedAt: new Date().toISOString(),
    token,
    coin,
    info,
    ageDays,
    turnoverH24,
    largestPoolSharePct,
    pools: marketPools.slice(0, 8),
    poolCount: marketPools.length,
    risk,
    sources: ['CoinGecko API', 'GeckoTerminal API'],
  });
}

export default async function handler(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  try {
    if (url.pathname === '/api/health') {
      return sendJson(res, 200, { ok: true, service: 'preswap-shield' });
    }
    if (url.pathname === '/api/check') {
      return await handleCheck(res, url.searchParams.get('address') || '');
    }
    if (url.pathname === '/api/search') {
      const q = (url.searchParams.get('q') || '').trim();
      if (q.length < 2) return sendJson(res, 200, { results: [] });
      try {
        return sendJson(res, 200, { results: await searchCoins(q) });
      } catch {
        return sendJson(res, 502, { error: 'Search is temporarily unavailable.' });
      }
    }
    if (url.pathname === '/api/resolve') {
      const id = url.searchParams.get('id') || '';
      try {
        const mint = await getSolanaMintForCoin(id);
        if (!mint) {
          return sendJson(res, 404, {
            error: 'That coin has no Solana mint on CoinGecko. Paste a Solana token address instead.',
          });
        }
        return sendJson(res, 200, { mint });
      } catch {
        return sendJson(res, 502, { error: 'Could not resolve that coin right now.' });
      }
    }
    if (url.pathname.startsWith('/api/')) {
      return sendJson(res, 404, { error: 'Unknown API route.' });
    }

    const rel = url.pathname === '/' ? 'public/index.html' : `public${url.pathname}`;
    const filePath = normalize(join(ROOT, rel));
    if (!filePath.startsWith(join(ROOT, 'public'))) {
      res.writeHead(403); return res.end('Forbidden');
    }
    const body = await readFile(filePath);
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      // UI is same-origin only; CoinGecko suggestion thumbnails are https images.
      'content-security-policy': "default-src 'self'; img-src 'self' https:; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'",
      'content-type': MIME[extname(filePath)] || 'application/octet-stream',
    });
    return res.end(body);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' });
    return res.end('Not found');
  }
}

// Only listen when run directly (node server.mjs). On Vercel, the api/*.mjs
// functions import this handler instead; no port is bound there.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  createServer(handler).listen(PORT, HOST, () => {
    console.log(`PreSwap Shield listening on http://${HOST}:${PORT}`);
  });
}
