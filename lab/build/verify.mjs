// With Puppeteer installed, run node lab/build/verify.mjs [URL of the served site].
// Drive the real controls and inspect the previews produced from the downloadable bytes.
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer';

const root = new URL(process.argv[2] ?? 'https://potatoman03.github.io/presspdf/');
root.hash = 'play/site';
const browser = await puppeteer.launch({ headless: true });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const ready = () =>
    page.waitForFunction(
      () => document.querySelector('#outlets')?.getAttribute('aria-busy') === 'false',
      { timeout: 50000 },
    );
  const click = async (selector) => {
    await page.click(selector);
    await ready();
  };
  const press = '#pane-presspdf';
  const native = () => page.$eval(press + ' .lab-caption', (el) => el.textContent === 'Wasm · PDF');
  async function checkSite() {
    const results = await page.evaluate(async () => {
      const frame = document.querySelector('#pane-browser iframe')?.contentDocument;
      const logo = frame?.querySelector('img');
      const sample = frame?.images[1];
      const pdfs = await Promise.all(
        [...document.querySelectorAll('#outlets a.download-pdf[href]')].map(async (a) => {
          const blob = await (await fetch(a.href)).blob();
          return blob.slice(0, 5).text();
        }),
      );
      const canvas = document.querySelector('#pane-presspdf canvas');
      let chartPixels = 0;
      if (canvas) {
        const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
        // Only the chart contains saturated orange. The green navigation
        // and logo can be present even when the whole report image is blank.
        for (let i = 0; i < data.length; i += 16) {
          if (data[i] > 185 && data[i] - data[i + 1] > 55 && data[i + 2] < 140) chartPixels++;
        }
      }
      return { pdfs, logo: logo && [logo.width, logo.height], image: sample?.naturalWidth, chartPixels };
    });
    assert.deepEqual(results.pdfs, ['%PDF-', '%PDF-']);
    assert.deepEqual(results.logo, [27, 30]);
    assert(results.image > 0 && results.chartPixels > 200);
  }

  await page.goto(root.href);
  await ready();
  assert.equal(
    await page.$eval('#inputURL', (el) => el.value),
    await page.$eval('link[rel=canonical]', (el) => el.href),
  );
  await checkSite();
  if (!(await native())) {
    assert.equal(await page.$eval(press + ' .lab-caption', (el) => el.textContent), 'Browser + Wasm');
    assert.match(await page.$eval(press + ' .download-pdf', (el) => el.download), /assisted/);
  }
  await click('#toggleReader');
  await checkSite();
  assert(await native(), 'Reader output should work without browser assistance');

  await page.click('#erase');
  await page.click('#asHTML');
  await page.type(
    '#inputHTML',
    '<a href="#ok">Valid</a> <a href="#gone">Unavailable</a><h2 id="ok">Target</h2><i id="gone" hidden>Gone</i>',
  );
  await click('#run');
  assert(await native());
  const pdf = await page.$eval(press + ' .download-pdf[href]', async (a) =>
    new TextDecoder().decode(await (await fetch(a.href)).arrayBuffer()),
  );
  assert.match(pdf, /\/Dest \[/);
  await page.click('#erase');
  await page.type('#inputHTML', '<nav>Navigation</nav><script>parent.testScriptRan=true</script>');
  await click('#run');
  assert.equal(await page.evaluate(() => window.testScriptRan), undefined);
  await page.click('.lab-help summary');
  await click('#allowAssist');
  assert.equal(await page.$(press + ' .download-pdf[href]'), null);
  assert.equal(await page.$(press + ' canvas'), null);
  assert.deepEqual(errors, []);
  console.log('Site, Reader, links, assistance controls and script isolation passed.');
} finally {
  await browser.close();
}
