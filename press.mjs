import puppeteer from 'puppeteer';
import {publish} from './output.mjs';

export * from 'puppeteer';

const watched = new WeakSet();
const printGroups = new WeakMap();
const types = new Set(['document', 'stylesheet', 'font', 'image', 'script']);

function safeName(url) {
  if (url.startsWith('data:')) return url.split(';', 1)[0].slice(0, 50);
  return url.split(/[?#]/, 1)[0].slice(0, 240);
}

async function deadline(work, timeout) {
  if (!timeout) return work;
  let timer;
  try {
    return await Promise.race([
      work,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Timed out preparing printable content')), timeout);
      })
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// Hidden tabs can suspend image decoding and media-query updates. Visible
// pages may print together. Wait for them before raising a background tab.
async function reserveTab(page, timeout) {
  const owner = page.browser();
  if (!printGroups.has(owner)) printGroups.set(owner, {tail:Promise.resolve(), active:new Set()});
  const group = printGroups.get(owner);
  const slot = Promise.withResolvers();
  let cancelled = false;
  function release() {
    cancelled = true;
    group.active.delete(slot.promise);
    slot.resolve();
  }
  const start = group.tail.then(async () => {
    if (cancelled) return;
    if (await page.evaluate(()=>document.hidden)) {
      await Promise.all(group.active);
      if (cancelled) return;
      await page.bringToFront();
    }
    if (!cancelled) group.active.add(slot.promise);
  });
  // A failed tab must not poison the queue. Its caller gets the original error.
  group.tail = start.then(()=>{},()=>{});
  try {
    await deadline(start,timeout);
    return release;
  } catch (error) {
    release();
    throw error;
  }
}

// Serialized into each frame. A successful HTTP status alone doesn't prove
// a bitmap is decodable (the same applies to CSS and data: URLs).
async function assetsReady(token) {
  const key = Symbol.for('PressPDF.printGuard');
  const previous = document[key];
  if (previous) previous.remove();
  function inventory() {
    const roots = [document], items = [];
    for (const root of roots) {
      for (const node of root.querySelectorAll('*')) {
        if (node.shadowRoot) roots.push(node.shadowRoot);
        if (node instanceof HTMLImageElement && (node.currentSrc || node.src || node.srcset ||
            node.parentElement instanceof HTMLPictureElement)) items.push(node);
      }
    }
    return {roots, items};
  }
  function checkSheets(roots) {
    for (const root of roots) {
      for (const link of root.querySelectorAll('link[rel~="stylesheet" i][href]')) {
        if (!link.disabled && (!link.media || matchMedia(link.media).matches) && !link.sheet)
          throw new Error('Stylesheet was not available: '+link.href.split(/[?#;]/)[0].slice(0,160));
      }
    }
  }
  let {roots, items} = inventory();
  if (items.some(img=>img.srcset || img.parentElement instanceof HTMLPictureElement)) {
    // A print media change can take effect before <picture> updates currentSrc.
    // Wait through source selection and re-read the DOM before starting decode.
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    ({roots, items} = inventory());
  }
  checkSheets(roots);
  const decoded = new Set();
  async function decode(img, type) {
    const lazy = img.loading === 'lazy' && !img.complete;
    const original = lazy && img.getAttribute('loading');
    if (lazy) img.loading = 'eager';
    try {
      await img.decode();
      if (!img.naturalWidth) throw new Error('No pixels');
      decoded.add(img.currentSrc || img.src);
    } catch {
      const url = img.currentSrc || img.getAttribute('src') || 'unknown';
      throw new Error(type+' could not be decoded: '+url.split(/[?#;]/)[0].slice(0,160));
    } finally {
      if (lazy && img.loading === 'eager') img.setAttribute('loading', original);
    }
  }
  await Promise.all(items.map(img=>decode(img,'Image')));
  const urls=new Set();
  function collect(value) {
    if (!value || value==='none' || !value.includes('url(')) return;
    // CSSOM serializes resolved image URLs as quoted strings.
    for (const [,raw] of value.matchAll(/url\("((?:\\.|[^"\\])*)"\)/g)) {
      const url=raw.replace(/\\(["\\])/g,'$1');
      if (!url || url.startsWith('#') || url.startsWith(location.href.split('#')[0]+'#')) continue;
      if (!decoded.has(url)) urls.add(url);
    }
  }
  function inspect(style) {
    if (style.display==='none') return;
    collect(style.backgroundImage);
    collect(style.borderImageSource);
    collect(style.listStyleImage);
    collect(style.maskImage);
    collect(style.content);
  }
  function inspectRoots(roots) {
    const imageCSS = /(?:url|image-set)\s*\(/i;
    for (const root of roots) {
      let css=false, pseudo=false;
      for (const sheet of [...root.styleSheets, ...root.adoptedStyleSheets]) {
        if (sheet.disabled) continue;
        try {
          for (const rule of sheet.cssRules) {
            if (rule.type === CSSRule.FONT_FACE_RULE) continue;
            const value=rule.cssText;
            if (rule.type===CSSRule.IMPORT_RULE) css=pseudo=true;
            if (imageCSS.test(value) || /var\(/.test(value)) {
              css=true;
              if (/:(before|after)/i.test(value)) pseudo=true;
            }
          }
        } catch {
          // Cross-origin stylesheets can be displayed without CSSOM access.
          css=pseudo=true;
        }
      }
      for (const node of root.querySelectorAll(css ? '*' : '[style],[background],image,video[poster],input[src]')) {
        if (node instanceof HTMLVideoElement && node.poster) urls.add(node.poster);
        if (node instanceof HTMLInputElement && node.type==='image' && node.src) urls.add(node.src);
        if (node instanceof SVGImageElement) {
          const href=node.href.baseVal;
          if (href && !href.startsWith('#')) urls.add(new URL(href,node.baseURI).href);
        }
        if (node instanceof Element) {
          inspect(getComputedStyle(node));
          if (pseudo) {
            inspect(getComputedStyle(node,'::before'));
            inspect(getComputedStyle(node,'::after'));
          }
        }
      }
    }
  }
  inspectRoots(roots);
  await Promise.all(Array.from(urls, async url => {
    const img=new Image();
    img.src=url;
    await decode(img,'Referenced image');
  }));
  document.documentElement.getBoundingClientRect();
  await document.fonts.ready;
  for (const font of document.fonts) {
    if (font.status==='error') throw new Error('Web font failed: '+font.family);
  }
  // Do not synthesize a print event. A page may have a stateful print handler
  // that must run exactly once. Inspect the actual print state synchronously.
  const known = new Set(urls);
  function inspectPrint() {
    try {
      const {roots, items} = inventory();
      checkSheets(roots);
      if (items.some(img => !img.complete || !img.naturalWidth || !decoded.has(img.currentSrc || img.src))) {
        guard.error = 'An image was added, changed or unavailable during print';
        return;
      }
      urls.clear();
      inspectRoots(roots);
      for (const url of urls) {
        if (!known.has(url) && !decoded.has(url)) guard.error = 'Referenced image changed during print';
      }
      document.documentElement.getBoundingClientRect();
      if (document.fonts.status !== 'loaded' || [...document.fonts].some(font=>font.status==='error'))
        guard.error = 'A font was unavailable during print';
    } catch (error) {
      guard.error = 'Could not check assets during print: ' + error.message;
    }
  }
  const guard = {token, error: null, remove() {
    window.removeEventListener('beforeprint', inspectPrint);
    if (document[key] === guard) delete document[key];
  }};
  document[key] = guard;
  window.addEventListener('beforeprint', inspectPrint, {once:true});
}

function releaseGuard(token) {
  const guard = document[Symbol.for('PressPDF.printGuard')];
  if (!guard || guard.token !== token) return 'Document changed during print';
  guard.remove();
  return guard.error;
}

// Evaluating an unloaded child frame can wait forever. Activate lazy
// iframes from their parent before entering them, starting at the top.
async function loadChildren(token) {
  const key=Symbol.for('PressPDF.lazyChildren');
  const roots=[document], frames=[], waiting=[];
  for (const root of roots) {
    for (const node of root.querySelectorAll('*')) {
      if (node.shadowRoot) roots.push(node.shadowRoot);
      if (!(node instanceof HTMLIFrameElement) || node.loading!=='lazy') continue;
      if (node.src && !node.src.startsWith('about:blank') && !node.hasAttribute('srcdoc') &&
          node.contentDocument?.URL==='about:blank') {
        waiting.push(new Promise(done=>node.addEventListener('load',()=>done(),{once:true})));
      }
      frames.push([node,node.getAttribute('loading')]);
      node.loading='eager';
    }
  }
  if (frames.length) document[key]={token,frames};
  await Promise.all(waiting);
}
function restoreChildren(token) {
  const key=Symbol.for('PressPDF.lazyChildren');
  const saved=document[key];
  if (saved?.token!==token) return;
  for (const [node,value] of saved.frames) {
    if (node.loading==='eager') node.setAttribute('loading',value);
  }
  delete document[key];
}

export function checkPage(page) {
  if (watched.has(page)) return page;
  watched.add(page);
  const failures = new Set();
  const pending = new Set();
  let media = null;
  let printing = false, sequence = 0;
  let duringPrint = false;
  const emulate = page.emulateMediaType.bind(page);
  page.emulateMediaType = async type => {
    await emulate(type);
    media = type;
  };
  function reset() {
    failures.clear();
    pending.clear();
  }
  for (const key of ['goto', 'setContent', 'reload', 'goBack', 'goForward']) {
    const original = page[key].bind(page);
    page[key] = (...args) => {
      reset();
      return original(...args);
    };
  }
  page.on('request', req => {
    if (types.has(req.resourceType())) {
      pending.add(req);
      if (duringPrint) failures.add('Resource requested during print: ' + safeName(req.url()));
    }
  });
  page.on('requestfinished', req => pending.delete(req));
  page.on('requestfailed', req => {
    if (pending.delete(req)) failures.add((req.failure()?.errorText ?? 'Load failed') + ' ' + safeName(req.url()));
  });
  page.on('response', res => {
    if (pending.has(res.request()) && res.status() >= 400)
      failures.add('HTTP ' + res.status() + ' ' + safeName(res.url()));
  });
  page.on('pageerror', error => failures.add('Script error: ' + error.message));
  const original = page.pdf.bind(page);
  page.pdf = async (options = {}) => {
    if (printing) throw new Error('Use a separate page for simultaneous PDF jobs');
    printing = true;
    const token = ++sequence;
    let frames = [], release;
    const parents = [];
    const {path, ...opts} = options;
    const timeout = opts.timeout ?? page.getDefaultTimeout();
    const start = performance.now();
    const remaining = () => timeout === 0 ? 0 : Math.max(1, timeout - (performance.now() - start));
    const assertReady = () => {
      if (failures.size) throw new Error('Cannot confirm print assets: ' + [...failures].slice(0, 5).join(', '));
    };
    try {
      assertReady();
      release = await reserveTab(page, remaining());
      if (!media) await emulate('print');
      async function loadTree(frame) {
        if (!frame.childFrames().length) return;
        parents.push(frame);
        await deadline(frame.evaluate(loadChildren,token),remaining());
        await Promise.all(frame.childFrames().map(loadTree));
      }
      await loadTree(page.mainFrame());
      if (pending.size) await page.waitForNetworkIdle({idleTime: 35, timeout: remaining()});
      const ready = () => {
        frames = page.frames();
        return Promise.all(frames.map(frame => frame.evaluate(assetsReady,token)));
      };
      await deadline(ready(), remaining());
      if (pending.size) {
        await page.waitForNetworkIdle({idleTime: 40, timeout: remaining()});
        await deadline(ready(), remaining());
      }
      assertReady();
      duringPrint = true;
      const bytes = await original({
        printBackground: true, preferCSSPageSize: true, ...opts, timeout: remaining()
      });
      duringPrint = false;
      const errors = await deadline(Promise.all(frames.map(frame=>frame.evaluate(releaseGuard,token))),remaining());
      frames = [];
      if (errors.some(Boolean)) throw new Error(errors.find(Boolean));
      assertReady();
      if (pending.size) throw new Error('Resources were still loading during print. Wait for the page to finish.');
      if (path !== undefined) await publish(path, bytes);
      return bytes;
    } finally {
      duringPrint = false;
      try {
        if (!page.isClosed()) {
          // Keep the original failure if the frame disappeared or was unloaded.
          for (const frame of frames) frame.evaluate(releaseGuard,token).catch(()=>{});
          await Promise.all(parents.filter(frame=>!frame.detached).map(frame=>frame.evaluate(restoreChildren,token)));
          if (!media) await emulate(null);
        }
      } finally {
        release?.();
        printing = false;
      }
    }
  };
  return page;
}

function wrapPages(owner) {
  if (watched.has(owner)) return owner;
  watched.add(owner);
  const open = owner.newPage.bind(owner);
  owner.newPage = async (...args) => checkPage(await open(...args));
  const pages = owner.pages.bind(owner);
  owner.pages = async (...args) => (await pages(...args)).map(checkPage);
  return owner;
}

function wrapBrowser(browser) {
  wrapPages(browser);
  for (const context of browser.browserContexts()) wrapPages(context);
  const create = browser.createBrowserContext.bind(browser);
  browser.createBrowserContext = async (...args) => wrapPages(await create(...args));
  return browser;
}

export async function launch(options = {}) {
  return wrapBrowser(await puppeteer.launch(options));
}
export async function connect(options) {
  return wrapBrowser(await puppeteer.connect(options));
}
export default new Proxy(puppeteer,{
  get(target,key) {
    if (key==='launch') return launch;
    if (key==='connect') return connect;
    return Reflect.get(target,key,target);
  }
});
