const form = document.getElementById('check-form');
const input = document.getElementById('query');
const button = document.getElementById('check-btn');
const statusEl = document.getElementById('status');
const resultEl = document.getElementById('result');
const suggestionsEl = document.getElementById('suggestions');
const MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

const money = (v) => v === null || v === undefined ? 'Unknown'
  : v >= 1e9 ? `$${(v / 1e9).toFixed(2)}B`
  : v >= 1e6 ? `$${(v / 1e6).toFixed(2)}M`
  : v >= 1e3 ? `$${(v / 1e3).toFixed(1)}k`
  : `$${v.toFixed(2)}`;
const price = (v) => v === null || v === undefined ? 'Unknown'
  : v >= 1 ? `$${v.toFixed(4)}` : `$${v.toPrecision(3)}`;
const ageText = (days) => days === null || days === undefined ? 'Unknown'
  : days < 1 ? `${Math.max(1, Math.round(days * 24))} hours`
  : days < 30 ? `${days.toFixed(1)} days`
  : days < 365 ? `${(days / 30.44).toFixed(1)} months`
  : `${(days / 365.25).toFixed(1)} years`;

function setStatus(text) { statusEl.textContent = text || ''; }

// Everything rendered via innerHTML below can contain upstream strings
// (token/pool/coin names from CoinGecko/GeckoTerminal). Escape them all:
// a token name is attacker-controlled data, not markup.
const escapeHtml = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));
const safeThumb = (url) => {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' ? parsed.href : '';
  } catch { return ''; }
};

async function checkMint(mint) {
  button.disabled = true;
  setStatus('Checking liquidity, holders, flow and flags…');
  try {
    const res = await fetch(`/api/check?address=${encodeURIComponent(mint)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Check failed.');
    render(data);
    setStatus('');
  } catch (err) {
    resultEl.hidden = true;
    setStatus(err.message);
  } finally {
    button.disabled = false;
  }
}

function render(data) {
  const { token, coin, risk } = data;
  resultEl.hidden = false;

  const ring = document.getElementById('score-ring');
  ring.style.setProperty('--pct', risk.score);
  ring.style.setProperty('--ring',
    risk.score >= 70 ? 'var(--ok)' : risk.score >= 55 ? 'var(--warn)' : 'var(--bad)');
  document.getElementById('score-num').textContent = risk.score;
  document.getElementById('grade').textContent = risk.grade;
  document.getElementById('unknown-note').textContent =
    risk.unknownCount ? `${risk.unknownCount} unknown signal${risk.unknownCount > 1 ? 's' : ''}` : 'all signals verified';
  document.getElementById('score-label').textContent = risk.scoreLabel || '';
  document.getElementById('confidence-line').textContent = risk.confidence
    ? `Confidence ${risk.confidence.label} (${risk.confidence.score}%) — ${risk.confidence.knownCount} of ${risk.confidence.totalCount} checks had data. Confidence measures data completeness, not safety.`
    : '';
  const capEl = document.getElementById('grade-cap-note');
  if (risk.gradeCap?.applied) {
    capEl.hidden = false;
    capEl.textContent = `Grade capped at ${risk.gradeCap.maxGrade}: ${risk.gradeCap.reasons.join('; ')}. Without the cap the score would have been ${risk.gradeCap.uncappedScore}.`;
  } else {
    capEl.hidden = true;
    capEl.textContent = '';
  }

  document.getElementById('token-title').textContent =
    `${token.name || 'Unknown token'}${token.symbol ? ` (${token.symbol})` : ''}`;
  document.getElementById('token-meta').textContent =
    `${token.address}${coin?.marketCapRank ? ` · CoinGecko rank #${coin.marketCapRank}` : ' · not listed on CoinGecko'}`;
  document.getElementById('verdict').textContent = risk.verdict;

  const facts = [
    ['Price', price(token.priceUsd)],
    ['Liquidity', money(token.totalReserveUsd)],
    ['Volume 24h', money(token.volumeH24Usd)],
    ['Market cap', money(token.marketCapUsd)],
    ['Oldest pool', ageText(data.ageDays)],
    ['Holders', data.info?.holdersCount?.toLocaleString() ?? 'Unknown'],
    ['Pools tracked', String(data.poolCount)],
    ['Largest pool share', data.largestPoolSharePct === null ? 'Unknown' : `${data.largestPoolSharePct.toFixed(0)}%`],
  ];
  document.getElementById('facts').innerHTML = facts
    .map(([k, v]) => `<div><dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd></div>`).join('');

  const knownStatuses = new Set(['good', 'ok', 'warning', 'critical', 'unknown']);
  document.getElementById('signals').innerHTML = risk.signals.map((s) => `
    <article class="signal ${knownStatuses.has(s.status) ? s.status : 'unknown'}">
      <div class="signal-head"><span>${escapeHtml(s.label)}</span>
      <span class="points">${s.deduction ? `−${escapeHtml(s.deduction)}` : '✓'}</span></div>
      <p>${escapeHtml(s.detail)}</p>
    </article>`).join('');

  document.getElementById('pools').innerHTML = data.pools.map((p) => `
    <tr><td>${escapeHtml(p.name || `${String(p.address || '').slice(0, 8)}…`)}</td><td>${escapeHtml(p.dexId || '—')}</td>
    <td>${escapeHtml(money(p.reserveUsd))}</td><td>${escapeHtml(money(p.volumeH24Usd))}</td>
    <td>${escapeHtml(p.createdAt ? ageText((Date.now() - Date.parse(p.createdAt)) / 86400000) : 'Unknown')}</td></tr>`
  ).join('') || '<tr><td colspan="5">No pools tracked.</td></tr>';

  document.getElementById('checked-at').textContent =
    new Date(data.checkedAt).toLocaleString();
  resultEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

let searchTimer = null;
input.addEventListener('input', () => {
  clearTimeout(searchTimer);
  const q = input.value.trim();
  if (MINT_RE.test(q) || q.length < 2) { suggestionsEl.hidden = true; return; }
  searchTimer = setTimeout(async () => {
    try {
      const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`);
      const data = await res.json();
      if (!data.results?.length) { suggestionsEl.hidden = true; return; }
      suggestionsEl.innerHTML = data.results.map((c) => {
        const thumb = safeThumb(c.thumb);
        return `
        <li data-id="${escapeHtml(c.id)}">${thumb ? `<img src="${escapeHtml(thumb)}" alt="">` : ''}
        <span><strong>${escapeHtml(c.name)}</strong> ${escapeHtml(c.symbol)}</span>
        <span class="rank">${c.marketCapRank ? `#${escapeHtml(c.marketCapRank)}` : ''}</span></li>`;
      }).join('');
      suggestionsEl.hidden = false;
    } catch { suggestionsEl.hidden = true; }
  }, 300);
});

suggestionsEl.addEventListener('click', async (event) => {
  const li = event.target.closest('li[data-id]');
  if (!li) return;
  suggestionsEl.hidden = true;
  setStatus('Resolving Solana mint on CoinGecko…');
  try {
    const res = await fetch(`/api/resolve?id=${encodeURIComponent(li.dataset.id)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not resolve that coin.');
    input.value = data.mint;
    await checkMint(data.mint);
  } catch (err) { setStatus(err.message); }
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  suggestionsEl.hidden = true;
  const q = input.value.trim();
  if (!q) return setStatus('Paste a Solana token address, or type a coin name to search.');
  if (MINT_RE.test(q)) return checkMint(q);
  setStatus('Pick the coin from the suggestions, or paste its Solana token address.');
});

document.querySelectorAll('.chip').forEach((chip) => {
  chip.addEventListener('click', () => {
    input.value = chip.dataset.mint;
    checkMint(chip.dataset.mint);
  });
});
