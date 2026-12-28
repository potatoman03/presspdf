import {execFileSync} from 'node:child_process';
import {mkdir,writeFile} from 'node:fs/promises';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {resolve,join} from 'node:path';
import puppeteer from 'puppeteer';
import checked from '../press.mjs';
import {publish} from '../output.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
if(!process.argv[2]) throw Error('Usage: node bench/samples.mjs SCRATCH_FOLDER');
const work=resolve(process.argv[2]);
const examples=[
  ['field-report','examples/native/field-report.html'],
  ['ticket','examples/ticket.html'],
  ['atlas','examples/browser/atlas.html']
];
const samples=join(root,'samples');
await mkdir(samples,{recursive:true});
for(const [name,source] of examples) {
  if(name==='atlas') continue;
  const pdf=execFileSync(join(root,'presspdf'),['render',join(root,source),'-']);
  await publish(join(samples,name+'.native.pdf'),pdf);
}
for(const [key,driver] of [['reference',puppeteer],['checked',checked]]){
  const directory=join(work,key);
  await mkdir(directory,{recursive:true});
  const browser=await driver.launch({headless:'shell'});
  try {
    for(const [name,source] of examples){
      const page=await browser.newPage();
      await page.goto(pathToFileURL(join(root,source)).href,{waitUntil:'load'});
      if(name==='atlas') await page.waitForSelector('[data-ready=yes]');
      if(key==='reference') await page.evaluate(async()=>{
        await Promise.all([...document.images].map(el=>el.decode()));
        await document.fonts.ready;
      });
      const bytes=await page.pdf({format:'A4',printBackground:true,preferCSSPageSize:true,tagged:true});
      await writeFile(join(directory,name+'.pdf'),bytes);
      if(key==='checked') await publish(join(samples,name+(name==='atlas'?'':'.browser')+'.pdf'),bytes);
      await page.close();
    }
  }finally{await browser.close()}
}
console.log('Wrote samples and separate Chromium references');
