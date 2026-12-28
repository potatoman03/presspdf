// This is a continuous browser layout. Printing stays under the user's control.
const policy =
  "default-src 'none'; base-uri 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'; object-src 'none'; frame-src 'none'; connect-src 'none'";
const paperSizes = {
  a3: [1122.52, 1587.4],
  a4: [793.7, 1122.52],
  a5: [559.37, 793.7],
  letter: [816, 1056],
  legal: [816, 1344],
};
function pixels(value = '') {
  const match = /^([\d.]+)(px|mm|cm|in|pt|pc|q)?$/i.exec(value.trim());
  if (!match) return 0;
  return (
    Number(match[1]) *
    ({ px: 1, mm: 96 / 25.4, cm: 96 / 2.54, in: 96, pt: 96 / 72, pc: 16, q: 96 / 101.6 }[
      match[2]?.toLowerCase()
    ] || 1)
  );
}
function printLayout(doc) {
  let size = '',
    margins = { top: 0, left: 0, bottom: 0, right: 0 };
  function media(list) {
    if (!list?.length) return true;
    if (/(^|[,\s])print\b/i.test(list.mediaText))
      list.mediaText = list.mediaText.replace(/\bprint\b/gi, 'all');
    else if (/\bscreen\b/i.test(list.mediaText)) {
      list.mediaText = 'not all';
      return false;
    }
    return true;
  }
  for (const sheet of doc.styleSheets) {
    if (!media(sheet.media)) continue;
    for (const rule of sheet.cssRules) {
      if (rule.media) media(rule.media);
      if (rule.type !== 6 || rule.selectorText) continue;
      size = rule.style.getPropertyValue('size').toLowerCase() || size;
      for (const key of Object.keys(margins)) {
        const value = rule.style.getPropertyValue('margin-' + key);
        if (value) margins[key] = pixels(value);
      }
    }
  }
  const names = size.split(/\s+/),
    dims = names.map(pixels).filter((n) => n > 0);
  let [width, height] = paperSizes[names.find((v) => Object.hasOwn(paperSizes, v))] || paperSizes.a4;
  if (dims.length) {
    width = dims[0];
    height = dims[1] || width;
  }
  if (names.includes('landscape') && width < height) [width, height] = [height, width];
  if (![width, height].every((v) => v >= 80 && v <= 4096)) [width, height] = paperSizes.a4;
  for (const key of Object.keys(margins)) {
    const max = key === 'top' || key === 'bottom' ? height : width;
    margins[key] = Math.min(margins[key], max * 0.45);
  }
  return { width, height, ...margins };
}
export async function browserLayout(holder, source, signal) {
  const started = performance.now();
  const frame = document.createElement('iframe');
  frame.title = 'Browser layout of submitted HTML';
  frame.setAttribute('sandbox', 'allow-same-origin allow-modals');
  frame.referrerPolicy = 'no-referrer';
  frame.width = 794;
  frame.height = 1123;
  const surface = document.createElement('div');
  surface.className = 'browsersheet';
  surface.append(frame);
  const loaded = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Browser layout timed out.')), 14000);
    const cancel = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    signal.addEventListener('abort', cancel, { once: true });
    frame.addEventListener(
      'load',
      () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
        resolve();
      },
      { once: true },
    );
  });
  // The CSP comes before every byte of user input, including embedded style sheets.
  frame.srcdoc =
    '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' +
    policy +
    '"><meta name="referrer" content="no-referrer">' +
    source.replace(/^<!doctype html>/i, '');
  holder.replaceChildren(surface);
  await loaded;
  signal.throwIfAborted();
  const doc = frame.contentDocument;
  if (!doc) throw Error('Browser preview is unavailable.');
  for (const type of ['click', 'auxclick', 'submit', 'dragstart'])
    doc.addEventListener(type, (event) => event.preventDefault(), true);
  for (const link of doc.querySelectorAll('a[href]')) link.removeAttribute('href');
  const { width, height, top, left, right, bottom } = printLayout(doc);
  surface.style.aspectRatio = width + '/' + height;
  frame.style.width = Math.round(width - left - right) + 'px';
  frame.style.height = Math.round(height - top - bottom) + 'px';
  frame.style.left = (left / width) * 100 + '%';
  frame.style.top = (top / height) * 100 + '%';
  const scale = () => {
    frame.style.transform = 'scale(' + surface.clientWidth / width + ')';
  };
  scale();
  const observer = new ResizeObserver(scale);
  observer.observe(surface);
  signal.addEventListener('abort', () => observer.disconnect(), { once: true });
  doc.documentElement.getBoundingClientRect();
  await Promise.allSettled([doc.fonts.ready, ...[...doc.images].map((image) => image.decode())]);
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  signal.throwIfAborted();
  const totalHeight = doc.documentElement.scrollHeight;
  const more = totalHeight > doc.documentElement.clientHeight + 2;
  return {
    frame,
    stop: () => observer.disconnect(),
    ms: performance.now() - started,
    more,
    left,
    top,
    width,
    height,
  };
}
