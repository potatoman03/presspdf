import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {mkdtemp, readFile, readdir, writeFile, rm, mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import puppeteer from 'puppeteer';
import checked, {checkPage} from '../press.mjs';
import {execFileSync} from 'node:child_process';

const marker=await readFile(new URL('../examples/assets/marker.png',import.meta.url));
const font=await readFile(new URL('../examples/assets/IBMPlexSans-Regular.ttf',import.meta.url));
const server=createServer((req,res)=>{
  const url=new URL(req.url,'http://localhost');
  const send=(type,data,status=200)=>{
    res.writeHead(status,{'content-type':type,'access-control-allow-origin':'*','cache-control':'no-store'});
    res.end(data);
  };
  if(url.pathname==='/marker.png') return setTimeout(()=>send('image/png',marker),75);
  if(url.pathname==='/font.ttf') return setTimeout(()=>send('font/ttf',font),65);
  if(url.pathname==='/corrupt.png') return send('image/png','not an image');
  if(url.pathname==='/bad.css') return send('text/html','<!doctype html>Missing stylesheet');
  if(url.pathname==='/deep-frame') return send('text/html','<div style="height:5800px"></div><iframe src="/frame" loading="lazy"></iframe><p>LAST PAGE</p>');
  if(url.pathname==='/corrupt.ttf') return send('font/ttf','not a font');
  if(url.pathname==='/late.css') return setTimeout(()=>send('text/css',
    '@media print { body {background-image:url(/marker.png);background-repeat:no-repeat} .hide {display:none} }'),50);
  if(url.pathname==='/frame') return send('text/html','<style>body{margin:0}</style><img src="/marker.png">FRAME-CONTENT');
  if(url.pathname==='/app') return send('text/html','<main></main><script>setTimeout(()=>{document.querySelector("main").innerHTML="<b>READY-482</b>"},110)</script>');
  if(url.pathname==='/pending.png') return setTimeout(()=>send('image/png',marker),450);
  send('text/plain','Fixture missing',404);
});
const dir=await mkdtemp(join(tmpdir(),'press-browser-'));
const keep=process.argv[2] && resolve(process.argv[2]);
if(keep) await mkdir(keep,{recursive:true});
server.listen(0,'127.0.0.1');
await once(server,'listening');
const url='http://127.0.0.1:'+server.address().port;
const print={format:'A4',preferCSSPageSize:true,printBackground:true,tagged:false,timeout:8000};
const text=path=>execFileSync('pdftotext',[path,'-'],{encoding:'utf8'});
const path=join(dir,'page.pdf');
let browser;
try {
  browser=await checked.launch({headless:'shell'});
  const page=await browser.newPage();
  assert.equal(checked.defaultArgs instanceof Function,true);
  assert.equal(checkPage(page),page);
  await writeFile(path,'original-output');
  const failures=[
    ['<img src="bad.png">',/could not be decoded/],
    ['<video poster="'+url+'/corrupt.png"></video>',/could not be decoded/],
    ['<input type="image" src="'+url+'/corrupt.png">',/could not be decoded/],
    ['<img src="data:image/png;base64,bm90IGEgcG5n">',/could not be decoded/],
    ['<img src="'+url+'/gone.png?auth=secret">',/HTTP 404|could not be decoded/],
    ['<style>body{background:url("missing.png")}</style>Missing',/could not be decoded/],
    ['<style>body::before{content:url("missing.png")}</style>Missing',/could not be decoded/],
    ['<style>@media print{body{background:url("'+url+'/corrupt.png")}}</style>Oops',/could not be decoded/],
    ['<link rel="stylesheet" href="'+url+'/gone.css">',/HTTP 404/],
    ['<!doctype html><link rel="stylesheet" href="'+url+'/bad.css"><p>Not styled</p>',/Stylesheet|Cannot confirm print assets/],
    ['<style>@font-face{font-family:T;src:url("'+url+'/corrupt.ttf")}body{font-family:T}</style>Word',/Web font failed|Cannot confirm print assets/],
    ['<script>throw new Error("script failed")</script>',/Script error/],
    ['<div id="host"></div><script>document.getElementById("host").attachShadow({mode:"open"}).innerHTML="<img src=bad.png>"</script>',/could not be decoded/],
    ['<svg><image href="'+url+'/corrupt.png" width="20" height="20"/></svg>',/could not be decoded/],
    ['<img src="'+url+'/marker.png" srcset="'+url+'/corrupt.png 1x">',/could not be decoded/],
    ['<iframe srcdoc="&lt;img src=bad.png&gt;"></iframe>',/could not be decoded/],
    ['<script>window.onbeforeprint=()=>{const i=new Image();i.src="data:image/png;base64,AQID";document.body.append(i)}</script><p>Body</p>',/during print|beforeprint|could not be decoded/],
  ];
  for(const [html,reason] of failures) {
    await page.setContent(html);
    await assert.rejects(page.pdf({...print,path}),error=>reason.test(error.message) && !error.message.includes('secret'),html.slice(0,80));
    assert.equal(await readFile(path,'utf8'),'original-output');
    assert.deepEqual(await readdir(dir),['page.pdf']);
  }
  await page.setContent('<main></main><picture><source media="print" srcset="'+url+'/marker.png"><img src="'+url+'/marker.png" width="32"></picture>'+
    '<script>let count=0;window.onbeforeprint=()=>document.querySelector("main").textContent="COUNT-"+(++count)</script>');
  await page.pdf({...print,path});
  assert.match(text(path),/COUNT-1/);
  assert.equal(await page.evaluate(()=>count),1);
  assert.match(execFileSync('pdfimages',['-list',path],{encoding:'utf8'}),/\bimage\b/);
  await writeFile(path,'original-output');
  await page.setContent('<img loading="lazy" src="'+url+'/pending.png">',{waitUntil:'domcontentloaded'});
  await assert.rejects(page.pdf({...print,timeout:10,path}),/Timed out|timeout/i);
  assert.equal(await readFile(path,'utf8'),'original-output');
  await page.setContent('<link rel="stylesheet" href="'+url+'/late.css">'+
    '<style>@font-face{font-family:Slow;src:url('+url+'/font.ttf)} body{font-family:Slow}</style>'+
    '<div class="hide">SCREEN-ONLY</div><p>SLOW-WEBFONT</p><iframe src="'+url+'/frame"></iframe>'+
    '<section style="break-before:page"><img loading="lazy" src="'+url+'/marker.png"><p>LAZY-LOADED</p></section>',
    {waitUntil:'load'});
  const pdf=await page.pdf({...print,path});
  assert.ok(Buffer.from(pdf).equals(await readFile(path)));
  assert.ok(!text(path).includes('SCREEN-ONLY'));
  assert.match(text(path),/FRAME-CONTENT/);
  assert.match(text(path),/LAZY-LOADED/);
  assert.match(execFileSync('pdffonts',[path],{encoding:'utf8'}),/IBMPlexSans/);
  assert.ok((execFileSync('pdfimages',['-list',path],{encoding:'utf8'}).match(/\bimage\b/g)??[]).length>=2);
  assert.equal(await page.$eval('img',image=>image.loading),'lazy');
  assert.equal(await page.evaluate(()=>matchMedia('print').matches),false);
  await page.goto(url+'/deep-frame');
  await page.pdf({...print,path});
  assert.match(text(path),/LAST PAGE/);
  assert.match(text(path),/FRAME-CONTENT/);
  assert.equal(await page.$eval('iframe',el=>el.loading),'lazy');
  await page.goto(url+'/app');
  await page.waitForSelector('main b');
  await page.pdf({...print,path});
  assert.match(text(path),/READY-482/);
  await page.setContent('<p>Reused after navigation</p>');
  const result=page.pdf({...print,path});
  await assert.rejects(page.pdf(print),/separate page/);
  await result;
  assert.match(text(path),/Reused after navigation/);
  await page.emulateMediaType('screen');
  await page.pdf(print);
  assert.equal(await page.evaluate(()=>matchMedia('screen').matches),true);
  await page.emulateMediaType(null);
  await page.close();
  assert.equal(await checked.executablePath(),await puppeteer.executablePath());
  assert.equal(typeof checked.connect,'function');
  const context=await browser.createBrowserContext();
  const privatePage=await context.newPage();
  await privatePage.setContent('<img src="bad.png">');
  await assert.rejects(privatePage.pdf(print),/could not be decoded/);
  await context.close();
  const connection=await checked.connect({browserWSEndpoint:browser.wsEndpoint()});
  try {
    const connected=await connection.newPage();
    await connected.setContent('<img src="bad.png">');
    await assert.rejects(connected.pdf(print),/could not be decoded/);
    await connected.close();
  } finally {
    await connection.disconnect();
  }
  const atlas=new URL('../examples/browser/atlas.html',import.meta.url).href;
  const wrapped=await browser.newPage();
  await wrapped.goto(atlas);
  await wrapped.waitForSelector('[data-ready=yes]');
  const sample=join(keep??dir,'checked.pdf');
  await wrapped.pdf({...print,path:sample});
  assert.match(text(sample),/PRINT EDITION/);
  assert.match(text(sample),/İstanbul Boğazı/);
  assert.match(text(sample),/北の水路/);
  await browser.close();
  browser=await puppeteer.launch({headless:'shell'});
  const raw=await browser.newPage();
  await raw.goto(atlas);
  await raw.waitForSelector('[data-ready=yes]');
  // Ask both drivers for the same fully loaded document.
  await raw.evaluate(async()=>{
    await Promise.all([...document.images].map(img=>img.decode()));
    await document.fonts.ready;
  });
  await raw.pdf({...print,path:join(keep??dir,'reference.pdf')});
  console.log('Checked error handling, original output, delayed assets, print CSS, web fonts, iframe, lazy loading, page reuse, JS readiness and browser media state');
}finally{
  await browser?.close();
  server.closeAllConnections();
  server.close();
  await rm(dir,{recursive:true,force:true});
}
