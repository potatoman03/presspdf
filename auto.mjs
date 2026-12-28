import native, {Unsupported} from './native.mjs';

// Opt-in for trusted documents. Native output is approximate. Unsupported
// markup goes to a real browser, so a job can run scripts and use the network.
export async function launch(options = {}) {
  let engine, browser, unavailable, closed = false;
  const nativeEnabled = Object.keys(options).every(k=>k==='headless') && options.headless !== false;
  const real = () => browser ??= import('./press.mjs').then(({launch})=>launch(options));
  const fast = () => engine ??= native.launch(options).catch(error=>{
    if (!(error instanceof Unsupported)) throw error;
    unavailable=error.message;
    return undefined;
  });
  function active() {
    if (closed) throw new Error('Browser is closed');
  }
  return {
    async close() {
      if (closed) return;
      closed = true;
      await Promise.all([engine,browser].filter(Boolean).map(async instance=>(await instance)?.close()));
    },
    async newPage() {
      active();
      let content, page, worker, reason, lastRenderer, pageClosed = false;
      function check() {
        active();
        if (pageClosed) throw new Error('Page is closed');
      }
      async function promote(why) {
        check();
        if (!page) {
          reason = why;
          page = (async()=>{
            const result = await (await real()).newPage();
            if (content) await result.setContent(...content);
            content = undefined;
            return result;
          })();
        }
        return page;
      }
      const api = {
        get lastRenderer() { return lastRenderer; },
        get fallbackReason() { return reason; },
        async close() {
          if (pageClosed) return;
          pageClosed = true;
          content = undefined;
          await Promise.all([page,worker].filter(Boolean).map(async p=>(await p).close()));
        },
        async setContent(html, opts = {}) {
          check();
          if (typeof html!=='string') throw new TypeError('HTML must be a string');
          lastRenderer = undefined;
          if (page) return (await page).setContent(html, opts);
          if (!nativeEnabled || Object.keys(opts).some(k=>!['waitUntil','timeout'].includes(k)) ||
              /<\s*(script|iframe|object|embed|base|video|audio|canvas|picture)\b|<link\b[^>]*stylesheet|\son\w+\s*=|@import\b/i.test(html)) {
            content = undefined;
            return (await promote('Browser content or options')).setContent(html, opts);
          }
          const instance=await fast();
          if (!instance) return (await promote(unavailable)).setContent(html,opts);
          content = [html, opts];
          worker ??= instance.newPage();
          await (await worker).setContent(html,opts);
        },
        async pdf(opts = {}) {
          check();
          lastRenderer = undefined;
          if (!page && worker) {
            try {
              const bytes = await (await worker).pdf(opts);
              lastRenderer = 'native';
              return bytes;
            } catch (error) {
              if (!(error instanceof Unsupported)) throw error;
              await promote(error.message);
            }
          }
          const bytes = await (await promote('Browser page')).pdf(opts);
          lastRenderer = 'chromium';
          return bytes;
        }
      };
      // Once promoted, stay in the same document context for all future calls.
      for (const method of ['goto','setViewport','setJavaScriptEnabled','waitForSelector','waitForFunction',
        'evaluate','evaluateHandle','addStyleTag','addScriptTag','emulateMediaType','screenshot','content']) {
        api[method] = async (...args) => (await promote(method+' requires Chromium'))[method](...args);
      }
      return api;
    }
  };
}
export default {launch};
