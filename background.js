const FETCH_EVERY_MINUTES = 5;

let lastAlertTime = {};
let orbHigh = null;
let orbLow = null;
let orbSet = false;
let currentDate = null;

// ─── Fetch candles from Yahoo Finance (free, no key needed) ──────────────────
async function fetchCandles() {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/%5ENSEI?interval=5m&range=1d&includePrePost=false`;
  const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" } });
  const data = await res.json();

  const result = data?.chart?.result?.[0];
  if (!result) { console.error("Yahoo Finance: no data"); return null; }

  const timestamps = result.timestamp;
  const q = result.indicators.quote[0];

  const candles = timestamps.map((t, i) => ({
    time: new Date(t * 1000).toISOString(),
    open: q.open[i], high: q.high[i],
    low: q.low[i], close: q.close[i],
    volume: q.volume[i] || 0
  })).filter(c => c.open && c.high && c.low && c.close);

  return candles;
}

// ─── Indicators ───────────────────────────────────────────────────────────────
function calcEMA(closes, period) {
  const k = 2 / (period + 1);
  let ema = closes.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < closes.length; i++) ema = closes[i] * k + ema * (1 - k);
  return ema;
}

function calcRSI(closes, period = 14) {
  let gains = 0, losses = 0;
  for (let i = closes.length - period - 1; i < closes.length - 1; i++) {
    const diff = closes[i + 1] - closes[i];
    if (diff >= 0) gains += diff; else losses -= diff;
  }
  const avgGain = gains / period;
  const avgLoss = losses / period;
  if (avgLoss === 0) return 100;
  return 100 - 100 / (1 + avgGain / avgLoss);
}

function calcATR(candles, period = 10) {
  const trs = candles.slice(-period - 1).map((c, i, arr) => {
    if (i === 0) return c.high - c.low;
    const prev = arr[i - 1];
    return Math.max(c.high - c.low, Math.abs(c.high - prev.close), Math.abs(c.low - prev.close));
  });
  return trs.slice(1).reduce((a, b) => a + b, 0) / period;
}

function calcSupertrend(candles, factor = 3, period = 10) {
  const atr = calcATR(candles, period);
  const last = candles[candles.length - 1];
  const prev = candles[candles.length - 2];
  const midPrev = (prev.high + prev.low) / 2;
  const prevUpper = midPrev + factor * atr;
  const midLast = (last.high + last.low) / 2;
  const lowerBand = midLast - factor * atr;
  return last.close > prevUpper ? false : last.close > lowerBand;
}

function calcVWAP(candles) {
  let cumTPV = 0, cumVol = 0;
  for (const c of candles) {
    const tp = (c.high + c.low + c.close) / 3;
    cumTPV += tp * (c.volume || 1);
    cumVol += (c.volume || 1);
  }
  return cumVol === 0 ? null : cumTPV / cumVol;
}

// ─── Strategy Checkers ────────────────────────────────────────────────────────
function checkSupertrendEMA(candles) {
  const closes = candles.map(c => c.close);
  const ema9 = calcEMA(closes, 9);
  const ema21 = calcEMA(closes, 21);
  const prevCloses = closes.slice(0, -1);
  const prevEma9 = calcEMA(prevCloses, 9);
  const prevEma21 = calcEMA(prevCloses, 21);
  const supertrendBullish = calcSupertrend(candles);
  const emaBullish = ema9 > ema21;
  const justCrossed = emaBullish && !(prevEma9 > prevEma21);

  if (justCrossed && supertrendBullish) {
    return { signal: "BUY", reason: `EMA9 crossed above EMA21 & Supertrend bullish. EMA9: ${ema9.toFixed(1)}, EMA21: ${ema21.toFixed(1)}` };
  }
  if (!emaBullish && !supertrendBullish) {
    return { signal: "SELL/EXIT", reason: `EMA9 below EMA21 & Supertrend bearish. Consider exiting longs.` };
  }
  return null;
}

function checkORB(candles) {
  const now = new Date();
  const dateStr = now.toISOString().split("T")[0];
  if (currentDate !== dateStr) {
    currentDate = dateStr; orbSet = false; orbHigh = null; orbLow = null;
  }
  const todayCandles = candles.filter(c => c.time.startsWith(dateStr));
  if (todayCandles.length < 3) return null;
  if (!orbSet) {
    const orbCandles = todayCandles.slice(0, 3);
    orbHigh = Math.max(...orbCandles.map(c => c.high));
    orbLow = Math.min(...orbCandles.map(c => c.low));
    orbSet = true;
  }
  const last = candles[candles.length - 1];
  const prev = candles[candles.length - 2];
  if (prev.close <= orbHigh && last.close > orbHigh) {
    return { signal: "BUY", reason: `ORB Breakout UP! Broke ₹${orbHigh.toFixed(1)}. Target: ₹${(orbHigh + (orbHigh - orbLow)).toFixed(1)}, SL: ₹${orbLow.toFixed(1)}` };
  }
  if (prev.close >= orbLow && last.close < orbLow) {
    return { signal: "SELL", reason: `ORB Breakdown! Broke ₹${orbLow.toFixed(1)}. Target: ₹${(orbLow - (orbHigh - orbLow)).toFixed(1)}, SL: ₹${orbHigh.toFixed(1)}` };
  }
  return null;
}

function checkVWAPRSI(candles) {
  const closes = candles.map(c => c.close);
  if (closes.length < 15) return null;
  const rsi = calcRSI(closes, 14);
  const vwap = calcVWAP(candles);
  if (!vwap) return null;
  const last = candles[candles.length - 1];
  const prev = candles[candles.length - 2];
  const prevVwap = calcVWAP(candles.slice(0, -1));
  if (prev.close <= prevVwap && last.close > vwap && rsi > 50 && rsi < 70) {
    return { signal: "BUY", reason: `Crossed above VWAP ₹${vwap.toFixed(1)} & RSI=${rsi.toFixed(1)} (bullish)` };
  }
  if (prev.close >= prevVwap && last.close < vwap && rsi < 50 && rsi > 30) {
    return { signal: "SELL/EXIT", reason: `Crossed below VWAP ₹${vwap.toFixed(1)} & RSI=${rsi.toFixed(1)} (bearish)` };
  }
  return null;
}

// ─── Send Notification ────────────────────────────────────────────────────────
function sendNotification(strategy, signal, reason, price) {
  const key = `${strategy}_${signal}`;
  const now = Date.now();
  if (lastAlertTime[key] && now - lastAlertTime[key] < 15 * 60 * 1000) return;
  lastAlertTime[key] = now;
  const emoji = signal === "BUY" ? "🟢" : "🔴";
  chrome.notifications.create({
    type: "basic", iconUrl: "icons/icon128.png",
    title: `${emoji} NIFTY ${signal} - ${strategy}`,
    message: reason, priority: 2
  });
  chrome.storage.local.get("alerts", (data) => {
    const alerts = data.alerts || [];
    alerts.unshift({ time: new Date().toLocaleTimeString("en-IN"), strategy, signal, reason, price: price.toFixed(1) });
    chrome.storage.local.set({ alerts: alerts.slice(0, 20) });
  });
}

// ─── Main Loop ────────────────────────────────────────────────────────────────
async function runCheck() {
  console.log("Checking Nifty signals...");
  const candles = await fetchCandles();
  if (!candles || candles.length < 20) { console.log("Not enough data"); return; }
  const lastPrice = candles[candles.length - 1].close;
  chrome.storage.local.set({ lastPrice: lastPrice.toFixed(1), lastChecked: new Date().toLocaleTimeString("en-IN") });
  const s1 = checkSupertrendEMA(candles);
  if (s1) sendNotification("Supertrend+EMA", s1.signal, s1.reason, lastPrice);
  const s2 = checkORB(candles);
  if (s2) sendNotification("ORB", s2.signal, s2.reason, lastPrice);
  const s3 = checkVWAPRSI(candles);
  if (s3) sendNotification("VWAP+RSI", s3.signal, s3.reason, lastPrice);
  console.log("Check done. Price:", lastPrice);
}

// ─── Alarms ───────────────────────────────────────────────────────────────────
chrome.alarms.create("niftyCheck", { periodInMinutes: FETCH_EVERY_MINUTES });
chrome.alarms.onAlarm.addListener((alarm) => { if (alarm.name === "niftyCheck") runCheck(); });
chrome.runtime.onInstalled.addListener(() => runCheck());
chrome.runtime.onStartup.addListener(() => runCheck());
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.action === "runCheck") { runCheck().then(() => sendResponse({ done: true })); return true; }
});
