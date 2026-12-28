import { prepare, fromURL, maxBytes } from './input.mjs?v=2';
import { printWasm, previewPDF, preload } from './client.mjs';
import { browserLayout } from './browser.mjs?v=2';
import { capture } from './assist.mjs?v=3';

const $ = (id) => document.getElementById(id);
const names = { presspdf: 'PressPDF', bloodpdf: 'BloodPDF', browser: 'Browser' };
const samples = ['field-report', 'invoice', 'weather', 'ticket', 'pages', 'site'];
const siteURL = document.querySelector('link[rel="canonical"]').href;
const engines = ['presspdf', 'bloodpdf'];
const nodes = {},
  pager = document.querySelector('.pager'),
  modal = $('inspect');
const fmtSize = (n) =>
  n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB';
const time = (ms) =>
  ms < 0.1 ? '<0.1 ms' : ms < 1000 ? ms.toFixed(1) + ' ms' : (ms / 1000).toFixed(2) + ' s';
let initialized = false,
  mode = 'html',
  job,
  reader = false,
  loadingExample = 0,
  dirty = false;
let activeName = '',
  htmlAssets = false,
  urlAssets = true,
  selected,
  expanded;
const source = $('inputHTML'),
  address = $('inputURL'),
  assets = $('allowAssets');
function selectedExample() {
  if (reader) return '';
  if (mode === 'url')
    return activeName === 'site' && address.value === siteURL && urlAssets ? 'site' : '';
  return activeName !== 'site' && samples.includes(activeName) ? activeName : '';
}
function publicLink() {
  const sample = selectedExample();
  const hash = sample ? '#play/' + sample : '#play';
  $('play').dataset.route = hash;
  if (!$('play').hidden && location.hash !== hash) history.replaceState(null, '', hash);
  document.querySelectorAll('[data-go="play"]').forEach((a) => (a.href = hash));
}
function message(text) {
  $('runState').textContent = text;
}
function warning(text = '') {
  $('labWarning').textContent = text;
  $('labWarning').hidden = !text;
}
function showSize() {
  $('inputSize').textContent =
    mode === 'html'
      ? (source.value ? fmtSize(new Blob([source.value]).size) + ' · ' : '') + '⌘ / Ctrl + Enter'
      : 'HTTPS · no cookies';
}
function pane(key) {
  const article = document.createElement('article');
  article.className = 'lab-pane';
  article.id = 'pane-' + key;
  const html = key === 'browser';
  article.innerHTML = `<div class="pane-heading">
    <span class="pane-dot"></span><h2></h2><span class="lab-time"></span>
  </div>
  <div class="lab-metadata"><span class="lab-caption"></span><span class="lab-count"></span></div>
  <div class="lab-paper" aria-live="polite"></div>
  <div class="lab-actions">
    <button class="openwide" type="button"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M7 2H2v5m11-5h5v5M2 13v5h5m6 0h5v-5"/></svg>Expand</button>
    ${html ? '<button type="button" class="lab-reference" title="Open a browser print saved as PDF" disabled>Load PDF</button><button type="button" class="lab-print">Print ↗</button>' : '<a class="download-pdf">PDF ↓</a>'}
  </div>
  <div class="pane-warning" hidden></div>`;
  const q = (sel) => article.querySelector(sel);
  q('h2').textContent = names[key];
  q('.lab-caption').textContent = html ? 'HTML layout' : 'Wasm · PDF';
  q('.openwide').setAttribute('aria-label', 'Expand ' + names[key]);
  q('.openwide').onclick = () => expand(key);
  if (!html) q('a').setAttribute('aria-label', 'Download ' + names[key] + ' PDF');
  else
    q('.lab-print').onclick = () => {
      const frame = job?.web?.frame;
      if (frame?.contentWindow) {
        frame.contentWindow.focus();
        frame.contentWindow.print();
      }
    };
  $('outlets').append(article);
  nodes[key] = {
    article,
    paper: q('.lab-paper'),
    clock: q('.lab-time'),
    count: q('.lab-count'),
    wide: q('.openwide'),
    save: q('.download-pdf'),
    print: q('.lab-print'),
    reference: q('.lab-reference'),
    note: q('.pane-warning'),
  };
}
function notice(key, title, detail = '', error = false) {
  const node = nodes[key],
    box = document.createElement('div');
  box.className = 'pane-message' + (error ? ' invalid' : '');
  const strong = document.createElement('strong');
  strong.textContent = title;
  const info = document.createElement('p');
  info.textContent = detail;
  box.append(strong, info);
  if (key === 'presspdf' && error && !reader) {
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.textContent = 'Try Reader mode';
    retry.onclick = () => {
      setReader(true);
      run();
    };
    box.append(retry);
  }
  node.paper.replaceChildren(box);
  node.wide.disabled = true;
  if (error) node.article.classList.add('failed');
}
function reset(label) {
  for (const [key, node] of Object.entries(nodes)) {
    node.article.classList.remove('failed');
    node.clock.textContent = '—';
    node.count.textContent = '';
    node.note.hidden = true;
    node.note.classList.remove('assisted');
    node.note.textContent = '';
    if (node.save) {
      node.article.querySelector('.lab-caption').textContent = 'Wasm · PDF';
      node.save.removeAttribute('href');
      node.save.setAttribute('aria-disabled', 'true');
    }
    if (node.print) {
      node.print.disabled = node.reference.disabled = true;
      node.print.hidden = false;
      node.reference.textContent = 'Load PDF';
      node.article.querySelector('h2').textContent = 'Browser';
      node.article.querySelector('.lab-caption').textContent = 'HTML layout';
    }
    notice(key, label);
  }
  pager.hidden = true;
}
function busy(value) {
  $('run').hidden = value;
  $('stop').hidden = !value;
  $('outlets').setAttribute('aria-busy', String(value));
}
function cancel() {
  if (modal.open) modal.close();
  job?.controller.abort();
  job = null;
  busy(false);
}
function stopped() {
  loadingExample++;
  cancel();
  warning();
  reset('Ready to render');
  message('Stopped. Edit your input or render again.');
}
function changed() {
  loadingExample++;
  if (job?.running || !$('stop').hidden) {
    cancel();
    reset('Ready to render');
  }
  dirty = true;
  warning();
  $('example').value = '';
  activeName = '';
  message('Input changed. Render to update the previews.');
  showSize();
  publicLink();
}
function setMode(value) {
  if (mode === value) return;
  if (job?.running || !$('stop').hidden) {
    loadingExample++;
    cancel();
    reset('Ready to render');
  }
  mode = value;
  $('example').value = selectedExample();
  $('asHTML').setAttribute('aria-pressed', String(mode === 'html'));
  $('asURL').setAttribute('aria-pressed', String(mode === 'url'));
  $('htmlEntry').hidden = mode !== 'html';
  $('urlEntry').hidden = mode !== 'url';
  assets.checked = mode === 'url' ? urlAssets : htmlAssets;
  warning();
  showSize();
  publicLink();
  const field = mode === 'html' ? source : address;
  field.focus({ preventScroll: true });
  if (mode === 'url' && !field.value) message('Enter a public URL and choose Render.');
  else message('Choose Render to compare this input.');
}
function setReader(value) {
  reader = value;
  $('toggleReader').setAttribute('aria-pressed', String(reader));
}
function fresh(j) {
  return j === job && !j.signal.aborted;
}
function drawResult(key, result) {
  const node = nodes[key];
  if (result.missing) {
    node.count.textContent = 'No page ' + (job.index + 1);
    notice(key, 'No page ' + (job.index + 1), 'This document ends on page ' + result.pages + '.');
    return;
  }
  const canvas = document.createElement('canvas');
  canvas.width = result.width;
  canvas.height = result.height;
  canvas.setAttribute('aria-label', names[key] + ' PDF page ' + (job.index + 1));
  const ctx = canvas.getContext('2d', { alpha: false });
  ctx.putImageData(
    new ImageData(new Uint8ClampedArray(result.pixels.buffer), result.width, result.height),
    0,
    0,
  );
  canvas.onclick = () => expand(key);
  node.count.textContent = job.index + 1 + ' / ' + result.pages + ' · ' + fmtSize(job.files[key].size);
  node.paper.replaceChildren(canvas);
  node.wide.disabled = false;
}
function updatePager() {
  pager.hidden = job.pages <= 1;
  $('pdfIndex').textContent = 'PDF ' + (job.index + 1) + ' / ' + job.pages;
  $('pageBack').disabled = job.paging || job.index === 0;
  $('pageNext').disabled = job.paging || job.index + 1 >= job.pages;
}
async function changePage(step) {
  const j = job;
  if (!j || j.paging || j.running || j.index + step < 0 || j.index + step >= j.pages) return;
  j.index += step;
  j.paging = true;
  updatePager();
  await Promise.all(
    Object.entries(j.previews).map(async ([key, preview]) => {
      try {
        const result = await preview.getPage(j.index);
        if (fresh(j)) drawResult(key, result);
      } catch (error) {
        if (fresh(j)) notice(key, 'Preview unavailable', error.message, true);
      }
    }),
  );
  if (fresh(j)) {
    j.paging = false;
    updatePager();
    if (modal.open && (selected !== 'browser' || savedBrowser())) showLargerPDF();
  }
}
function showLargerPDF() {
  const original = nodes[selected].paper.querySelector('canvas');
  if (!original) {
    $('fullview').textContent = 'This PDF has no preview for this page.';
    return;
  }
  const canvas = document.createElement('canvas');
  canvas.width = original.width;
  canvas.height = original.height;
  canvas.getContext('2d').drawImage(original, 0, 0);
  canvas.onclick = () => $('size100').click();
  $('fullview').replaceChildren(canvas);
}
function expand(key) {
  if (!job || nodes[key].wide.disabled) return;
  selected = key;
  $('inspectTitle').textContent =
    key === 'browser' ? (savedBrowser() ? 'Saved PDF' : 'Browser layout') : names[key] + ' PDF';
  $('size100').textContent = '100%';
  $('size100').hidden = key === 'browser' && !savedBrowser();
  $('fullview').classList.remove('natural');
  if (key !== 'browser' || savedBrowser())
    document.querySelector('.inspectbar').insertBefore(pager, $('size100').parentNode);
  modal.showModal();
  if (key === 'browser' && !savedBrowser()) {
    expanded = new AbortController();
    const controller = expanded;
    browserLayout($('fullview'), job.source, controller.signal).catch((error) => {
      if (!controller.signal.aborted) $('fullview').textContent = error.message;
    });
  } else showLargerPDF();
}
async function openPDF(j, key) {
  const file = j.files[key];
  try {
    const preview = await previewPDF(file.pdf, j.signal);
    if (!fresh(j)) return;
    preview.pages = preview.first.pages;
    j.previews[key] = preview;
    j.pages = Math.max(j.pages, preview.first.pages);
    drawResult(key, preview.first);
    delete preview.first;
  } catch (error) {
    if (fresh(j)) notice(key, 'Preview unavailable', error.message + ' Use the PDF download.', true);
  }
}
async function buildPDF(j, key, retry) {
  const node = nodes[key];
  notice(key, retry ? 'Building PDF from browser layout…' : 'Rendering PDF…');
  try {
    const start = performance.now();
    const source = retry ? await capture(j.web, j.signal) : j.source;
    const prepareMs = performance.now() - start;
    const result = await printWasm(key, source, j.signal);
    if (!fresh(j)) return;
    if (result.unsupported) {
      if (key === 'presspdf' && !retry && $('allowAssist').checked) {
        j.declined = result;
        notice(key, 'Waiting for browser layout…');
        return;
      }
      notice(key, 'Unsupported HTML', result.unsupported, true);
      node.count.textContent = 'No PDF';
      return;
    }
    if (retry) {
      result.ms += retry.ms + j.web.ms + prepareMs;
      node.article.querySelector('.lab-caption').textContent = 'Browser + Wasm';
      node.note.classList.add('assisted');
      result.warning =
        'Your browser laid out this page. PressPDF saved it as page images. Native mode reported “' +
        retry.unsupported +
        '”.';
    }
    const blob = new Blob([result.pdf], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    j.signal.addEventListener('abort', () => URL.revokeObjectURL(url), { once: true });
    node.clock.textContent = time(result.ms);
    node.count.textContent = fmtSize(blob.size);
    node.save.href = url;
    node.save.removeAttribute('aria-disabled');
    node.save.download =
      key + '-' + (reader ? 'reader' : j.sample || 'document') + (retry ? '-assisted' : '') + '.pdf';
    node.note.hidden = !result.warning;
    node.note.textContent = result.warning;
    j.files[key] = { pdf: result.pdf, size: blob.size };
    notice(key, 'Drawing preview…');
  } catch (error) {
    if (fresh(j)) notice(key, 'Could not render', error.message, true);
  }
}
async function run() {
  loadingExample++;
  cancel();
  const controller = new AbortController();
  const j = (job = {
    controller,
    signal: controller.signal,
    index: 0,
    pages: 0,
    previews: {},
    files: {},
    running: true,
    sample: selectedExample(),
  });
  dirty = false;
  publicLink();
  busy(true);
  warning();
  reset('Waiting for input…');
  const url = mode === 'url',
    load = assets.checked;
  try {
    message(url ? 'Reading the public URL…' : 'Preparing HTML…');
    const raw = url
      ? await fromURL(address.value.trim(), j.signal)
      : { html: source.value, base: undefined };
    if (!fresh(j)) return;
    message(load ? 'Preparing HTML and linked assets…' : 'Preparing HTML…');
    const deadline = setTimeout(() => {
      if (fresh(j)) {
        stopped();
        warning('Input preparation took too long. Try again without linked assets.');
      }
    }, 35000);
    let input;
    try {
      input = await prepare({ ...raw, external: load, reader, signal: j.signal });
    } finally {
      clearTimeout(deadline);
    }
    if (!fresh(j)) return;
    j.source = input.source;
    j.notes = input.notes.join(' ');
    warning(j.notes);
    message('Rendering locally…');
    reset('Waiting for renderer…');
    preload();
    for (const key of engines) {
      await buildPDF(j, key);
      if (!fresh(j)) return;
    }
    try {
      notice('browser', 'Laying out HTML…');
      j.web = await browserLayout(nodes.browser.paper, j.source, j.signal);
      if (!fresh(j)) return;
      nodes.browser.clock.textContent = time(j.web.ms);
      nodes.browser.count.textContent = j.web.more ? 'Scroll for more' : 'Continuous';
      nodes.browser.print.disabled = false;
      nodes.browser.wide.disabled = false;
    } catch (error) {
      if (fresh(j)) notice('browser', 'Layout unavailable', error.message, true);
    }
    if (!fresh(j)) return;
    if (j.declined) {
      if (j.web) {
        message('Creating a browser-assisted PressPDF file…');
        await buildPDF(j, 'presspdf', j.declined);
        if (!fresh(j)) return;
      } else notice('presspdf', 'Unsupported HTML', j.declined.unsupported, true);
    }
    message('Opening the rendered PDFs…');
    await Promise.all(Object.keys(j.files).map((key) => openPDF(j, key)));
    if (!fresh(j)) return;
    const count = Object.keys(j.files).length;
    const summary = (count === 1 ? '1 PDF' : count + ' PDFs') + (j.web ? ' + browser layout' : '');
    j.summary =
      summary + ' · ' + fmtSize(new Blob([j.source]).size) + ' HTML' + (reader ? ' · Reader mode' : '');
    message(j.summary);
    nodes.browser.reference.disabled = !j.web;
    updatePager();
  } catch (error) {
    if (fresh(j)) {
      reset('No result');
      warning(error.message);
      message('Check your input and retry.');
    }
  } finally {
    if (fresh(j)) {
      j.running = false;
      busy(false);
    }
  }
}
async function loadExample(name) {
  if (!samples.includes(name)) return;
  cancel();
  const request = ++loadingExample;
  if (name === 'site') {
    setReader(false);
    setMode('url');
    urlAssets = assets.checked = true;
    address.value = siteURL;
    activeName = $('example').value = name;
    showSize();
    await run();
    return;
  }
  busy(true);
  reset('Loading example…');
  message('Reading example…');
  try {
    const res = await fetch(new URL('./examples/' + name + '.html', import.meta.url), {
      credentials: 'omit',
    });
    if (!res.ok) throw Error('Could not open the saved example.');
    const html = await res.text();
    if (request !== loadingExample) return;
    busy(false);
    setMode('html');
    source.value = html;
    source.scrollTop = 0;
    source.scrollLeft = 0;
    setReader(false);
    htmlAssets = assets.checked = false;
    activeName = name;
    $('example').value = name;
    showSize();
    await run();
  } catch (error) {
    if (request !== loadingExample) return;
    busy(false);
    warning(error.message);
    message('Paste HTML to get started.');
  }
}
async function loadFile(file) {
  if (!file) return;
  if (file.size > maxBytes || !/\.(?:html?|txt)$/i.test(file.name)) {
    warning('Choose a .html, .htm or .txt file of up to 16 MiB.');
    return;
  }
  const request = ++loadingExample;
  cancel();
  busy(true);
  warning();
  reset('Opening HTML…');
  message('Opening HTML…');
  try {
    const html = await file.text();
    if (request !== loadingExample) return;
    busy(false);
    setMode('html');
    source.value = html;
    source.scrollTop = 0;
    activeName = '';
    $('example').value = '';
    htmlAssets = assets.checked = false;
    setReader(false);
    showSize();
    await run();
  } catch (error) {
    if (request === loadingExample) {
      busy(false);
      warning(error.message);
      message('Choose another file.');
    }
  }
}
function paste(event) {
  if ($('play').hidden || modal.open || !event.clipboardData) return;
  const text = event.clipboardData.getData('text/plain'),
    rich = event.clipboardData.getData('text/html');
  const asAddress = /^https?:\/\/\S+$/i.test(text.trim());
  const raw = /<(?:!doctype|[a-z][\w:-]*)(?:\s|>|\/)/i.test(text);
  const replace =
    event.target !== source ||
    Boolean(activeName) ||
    source.value.length === 0 ||
    source.selectionEnd - source.selectionStart === source.value.length;
  if (asAddress && replace && (event.target !== address || address.value === '')) {
    event.preventDefault();
    setMode('url');
    address.value = text.trim();
    changed();
    return;
  }
  if ((raw || rich) && replace) {
    event.preventDefault();
    setMode('html');
    source.value = raw ? text : rich;
    source.scrollTop = 0;
    source.scrollLeft = 0;
    htmlAssets = assets.checked = false;
    setReader(false);
    changed();
    source.focus({ preventScroll: true });
  }
}

function savedBrowser() {
  return Boolean(job?.previews.browser);
}
async function showLayout() {
  if (!job?.web || job.paging) return;
  job.reference?.abort();
  delete job.reference;
  delete job.previews.browser;
  delete job.files.browser;
  const web = nodes.browser;
  web.article.classList.remove('failed');
  web.wide.disabled = false;
  web.article.querySelector('h2').textContent = 'Browser';
  web.article.querySelector('.lab-caption').textContent = 'HTML layout';
  web.clock.textContent = time(job.web.ms);
  web.count.textContent = job.web.more ? 'Scroll for more' : 'Continuous';
  web.reference.textContent = 'Load PDF';
  web.print.hidden = false;
  const j = job;
  web.wide.disabled = web.reference.disabled = web.print.disabled = true;
  j.web.stop();
  try {
    const next = await browserLayout(web.paper, j.source, j.signal);
    if (!fresh(j)) return;
    j.web = next;
    web.clock.textContent = time(next.ms);
    web.count.textContent = next.more ? 'Scroll for more' : 'Continuous';
    web.wide.disabled = web.reference.disabled = web.print.disabled = false;
  } catch (e) {
    if (!fresh(j)) return;
    notice('browser', 'Layout unavailable', e.message, true);
  }
  job.pages = Math.max(1, ...engines.map((k) => job.previews[k]?.pages || 0));
  if (job.index >= job.pages) {
    job.index = job.pages - 1;
    changePage(0);
  }
  updatePager();
  message(job.summary);
}
async function importPDF(file) {
  const j = job;
  if (!file || !j || !j.web || j.running || j.paging) return;
  if (!file.size || file.size > 64 * 1024 * 1024) {
    warning('Open a PDF up to 64 MiB.');
    return;
  }
  const web = nodes.browser;
  const reference = new AbortController();
  j.reference = reference;
  j.paging = true;
  updatePager();
  j.signal.addEventListener('abort', () => reference.abort(), { once: true });
  web.reference.disabled = true;
  try {
    warning(j.notes);
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!new TextDecoder().decode(bytes.slice(0, 1024)).includes('%PDF-'))
      throw Error('Choose a saved PDF file.');
    const preview = await previewPDF(bytes, reference.signal);
    if (!fresh(j) || j.reference !== reference) return;
    preview.pages = preview.first.pages;
    const picture = j.index === 0 ? preview.first : await preview.getPage(j.index);
    if (!fresh(j) || j.reference !== reference) return;
    delete preview.first;
    j.previews.browser = preview;
    j.pages = Math.max(preview.pages, j.pages);
    j.files.browser = { size: file.size };
    web.article.querySelector('h2').textContent = 'Saved PDF';
    web.article.querySelector('.lab-caption').textContent = 'Local file';
    web.reference.textContent = 'Back to layout';
    web.print.hidden = true;
    web.clock.textContent = '—';
    drawResult('browser', picture);
    updatePager();
    message(
      'Comparing a saved PDF with ' +
        engines.filter((k) => j.files[k]).length +
        ' generated ' +
        (engines.filter((k) => j.files[k]).length === 1 ? 'PDF' : 'PDFs') +
        '.',
    );
  } catch (e) {
    if (fresh(j)) {
      reference.abort();
      warning('The file could not be opened. ' + e.message);
    }
  } finally {
    if (fresh(j)) {
      web.reference.disabled = false;
      j.paging = false;
      updatePager();
    }
  }
}
const strip = $('outlets');
function highlightPane(value) {
  for (const item of document.querySelectorAll('#paneJump button')) {
    item.setAttribute('aria-pressed', String(item.dataset.view === value));
  }
}
function switchPane(value) {
  strip.classList.toggle('mini', value === 'all');
  if (value !== 'all') {
    const el = nodes[value].article;
    strip.scrollTo({ left: el.offsetLeft - nodes.presspdf.article.offsetLeft, behavior: 'instant' });
  }
  highlightPane(value);
}
function smallControls() {
  for (const item of document.querySelectorAll('#paneJump button')) {
    item.onclick = () => switchPane(item.dataset.view);
  }
  strip.addEventListener(
    'scroll',
    () => {
      if (strip.classList.contains('mini') || !strip.scrollWidth) return;
      const offset = strip.scrollLeft;
      let nearest = 'presspdf',
        dist = Infinity;
      for (const key of [...engines, 'browser']) {
        const d = Math.abs(nodes[key].article.offsetLeft - nodes.presspdf.article.offsetLeft - offset);
        if (d < dist) {
          dist = d;
          nearest = key;
        }
      }
      highlightPane(nearest);
    },
    { passive: true },
  );
}

export function start(sample) {
  if (initialized) {
    if (samples.includes(sample) && sample !== selectedExample()) loadExample(sample);
    else publicLink();
    return;
  }
  initialized = true;
  strip.replaceChildren();
  for (const key of [...engines, 'browser']) pane(key);
  smallControls();
  nodes.browser.reference.onclick = () => {
    if (savedBrowser()) showLayout();
    else $('referenceFile').click();
  };
  $('referenceFile').onchange = (e) => {
    importPDF(e.target.files[0]);
    e.target.value = '';
  };
  $('compose').onsubmit = (e) => {
    e.preventDefault();
    run();
  };
  $('stop').onclick = stopped;
  $('asHTML').onclick = () => setMode('html');
  $('asURL').onclick = () => setMode('url');
  $('inputHTML').oninput = () => {
    changed();
  };
  $('inputURL').oninput = changed;
  $('inputHTML').onfocus = () => {
    if (activeName && !dirty) source.select();
  };
  $('toggleReader').onclick = () => {
    setReader(!reader);
    if ((mode === 'html' && source.value.trim()) || (mode === 'url' && address.value.trim())) run();
  };
  $('allowAssist').onchange = () => {
    if ((mode === 'html' && source.value.trim()) || (mode === 'url' && address.value.trim())) run();
  };
  assets.onchange = () => {
    if (mode === 'html') htmlAssets = assets.checked;
    else urlAssets = assets.checked;
    publicLink();
    message('Choose Render to apply the asset setting.');
  };
  $('example').onchange = () => loadExample($('example').value);
  $('editSize').onclick = () => {
    const open = $('htmlEntry').classList.toggle('enlarged');
    $('editSize').setAttribute('aria-pressed', String(open));
    $('editSize').title = open ? 'Collapse editor' : 'Expand editor';
    $('editSize').setAttribute('aria-label', $('editSize').title);
  };
  $('erase').onclick = () => {
    stopped();
    source.value = address.value = '';
    activeName = '';
    htmlAssets = false;
    urlAssets = true;
    assets.checked = mode === 'url';
    setReader(false);
    $('example').value = '';
    publicLink();
    message('Paste HTML or a URL, or choose an example.');
    showSize();
    (mode === 'html' ? source : address).focus();
  };
  $('browse').onclick = () => $('openHTML').click();
  $('openHTML').onchange = (e) => {
    loadFile(e.target.files[0]);
    e.target.value = '';
  };
  $('compose').ondragover = (e) => {
    e.preventDefault();
    $('compose').classList.add('dragging');
  };
  $('compose').ondragleave = () => $('compose').classList.remove('dragging');
  $('compose').ondrop = (e) => {
    e.preventDefault();
    $('compose').classList.remove('dragging');
    if (e.dataTransfer.files.length) loadFile(e.dataTransfer.files[0]);
    else if (e.dataTransfer.getData('text/plain')) {
      const text = e.dataTransfer.getData('text/plain');
      if (/^https?:\/\/\S+$/i.test(text)) {
        setMode('url');
        address.value = text;
      } else {
        setMode('html');
        source.value = text;
      }
      changed();
    }
  };
  document.addEventListener('paste', paste);
  document.addEventListener('keydown', (e) => {
    if ($('play').hidden) return;
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !modal.open) {
      e.preventDefault();
      run();
    }
    if (
      modal.open &&
      (selected !== 'browser' || savedBrowser()) &&
      (e.key === 'ArrowRight' || e.key === 'ArrowLeft') &&
      !pager.hidden
    ) {
      e.preventDefault();
      changePage(e.key === 'ArrowRight' ? 1 : -1);
    }
  });
  $('pageBack').onclick = () => changePage(-1);
  $('pageNext').onclick = () => changePage(1);
  $('closeInspect').onclick = () => modal.close();
  $('size100').onclick = () => {
    const natural = $('fullview').classList.toggle('natural');
    $('size100').textContent = natural ? 'Fit' : '100%';
    $('fullview').scrollTo(0, 0);
  };
  modal.onclick = (e) => {
    if (e.target === modal) modal.close();
  };
  modal.onclose = () => {
    expanded?.abort();
    $('fullview').replaceChildren();
    document.querySelector('.resultsline').append(pager);
  };
  preload();
  loadExample(samples.includes(sample) ? sample : 'field-report');
}
