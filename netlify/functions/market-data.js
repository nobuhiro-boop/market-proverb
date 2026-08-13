// ============================================================
//  market-data.js  —  相場データ取得プロキシ（Netlify Function）
// ------------------------------------------------------------
//  ブラウザから金融データAPIを直接叩くと CORS で弾かれるため、
//  サーバー側（この関数）で取得してから JSON を返す。
//
//  データ元: Yahoo Finance chart API（APIキー・登録不要）
//    ※ Stooq は 2026年時点で JavaScript proof-of-work による
//      ボット検証が入り、サーバー側 fetch では CSV を取得できない
//      ため採用していない。
//
//  エンドポイント:  GET /.netlify/functions/market-data
//  レスポンス:
//    {
//      updatedAt: "2026-08-13T04:00:00.000Z",
//      source: "yahoo",
//      indices: { nikkei:{price,change,ok}, topix:…, sp500:…, nasdaq:… },
//      stocks:  [ { code, name, price, change, ok }, … ],
//      failed:  ["6758.T", …]
//    }
//
//  重要: データが取れなかった銘柄は ok:false で返す。
//        ダミー値・固定値は一切返さない（画面側で「取得失敗」を表示）。
// ============================================================

const INDEX_SYMBOLS = {
  nikkei: '^N225',   // 日経平均株価
  // TOPIX は Yahoo に現物指数のシンボルが無いため、円建てTOPIX先物（CME）を使用。
  // ETF（1306.T）と違い、指数と同じ水準（4,000台）の値が得られる。
  topix:  'TPY=F',
  sp500:  '^GSPC',   // S&P 500
  nasdaq: '^IXIC',   // NASDAQ 総合
};

// 東証 主要20銘柄（index.html の TOPIX_STOCKS と同一）
const TOPIX_STOCKS = [
  { code: '7203.T', name: 'トヨタ自動車' },
  { code: '6758.T', name: 'ソニーグループ' },
  { code: '6861.T', name: 'キーエンス' },
  { code: '8306.T', name: '三菱UFJ' },
  { code: '9432.T', name: 'NTT' },
  { code: '6501.T', name: '日立製作所' },
  { code: '7974.T', name: '任天堂' },
  { code: '4063.T', name: '信越化学' },
  { code: '8035.T', name: '東京エレクトロン' },
  { code: '9984.T', name: 'ソフトバンクG' },
  { code: '6098.T', name: 'リクルートHD' },
  { code: '4519.T', name: '中外製薬' },
  { code: '7267.T', name: 'ホンダ' },
  { code: '6367.T', name: 'ダイキン工業' },
  { code: '4661.T', name: 'オリエンタルランド' },
  { code: '8058.T', name: '三菱商事' },
  { code: '6902.T', name: 'デンソー' },
  { code: '4568.T', name: '第一三共' },
  { code: '6594.T', name: '日本電産（ニデック）' },
  { code: '3382.T', name: 'セブン＆アイ' },
];

const HOSTS = ['query1.finance.yahoo.com', 'query2.finance.yahoo.com'];

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
           '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

/**
 * 1銘柄ぶんの終値・前日比を取得する。
 * query1 が落ちていた場合は query2 に自動フォールバック。
 * 取得できなければ null（＝呼び出し側で ok:false 扱い）。
 */
async function fetchQuote(symbol) {
  let lastErr = null;

  for (const host of HOSTS) {
    try {
      const url = `https://${host}/v8/finance/chart/` +
                  `${encodeURIComponent(symbol)}?interval=1d&range=5d`;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);

      let res;
      try {
        res = await fetch(url, {
          signal: controller.signal,
          headers: { 'User-Agent': UA, 'Accept': 'application/json' },
        });
      } finally {
        clearTimeout(timer);
      }

      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      const json = await res.json();
      const meta = json?.chart?.result?.[0]?.meta;
      if (!meta) throw new Error('no meta');

      const price = meta.regularMarketPrice;
      const prev  = meta.chartPreviousClose ?? meta.previousClose;

      if (typeof price !== 'number' || typeof prev !== 'number' || prev === 0) {
        throw new Error('no price');
      }

      return {
        price:  Math.round(price * 100) / 100,
        change: Math.round(((price - prev) / prev) * 10000) / 100,
        ok: true,
      };
    } catch (e) {
      lastErr = e;
      // 次のホストで再試行
    }
  }

  console.warn(`[market-data] ${symbol} 取得失敗: ${lastErr && lastErr.message}`);
  return null;
}

/**
 * Yahoo 側のレート制限を避けるため、同時実行数を絞って処理する。
 */
async function mapWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;

  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const i = cursor++;
      results[i] = await worker(items[i], i);
    }
  });

  await Promise.all(runners);
  return results;
}

exports.handler = async function (event) {
  // CORS プリフライト（同一オリジン運用なら通常呼ばれない）
  if (event.httpMethod === 'OPTIONS') {
    return {
      statusCode: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      },
      body: '',
    };
  }

  try {
    const indexKeys = Object.keys(INDEX_SYMBOLS);

    // 指数4件 + 個別株20件 = 計24リクエストを同時4本までで処理
    const targets = [
      ...indexKeys.map(k => ({ kind: 'index', key: k, symbol: INDEX_SYMBOLS[k] })),
      ...TOPIX_STOCKS.map(s => ({ kind: 'stock', key: s.code, symbol: s.code, name: s.name })),
    ];

    const quotes = await mapWithConcurrency(targets, 4, t => fetchQuote(t.symbol));

    const indices = {};
    const stocks  = [];
    const failed  = [];

    targets.forEach((t, i) => {
      const q = quotes[i];

      if (!q) {
        failed.push(t.symbol);
        if (t.kind === 'index') {
          indices[t.key] = { price: null, change: null, ok: false };
        } else {
          stocks.push({ code: t.key, name: t.name, price: null, change: null, ok: false });
        }
        return;
      }

      if (t.kind === 'index') {
        indices[t.key] = q;
      } else {
        stocks.push({ code: t.key, name: t.name, ...q });
      }
    });

    return {
      statusCode: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        // 同じデータを何度も取りに行かないよう60秒キャッシュ
        'Cache-Control': 'public, max-age=60',
        'Access-Control-Allow-Origin': '*',
      },
      body: JSON.stringify({
        updatedAt: new Date().toISOString(),
        source: 'yahoo',
        indices,
        stocks,
        failed,
      }),
    };
  } catch (e) {
    console.error('[market-data] 致命的エラー:', e);
    return {
      statusCode: 502,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ error: 'market data unavailable', detail: String(e && e.message) }),
    };
  }
};
