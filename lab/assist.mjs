// Browser assistance for static documents that the standalone renderer declines.
// Keep page images lossless and put a searchable layer underneath in PressPDF.
// Only inspect the already sanitised, non-scriptable preview. Never mount a copy
// of the submitted DOM in the playground or execute it to obtain a screenshot.
const maxPages = 16;
const maxPixels = 16000000;
const maxMarkup = 16 * 1024 * 1024;
const enc = new TextEncoder();
const px = (n) => Math.round(n * 100) / 100;
const oversized =
  'This layout is too large for browser assistance. Try Reader mode or print the browser view.';

function snapshot(doc) {
  const root = doc.documentElement.cloneNode(true);
  const styles = [...doc.querySelectorAll('style')];
  for (const [i, target] of [...root.querySelectorAll('style')].entries()) {
    const sheet = styles[i].sheet;
    if (!sheet) continue;
    // The live CSSOM reflects the print media changes made by browserLayout.
    target.media = sheet.media.mediaText;
    target.textContent = [...sheet.cssRules].map((rule) => rule.cssText).join('\n');
  }
  for (const node of root.querySelectorAll('meta,base,link,script')) node.remove();
  for (const image of root.querySelectorAll('img')) image.decoding = 'sync';
  return new XMLSerializer().serializeToString(root);
}

function measure(doc, width, height) {
  const protectedBoxes = [],
    breaks = [],
    words = [];
  const originX = doc.defaultView.scrollX,
    originY = doc.defaultView.scrollY;
  for (const el of doc.body.querySelectorAll('*')) {
    const style = doc.defaultView.getComputedStyle(el);
    const before = /^(page|always|left|right)$/.test(style.breakBefore);
    const after = /^(page|always|left|right)$/.test(style.breakAfter);
    const keepWithNext = style.breakAfter.startsWith('avoid') || el.matches('h1,h2,h3,h4,h5,h6');
    const avoid = el.matches('img,svg,figure,tr') || style.breakInside.startsWith('avoid');
    if (!before && !after && !avoid && !keepWithNext) continue;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) continue;
    const y = Math.floor(rect.top + originY),
      end = Math.ceil(rect.bottom + originY);
    if (keepWithNext && el.nextElementSibling) {
      const next = el.nextElementSibling.getBoundingClientRect();
      if (next.height > 0)
        protectedBoxes.push([y, Math.ceil(next.top + originY + Math.min(30, next.height)), 0.4]);
    }
    if (before) breaks.push(y);
    if (after) breaks.push(end);
    if (avoid && rect.height < height) protectedBoxes.push([y, end, 0.5]);
  }
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  const range = doc.createRange();
  let text,
    remaining = 45000;
  while (remaining > 0 && (text = walker.nextNode())) {
    const el = text.parentElement;
    if (!text.data.trim() || el.closest('script,style,select,textarea,noscript,[hidden]')) continue;
    if (el.checkVisibility && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }))
      continue;
    const style = doc.defaultView.getComputedStyle(el);
    const size = parseFloat(style.fontSize);
    if (
      !size ||
      style.visibility !== 'visible' ||
      style.color === 'rgba(0, 0, 0, 0)' ||
      ['circle', 'disc', 'square'].includes(style.getPropertyValue('-webkit-text-security'))
    )
      continue;
    range.selectNodeContents(text);
    if (!range.getClientRects().length) continue;
    let line;
    for (const part of text.data.matchAll(/\S+/gu)) {
      if (--remaining <= 0) break;
      range.setStart(text, part.index);
      range.setEnd(text, part.index + part[0].length);
      const box = range.getBoundingClientRect();
      const x = box.left + originX,
        y = box.top + originY;
      if (box.width < 0.1 || box.height < 0.1 || y < 0 || x < 0 || x >= width || box.height > height)
        continue;
      protectedBoxes.push([Math.round(y), Math.round(y + box.height), 2]);
      // Characters unavailable in the built-in face remain visible in the image.
      const value = part[0].replace(
        /[^\x20-\x7e\u00a0-\u00ff\u2010-\u2015\u2018-\u201a\u201c\u201d\u2022\u2026\u20ac\u2190-\u2199]/gu,
        '',
      );
      if (!value || value.length > 512) continue;
      if (
        line &&
        Math.abs(line.y - y - box.height / 2) < 0.5 &&
        x >= line.x &&
        line.value.length + value.length < 512
      ) {
        line.value += ' ' + value;
      } else {
        line = { x, y: y + box.height / 2, size, value, bold: Number(style.fontWeight) >= 600 };
        words.push(line);
      }
    }
  }
  return { words, protectedBoxes, breaks: breaks.sort((a, b) => a - b) };
}

function pageEnd(layout, top, limit, height) {
  // Search the lower part of the page for a clear line. The change in
  // penalty at each edge allows overlapping cells to share a page without
  // repeatedly moving the break back to the start of the table.
  const floor = Math.max(top + 1, limit - Math.floor(height * 0.4));
  const costs = new Float64Array(limit - floor + 2);
  for (const [from, to, weight] of layout.protectedBoxes) {
    if (to <= floor || from >= limit || to - from <= 1) continue;
    costs[Math.max(0, from + 1 - floor)] += weight;
    costs[Math.min(costs.length - 1, to - floor)] -= weight;
  }
  let best = limit,
    min = Infinity,
    crossings = 0;
  for (let y = floor; y <= limit; y++) {
    crossings += costs[y - floor];
    const cost = crossings + (limit - y) / height;
    if (cost < min) {
      best = y;
      min = cost;
    }
  }
  return best;
}

function paginate(layout, total, height) {
  const pages = [];
  for (let top = 0; top < total;) {
    if (pages.length >= maxPages) throw Error(oversized);
    const forced = layout.breaks.find((y) => y > top + 1 && y < total - 1);
    const limit = Math.min(total, top + height, forced ?? Infinity);
    const end = limit < total && limit !== forced ? pageEnd(layout, top, limit, height) : limit;
    pages.push({ top, end });
    top = end;
  }
  return pages;
}

function searchLayer(words, page, paper, scale) {
  let output = '';
  for (const w of words) {
    if (w.y < page.top || w.y >= page.end) continue;
    const x = px(paper.left + w.x * scale),
      y = px(paper.top + (w.y + 0.35 * w.size - page.top) * scale);
    const escaped = w.value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
    output +=
      '<text opacity="0" x="' +
      x +
      '" y="' +
      y +
      '" font-size="' +
      px(w.size * scale) +
      '"' +
      (w.bold ? ' font-weight="bold"' : '') +
      '>' +
      escaped +
      '</text>';
  }
  return output
    ? '<div><svg width="' +
        paper.width +
        '" height="' +
        paper.height +
        '" viewBox="0 0 ' +
        paper.width +
        ' ' +
        paper.height +
        '">' +
        output +
        '</svg></div>'
    : '';
}

// Some browsers add EXIF or profile metadata to a fresh unrotated sRGB
// canvas. PressPDF rejects both. Keep the lossless pixel data unchanged,
// and only strip metadata on the canvas we just painted.
function canvasPNG(canvas) {
  const encoded = canvas.toDataURL('image/png');
  const prefix = 'data:image/png;base64,';
  if (!encoded.startsWith(prefix)) throw Error(oversized);
  const bytes = atob(encoded.slice(prefix.length));
  let keep = 0,
    output = '';
  for (let pos = 8; pos + 12 <= bytes.length;) {
    const length =
      bytes.charCodeAt(pos) * 0x1000000 +
      (bytes.charCodeAt(pos + 1) << 16) +
      (bytes.charCodeAt(pos + 2) << 8) +
      bytes.charCodeAt(pos + 3);
    const tag = bytes.slice(pos + 4, pos + 8);
    if (tag === 'iCCP' || tag === 'eXIf') {
      output += bytes.slice(keep, pos);
      keep = pos + length + 12;
    }
    pos += 12 + length;
  }
  return keep ? prefix + btoa(output + bytes.slice(keep)) : encoded;
}

async function paint(xml, paper, view, page, scale, canvas, signal) {
  const picture = new Image();
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
    view.width +
    '" height="' +
    view.height +
    '" viewBox="0 ' +
    page.top +
    ' ' +
    view.width +
    ' ' +
    view.height +
    '"><foreignObject width="' +
    view.client +
    '" height="' +
    view.full +
    '" overflow="visible">' +
    xml +
    '</foreignObject></svg>';
  picture.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  try {
    await picture.decode();
    signal.throwIfAborted();
    const ctx = canvas.getContext('2d', { alpha: false, colorSpace: 'srgb' });
    ctx.save();
    ctx.scale(canvas.width / paper.width, canvas.height / paper.height);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, paper.width, paper.height);
    ctx.beginPath();
    ctx.rect(paper.left, paper.top, view.width * scale, (page.end - page.top) * scale);
    ctx.clip();
    const draw = () =>
      ctx.drawImage(picture, paper.left, paper.top, view.width * scale, view.height * scale);
    draw();
    if (view.hasImages) {
      // The SVG can finish decoding before its nested data images. Force
      // the first draw to paint, then allow a full frame before copying it.
      ctx.getImageData(0, 0, 1, 1);
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      signal.throwIfAborted();
      ctx.fillRect(0, 0, paper.width, paper.height);
      draw();
    }
    ctx.restore();
    return canvasPNG(canvas);
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    throw Error('This browser could not copy the layout into a PDF. Try Reader mode or Print.', {
      cause: error,
    });
  }
}

export async function capture(web, signal) {
  signal.throwIfAborted();
  const doc = web.frame.contentDocument,
    root = doc.documentElement;
  const client = root.clientWidth,
    width = Math.max(client, root.scrollWidth),
    full = root.scrollHeight;
  const scale = client / width,
    height = Math.floor(root.clientHeight / scale);
  if (
    !(client > 0 && full > 0 && height > 0) ||
    full > maxPages * height ||
    width > 8192 ||
    height > 8192
  )
    throw Error(oversized);
  const view = { client, width, height, full };
  const layout = measure(doc, width, height);
  const pages = paginate(layout, full, height);
  const xml = snapshot(doc);
  view.hasImages = /data:image/i.test(xml);
  const ratio = Math.min(2, Math.sqrt(maxPixels / (web.width * web.height * pages.length)));
  if (ratio < 0.85) throw Error(oversized);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(web.width * ratio);
  canvas.height = Math.round(web.height * ratio);
  const area = 'width:' + px(web.width - 0.5) + 'px;height:' + px(web.height - 1) + 'px';
  const css =
    '<style>@page{size:' +
    px(web.width) +
    'px ' +
    px(web.height) +
    'px;margin:0}body{margin:0;font:14px/1 "IBM Plex Sans"}section{position:relative;' +
    area +
    '}.next{break-before:page}img,svg{display:block;' +
    area +
    '}div{position:absolute;left:0px;top:0px;' +
    area +
    '}</style>';
  let html = css;
  try {
    for (const [index, page] of pages.entries()) {
      signal.throwIfAborted();
      const image = await paint(xml, web, view, page, scale, canvas, signal);
      const layer = searchLayer(layout.words, page, web, scale);
      html +=
        (index ? '<section class="next">' : '<section>') +
        layer +
        '<div><img src="' +
        image +
        '"></div></section>';
      if (html.length > maxMarkup) throw Error(oversized);
    }
    if (enc.encode(html).byteLength > maxMarkup) throw Error(oversized);
    return html;
  } finally {
    canvas.width = canvas.height = 0;
  }
}
