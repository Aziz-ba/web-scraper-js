const { JSDOM } = require("jsdom");

/**
 * A small, reusable web scraper with retries and timeouts.
 *
 *   const data = await new Scraper({ url, processData, retries, timeout }).run();
 *
 * `processData` receives a parsed object (JSON responses) or a JSDOM instance
 * (HTML responses — use `dom.window.document`).
 */
class Scraper {
  constructor({ url, processData, retries = 3, timeout = 10000, headers = {} }) {
    if (!url) throw new Error("Scraper: `url` is required");
    if (typeof processData !== "function") throw new Error("Scraper: `processData` must be a function");
    Object.assign(this, { url, processData, retries, timeout, headers });
  }

  async _fetch() {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeout);
    try {
      return await fetch(this.url, {
        signal: controller.signal,
        headers: { "User-Agent": "web-scraper-js", ...this.headers },
      });
    } finally {
      clearTimeout(timer);
    }
  }

  async run() {
    let lastErr;
    let attempts = 0;
    let data;
    for (let attempt = 1; attempt <= this.retries; attempt++) {
      attempts = attempt;
      try {
        const res = await this._fetch();
        if (!res.ok) {
          const err = new Error(`HTTP ${res.status} ${res.statusText}`);
          // 4xx errors are the client's fault and won't change on retry.
          if (res.status >= 400 && res.status < 500) err.permanent = true;
          throw err;
        }
        const type = res.headers.get("content-type") || "";
        if (type.includes("application/json")) data = await res.json();
        else if (type.includes("text/html")) data = new JSDOM(await res.text());
        else data = await res.text();
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
        if (err.permanent) break;
        if (attempt < this.retries) {
          const backoff = 300 * 2 ** (attempt - 1); // 300ms, 600ms, ...
          await new Promise((r) => setTimeout(r, backoff));
        }
      }
    }
    if (lastErr) {
      throw new Error(`Scrape failed after ${attempts} attempt${attempts === 1 ? "" : "s"}: ${lastErr.message}`);
    }
    // Run outside the retry loop: a bug in processData is the caller's fault,
    // not a transient fetch failure, so it must not be retried or re-wrapped.
    return this.processData(data);
  }
}

module.exports = Scraper;
