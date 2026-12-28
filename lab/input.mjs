import purify from './lib/purify.mjs';
import { parse, walk } from './lib/css.mjs';

export const maxBytes = 16 * 1024 * 1024;
const allowedImage = /^data:image\/(?:png|jpeg|jpg|webp|gif|bmp|svg\+xml|avif)[;,]/i;
const passiveData =
  /^data:(?:image\/(?:png|jpeg|jpg|webp|gif|bmp|svg\+xml|avif)|font\/[\w.-]+|application\/(?:font-[\w.-]+|octet-stream))[;,]/i;
const forbidden = [
  'script',
  'noscript',
  'iframe',
  'frame',
  'frameset',
  'object',
  'embed',
  'audio',
  'video',
  'track',
  'source',
  'portal',
  'canvas',
  'base',
  'template',
  'foreignObject',
  'animate',
  'animateMotion',
  'animateTransform',
  'set',
  'use',
  'image',
  'math',
  'dialog',
];
const enc = new TextEncoder();
const labelLimit = 'Choose an HTML file of 16 MiB or less.';

function publicAddress(value, base) {
  const url = new URL(value, base);
  const host = url.hostname.replace(/\.$/, '').toLowerCase();
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    !host.includes('.') ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.home.arpa') ||
    /^(?:0|10|127)\.|^169\.254\.|^172\.(?:1[6-9]|2\d|3[01])\.|^192\.168\.|^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|^(?:2(?:2[4-9]|[34]\d|5[0-5]))\./.test(
      host,
    )
  )
    throw Error('Use a public HTTPS URL without sign-in details.');
  url.hash = '';
  return url.href;
}
async function getBytes(url, limit, signal) {
  const timeout = new AbortController(),
    stop = () => timeout.abort();
  if (signal.aborted) throw signal.reason;
  const timer = setTimeout(stop, 12500);
  signal.addEventListener('abort', stop, { once: true });
  try {
    const response = await fetch(url, {
      credentials: 'omit',
      mode: 'cors',
      referrerPolicy: 'no-referrer',
      signal: timeout.signal,
    });
    if (!response.ok || !response.body) throw Error('HTTP ' + response.status);
    publicAddress(response.url);
    if (Number(response.headers.get('content-length')) > limit) throw new RangeError(labelLimit);
    const chunks = [],
      reader = response.body.getReader();
    let length = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > limit) {
        await reader.cancel();
        throw new RangeError(labelLimit);
      }
      chunks.push(value);
    }
    const mime = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    return { blob: new Blob(chunks, { type: mime }), url: response.url };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
  }
}
export async function fromURL(value, signal) {
  const url = publicAddress(/^[a-z]+:/i.test(value) ? value : 'https://' + value);
  let result;
  try {
    result = await getBytes(url, maxBytes, signal);
  } catch (e) {
    if (signal.aborted) throw signal.reason;
    if (e instanceof RangeError) throw e;
    const status = e.message?.startsWith('HTTP ') ? ' (' + e.message + ')' : '';
    throw Error(
      'This browser could not read the URL' +
        status +
        '. The site may block cross-origin requests. Open it in another tab, copy the page into HTML, or use Open file with a saved page.',
    );
  }
  const { blob } = result;
  if (blob.type && !/^(?:text\/(?:html|plain)|application\/xhtml\+xml)$/.test(blob.type))
    throw Error('This URL did not return an HTML page.');
  return { html: await blob.text(), base: result.url };
}
function toData(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
function stylesheet(text) {
  // Serialized style elements are raw text in HTML.
  return text.replace(/<\/style/gi, '<\\/style');
}
function cleanDocument(html) {
  const root = purify.sanitize(html, {
    WHOLE_DOCUMENT: true,
    RETURN_DOM: true,
    ADD_TAGS: ['link', 'style', 'title'],
    FORBID_TAGS: [...forbidden, 'meta'],
    ADD_FORBID_CONTENTS: ['dialog'],
    FORBID_ATTR: [
      'srcset',
      'sizes',
      'ping',
      'action',
      'formaction',
      'srcdoc',
      'autofocus',
      'target',
      'nonce',
      'integrity',
      'contenteditable',
      'background',
      'poster',
      'popover',
      'formtarget',
    ],
    ALLOW_UNKNOWN_PROTOCOLS: false,
    ALLOW_DATA_ATTR: false,
    FORCE_BODY: false,
  });
  if (!root || !root.querySelector('body')) throw Error('This HTML could not be parsed.');
  if (root.querySelectorAll('*').length > 25000)
    throw Error('The input exceeds 25,000 elements. Try a smaller section.');
  for (const node of root.querySelectorAll(
    'link:not([rel~="stylesheet" i]),[hidden],input[type="hidden" i]',
  ))
    node.remove();
  for (const node of root.querySelectorAll('[href]:not(a,link),[xlink\\:href],[src]:not(img)')) {
    if (!node.matches('a,link')) node.removeAttribute('href');
    node.removeAttribute('xlink:href');
    if (node.localName !== 'img') node.removeAttribute('src');
  }
  return root;
}

// Check destinations after simplification and asset replacement. A removed
// fragment can still work as a link back to the original web page.
function normalizeLinks(root, base) {
  const ids = new Set([...root.querySelectorAll('[id]')].map((target) => target.id));
  for (const anchor of root.querySelectorAll('a[href]')) {
    const href = anchor.getAttribute('href').trim();
    if (href.startsWith('#') && href.length > 1) {
      try {
        if (ids.has(decodeURIComponent(href.slice(1)))) {
          anchor.setAttribute('href', href);
          continue;
        }
      } catch {
        // A literal percent sign is allowed in a web URL.
      }
    }
    const url = href && URL.canParse(href, base) ? new URL(href, base) : null;
    if (url && /^(https?:|mailto:|tel:)$/.test(url.protocol) && !url.username && !url.password)
      anchor.setAttribute('href', url.href);
    else anchor.removeAttribute('href');
  }
}

function imageDimensions(element) {
  for (const name of ['width', 'height']) {
    const size = element.style[name].match(/^([\d.]+)px$/)?.[1] ?? element.getAttribute(name);
    const value = Math.round(Number(size));
    if (value > 0 && value <= 4096) element.setAttribute(name, value);
    else element.removeAttribute(name);
  }
}
function simplify(root) {
  const owner = root.ownerDocument;
  root.querySelector('head').replaceChildren();
  const style = owner.createElement('style');
  style.textContent =
    '@page{size:A4;margin:44px}body{margin:0;font:16px/1.5 "IBM Plex Sans",Arial,sans-serif;color:#172e2b}h1{font-size:30px}h2{font-size:23px}img{max-width:100%}table{width:100%;border-collapse:collapse;font-size:13px}th,td{border:1px solid #afc1bc;padding:5px;text-align:left}pre{white-space:pre-wrap}';
  root.querySelector('head').append(style);
  const permitted = new Set(
    'body article main section div p header footer aside h1 h2 h3 h4 h5 h6 a b strong em i u small pre code blockquote ol ul li table thead tbody tfoot tr th td br hr span img'.split(
      ' ',
    ),
  );
  for (const element of root.querySelectorAll('body,body *')) {
    if (element.matches('style,script,nav,form,button,select,textarea,svg,link,template')) {
      element.remove();
      continue;
    }
    if (!permitted.has(element.localName)) {
      element.replaceWith(...element.childNodes);
      continue;
    }
    if (element.localName === 'img') imageDimensions(element);
    for (const { name } of [...element.attributes]) {
      if (element.localName === 'img' && (name === 'width' || name === 'height')) continue;
      if (!['id', 'alt', 'src', 'href'].includes(name)) element.removeAttribute(name);
    }
  }
  root.removeAttribute('dir');
  root.removeAttribute('style');
  root.removeAttribute('class');
}

export async function prepare({ html, base, external, reader, signal }) {
  signal.throwIfAborted();
  if (!html.trim()) throw Error('Paste some HTML or select an example first.');
  if (enc.encode(html).byteLength > maxBytes) throw Error(labelLimit);
  const root = cleanDocument(html);
  const notes = new Set();
  if (/<(?:script|iframe|object|embed|canvas|video)\b/i.test(html))
    notes.add('Scripts and embedded content were left out.');
  if (reader) {
    simplify(root);
    notes.add('Reader mode simplified the content and styling for all three views.');
  }
  const cache = new Map();
  let total = 0,
    skipped = 0,
    queued = 0,
    active = 0,
    cssRefs = 0;
  const pending = [];
  async function slot(task) {
    if (active >= 5) await new Promise((resolve) => pending.push(resolve));
    active++;
    try {
      if (signal.aborted) throw signal.reason;
      return await task();
    } finally {
      active--;
      pending.shift()?.();
    }
  }
  async function resource(raw, parent, css = false) {
    if (!raw) return '';
    if (!css && (passiveData.test(raw) || raw.startsWith('#'))) return raw;
    if (!external || /^data:/i.test(raw)) {
      skipped++;
      return '';
    }
    try {
      const url = publicAddress(raw, parent);
      const key = (css ? 'css:' : 'data:') + url;
      if (!cache.has(key)) {
        if (++queued > 48 || total >= 12 * 1024 * 1024) throw Error('Asset limit');
        cache.set(
          key,
          slot(async () => {
            const result = await getBytes(url, css ? 1500000 : 5000000, signal);
            total += result.blob.size;
            if (total > 12 * 1024 * 1024) throw Error('Asset budget');
            if (css) {
              if (result.blob.type !== 'text/css' && result.blob.type !== 'text/plain')
                throw Error('Unexpected stylesheet format');
              return { base: result.url, text: await result.blob.text() };
            }
            const data = await toData(result.blob);
            if (!passiveData.test(data)) throw Error('Not an image or font');
            return data;
          }),
        );
      }
      return await cache.get(key);
    } catch (e) {
      if (signal.aborted) throw signal.reason;
      skipped++;
      return '';
    }
  }
  async function cssText(text, parent, context = 'stylesheet', depth = 0) {
    if (!/url\s*\(|@import/i.test(text)) return text;
    let tree;
    try {
      tree = parse(text, { context, positions: true, parseCustomProperty: true });
    } catch {
      return text;
    }
    const changes = [];
    walk(tree, function (node) {
      if (node.type === 'Atrule' && node.name.toLowerCase() === 'import') {
        const target = node.prelude?.children?.first;
        changes.push([
          node.loc.start.offset,
          node.loc.end.offset,
          async () => {
            if (depth >= 3 || !target?.value) {
              skipped++;
              return '';
            }
            const sheet = await resource(target.value, parent, true);
            if (!sheet) return '';
            const media = text.slice(target.loc.end.offset, node.prelude.loc.end.offset).trim();
            const nested = await cssText(sheet.text, sheet.base, 'stylesheet', depth + 1);
            return media ? '@media ' + media + '{' + nested + '}' : nested;
          },
        ]);
        return walk.skip;
      }
      if (node.type === 'Url' && !passiveData.test(node.value) && !node.value.startsWith('#')) {
        changes.push([
          node.loc.start.offset,
          node.loc.end.offset,
          async () => {
            const value = await resource(node.value, parent);
            return value ? 'url("' + value + '")' : 'none';
          },
        ]);
      }
    });
    cssRefs += changes.length;
    if (cssRefs > 1024) throw Error('Too many CSS resource references.');
    const replacements = await Promise.all(changes.map((c) => c[2]()));
    let next = 0,
      value = '';
    for (const [i, [start, end]] of changes.entries()) {
      value += text.slice(next, start) + replacements[i];
      next = end;
      if (value.length > maxBytes) throw Error(labelLimit);
    }
    if (value.length + text.length - next > maxBytes) throw Error(labelLimit);
    return value + text.slice(next);
  }
  let embedded = 0;
  const budget = (value) => {
    embedded += value.length;
    if (embedded > maxBytes)
      throw Error('Embedded resources exceed 16 MiB. Turn off linked assets or choose a smaller page.');
    return value;
  };
  const operations = [];
  for (const element of root.querySelectorAll('img,link,style,[style]')) {
    if (element.hasAttribute('style'))
      operations.push(
        cssText(element.getAttribute('style'), base, 'declarationList').then((css) =>
          element.setAttribute('style', budget(css)),
        ),
      );
    if (element.localName === 'img') {
      element.removeAttribute('loading');
      const src = element.getAttribute('src') || '';
      if (!allowedImage.test(src))
        operations.push(
          resource(src, base).then((data) => {
            if (data && allowedImage.test(data)) element.setAttribute('src', budget(data));
            else
              element.replaceWith(root.ownerDocument.createTextNode(element.getAttribute('alt') || ''));
          }),
        );
    }
    if (element.localName === 'style')
      operations.push(
        cssText(element.textContent, base).then((css) => (element.textContent = stylesheet(budget(css)))),
      );
    if (element.localName === 'link')
      operations.push(
        resource(element.getAttribute('href'), base, true).then(async (sheet) => {
          if (!sheet) {
            element.remove();
            return;
          }
          const style = root.ownerDocument.createElement('style');
          style.textContent = stylesheet(budget(await cssText(sheet.text, sheet.base)));
          if (element.hasAttribute('media')) style.setAttribute('media', element.getAttribute('media'));
          element.replaceWith(style);
        }),
      );
  }
  await Promise.all(operations);
  normalizeLinks(root, base);
  if (skipped)
    notes.add(
      skipped +
        ' linked ' +
        (skipped === 1 ? 'resource was' : 'resources were') +
        ' omitted. ' +
        (external
          ? 'The browser could not load them or reached a limit.'
          : 'Enable linked assets to try loading them.'),
    );
  if (
    !root.querySelector('body').textContent.trim() &&
    !root.querySelector('body img,body svg,body table,body hr,body input,body div,body section')
  )
    notes.add('No visible body text. The page may require JavaScript.');
  const source = '<!doctype html>\n' + root.outerHTML;
  if (enc.encode(source).length > maxBytes) throw Error(labelLimit);
  return { source, notes: [...notes] };
}
