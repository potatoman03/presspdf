import assert from 'node:assert/strict';
import puppeteer from 'puppeteer';
import native, {Unsupported} from '../native.mjs';

const media = bytes => {
  const match = Buffer.from(bytes).toString('latin1').match(/\/MediaBox\s*\[0 0 ([\d.]+) ([\d.]+)\]/);
  assert.ok(match);
  return match.slice(1).map(value=>Math.fround(Number(value)));
};

const options = {headless:'shell'};
const chrome = await puppeteer.launch(options);
const fast = await native.launch(options);
try {
  const ref = await chrome.newPage();
  const page = await fast.newPage();
  const formats = ['', 'auto', 'portrait', 'landscape', 'A4', 'A4 landscape', 'landscape A4',
    'A3', 'A5', 'B4', 'B5', 'jis-b4', 'jis-b5', 'Letter', 'legal', 'ledger landscape',
    '80mm 40mm', '100mm', '210mm 297mm', '150pt 225pt', '100px 200px', '103.4px 600.7px'];
  for (const format of ['A4','Letter']) {
    for (const size of formats) {
      const source = '<!doctype html><style>@page{margin:0;' + (size ? 'size:'+size : '') +
        '}body{margin:0}</style><div>Note</div>';
      const opts = {format, landscape: format==='Letter', preferCSSPageSize:true, tagged:false, printBackground:true};
      await ref.setContent(source);
      await page.setContent(source);
      const expected = media(await ref.pdf(opts));
      const actual = media(await page.pdf(opts));
      assert.deepEqual(actual,expected,JSON.stringify({format,size,actual,expected}));
    }
  }
  for (const size of ['0mm', '100mm landscape', 'A4 A5', '1pt 2in 3in']) {
    await page.setContent('<style>@page {size:'+size+'}</style><div>x</div>');
    await assert.rejects(page.pdf(),Unsupported);
  }
  console.log(formats.length*2, 'native page sizes agree with Chromium and four invalid sizes were rejected');
} finally {
  await fast.close();
  await chrome.close();
}
