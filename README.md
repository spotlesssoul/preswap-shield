# PreSwap Shield

**Check a Solana token before you swap into it.**

**Live demo:** https://preswap-shield.vercel.app

PreSwap Shield is a free consumer safety checker for Solana tokens, built for the
Superteam Earn **Long Tail hackathon — Consumer Apps** track. Paste a token mint
address (or search by coin name) and get a 0–100 **market-structure risk score
at the time the data was fetched** — not a safety score and not an
investment-quality score — with every deduction explained in plain language:
liquidity depth and concentration, token age, holder base, developer holding,
honeypot flag, buy/sell flow, turnover, price violence, FDV overhang, and
GeckoTerminal trust score.

No wallet connection. No transaction. No paid services. Missing data is labelled
**unknown** and costs points — it is never treated as safe.

## Run

Requires Node.js ≥ 18. Zero dependencies.

```bash
cp .env.example .env   # optional: add a free CoinGecko Demo/Analyst key
npm test               # unit tests for the scoring engine
npm start              # serves http://127.0.0.1:3000
```

Set `HOST=0.0.0.0` and `PORT` in `.env` (or the environment) for a hosted demo.
The server loads `.env` when present; real environment variables take
precedence, which is what hosted platforms inject. The API key, if provided,
stays server-side and is never sent to the browser.

### Hosted demo (Vercel free tier, or any Node host)

- Build command: none (zero dependencies). Start command: `npm start`.
- Environment: `HOST=0.0.0.0`, `PORT` injected by the platform, optional
  `COINGECKO_API_KEY`. Do not commit a real key; `.env` is git-ignored.
- Free instances sleep after inactivity, so the first load can take about a
  minute to wake. Judges: please give the first page load a moment.

## How CoinGecko API is used

CoinGecko data is core to the product, not decoration:

| Endpoint | Use |
| --- | --- |
| `GET /search?query=...` | Lets consumers search by coin name instead of pasting a mint address. |
| `GET /coins/{id}` | Resolves a CoinGecko coin to its Solana mint (`platforms.solana`), and provides identity context: market-cap rank, categories, homepage, 7d/30d price change, ATH drawdown. |

Pool-level Solana DEX data (reserves, pool age, transactions, honeypot flag,
holders, developer holding, trust score) comes from **GeckoTerminal**, CoinGecko's
DEX data product, because CoinGecko's coin API does not expose pool-level
liquidity:

| Endpoint | Use |
| --- | --- |
| `GET /networks/solana/tokens/{address}` | Token identity, price, FDV, market cap, total reserve, 24h volume, CoinGecko coin id. |
| `GET /networks/solana/tokens/{address}/pools` | Every tracked pool: reserve, volume, price change, buys/sells, creation time. Pools where the token is only the quote asset are excluded from its own market totals. |
| `GET /networks/solana/pools/{address}/info` | Honeypot flag, holder count, developer holding %, GeckoTerminal score and verification. |

Attribution ("Data by CoinGecko & GeckoTerminal") is shown in the header, the
result disclaimer, and the footer. Free tiers only: the app works keyless, and a
free CoinGecko Demo/Analyst key (`COINGECKO_API_KEY`) only raises rate limits.

## How Solana is used

All market data is live Solana on-chain DEX data (Raydium, Orca, Pump.fun,
Meteora, …) indexed by GeckoTerminal, keyed by real mint and pool addresses.
The app is read-only: it never connects a wallet, signs, or sends a transaction.

## Scoring methodology

`lib/risk.mjs` is a pure, deterministic function over 11 checks. It starts at
100 and deducts for each risk signal; the UI lists every deduction with its
reason, so a user can disagree with the weighting and still use the evidence.
A honeypot flag caps the score at 10 regardless of other signals. Grades:
A ≥ 85, B ≥ 70, C ≥ 55, D ≥ 40, E < 40.

Two honesty mechanisms sit on top of the score:

- **Confidence (separate from risk)** measures data completeness only:
  known checks / 11, labelled High (≥ 90%), Medium (≥ 70%), or Low. A token
  can look low-risk on the signals available and still deserve low confidence.
- **Grade cap:** grade A is capped at B (84) when critical data is unknown
  (honeypot, liquidity, age, or holders) or recent price movement is extreme
  (≥ 25% in 1h, or ≥ 50% in 24h). Deep liquidity does not turn a violently
  moving meme token into an "A = safe" reading, and the UI states the cap and
  its reason next to the grade.

Unit tests in `test/risk.test.mjs` cover a healthy token, a honeypot, a
brand-new illiquid launch, missing-data handling, determinism, confidence,
and both grade-cap paths.

## Limitations — read before trusting a score

- Market-data signals only. Contract-level risks (mint/freeze authority, transfer
  tax, proxy upgradeability, LP lock verification) are **not** checked.
- A high score means "no tracked red flags", not "safe". Scams can have deep
  liquidity and many holders.
- Holder/developer/honeypot data depends on GeckoTerminal coverage; gaps are
  shown as unknown and penalised.
- Prices and reserves move; every result carries its fetch time.

## What existed before, and what was built for this track

Built during the Long Tail window (from 1 Dec 2026) as a new, distinct consumer
product. The author previously submitted two other Long Tail projects
(`solana-launch-survival` for Analytics and `solana-quantlab` for Trading).
Generic infrastructure patterns from those projects were reused and adapted:
the GeckoTerminal/CoinGecko client approach, rate-limit-aware caching, mint
address validation, and the "missing data is never safe" data-honesty rule.
The product itself — pre-swap consumer risk scoring, the scoring engine, the UI,
and this README — is new work for the Consumer Apps track. No code from the
Analytics dashboard or the Trading backtester is resubmitted here.

## Architecture

```
server.mjs          zero-dependency Node http server: static UI + JSON API
lib/upstream.mjs    CoinGecko + GeckoTerminal clients (cached, key server-side)
lib/risk.mjs        pure deterministic scoring engine
public/             consumer UI (vanilla JS/CSS, no CDN, no build step)
test/               node:test unit tests
```

API: `GET /api/check?address=<mint>`, `GET /api/search?q=<name>`,
`GET /api/resolve?id=<coingecko-id>`, `GET /api/health`.

## License

MIT. Market data by CoinGecko & GeckoTerminal; Solana is a trademark of the
Solana Foundation. Not financial advice.
