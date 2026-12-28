'use strict';
function init(DATA) {
  const $ = (id) => document.getElementById(id),
    fmt = (n) => Number(n).toLocaleString('en-US'),
    esc = (s) =>
      String(s)
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;');
  const titles = {
    direct: 'Puppeteer',
    checked: 'PressPDF checked',
    native: 'PressPDF native',
    decoded: 'Chromium + decode',
    blood: 'BloodPDF',
    preloaded: 'Checked + preload',
  };
  const notes = {
    wiki: [
      'Live web  /  Marie Curie',
      'Four missing pictures',
      'Plain Puppeteer left four empty frames on page 7. PressPDF waited for the images. Chromium with explicit image decoding produced the same result.',
      '7 → 24',
      'Image draws in the 24-page PDF on the first run.',
      'Both used Chromium. Across three runs, plain Puppeteer printed 7, 7 and 8 images. Checked mode printed 24 each time.',
      'checked',
    ],
    'weather__2012-01': [
      'Data export  /  Seattle',
      'The numbers match. The type changed.',
      'The chart and all 31 rows are intact. Look at the heading weight and table columns. The native print uses different text metrics.',
      '48 / 48',
      'Source charts preserved pixel for pixel in native PDFs.',
      'We compared all 1,461 rows with the source HTML. This test repeats one layout with different data.',
      'native',
    ],
    print__invoice: [
      'Print design  /  WeasyPrint',
      'The invoice needed Chromium',
      'The native parser refused the address element. Automatic mode switched to checked Chromium. The print then matched the reference, including fonts, table lines and footer.',
      '1 / 1',
      'Reference page matched at 144 dpi.',
      'Choose BloodPDF in either menu to see how its native engine printed this invoice.',
      'checked',
    ],
    mail__billing: [
      'Transactional email  /  Mailgun',
      'A receipt from an email',
      'This is an original inline HTML template. Native mode rejected the HTTP metadata tag. The checked print kept the table and both links.',
      '5 / 5',
      'Email templates printed exactly in checked mode.',
      'Automatic mode used Chromium for every email. Charging a native rejection as a fast print would misstate the result.',
      'checked',
    ],
    print__ticket: [
      'Travel  /  WeasyPrint',
      'A landscape boarding pass',
      'The barcode uses a web font. Checked printing kept the orientation, the barcode artwork and the two stubs. This tests the print appearance only.',
      '100%',
      'Pixel match to the reference at 144 dpi.',
      'Native mode rejected a font weight. No barcode scanner or airline system was tested.',
      'checked',
    ],
    print__letter: [
      'Order form  /  WeasyPrint',
      'Images and form controls',
      'The printed letter contains two images, French text and a coupon. Native mode declined the form element. Checked mode printed the same page as the browser.',
      '2 / 2',
      'Image draws matched in the checked output.',
      'The test covers printed form appearance. It does not test interactive PDF fields.',
      'checked',
    ],
    manual__pwd: [
      'System manual  /  macOS',
      'Where did the text wrap?',
      'This two-page manual retained its text, but a different line break moved words onto the next page. The next sample shows page 2.',
      '8 / 66',
      'Native documents moved text across page boundaries.',
      'The full non-whitespace text still matched on all 66 accepted files. Per-page comparisons revealed the change.',
      'native',
    ],
    manual__pwd2: [
      'System manual  /  macOS',
      'The cost of a page break',
      'Compare the first lines on page 2. Reading order and page placement matter even when a text search finds all the words.',
      '2 pages',
      'Same page count in both PDFs.',
      'The source was converted with the system mandoc HTML exporter. We did not modify that output.',
      'native',
    ],
    print__report: [
      'Cover image  /  WeasyPrint',
      'Why the report stopped',
      'The default print rejected a JPEG first requested during printing. The caller preloaded the cover and tried again. The six-page report then matched Chromium.',
      '6 / 6',
      'Pages matched after explicitly decoding the cover.',
      'The example shows the separately tested workaround. The original failure remains in the main results.',
      'preloaded',
    ],
  };
  const rowsById = Object.fromEntries(DATA.docs.map((x) => [x.id, x]));
  const caseFor = () => DATA.pages.find((p) => p.id === $('casepick').value);
  const infoFor = (k) => (k === 'wiki' ? null : rowsById[k === 'manual__pwd2' ? 'manual__pwd' : k]);
  const option = (s, id, name) => s.add(new Option(name, id));

  const slugs = {
    wiki: 'wikipedia',
    'weather__2012-01': 'weather',
    print__invoice: 'invoice',
    mail__billing: 'receipt',
    print__ticket: 'ticket',
    print__letter: 'order',
    manual__pwd: 'manual-1',
    manual__pwd2: 'manual-2',
    print__report: 'report',
  };
  const samples = new Map(DATA.pages.map((p) => [slugs[p.id], p]));
  function sampleLink(id) {
    const slug = slugs[id];
    return slug ? '<a class="samplelink" href="#compare/' + slug + '">Compare prints →</a>' : '';
  }
  const engineNames = {
    presspdf: 'PressPDF CLI',
    bloodpdf: 'BloodPDF',
    chrome: 'Puppeteer',
    native: 'Native import',
    press: 'Checked import',
    auto: 'Auto import',
  };
  let memory = false;
  const ms = (t) => (t >= 1000 ? (t / 1000).toFixed(3) + ' s' : t.toFixed(t < 10 ? 2 : 1) + ' ms');
  const mb = (t) => t.toFixed(1) + ' MB';
  const units = (a, ram) => (ram ? mb(a) : ms(a));
  const ratio = (a, b) => (a / b).toFixed(2) + '×';
  const range = (s, mem) => units(s.min, mem) + ' – ' + units(s.max, mem);
  const makes = (rows, headers) =>
    '<table><thead><tr>' +
    headers.map((h) => '<th>' + esc(h) + '</th>').join('') +
    '</tr></thead><tbody>' +
    rows.map((r) => '<tr>' + r.map((c) => '<td>' + esc(c) + '</td>').join('') + '</tr>').join('') +
    '</tbody></table>';
  function plot() {
    const key = $('workload').value,
      s = DATA.times[key],
      v = s.stats;
    const hasMemory = v.chrome.rss !== undefined;
    if (!hasMemory) memory = false;
    $('rss').disabled = !hasMemory;
    $('rss').title = hasMemory
      ? 'Show separately sampled process-tree RSS'
      : 'RAM was measured on the 66-file batch and the reused 114-file batch.';
    for (const id of ['time', 'rss']) {
      const selected = (id === 'rss') === memory;
      $(id).classList.toggle('active', selected);
      $(id).setAttribute('aria-pressed', String(selected));
    }
    const stats = Object.entries(v)
      .map(([k, t]) => [k, memory ? t.rss : t])
      .sort((a, b) => a[1].median - b[1].median);
    const max = Math.max(...stats.map(([k, t]) => t.median));
    $('plot').innerHTML =
      '<div class="statrow key"><span>Renderer</span><span>Lower is better</span><span class="num">Median</span><span class="range">Min – max</span></div>' +
      stats
        .map(
          ([k, t]) =>
            '<div class="statrow"><b>' +
            engineNames[k] +
            '</b><span class="bartrack"><span class="bar ' +
            k +
            '" style="width:' +
            (100 * t.median) / max +
            '%"></span></span><span class="num">' +
            units(t.median, memory) +
            '</span><span class="range">' +
            range(t, memory) +
            '</span></div>',
        )
        .join('');
    const median = (k) => (memory ? v[k].rss : v[k]).median;
    let headline = '',
      body = '';
    if (memory) {
      headline =
        key === 'accepted'
          ? 'The native CLI used the least sampled memory.'
          : 'All three runs used Chromium for all 114 files.';
      body =
        'Each value is the median of six separate peak samples across the entire process tree. Shared pages can be counted more than once, and sampling can miss short peaks. ' +
        (key === 'accepted'
          ? 'The native CLI was fast enough for only four samples on some runs. The macOS high-water reading independently confirmed 8.7 MB for the CLI.'
          : 'The spread overlaps for the two browser wrappers.');
    } else if (key === 'steady') {
      headline = ratio(median('chrome'), median('native')) + ' faster with a warm native worker';
      body =
        'All four Node drivers launched and printed a separate warmup page first. The clock then covered all 66 reads, setContent calls, PDF prints and file writes, using one open page. This timing excludes startup and shutdown.';
    } else if (key === 'reuse') {
      headline =
        'Automatic mode took ' +
        (100 * (median('auto') / median('chrome') - 1)).toFixed(1) +
        '% longer than Puppeteer.';
      body =
        'The Pandoc file at the front of the queue caused a permanent switch to Chromium on this tab. Browser checks added work to each print. The two wrappers have overlapping timing ranges.';
    } else if (key === 'compatible') {
      headline =
        ratio(median('chrome'), median('auto')) + ' faster with an independent page for every file';
      body =
        'Each run produced 114 PDFs. Auto sent 66 through native and 48 through Chromium. Native changed the appearance of all 66, so the faster run does not have the same fidelity. One cover-image failure was excluded for all three engines.';
    } else {
      headline =
        'The native CLI was ' +
        ratio(median('chrome'), median('presspdf')) +
        ' faster than Puppeteer and ' +
        ratio(median('bloodpdf'), median('presspdf')) +
        ' faster than BloodPDF.';
      body = {
        accepted:
          'We selected files the native engine accepted. The subset contains 48 chart reports, 15 Markdown fragments and three manual pages. The native Node import was ' +
          ratio(DATA.times.accepted.stats.chrome.median, DATA.times.accepted.stats.native.median) +
          ' faster than Puppeteer. The native prints changed the layout.',
        single:
          'The first chronological weather export includes a chart and 31 rows. Browser startup dominates this one-job comparison. The high first BloodPDF trial is retained. Do not extrapolate this ratio to a running service.',
        text: 'These 15 CommonMark fragments and three manual pages are the accepted text subset. Eight moved text between pages. Fast printing alone cannot establish acceptable typography.',
        monthly:
          'All 48 months used the same layout, with distinct charts and daily measurements. HTML generation was outside the clock for every engine. All the source RGB charts and 8,766 data cells survived.',
      }[key];
    }
    $('verdict').textContent = headline;
    $('speedcopy').textContent = body;
    const rounds = memory ? 6 : s.n;
    $('trials').textContent =
      rounds +
      ' alternating trials per renderer · ' +
      s.docs +
      ' PDF' +
      (s.docs === 1 ? '' : 's') +
      ' per run · ' +
      (memory
        ? 'Peak sum of sampled resident memory'
        : key === 'steady'
          ? 'Warm Node service'
          : 'Fresh processes, one worker') +
      (hasMemory ? '' : ' · RAM not sampled for this set.');
    $('trialseries').innerHTML = makes(
      stats.map(([k, t]) => [engineNames[k], ...t.values.map((x) => x.toFixed(2))]),
      [memory ? 'MB' : 'ms', ...Array.from({ length: rounds }, (_, i) => String(i + 1))],
    );
  }
  $('workload').onchange = plot;
  $('time').onclick = () => {
    memory = false;
    plot();
  };
  $('rss').onclick = () => {
    memory = true;
    plot();
  };
  plot();
  $('mixed').innerHTML = ['compatible', 'reuse']
    .map((id) => {
      const { stats: v, routes: r } = DATA.times[id];
      return (
        '<tr><td>' +
        (id === 'compatible' ? 'Fresh per file' : 'One reused page') +
        '</td>' +
        ['chrome', 'press', 'auto'].map((k) => '<td class="num">' + ms(v[k].median) + '</td>').join('') +
        '<td class="num">' +
        r.native +
        ' / 114</td></tr>'
      );
    })
    .join('');
  $('unfiltered').innerHTML = makes(
    ['direct', 'checked', 'auto'].map((k, i) => [
      ['Puppeteer', 'Checked', 'Automatic'][i],
      i === 0 ? '115' : '114',
      ms(DATA.all[k].median),
      range(DATA.all[k], false),
    ]),
    ['Mode', 'PDFs', 'Median', 'Min – max'],
  );
  const groupLabels = {
    mail: 'Transactional emails',
    print: 'Print designs',
    handbook: 'Handbook · Pandoc',
    manual: 'System manuals',
    markdown: 'Handbook · CommonMark',
    weather: 'Seattle · monthly exports',
  };
  const link = (url, title) =>
    '<a target="_blank" rel="noreferrer" href="' + esc(url) + '">' + esc(title) + ' ↗</a>';
  $('groupstats').innerHTML = Object.keys(groupLabels)
    .map((k) => {
      const l = DATA.docs.filter((r) => r.group === k);
      option($('filter'), k, groupLabels[k]);
      return (
        '<tr><td>' +
        groupLabels[k] +
        '</td>' +
        [
          l.length,
          l.reduce((t, d) => t + d.direct.p, 0),
          l.filter((r) => r.native.p).length,
          l.filter((r) => r.checked.eq).length,
          l.filter((r) => r.auto.eq).length,
        ]
          .map((v) => '<td class="num">' + v + '</td>')
          .join('') +
        '</tr>'
      );
    })
    .join('');
  $('net').innerHTML = DATA.net
    .map(
      (r) =>
        '<tr><td>' +
        link(r.url, r.label) +
        sampleLink(r.key) +
        '</td>' +
        [r.ref, r.refImgs, r.imgs].map((x) => '<td class="num">' + (x ?? '—') + '</td>').join('') +
        '<td>' +
        (r.direct
          ? '<span class="good">Exact</span>'
          : r.ctrl
            ? '<span class="good">Matched decoded control</span>'
            : r.ok
              ? '<span class="warn">' + esc(r.error) + '</span>'
              : 'HTTP 300 · no source page') +
        '</td></tr>',
    )
    .join('');
  function mobileLabels() {
    for (const g of ['net', 'rows', 'mixed', 'faultrows']) {
      const t = $(g).closest('table'),
        names = [...t.querySelectorAll('th')].map((th) => th.textContent);
      $(g)
        .querySelectorAll('tr')
        .forEach((r) =>
          [...r.cells].forEach((c, i) => {
            if (i) c.dataset.title = names[i];
          }),
        );
    }
  }
  function filter() {
    const f = $('filter').value,
      rows = DATA.docs.filter((r) => f === 'all' || f === r.group);
    $('nshown').textContent = rows.length + ' of ' + DATA.docs.length + ' inputs';
    const status = (d, v) => {
      if (v.error)
        return (
          '<span class="warn">' +
          esc(
            v.error
              .replace('Cannot confirm print assets: ', '')
              .replace('Unsupported HTML element: ', 'Unsupported tag · '),
          ) +
          '</span>'
        );
      if (v.eq) return '<span class="good">Exact</span>';
      const below = !v.t
        ? 'Extracted text differs'
        : !v.txt
          ? 'Per-page text differs'
          : !v.links
            ? 'Link annotations differ'
            : !v.size
              ? 'Paper size differs'
              : 'Text retained';
      return (
        (d.direct.p !== v.p ? d.direct.p + ' → ' + v.p + ' pages' : v.pct.toFixed(2) + '% changed') +
        '<small>' +
        below +
        '</small>'
      );
    };
    $('rows').innerHTML = rows
      .map(
        (d) =>
          '<tr><td>' +
          link(d.url, d.name) +
          sampleLink(d.id) +
          '<small>' +
          groupLabels[d.group] +
          ' · ' +
          d.direct.p +
          (d.direct.p === 1 ? ' page' : ' pages') +
          '</small></td><td>' +
          status(d, d.checked) +
          '</td><td>' +
          status(d, d.native) +
          '</td><td>' +
          { native: 'Native', chromium: 'Chromium', rejected: 'Rejected' }[d.route] +
          '</td><td>' +
          status(d, d.blood) +
          '</td></tr>',
      )
      .join('');
    mobileLabels();
  }
  $('filter').onchange = filter;
  filter();
  $('faultrows').innerHTML = DATA.faults
    .map((d) => {
      let desc = d.error || 'Printed with a valid logo';
      if (d.pending) desc = 'The PDF still said “Balance pending”.';
      if (d.settled) desc = 'The PDF contained the settled balance.';
      if (d.kind === 'optional') desc = 'Also blocked an optional analytics script.';
      return (
        '<tr><td>' +
        esc(d.name) +
        '</td><td>' +
        d.direct +
        '/3 printed</td><td class="' +
        (d.kind === 'data' || d.kind === 'optional' ? 'warn' : 'good') +
        '">' +
        (d.checked === 0 ? '3/3 blocked' : d.checked + '/3 printed') +
        '</td><td>' +
        esc(desc) +
        '</td></tr>'
      );
    })
    .join('');
  mobileLabels();
  const nn = DATA.nums;
  $('repeatinfo').textContent =
    'Across the quality and timing runs, ' +
    fmt(nn.valid) +
    ' saved files passed qpdf structure checks, including prior destinations retained during the fault tests. A separate rerender of ' +
    fmt(nn.rechecked) +
    ' saved outputs (' +
    fmt(nn.repages) +
    ' pages) from the timing runs matched the expected native or browser reference in every case. The counts include repeated prints of the same source documents.';

  const panels = [...document.querySelectorAll('.section')];
  const modeButtons = [...document.querySelectorAll('#layout button')];
  const board = $('board'),
    pan = $('pan'),
    stage = $('stage'),
    dialog = $('lightbox');
  const first = $('first'),
    second = $('second'),
    pick = $('casepick'),
    swipe = $('swipe');
  const imgA = $('imgA'),
    imgB = $('imgB'),
    canvas = $('changes');
  pick.replaceChildren();
  DATA.pages.forEach((p) => option(pick, p.id, p.label));
  selectSample(DATA.pages[0]);
  let active = 'play',
    mode = 'side',
    revision = 0,
    shareReset;
  const exists = (control, v) => [...control.options].some((o) => o.value === v);
  const rendererText = (key, path, wiki) =>
    wiki
      ? key === 'direct'
        ? '0 images'
        : '4 images'
      : path.pages + (path.pages === 1 ? ' page' : ' pages');
  function selectSample(p, a, b) {
    pick.value = p.id;
    const note = notes[p.id],
      info = infoFor(p.id);
    ['kind', 'subject', 'caption', 'metric', 'metricnote', 'expl'].forEach(
      (k, i) => ($(k).textContent = note[i]),
    );
    $('index').textContent = DATA.pages.indexOf(p) + 1 + ' / ' + DATA.pages.length;
    $('source').href = info ? info.url : 'https://en.wikipedia.org/wiki/Marie_Curie';
    $('source').textContent = p.id.startsWith('manual') ? 'About mandoc ↗' : 'View source ↗';
    const keys = Object.keys(p.paths);
    for (const select of [first, second]) {
      select.replaceChildren();
      for (const key of keys) option(select, key, titles[key]);
    }
    first.value = keys.includes(a) ? a : 'direct';
    second.value = [b, note[6], 'direct', ...keys].find((k) => keys.includes(k) && k !== first.value);
  }
  function position(percent) {
    swipe.value = Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : 50;
    stage.style.setProperty('--split', swipe.value + '%');
    swipe.setAttribute('aria-valuetext', swipe.value + '% ' + titles[first.value]);
  }
  function fit(zoom) {
    board.classList.toggle('zoomed', zoom);
    $('magnify').textContent = zoom ? 'Fit' : '100%';
    $('magnify').setAttribute('aria-pressed', String(zoom));
    pan.scrollTo(0, 0);
  }
  function expand() {
    if (dialog.open) {
      dialog.close();
      return;
    }
    dialog.append(board);
    $('magnify').hidden = false;
    $('expand').querySelector('span').textContent = 'Close';
    $('expand').querySelector('path').setAttribute('d', 'M4 3l12 12M16 3 4 15');
    $('expand').setAttribute('aria-label', 'Close comparison');
    $('expand').title = 'Close comparison (Esc)';
    dialog.showModal();
    $('expand').focus({ preventScroll: true });
  }
  dialog.addEventListener('close', () => {
    fit(false);
    $('dock').append(board);
    $('magnify').hidden = true;
    $('expand').querySelector('span').textContent = 'Expand';
    $('expand').querySelector('path').setAttribute('d', 'M7 2H3v4m10-4h4v4M3 12v4h4m6 0h4v-4');
    $('expand').setAttribute('aria-label', 'Enlarge comparison');
    $('expand').title = 'Expand comparison';
    if (active === 'compare') $('expand').focus({ preventScroll: true });
  });
  $('expand').onclick = expand;
  dialog.onclick = (e) => {
    if (e.target === dialog) dialog.close();
  };
  $('magnify').onclick = () => fit(!board.classList.contains('zoomed'));
  stage.onclick = (e) => {
    if (e.target === swipe) return;
    if (dialog.open) fit(!board.classList.contains('zoomed'));
    else expand();
  };

  // Render both lossless page captures at their original resolution.
  // A narrower print has a white margin on its right and bottom edges.
  function difference(w, h) {
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    function capture(im) {
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(im, 0, 0);
      return ctx.getImageData(0, 0, w, h);
    }
    const left = capture(imgA),
      pixels = left.data,
      ref = capture(imgB).data;
    let count = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] !== ref[i] || pixels[i + 1] !== ref[i + 1] || pixels[i + 2] !== ref[i + 2]) {
        pixels[i] = 220;
        pixels[i + 1] = 65;
        pixels[i + 2] = 22;
        count++;
      } else {
        const gray = 216 + Math.round(((pixels[i] + pixels[i + 1] + pixels[i + 2]) * 39) / 765);
        pixels[i] = pixels[i + 1] = pixels[i + 2] = gray;
      }
    }
    ctx.putImageData(left, 0, 0);
    return count;
  }
  function showImage(image, record, title, w) {
    image.style.width = (record.w / w) * 100 + '%';
    image.style.height = 'auto';
    image.width = record.w;
    image.height = record.h;
    image.alt = title;
    const src = 'images/' + record.id + '.webp';
    if (image.getAttribute('src') !== src) image.src = src;
    return image.decode().then(() => {
      if (image.naturalWidth !== record.w || image.naturalHeight !== record.h)
        throw new Error('Unexpected page dimensions');
    });
  }

  async function draw() {
    const token = ++revision,
      p = caseFor(),
      a = p.paths[first.value],
      b = p.paths[second.value];
    const w = Math.max(a.w, b.w),
      h = Math.max(a.h, b.h),
      wiki = p.id === 'wiki';
    const sameSize = a.w === b.w && a.h === b.h;
    board.style.setProperty('--ratio', w / h);
    board.style.setProperty('--width', w + 'px');
    board.setAttribute('aria-busy', 'true');
    stage.dataset.mode = mode;
    for (const btn of modeButtons) btn.setAttribute('aria-pressed', String(btn.dataset.mode === mode));
    $('handle').hidden = swipe.hidden = mode !== 'slider';
    canvas.hidden = true;
    stage.style.visibility = 'hidden';
    $('labelA').textContent = rendererText(first.value, a, wiki);
    $('labelB').textContent = rendererText(second.value, b, wiki);
    $('page').textContent =
      'Page ' + p.page + (a.pages === b.pages ? ' / ' + a.pages : '') + ' · 144 dpi';
    $('readout').textContent = 'Loading print images…';
    const title = titles[first.value] + ' and ' + titles[second.value] + ', ' + p.label;
    pan.setAttribute('aria-label', title);
    document.title =
      p.label + ' · ' + titles[first.value] + ' vs ' + titles[second.value] + ' · PressPDF';
    try {
      await Promise.all([
        showImage(imgA, a, titles[first.value] + ' print of ' + p.label, w),
        showImage(imgB, b, titles[second.value] + ' print of ' + p.label, w),
      ]);
      if (token !== revision) return;
      let description;
      if (mode === 'difference') {
        const count = difference(w, h);
        canvas.hidden = false;
        description = count
          ? fmt(count) + ' changed pixels in orange (' + ((count * 100) / w / h).toFixed(2) + '%).'
          : 'No changed pixels. The print appears in light gray.';
        if (!sameSize) description += ' Different paper sizes, aligned at top left.';
        canvas.setAttribute('aria-label', title + '. ' + description);
      } else {
        if (a.sha === b.sha) description = 'These page images match pixel for pixel.';
        else if (wiki)
          description =
            'Four images appear only in the ' + (first.value === 'direct' ? 'right' : 'left') + ' print.';
        else if (a.pages !== b.pages)
          description = 'The PDFs have different page counts. Compare the first pages here.';
        else if (!sameSize) description = 'The page dimensions differ. Both prints use the same scale.';
        else description = 'The page images differ. Choose Difference to highlight changed pixels.';
        if (mode === 'slider') description = 'Drag to compare. ' + description;
      }
      $('readout').textContent = description;
      stage.style.visibility = 'visible';
    } catch (error) {
      if (token !== revision) return;
      console.error(error);
      $('readout').textContent =
        'The page images could not be displayed. Reload to try again, or open the PDF report.';
    } finally {
      if (token === revision) board.setAttribute('aria-busy', 'false');
    }
  }

  function urlFor(section) {
    if (section === 'play') return $('play').dataset.route || '#play';
    if (section === 'compare') {
      const base = ['compare', slugs[pick.value], first.value, second.value, mode];
      if (mode === 'slider') base.push(swipe.value);
      return '#' + base.join('/');
    }
    if (section === 'speed') return '#speed/' + $('workload').value + '/' + (memory ? 'ram' : 'time');
    if (section === 'coverage') return '#coverage/' + $('filter').value;
    if (section === 'method' && $('credits').open) return '#method/credits';
    return '#' + section;
  }
  function sync() {
    $('share').title =
      active === 'play'
        ? 'Copy the playground link without your HTML or URL'
        : 'Copy a link to this view';
    prior = { first: first.value, second: second.value };
    history.replaceState(null, '', urlFor(active));
    document.querySelectorAll('[data-go]').forEach((a) => (a.href = urlFor(a.dataset.go)));
    $('sharelabel').textContent = 'Copy link';
  }
  function route() {
    const [section, sample, a, b, view, cut] = location.hash.slice(1).split('/');
    active = panels.some((s) => s.id === section) ? section : 'play';
    if (dialog.open) dialog.close();
    if ($('inspect').open) $('inspect').close();
    panels.forEach((s) => (s.hidden = s.id !== active));
    document.querySelectorAll('nav a').forEach((a) => {
      if (a.dataset.go === active) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    if (active === 'play') {
      document.title = 'HTML to PDF playground · PressPDF';
      import('./lab/play.mjs?v=2')
        .then(({ start }) => {
          if (active === 'play') start(sample);
        })
        .catch(showError);
    } else if (active === 'compare') {
      selectSample(samples.get(sample) || DATA.pages[0], a, b);
      mode = modeButtons.some((el) => el.dataset.mode === view) ? view : 'side';
      position(parseFloat(cut));
      draw();
    } else {
      document.title = $(active).querySelector('h1').textContent + ' · PressPDF';
      if (active === 'speed') {
        $('workload').value = exists($('workload'), sample) ? sample : 'accepted';
        memory = a === 'ram';
        plot();
      }
      if (active === 'coverage') {
        $('filter').value = exists($('filter'), sample) ? sample : 'all';
        filter();
      }
      if (active === 'method') $('credits').open = sample === 'credits';
    }
    sync();
    if (active === 'method' && $('credits').open) $('credits').scrollIntoView();
    else window.scrollTo(0, 0);
  }
  function changeSample() {
    selectSample(caseFor());
    position(50);
    draw();
    sync();
  }
  function move(step) {
    pick.selectedIndex = (pick.selectedIndex + step + pick.length) % pick.length;
    changeSample();
  }
  pick.onchange = changeSample;
  $('back').onclick = () => move(-1);
  $('next').onclick = () => move(1);
  function changePair(a, b) {
    first.value = a;
    second.value = b;
    position(Number(swipe.value));
    draw();
    sync();
  }
  let prior;
  for (const [select, other] of [
    [first, second],
    [second, first],
  ]) {
    select.onchange = () => {
      if (select.value === other.value) other.value = prior[select.id];
      changePair(first.value, second.value);
    };
  }
  $('swap').onclick = () => changePair(second.value, first.value);
  modeButtons.forEach(
    (button) =>
      (button.onclick = () => {
        if (mode === button.dataset.mode) return;
        mode = button.dataset.mode;
        fit(false);
        draw();
        sync();
      }),
  );
  swipe.oninput = () => position(Number(swipe.value));
  swipe.onchange = sync;
  $('workload').addEventListener('change', sync);
  $('filter').addEventListener('change', sync);
  $('time').addEventListener('click', sync);
  $('rss').addEventListener('click', sync);
  $('credits').addEventListener('toggle', () => {
    if (active === 'method') sync();
  });

  window.addEventListener('hashchange', route);
  $('share').onclick = async () => {
    clearTimeout(shareReset);
    try {
      await navigator.clipboard.writeText(location.href);
      $('sharelabel').textContent = active === 'play' ? 'Link copied' : 'Copied';
      shareReset = setTimeout(() => ($('sharelabel').textContent = 'Copy link'), 2100);
    } catch {
      window.prompt('Copy the link to this view', location.href);
    }
  };
  route();
}
function showError(error) {
  console.error(error);
  const errorBox = document.getElementById('problem');
  errorBox.hidden = false;
  errorBox.innerHTML =
    'This view could not be loaded. Try refreshing or <a href="results/field-report.pdf">read the PDF report</a>.';
}
fetch('results/field-test.json')
  .then((response) => {
    if (!response.ok) throw new Error('Loading results failed (HTTP ' + response.status + ')');
    return response.json();
  })
  .then(init)
  .catch(showError);
