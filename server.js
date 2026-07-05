// ===== Longbridge Market Data Sidecar =====
// Exposes GET /market-data?symbol=PANW.US for n8n to call over Zeabur's private network.
// Reads credentials from env: LONGBRIDGE_APP_KEY, LONGBRIDGE_APP_SECRET, LONGBRIDGE_ACCESS_TOKEN
// Always responds HTTP 200 (fail-soft) so the n8n research loop never breaks.

const express = require('express');
const { Config, QuoteContext, Period, AdjustType } = require('longbridge');

const app = express();

// Reuse one QuoteContext across requests (Longbridge rate limit: ~10 calls/sec).
// If creation fails (bad/expired token), reset so the next request retries.
function buildConfig() {
  const appKey = process.env.LONGBRIDGE_APP_KEY;
  const appSecret = process.env.LONGBRIDGE_APP_SECRET;
  const accessToken = process.env.LONGBRIDGE_ACCESS_TOKEN;
  if (!appKey || !appSecret || !accessToken) {
    throw new Error('Missing LONGBRIDGE_APP_KEY / APP_SECRET / ACCESS_TOKEN env vars');
  }
  if (typeof Config.fromApiKey === 'function') {
    return Config.fromApiKey(appKey, appSecret, accessToken);
  }
  if (typeof Config.fromEnv === 'function') {
    return Config.fromEnv();
  }
  return new Config({ appKey, appSecret, accessToken });
}

let ctxPromise = null;
function getCtx() {
  if (!ctxPromise) {
    ctxPromise = QuoteContext.new(buildConfig()).catch((err) => {
      ctxPromise = null;
      throw err;
    });
  }
  return ctxPromise;
}

function sma(closes, n) {
  if (closes.length < n) return null;
  return (closes.slice(-n).reduce((a, b) => a + b, 0) / n).toFixed(2);
}

app.get('/healthz', (_req, res) => res.send('ok'));

app.get('/market-data', async (req, res) => {
  const symbol = (req.query.symbol || '').toString().trim().toUpperCase();
  try {
    if (!symbol) throw new Error('missing ?symbol= query parameter');
    const ctx = await getCtx();

    // 1) Real-time snapshot
    const [q] = await ctx.quote([symbol]);
    if (!q) throw new Error('no quote returned (check symbol format and quote permissions)');

    // 2) ~1 trading year of daily candles for technicals
    let candles = [];
    try {
      candles = await ctx.candlesticks(symbol, Period.Day, 250, AdjustType.NoAdjust);
    } catch (e) { /* quote is still useful without candles */ }

    const closes = candles.map((c) => Number(c.close));
    const highs = candles.map((c) => Number(c.high));
    const lows = candles.map((c) => Number(c.low));

    const last = Number(q.lastDone);
    const prev = Number(q.prevClose);
    const chgPct = prev ? (((last - prev) / prev) * 100).toFixed(2) : 'n/a';
    const hi52 = highs.length ? Math.max(...highs).toFixed(2) : 'n/a';
    const lo52 = lows.length ? Math.min(...lows).toFixed(2) : 'n/a';
    const ago = (n) =>
      closes.length > n
        ? (((last - closes[closes.length - 1 - n]) / closes[closes.length - 1 - n]) * 100).toFixed(2)
        : 'n/a';

    // 3) Valuation indexes (best effort; enum coverage varies by SDK version)
    let valuation = '';
    try {
      const { CalcIndex } = require('longbridge');
      const idx = await ctx.calcIndexes(
        [symbol],
        [CalcIndex.PeTtmRatio, CalcIndex.PbRatio, CalcIndex.TotalMarketValue, CalcIndex.TurnoverRate]
      );
      if (idx && idx[0]) {
        const v = idx[0];
        valuation = `\n- P/E (TTM): ${v.peTtmRatio ?? 'n/a'} | P/B: ${v.pbRatio ?? 'n/a'} | Market Cap: ${v.totalMarketValue ?? 'n/a'} | Turnover Rate: ${v.turnoverRate ?? 'n/a'}`;
      }
    } catch (e) { /* optional extras */ }

    const market_data = [
      `Symbol: ${symbol} (source: Longbridge OpenAPI, retrieved ${new Date().toISOString()})`,
      `- Last: ${last} | Prev Close: ${prev} | Day Change: ${chgPct}%`,
      `- Open: ${q.open} | High: ${q.high} | Low: ${q.low}`,
      `- Volume: ${q.volume} | Turnover: ${q.turnover}`,
      `- 52w High: ${hi52} | 52w Low: ${lo52}`,
      `- SMA20: ${sma(closes, 20) ?? 'n/a'} | SMA50: ${sma(closes, 50) ?? 'n/a'} | SMA200: ${sma(closes, 200) ?? 'n/a'}`,
      `- 1M Change: ${ago(21)}% | 3M Change: ${ago(63)}%${valuation}`,
    ].join('\n');

    res.json({ ok: true, symbol, market_data });
  } catch (err) {
    // Fail soft: HTTP 200 with the error embedded, so the n8n loop keeps running
    res.json({
      ok: false,
      symbol,
      market_data: `Longbridge market data unavailable for ${symbol || '(no symbol)'}: ${err.message}`,
    });
  }
});

const port = process.env.PORT || 8080;
app.listen(port, () => console.log(`Longbridge sidecar listening on :${port}`));
