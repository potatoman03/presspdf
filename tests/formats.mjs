// Print the same local, scripted site in independent full Chrome processes.
import {join} from 'node:path';
import {readFile, writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import chrome from 'puppeteer';
import checked from 'presspdf';

async function concurrentPictures(browser) {
  const image=async name=>'data:image/png;base64,'+
    (await readFile(new URL('../examples/assets/'+name+'.png',import.meta.url))).toString('base64');
  const screen=await image('marker');
  const paper=await image('relief');
  const html='<picture><source media="print" srcset="'+paper+'"><img src="'+screen+'"></picture>'+
    '<script>window.events=[]; onbeforeprint=()=>window.events.push(document.images[0].naturalWidth)</script>';
  const tabs=await Promise.all(Array.from({length:4},()=>browser.newPage()));
  await Promise.all(tabs.map(page=>page.setContent(html)));
  const widths=await Promise.all(tabs.map(page=>page.evaluate(()=>document.images[0].naturalWidth)));
  assert.deepEqual(widths,[96,96,96,96]);
  await Promise.all(tabs.map(async page=>{
    for(let i=0;i<2;i++) await page.pdf({timeout:9000});
    assert.deepEqual(await page.evaluate(()=>window.events),[900,900]);
  }));
  const printed=await Promise.all(tabs.map(tab=>tab.evaluate(()=>window.events)));
  const bad=tabs[0];
  await bad.setContent(html.replace(paper,'data:image/png;base64,Y29ycnVwdA=='));
  await assert.rejects(bad.pdf({timeout:9000}),/could not be decoded|Cannot confirm print assets/);
  await tabs[1].pdf({timeout:9000});
  const recovered=await tabs[1].evaluate(()=>window.events);
  assert.deepEqual(recovered,[900,900,900]);
  await writeFile(join(dir,'tabs.json'),JSON.stringify({
    browser:await browser.version(),screenWidths:widths,printWidths:printed,
    brokenPrintImageRejected:true,recoveryWidth:recovered.at(-1)
  }));
  console.log('Four concurrent tabs selected the print image on repeat jobs. Broken print image rejected and next tab recovered.');
}

const dir = process.argv[2];
const url = pathToFileURL(join(dir,'index.html')).href;
for (const [name,driver] of Object.entries({direct:chrome,checked})) {
  const browser = await driver.launch();
  try {
    const page = await browser.newPage();
    await page.goto(url);
    await page.waitForSelector('[data-rendered]');
    assert.match(await page.$eval('picture img',img=>img.currentSrc),/screen\.png$/);
    const path=join(dir,name+'.pdf');
    if (driver === chrome) {
      await page.emulateMediaType('print');
      await page.waitForFunction(() => {
        const image=document.querySelector('picture img');
        return image.currentSrc.endsWith('/red.avif') && image.complete && image.naturalWidth > 0;
      });
      await page.evaluate(async () => {
        document.body.getBoundingClientRect();
        await Promise.all([...document.images].map(img=>img.decode()));
        await document.fonts.ready;
      });
      await page.pdf({path,printBackground:true,preferCSSPageSize:true,tagged:true});
    } else {
      await page.pdf({path});
      assert.equal(await page.evaluate(()=>matchMedia('print').matches),false);
    }
    assert.equal(await page.evaluate(()=>window.printCount),1);
    if (driver===checked) await concurrentPictures(browser);
  } finally {
    await browser.close();
  }
}
