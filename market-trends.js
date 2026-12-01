(() => {
  'use strict';

  const apiUrl = 'https://api.finmindtrade.com/api/v4/data';
  const holdingsImportKey = 'portfolio_tracker_tw_watchlist_holdings_imported';
  const watchlistKey = 'portfolio_tracker_tw_watchlist_v1';
  const symbolPattern = /^\d{4,6}[A-Z]?$/;
  const ranges = [
    { label: '1 週', days: 7 },
    { label: '1 月', months: 1 },
    { label: '3 月', months: 3 },
    { label: '1 年', months: 12 }
  ];
  const priceFormat = new Intl.NumberFormat('zh-TW', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const taipeiDate = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit'
  });
  const cachedHistory = new Map();
  let stockDirectory;

  function dateBefore(date, { days, months }) {
    const result = new Date(date + 'T00:00:00Z');
    if (months) {
      const day = result.getUTCDate();
      result.setUTCDate(1);
      result.setUTCMonth(result.getUTCMonth() - months);
      const endOfMonth = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0));
      result.setUTCDate(Math.min(day, endOfMonth.getUTCDate()));
    } else {
      result.setUTCDate(result.getUTCDate() - days);
    }
    return result.toISOString().slice(0, 10);
  }

  async function requestData(dataset, params = {}) {
    const url = new URL(apiUrl);
    url.search = new URLSearchParams({ dataset, ...params });
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(url, { signal: controller.signal, credentials: 'omit' });
      if (!response.ok) throw new Error('行情服務暫時無法使用，請稍後重試。');
      const payload = await response.json();
      if (payload.status !== 200 || !Array.isArray(payload.data)) {
        throw new Error('行情服務回傳異常，請稍後重試。');
      }
      return payload.data;
    } finally {
      clearTimeout(timeout);
    }
  }

  function getHistory(symbol) {
    const existing = cachedHistory.get(symbol);
    if (existing && existing.expiresAt > Date.now()) return existing.request;
    const parts = Object.fromEntries(taipeiDate.formatToParts(new Date()).map(({ type, value }) => [type, value]));
    const today = parts.year + '-' + parts.month + '-' + parts.day;
    const request = requestData('TaiwanStockPrice', {
      data_id: symbol, start_date: dateBefore(today, { months: 13 }), end_date: today
    }).then(rows => {
      const prices = new Map();
      for (const { stock_id, date, close } of rows) {
        if (stock_id === symbol && /^\d{4}-\d{2}-\d{2}$/.test(date) && date <= today && Number.isFinite(close) && close > 0) {
          prices.set(date, close);
        }
      }
      return Array.from(prices, ([date, close]) => ({ date, close })).sort((a, b) => a.date.localeCompare(b.date));
    }).catch(error => {
      cachedHistory.delete(symbol);
      throw error;
    });
    cachedHistory.set(symbol, { request, expiresAt: Date.now() + 10 * 60 * 1000 });
    return request;
  }

  function getDirectory() {
    if (!stockDirectory) {
      stockDirectory = requestData('TaiwanStockInfo').then(rows => {
        const directory = new Map();
        for (const row of rows) {
          if (!['twse', 'tpex'].includes(row.type) || !symbolPattern.test(row.stock_id) || !row.stock_name) continue;
          if (!directory.has(row.stock_id) || directory.get(row.stock_id).date <= row.date) {
            directory.set(row.stock_id, { symbol: row.stock_id, name: row.stock_name, date: row.date });
          }
        }
        if (!directory.size) throw new Error('無法讀取台股標的清單。');
        return directory;
      }).catch(error => {
        stockDirectory = undefined;
        throw error;
      });
    }
    return stockDirectory;
  }

  const styles = [
    ':host{display:block;color:var(--text-main,#203247);font-family:inherit}',
    '*{box-sizing:border-box}',
    'h3,p{margin:0}h3{font-size:15px}button,input{font:inherit;color:inherit}button,summary{touch-action:manipulation}',
    'button{cursor:pointer;background:var(--bg-sub,#eef3f8);border:0;border-radius:9px;padding:8px 11px;min-height:38px;font-weight:650;font-size:13px}',
    'button[aria-pressed="true"],button[type="submit"]{background:var(--primary,#456f95);color:white}',
    'button:disabled{opacity:.6;cursor:wait}',
    'button:focus-visible,input:focus-visible,canvas:focus-visible,summary:focus-visible{outline:2px solid var(--primary,#456f95);outline-offset:2px}',
    '.panel{background:var(--card-bg,#fff);border:1px solid var(--border,#dce5ee);border-radius:14px;padding:13px 14px}',
    '.muted{color:var(--text-muted,#536980);font-size:12px;line-height:1.5}',
    'a{color:var(--primary,#456f95)}',
    '[hidden]{display:none!important}'
  ].join('');

  class PriceTrend extends HTMLElement {
    static observedAttributes = ['symbol'];

    constructor() {
      super();
      this.attachShadow({ mode: 'open' }).innerHTML = '<style>' + styles +
        ':host{margin-bottom:14px}.ranges{display:grid;grid-template-columns:repeat(4,1fr);gap:4px;margin:10px 0}' +
        '.quote{display:flex;justify-content:space-between;align-items:end;gap:8px;flex-wrap:wrap;min-height:44px}' +
        '.price{font-size:23px;font-weight:800;font-variant-numeric:tabular-nums}.change{font-size:13px;font-weight:700}' +
        'canvas{display:block;width:100%;height:175px;touch-action:pan-y;margin:4px 0;cursor:crosshair}' +
        '.hint{display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap}.status{padding:10px 0}' +
        '</style><section class="panel" aria-label="股價走勢"><h3>股價走勢</h3>' +
        '<div class="ranges" role="group" aria-label="走勢期間"></div>' +
        '<p class="status muted" role="status"></p><button class="retry" type="button" hidden>重新讀取</button>' +
        '<div class="data" hidden><div class="quote"><div><div class="date muted"></div><div class="price"></div></div>' +
        '<p class="change"></p></div><canvas tabindex="0" aria-label="每日收盤價走勢，按左右方向鍵查看交易日"></canvas>' +
        '<div class="hint muted"><span>左右拖曳查看每日收盤</span><span>未還原收盤價 · <a href="https://finmind.github.io/tutor/TaiwanMarket/Technical/#taiwanstockprice" target="_blank" rel="noopener noreferrer">FinMind</a></span></div></div></section>';

      this.range = 2;
      const root = this.shadowRoot;
      this.canvas = root.querySelector('canvas');
      this.output = root.querySelector('.data');
      this.status = root.querySelector('.status');
      this.retry = root.querySelector('.retry');
      this.rangeButtons = ranges.map(({ label }, index) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = label;
        button.addEventListener('click', () => {
          this.range = index;
          this.applyRange();
        });
        root.querySelector('.ranges').append(button);
        return button;
      });
      this.retry.addEventListener('click', () => this.load());
      this.canvas.addEventListener('pointerdown', event => {
        if (!event.isPrimary || event.button !== 0 || !this.points?.length) return;
        this.canvas.setPointerCapture(event.pointerId);
        this.selectAt(event.clientX);
      });
      this.canvas.addEventListener('pointermove', event => {
        if (this.canvas.hasPointerCapture(event.pointerId)) this.selectAt(event.clientX);
      });
      this.canvas.addEventListener('keydown', event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) || !this.points?.length) return;
        event.preventDefault();
        const last = this.points.length - 1;
        const current = this.selected ?? last;
        const next = { ArrowLeft: current - 1, ArrowRight: current + 1, Home: 0, End: last };
        this.selected = Math.max(0, Math.min(last, next[event.key]));
        this.draw();
      });
      this.resizeObserver = new ResizeObserver(() => this.draw());
    }

    connectedCallback() {
      this.resizeObserver.observe(this.canvas);
      this.load();
    }

    disconnectedCallback() {
      this.resizeObserver.disconnect();
      this.loadToken = null;
    }

    attributeChangedCallback(name, previous, next) {
      if (this.isConnected && previous !== next) this.load();
    }

    async load() {
      const token = this.loadToken = {};
      const symbol = (this.getAttribute('symbol') || '').trim().toUpperCase();
      this.history = [];
      this.applyRange();
      this.status.textContent = '正在讀取每日收盤價…';
      this.retry.hidden = true;
      if (!symbolPattern.test(symbol)) {
        this.status.textContent = '這個標的沒有可查詢的台股代號。';
        return;
      }
      try {
        const history = await getHistory(symbol);
        if (this.loadToken !== token) return;
        this.history = history;
        this.status.textContent = history.length ? '' : '近一年沒有可顯示的收盤價。';
        this.applyRange();
      } catch {
        if (this.loadToken !== token) return;
        this.status.textContent = '目前無法讀取收盤價，請確認網路後重試。';
        this.retry.hidden = false;
      }
    }

    applyRange() {
      const last = this.history[this.history.length - 1];
      const start = last && dateBefore(last.date, ranges[this.range]);
      this.points = last ? this.history.filter(point => point.date >= start) : [];
      this.selected = null;
      this.output.hidden = !last;
      this.status.hidden = Boolean(last);
      this.rangeButtons.forEach((button, index) => {
        button.setAttribute('aria-pressed', String(index === this.range));
        button.disabled = !last;
      });
      this.draw();
    }

    selectAt(clientX) {
      const { left, width } = this.canvas.getBoundingClientRect();
      const position = (clientX - left - 8) / Math.max(1, width - 60);
      this.selected = Math.round(Math.max(0, Math.min(1, position)) * (this.points.length - 1));
      this.draw();
    }

    draw() {
      if (!this.points?.length) return;
      const points = this.points;
      const last = points[points.length - 1];
      const selected = points[this.selected ?? points.length - 1];
      const change = last.close - points[0].close;
      const changePercent = change / points[0].close * 100;
      const root = this.shadowRoot;
      const color = change > 0 ? '#b43c4b' : change < 0 ? '#1e7456' : '#456f95';
      root.querySelector('.date').textContent = selected.date + ' 收盤';
      root.querySelector('.price').textContent = 'NT$' + priceFormat.format(selected.close);
      const changeLabel = root.querySelector('.change');
      changeLabel.textContent = '期間 ' + (changePercent > 0 ? '+' : '') + changePercent.toFixed(2) + '%';
      changeLabel.style.color = color;
      this.canvas.setAttribute('aria-label', '每日收盤價走勢，可按左右方向鍵查看。' + selected.date + ' 收盤 ' + priceFormat.format(selected.close) + ' 元');

      const width = this.canvas.clientWidth;
      const height = this.canvas.clientHeight;
      if (!width || !height) return;
      const ratio = window.devicePixelRatio || 1;
      const backingWidth = Math.ceil(width * ratio);
      const backingHeight = Math.ceil(height * ratio);
      if (this.canvas.width !== backingWidth) this.canvas.width = backingWidth;
      if (this.canvas.height !== backingHeight) this.canvas.height = backingHeight;
      const ctx = this.canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const left = 8;
      const right = Math.max(left + 1, width - 52);
      const top = 12;
      const bottom = height - 23;
      const values = points.map(point => point.close);
      const min = Math.min(...values);
      const max = Math.max(...values);
      const padding = Math.max((max - min) * 0.08, min * 0.002, 0.01);
      const low = Math.max(0, min - padding);
      const high = max + padding;
      const x = index => left + (right - left) * index / Math.max(1, points.length - 1);
      const y = value => bottom - (bottom - top) * (value - low) / (high - low);
      ctx.font = '11px system-ui';
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillStyle = '#536980';
      ctx.strokeStyle = '#dce5ee';
      ctx.lineWidth = 1;
      for (let line = 0; line <= 3; line++) {
        const value = high - (high - low) * line / 3;
        const lineY = y(value);
        ctx.beginPath();
        ctx.moveTo(left, lineY);
        ctx.lineTo(right, lineY);
        ctx.stroke();
        ctx.fillText(priceFormat.format(value), right + 5, lineY, 47);
      }
      ctx.fillText(points[0].date.slice(5), left, height - 9);
      if (points.length > 1) {
        ctx.textAlign = 'right';
        ctx.fillText(last.date.slice(5), right, height - 9);
      }

      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      points.forEach((point, index) => {
        if (index === 0) ctx.moveTo(x(index), y(point.close));
        else ctx.lineTo(x(index), y(point.close));
      });
      ctx.stroke();

      const activeX = x(this.selected ?? points.length - 1);
      const activeY = y(selected.close);
      if (this.selected !== null) {
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(activeX, top);
        ctx.lineTo(activeX, bottom);
        ctx.stroke();
      }
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(activeX, activeY, 4, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  class Watchlist extends HTMLElement {
    static observedAttributes = ['data-current-holdings'];
    constructor() {
      super();
      this.attachShadow({ mode: 'open' }).innerHTML = '<style>' + styles +
        'summary{cursor:pointer;font-size:14px;font-weight:750;min-height:24px}form,.row{display:flex;gap:8px;align-items:center}' +
        'form{margin:10px 0 5px}.row{margin-top:6px}.row button:first-child{flex:1;text-align:left}' +
        'input{flex:1;min-width:0;border:1px solid var(--border,#dce5ee);border-radius:9px;padding:8px 10px;font-size:16px}' +
        '.message{min-height:18px}.rows portfolio-price-trend{margin-top:6px}' +
        '</style><details class="panel"><summary>自選追蹤 <span class="count muted"></span></summary>' +
        '<form><input aria-label="台股或 ETF 代號" placeholder="輸入代號，例如 0050" required maxlength="7" autocapitalize="characters" autocomplete="off"><button type="submit">新增</button></form>' +
        '<p class="message muted" role="status"></p><div class="rows"></div></details>';
      this.form = this.shadowRoot.querySelector('form');
      this.input = this.form.querySelector('input');
      this.submit = this.form.querySelector('button');
      this.message = this.shadowRoot.querySelector('.message');
      this.rows = this.shadowRoot.querySelector('.rows');
      this.form.addEventListener('submit', event => {
        event.preventDefault();
        this.add();
      });
      this.onStorage = event => {
        if (event.key === watchlistKey || event.key === null) this.refresh();
      };
    }

    connectedCallback() {
      this.refresh();
      window.addEventListener('storage', this.onStorage);
      this.importHoldings();
    }

    disconnectedCallback() {
      window.removeEventListener('storage', this.onStorage);
    }

    refresh() {
      try {
        const saved = JSON.parse(localStorage.getItem(watchlistKey) || '[]');
        this.items = Array.isArray(saved) ? saved.filter(item =>
          item && typeof item.symbol === 'string' && symbolPattern.test(item.symbol) && typeof item.name === 'string'
        ) : [];
      } catch {
        this.items = [];
        this.message.textContent = '無法讀取此裝置已儲存的追蹤標的。';
      }
      this.renderRows();
    }

    save(items) {
      try {
        localStorage.setItem(watchlistKey, JSON.stringify(items));
      } catch {
        this.message.textContent = '無法儲存追蹤標的，請確認瀏覽器允許本機儲存。';
        return false;
      }
      this.items = items;
      this.renderRows();
      return true;
    }

    attributeChangedCallback() {
      if (this.isConnected) this.importHoldings();
    }

    importHoldings() {
      const source = this.getAttribute('data-current-holdings');
      if (!source) return;
      try {
        if (localStorage.getItem(holdingsImportKey) === '1') return;
        const holdings = JSON.parse(source);
        if (!Array.isArray(holdings)) return;
        const current = holdings.filter(item => item && typeof item.symbol === 'string' &&
          symbolPattern.test(item.symbol) && typeof item.name === 'string');
        if (!current.length) return;

        this.refresh();
        const combined = new Map(this.items.map(item => [item.symbol, item]));
        let added = 0;
        for (const item of current) {
          if (combined.has(item.symbol)) continue;
          combined.set(item.symbol, { symbol: item.symbol, name: item.name });
          added++;
        }
        if (added && !this.save([...combined.values()])) return;

        localStorage.setItem(holdingsImportKey, '1');
        if (added) this.message.textContent = '已加入 ' + added + ' 檔目前持股。';
      } catch {
        this.message.textContent = '無法將目前持股加入自選追蹤。';
      }
    }

    async add() {
      if (this.submit.disabled) return;
      const symbol = this.input.value.normalize('NFKC').trim().toUpperCase();
      if (!symbolPattern.test(symbol)) {
        this.message.textContent = '請輸入完整代號，並保留開頭的 0。';
        return;
      }
      if (this.items.some(item => item.symbol === symbol)) {
        this.message.textContent = symbol + ' 已在自選追蹤。';
        return;
      }
      this.submit.disabled = true;
      this.message.textContent = '正在查詢代號…';
      try {
        const item = (await getDirectory()).get(symbol);
        if (!this.isConnected) return;
        if (!item) {
          this.message.textContent = '查無此上市或上櫃代號，請確認輸入。';
          return;
        }
        if (!this.items.some(existing => existing.symbol === symbol) &&
            this.save([...this.items, { symbol, name: item.name }])) {
          this.input.value = '';
          this.message.textContent = '已新增 ' + symbol + ' ' + item.name + '。';
        }
      } catch {
        if (this.isConnected) this.message.textContent = '無法查詢代號，請確認網路後重試。';
      } finally {
        this.submit.disabled = false;
      }
    }

    renderRows() {
      this.rows.replaceChildren();
      this.shadowRoot.querySelector('.count').textContent = this.items.length + ' 檔';
      if (!this.items.length) {
        const empty = document.createElement('p');
        empty.className = 'muted';
        empty.textContent = '新增代號後，即可查看個股或 ETF 的走勢。';
        this.rows.append(empty);
        return;
      }
      for (const item of this.items) {
        const row = document.createElement('div');
        row.className = 'row';
        const open = document.createElement('button');
        open.type = 'button';
        open.textContent = item.symbol + ' ' + item.name;
        open.setAttribute('aria-expanded', 'false');
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.textContent = '移除';
        remove.setAttribute('aria-label', '移除 ' + item.symbol + ' ' + item.name);
        remove.addEventListener('click', () => {
          if (this.save(this.items.filter(saved => saved.symbol !== item.symbol))) {
            this.message.textContent = '已移除 ' + item.symbol + '。';
            this.input.focus();
          }
        });
        row.append(open, remove);
        this.rows.append(row);
        open.addEventListener('click', () => {
          const previous = this.rows.querySelector('portfolio-price-trend');
          const wasOpen = open.getAttribute('aria-expanded') === 'true';
          if (previous) {
            previous.previousElementSibling.querySelector('button').setAttribute('aria-expanded', 'false');
            previous.remove();
          }
          if (!wasOpen) {
            const chart = document.createElement('portfolio-price-trend');
            chart.setAttribute('symbol', item.symbol);
            row.after(chart);
            open.setAttribute('aria-expanded', 'true');
          }
        });
      }
    }
  }

  customElements.define('portfolio-price-trend', PriceTrend);
  customElements.define('portfolio-watchlist', Watchlist);
})();
