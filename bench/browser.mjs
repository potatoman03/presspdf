// One long-lived browser and an equal number of pages for both implementations.
import {readFile, readdir, mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const [engine, root, output, parallel = '1', mode = 'setContent', reuse = 'reuse', ready] = process.argv.slice(2);
const files = (await readdir(root)).filter(f => f.endsWith('.html')).sort();
const workers = Number(parallel);
if (files.length === 0 || !Number.isSafeInteger(workers) || workers < 1) throw new Error('Invalid benchmark input');
const {default: driver} = await import(engine==='chrome'||engine==='decoded' ? 'puppeteer' : '../'+engine+'.mjs');
const browser = await driver.launch({headless:'shell'});
const errors = [];
const packed = mode==='archive' ? new Map() : undefined;
let cursor = 0;
const fresh = reuse==='fresh';
const used = {native:0,chromium:0};
try {
  if (!packed) await mkdir(output);
  await Promise.all(Array.from({length: Math.min(workers,files.length)}, async () => {
    let page = fresh ? null : await browser.newPage();
    while (cursor < files.length) {
      const input = files[cursor++];
      try {
        if (fresh) page = await browser.newPage();
        const source = resolve(root,input);
        if (mode === 'file') {
          await page.goto(pathToFileURL(source).href,{waitUntil:'load'});
          if (ready) await page.waitForSelector(ready);
        } else await page.setContent(await readFile(source,'utf8'),{waitUntil:'load'});
        // Separate untimed reference print using plain Puppeteer.
        if (engine==='decoded' || (mode==='file' && engine==='chrome')) {
          await page.evaluate(async()=>{
            await Promise.all([...document.images].map(img=>img.decode()));
            await document.fonts.ready;
          });
        }
        const filename=input.slice(0,-5)+'.pdf';
        const path = packed ? undefined : resolve(output,filename);
        const data = await page.pdf({path, format:'A4', printBackground:true, preferCSSPageSize:true, tagged:false});
        if (packed) packed.set(filename,data);
        if (engine==='auto') used[page.lastRenderer]++;
      } catch (error) {
        console.error(input,error.message.slice(0,220));
        errors.push(input);
      } finally {
        if (fresh && page) { await page.close(); page = null; }
      }
    }
  }));
  if (packed && !errors.length) {
    const {saveArchive}=await import('./stored-zip.mjs');
    await saveArchive(output, packed);
  }
} finally {
  await browser.close();
}
console.error((files.length-errors.length)+'/'+files.length+' PDFs written');
if (engine==='auto') console.error('Routes '+JSON.stringify(used));
if (errors.length) process.exitCode=2;
