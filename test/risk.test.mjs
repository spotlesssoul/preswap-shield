import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scoreToken } from '../lib/risk.mjs';

const healthy = {
  isHoneypot: false,
  totalReserveUsd: 5_000_000,
  largestPoolSharePct: 40,
  ageDays: 400,
  holdersCount: 250000,
  developerHoldingPct: 0,
  turnoverH24: 0.4,
  buysH24: 5000,
  sellsH24: 4800,
  priceChangeH1Pct: 0.2,
  priceChangeH24Pct: 1.5,
  fdvUsd: 1.1e9,
  marketCapUsd: 1e9,
  gtScore: 92,
};

test('healthy established token scores grade A', () => {
  const r = scoreToken(healthy);
  assert.equal(r.grade, 'A');
  assert.ok(r.score >= 85);
  assert.equal(r.unknownCount, 0);
});

test('honeypot flag caps score regardless of other signals', () => {
  const r = scoreToken({ ...healthy, isHoneypot: true });
  assert.ok(r.score <= 10);
  assert.equal(r.grade, 'E');
});

test('brand-new illiquid token scores grade E', () => {
  const r = scoreToken({
    isHoneypot: null,
    totalReserveUsd: 300,
    largestPoolSharePct: 100,
    ageDays: 0.2,
    holdersCount: 12,
    developerHoldingPct: 35,
    turnoverH24: 8,
    buysH24: 30,
    sellsH24: 4,
    priceChangeH1Pct: 80,
    priceChangeH24Pct: 240,
    fdvUsd: 4e6,
    marketCapUsd: 2e5,
    gtScore: 12,
  });
  assert.equal(r.grade, 'E');
  assert.ok(r.signals.some((s) => s.id === 'liquidity' && s.status === 'critical'));
});

test('missing data is unknown and costs points, never safe', () => {
  const r = scoreToken({});
  assert.ok(r.unknownCount >= 5);
  assert.ok(r.score < 70);
  assert.ok(r.signals.every((s) => s.status !== 'good' || s.deduction === 0));
});

test('scoring is deterministic', () => {
  assert.deepEqual(scoreToken(healthy), scoreToken(healthy));
});

test('healthy token has high confidence and no grade cap', () => {
  const r = scoreToken(healthy);
  assert.equal(r.confidence.score, 100);
  assert.equal(r.confidence.label, 'High');
  assert.equal(r.gradeCap.applied, false);
  assert.match(r.scoreLabel, /not a safety score/);
});

test('missing critical data caps grade below A and lowers confidence', () => {
  // Everything known looks perfect, but honeypot/holder coverage is missing:
  // that must not read as grade A.
  const r = scoreToken({ ...healthy, isHoneypot: null, holdersCount: null });
  assert.notEqual(r.grade, 'A');
  assert.ok(r.score <= 84);
  assert.equal(r.gradeCap.maxGrade, 'B');
  assert.ok(r.gradeCap.reasons.some((reason) => reason.includes('critical data unknown')));
  assert.ok(r.confidence.score < 100);
  assert.ok(r.unknownCount >= 2);
});

test('extreme volatility caps grade below A even when liquidity is deep', () => {
  // Deep, old, widely held — but moving violently right now (meme-token case).
  const r = scoreToken({ ...healthy, priceChangeH1Pct: 30, priceChangeH24Pct: 60 });
  assert.notEqual(r.grade, 'A');
  assert.ok(r.score <= 84);
  assert.ok(r.gradeCap.reasons.some((reason) => reason.includes('extreme recent price movement')));
});

test('empty input has low confidence and every check accounted for', () => {
  const r = scoreToken({});
  assert.equal(r.confidence.label, 'Low');
  assert.equal(r.confidence.knownCount + r.unknownCount, r.confidence.totalCount);
  assert.equal(r.signals.length, 11);
});
