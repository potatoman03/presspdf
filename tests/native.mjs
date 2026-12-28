import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {mkdtemp, readFile, writeFile, readdir, rm, mkdir, symlink} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {invoice} from './previous.mjs';
import native, {Unsupported} from '../native.mjs';
import automatic from '../auto.mjs';

const dir=await mkdtemp(join(tmpdir(),'press-native-'));
const exe=fileURLToPath(new URL('../presspdf',import.meta.url));
const shell={headless:'shell'};
const options={format:'a4',printBackground:true,preferCSSPageSize:true,tagged:false};
const asset=async name=>(await readFile(new URL('../examples/assets/'+name,import.meta.url))).toString('base64');
const icon='data:image/png;base64,'+await asset('marker.png');
const text=bytes=>execFileSync('pdftotext',['-','-'],{input:bytes,encoding:'utf8'}).replace(/\s+/g,' ');
const path=join(dir,'output.pdf');
const check=file=>execFileSync('qpdf',['--check',file]);
const invoke=(...args)=>spawnSync(exe,args,{encoding:'utf8',timeout:10000});
const good=proc=>{
  assert.equal(proc.status,0,proc.stderr);
  return proc;
};
const report=await readFile(new URL('../examples/native/field-report.html',import.meta.url),'utf8');
let browser;
try {
  browser=await native.launch(shell);
  const a=await browser.newPage(), b=await browser.newPage();
  const first=invoice(3), next=invoice(19);
  await a.setContent(first.html);
  await b.setContent(next.html);
  const [left,right]=await Promise.all([a.pdf({...options,path}),b.pdf(options)]);
  assert.ok(left.equals(await readFile(path)));
  check(path);
  assert.ok(text(left).includes(first.id) && text(left).includes(first.total));
  assert.ok(text(right).includes(next.id) && !text(right).includes(first.id));
  await a.setContent(report);
  const changed=await a.pdf(options);
  assert.match(text(changed),/Soundings/);
  assert.doesNotMatch(text(changed),/Invoice/);

  const failures=[
    '<style>div{backdrop-filter:blur(1px)}</style><div>glass</div>',
    '<div style="break-before:column">Column</div>',
    '<style>p:nth-child(bad){color:red}</style><p>Invalid</p>',
    '<style>p:nth-child(2n of .x){color:blue}</style><p>Needs full CSS</p>',
    '<div style="page-break-after:right">Recto</div>',
    '<div style="break-inside:avoid-region">Region</div>',
    '<script>document.body.innerText="dynamic"</script>',
    '<link rel="stylesheet" href="other.css">',
    '<img src="bad.png">',
    '<img src="data:image/png;base64,AA==">',
    '<section style="background:url(unavailable.jpg)">Background</section>',
    '<div style="font-family:ThisFontIsNotHere">Missing</div>',
    '<section dir="rtl">Arabic</section>',
    '<a href="#absent">Go to section</a>',
    '<div style="'+'x'.repeat(80000)+':77">Unsupported</div>',
  ];
  await a.setContent('<p>Simple</p>');
  for(const args of [{format:'A3'},{tagged:true},{printBackground:false},{margin:{top:'24em'}},{pageRanges:'1'}]){
    await assert.rejects(a.pdf({...options,path,...args}),Unsupported);
  }
  for(const html of failures) {
    await a.setContent(html);
    const [rejected,recovery]=await Promise.allSettled([a.pdf({...options,path}),b.pdf(options)]);
    assert.ok(rejected.reason instanceof Unsupported,html.slice(0,120));
    assert.ok(text(recovery.value).includes(next.id));
  }
  assert.ok(left.equals(await readFile(path)));
  assert.deepEqual(await readdir(dir),['output.pdf']);
  const rows=Array.from({length:1000},(_,i)=>'<p>Row '+i+' is printed once.</p>').join('');
  await a.setContent('<style>p{margin:4px}</style>'+rows);
  const large=await a.pdf({...options,path});
  check(path);
  assert.ok(large.length>65536);
  assert.equal((text(large).match(/is printed once/g)??[]).length,1000);
  await b.setContent('<p>LANDSCAPE</p>');
  const landscape=await b.pdf({format:'letter',landscape:true,margin:{left:'1in',right:'1cm',bottom:24,top:'3mm'}});
  assert.match(execFileSync('pdfinfo',['-'],{encoding:'utf8',input:landscape}),/792 x 612 pts/);
  console.log('Native jobs passed for distinct pages, changed markup, recovery, large frames, options and preserved files');

  const rich=`<!doctype html><style>
    @font-face{font-family:"Sheet"; src:url(data:font/ttf;base64,${await asset('IBMPlexSans-Regular.ttf')})}
    @page{size:A4;margin:16mm;@bottom-right{content:counter(page) " / " counter(pages)}}
    :root{--ink:#2e364b;--accent:var(--missing,#688ab0)}
    body{font:16px/1.55 Sheet;color:var(--ink)}
    .band{background:linear-gradient(90deg,var(--accent),#f7d4a5);padding:16px;border-radius:12px}
    .plot{opacity:0.8}
    .next{break-before:page}
    @media print{.web{display:none}}
  </style><div class="band">İstanbul &amp; İzmir</div><span class="web">DO-NOT-PRINT</span>
  <a href="#jump">See details</a><section class="plot">
    <svg viewBox="0 0 180 40" width="180" height="40"><path d="M0 36 L40 8 L80 18 L130 4" fill="none" stroke="#143a49"/>
    <text x="168" y="29" font-size="10" text-anchor="end">Harbour</text></svg>
  </section><div id="jump" class="next">Details</div><a href="https://example.org/a?x=2&amp;y=3">Read more</a>`;
  await a.setContent(rich);
  const data=await a.pdf({...options,path});
  check(path);
  assert.match(text(data),/İstanbul & İzmir/);
  assert.match(text(data),/Harbour/);
  assert.match(text(data),/Details/);
  assert.doesNotMatch(text(data),/DO-NOT-PRINT/);
  assert.match(execFileSync('pdfinfo',[path],{encoding:'utf8'}),/Pages:\s+2/);
  assert.match(execFileSync('pdfinfo',['-url',path],{encoding:'utf8'}),/https:\/\/example\.org\/a\?x=2&y=3/);
  assert.ok(data.includes('/Dest [') && data.includes('/Shading') && data.includes('/ToUnicode'));
  await a.close();
  await assert.rejects(a.pdf(options),/Page is closed/);
  await browser.close();
  await assert.rejects(browser.newPage(),/Browser is closed/);
  console.log('Print styles, embedded TrueType, variables, SVG, gradients, page breaks and links passed');

  const selectors=await browserForCascade();
  async function browserForCascade() {
    const clauses=Array.from({length:830},(_,i)=>'.selector'+i+'{display:none}').join('');
    const rowSet=Array.from({length:34},(_,j)=>{
      const count=3+j%4;
      const row=Array.from({length:count},(_,k)=>
        '<span class="chosen extra" style="display:block">WORD'+j+'X'+k+'</span>').join('');
      return '<div>'+row+'</div>';
    }).join('');
    const expected=[];
    for(let j=0;j<34;j++) {
      for(let k=0;k<3+j%4;k++) {
        if(k%2===0 && k!==1+j%4 && k<5) expected.push('WORD'+j+'X'+k);
      }
    }
    const driver=await native.launch(shell);
    try {
      const target=await driver.newPage();
      const html='<style>div {display:block}'+clauses+
        'div > span.chosen.extra:nth-child(2n) {display:none !important}'+
        'span:nth-last-child(2),span:nth-child(n + 6) {display:none !important}'+
        '.extra:nth-child(-n + 5) {color:var(--ink)}'+
        ':root{--ink:#124636} .selector729{display:block!important}'+
        '</style>'+rowSet+'<aside class="selector729">ORDER-CHECK</aside>';
      await target.setContent(html);
      const result=text(await target.pdf(options));
      assert.match(result,/ORDER-CHECK/);
      assert.deepEqual(result.match(/WORD\d+X\d+/g),expected);
      return expected.length;
    } finally { await driver.close(); }
  }
  console.log(selectors,'visible cells matched CSS sibling formulas, specificity, variables and important priority');

  const files=join(dir,'inputs'), output=join(dir,'pdf'), zip=join(dir,'output.zip');
  await mkdir(files);
  await writeFile(join(files,'alpha.html'),report);
  await writeFile(join(files,'beta.html'),first.html);
  await symlink('alpha.html',join(files,'link.html'));
  good(invoke('batch',files,output,'3'));
  assert.deepEqual((await readdir(output)).sort(),['alpha.pdf','beta.pdf']);
  assert.notEqual(invoke('batch',files,output,'1').status,0);
  good(invoke('archive',files,zip,'3'));
  const packed=await readFile(zip);
  for(const name of ['alpha.pdf','beta.pdf']){
    const printed=await readFile(join(output,name));
    assert.ok(printed.equals(execFileSync('unzip',['-p',zip,name])));
    check(join(output,name));
  }
  assert.notEqual(invoke('archive',files,zip,'1').status,0);
  assert.ok((await readFile(zip)).equals(packed));
  await writeFile(join(files,'broken.html'),'<script>bad()</script>');
  assert.notEqual(invoke('archive',files,join(dir,'fail.zip'),'4').status,0);
  assert.ok(!(await readdir(dir)).includes('fail.zip'));
  const partial=join(dir,'partial');
  assert.notEqual(invoke('batch',files,partial,'2').status,0);
  assert.deepEqual((await readdir(partial)).sort(),['alpha.pdf','beta.pdf']);
  console.log('Batch and archive agree byte-for-byte, skip symlinks, protect existing outputs and report errors');

  browser=await automatic.launch(shell);
  const page=await browser.newPage();
  await page.setContent(report);
  assert.ok(changed.equals(await page.pdf(options)));
  assert.equal(page.lastRenderer,'native');
  assert.equal(page.fallbackReason,undefined);
  await page.setContent('<main></main><script>window.runs=(window.runs||0)+1;document.querySelector("main").textContent="RUN-"+window.runs</script>');
  const js=await page.pdf(options);
  assert.equal(page.lastRenderer,'chromium');
  assert.match(text(js),/RUN-1/);
  assert.equal(await page.evaluate(()=>window.runs),1);
  await page.setContent('<p>AFTER</p>');
  await page.pdf(options);
  assert.equal(page.lastRenderer,'chromium');
  const extra=await browser.newPage();
  await extra.setContent('<div style="writing-mode:vertical-rl">ROTATED</div>');
  await extra.pdf(options);
  assert.equal(extra.lastRenderer,'chromium');
  assert.match(extra.fallbackReason,/writing-mode|Unsupported/);
  const more=await browser.newPage();
  await more.setContent(report);
  await more.pdf({...options,tagged:true});
  assert.equal(more.lastRenderer,'chromium');
  const errorPage=await browser.newPage();
  await errorPage.setContent('<img src="broken.png">');
  await assert.rejects(errorPage.pdf(options),/could not be decoded/);
  await errorPage.close();
  await browser.close();
  console.log('Auto mode runs scripts once and promotes unsupported CSS and options to checked Chromium');

  browser=await native.launch();
  const links=await browser.newPage();
  await links.setContent(`<style>body{margin:0;font:16px Arial}img{vertical-align:middle}</style><p>
    Before <a href="https://example.org/icon"><img width="34" src="${icon}"></a> After
    <img width="20" src="${icon}">
    <a href="https://example.org/chart"><svg width="20" height="16" viewBox="0 0 20 16">
      <circle cx="8" cy="8" r="5" fill="#019070"/></svg></a> End</p>`);
  const icons=await links.pdf({...options,path});
  check(path);
  assert.match(text(icons),/Before After End/);
  const urls=execFileSync('pdfinfo',['-url',path],{encoding:'utf8'});
  assert.match(urls,/example\.org\/icon/);
  assert.match(urls,/example\.org\/chart/);
  assert.equal((icons.toString('latin1').match(/\/Subtype \/Image\b/g)??[]).length,2);
  console.log('Inline PNGs share one image and one mask, with clickable bitmap and SVG links');
} finally {
  await browser?.close();
  await rm(dir,{recursive:true,force:true});
}
