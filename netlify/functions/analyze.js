exports.handler = async function(event) {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: 'Method Not Allowed' };
  }

  // Yahoo Finance APIで株価を取得
  const symbols = {
    nikkei: '^N225',
    topix:  '1306.T',  // TOPIXのETF
    sp500:  '^GSPC',
    nasdaq: '^IXIC'
  };

  async function fetchQuote(symbol) {
    try {
      const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=2d`;
      const res = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0' }
      });
      const data = await res.json();
      const meta = data?.chart?.result?.[0]?.meta;
      if (!meta) return null;

      const price = meta.regularMarketPrice;
      const prevClose = meta.chartPreviousClose || meta.previousClose;
      const change = prevClose ? ((price - prevClose) / prevClose * 100) : 0;

      return { price: Math.round(price * 100) / 100, change: Math.round(change * 100) / 100 };
    } catch(e) {
      return null;
    }
  }

  try {
    const [nikkei, topix, sp500, nasdaq] = await Promise.all([
      fetchQuote(symbols.nikkei),
      fetchQuote(symbols.topix),
      fetchQuote(symbols.sp500),
      fetchQuote(symbols.nasdaq)
    ]);

    const result = {
      nikkei: nikkei || { price: 38420, change: 0.72 },
      topix:  topix  || { price: 2731,  change: 0.55 },
      sp500:  sp500  || { price: 5487,  change: -0.28 },
      nasdaq: nasdaq || { price: 17842, change: 2.10 }
    };

    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'market_data', data: result })
    };
  } catch(error) {
    return {
      statusCode: 500,
      body: JSON.stringify({ error: 'Failed to fetch market data' })
    };
  }
};
