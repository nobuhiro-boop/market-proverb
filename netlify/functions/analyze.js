exports.handler = async function(event) {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: 'Method Not Allowed' };
  }

  // 複数のAPIを順番に試す
  async function fetchYahoo(symbol) {
    const urls = [
      `https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=5d`,
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=5d`,
    ];
    for (const url of urls) {
      try {
        const res = await fetch(url, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
            'Accept': 'application/json',
            'Accept-Language': 'en-US,en;q=0.9',
          }
        });
        if (!res.ok) continue;
        const data = await res.json();
        const result = data?.chart?.result?.[0];
        if (!result) continue;
        const meta = result.meta;
        const price = meta.regularMarketPrice;
        const prevClose = meta.chartPreviousClose || meta.regularMarketPreviousClose;
        if (!price || !prevClose) continue;
        const change = ((price - prevClose) / prevClose * 100);
        return {
          price: Math.round(price * 100) / 100,
          change: Math.round(change * 100) / 100
        };
      } catch(e) {
        continue;
      }
    }
    return null;
  }

  const symbols = {
    nikkei: '^N225',
    topix:  '1306.T',
    sp500:  '^GSPC',
    nasdaq: '^IXIC'
  };

  const fallback = {
    nikkei: { price: 38420, change: 0.72 },
    topix:  { price: 2731,  change: 0.55 },
    sp500:  { price: 5487,  change: -0.28 },
    nasdaq: { price: 17842, change: 2.10 }
  };

  try {
    const [nikkei, topix, sp500, nasdaq] = await Promise.all([
      fetchYahoo(symbols.nikkei),
      fetchYahoo(symbols.topix),
      fetchYahoo(symbols.sp500),
      fetchYahoo(symbols.nasdaq)
    ]);

    console.log('Yahoo results:', { nikkei, topix, sp500, nasdaq });

    const result = {
      nikkei: nikkei || fallback.nikkei,
      topix:  topix  || fallback.topix,
      sp500:  sp500  || fallback.sp500,
      nasdaq: nasdaq || fallback.nasdaq
    };

    return {
      statusCode: 200,
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*'
      },
      body: JSON.stringify({ type: 'market_data', data: result, source: nikkei ? 'yahoo' : 'fallback' })
    };
  } catch(error) {
    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'market_data', data: fallback, source: 'fallback' })
    };
  }
};

