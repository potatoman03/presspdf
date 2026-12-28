import assert from 'node:assert/strict';
import {join,resolve} from 'node:path';
import {mkdir} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import puppeteer from 'puppeteer';

const shots=process.argv[2];
if(shots) await mkdir(shots,{recursive:true});
const browser=await puppeteer.launch({headless:'shell'});
const errors=[];
try{
  const p=await browser.newPage();
  p.on('pageerror',e=>errors.push(e.message));
  p.on('request',req=>{if(/^https?:/.test(req.url()))errors.push('Unexpected network request')});
  const snap=async name=>{if(shots) await p.screenshot({path:join(shots,name+'.png')})};
  await p.setViewport({width:1410,height:950});
  await p.goto(pathToFileURL(resolve('race.html')).href);
  await p.waitForFunction(()=>document.querySelector('#ref').naturalWidth>1 && !document.querySelector('#diff').disabled,{timeout:5000});
  await snap('desktop');
  const measures=await p.$$eval('#workload option',opts=>opts.map(o=>o.value));
  for(const id of measures){
    await p.select('#workload',id);
    const stats=await p.$eval('#metrics',el=>el.textContent);
    assert.ok(!stats.includes('undefined')&&!stats.includes('NaN'),stats);
    assert.ok(stats.length>15);
    const expected=/^(mixed-|archive-)/.test(id)?'mixed-1':id;
    const displayed=await p.evaluate(()=>pages[+document.querySelector('#sample').value].case);
    assert.equal(displayed, expected, id+' has the wrong preview');
    const ram=await p.$$eval('#bars .rss',nodes=>nodes.map(node=>node.textContent));
    if(['mixed-1','archive-1','raster'].includes(id)) assert.equal(ram.length,3);
    for (const value of ram) assert.match(value,/^[\d.]+ MB$/);
  }
  assert.equal(measures.length,17);
  for(const family of ['mixed','archive']){
    await p.select('#workload',family+'-1');
    await p.click('#scaling summary');
    assert.equal(await p.$$eval('#by-worker tr',rows=>rows.length),5);
    await p.click('[data-case="'+family+'-16"]');
    assert.equal(await p.$eval('#workload',el=>el.value),family+'-16');
    assert.equal(await p.$eval('#by-worker [aria-pressed="true"]',el=>el.textContent),'16');
    assert.match(await p.$eval('#situation',el=>el.textContent),/16 native workers/);
    if(family==='archive') await snap('scaling');
    await p.click('#scaling summary');
  }
  await p.select('#workload','single');
  await p.click('#replay');
  await p.waitForFunction(()=>!document.querySelector('#replay').disabled,{timeout:2000});
  await p.select('#workload','mixed-1');
  await p.click('#expand');
  assert.ok(await p.$eval('#proof',el=>el.classList.contains('big-view')));
  await p.keyboard.press('Escape');
  assert.ok(!await p.$eval('#proof',el=>el.classList.contains('big-view')));
  const cases=await p.$$eval('#sample option',opts=>opts.map(o=>o.value));
  let n=0;
  for (const i of cases) {
    await p.select('#sample',i);
    const modes=await p.$$eval('#renderer option',opts=>opts.map(o=>o.value));
    for(const key of modes) {
      await p.select('#renderer',key);
      await p.waitForFunction(()=>!document.getElementById('diff').disabled,{timeout:4000});
      await p.click('#diff');
      const label=await p.$eval('#verdict',el=>el.textContent);
      const identical=await p.evaluate(()=>document.querySelector('#ref').src===document.querySelector('#test').src);
      if(identical) assert.match(label,/^0\.000%/,i+': '+label);
      else assert.ok(parseFloat(label)>0,label);
      if(i==='1' && key==='presspdf') await snap('difference');
      await p.click('#reset');
      assert.ok(await p.$eval('#delta',el=>el.hidden));
      n++;
    }
  }
  for(const mode of ['auto','native','checked']){
    await p.click('[data-mode='+mode+']');
    const path=mode==='checked'?'presspdf':'presspdf/'+mode;
    assert.ok((await p.$eval('#snippet',e=>e.textContent)).includes("'"+path+"'"));
  }
  await p.select('#workload','mixed-1');
  await p.evaluate(()=>window.scrollTo(0,0));
  for(const [width,height] of [[1024,800],[820,980],[390,844],[320,720]]){
    await p.setViewport({width,height});
    const overflow=await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth);
    assert.equal(overflow,false,'Overflow at '+width);
    await snap('width-'+width);
    if(width===390){await p.$eval('#checks',e=>e.scrollIntoView());await snap('mobile-checks');}
    if(width===390){
      await p.$eval('#proof',e=>e.scrollIntoView({block:'start'}));
      await snap('mobile-compare');
      await p.evaluate(()=>window.scrollTo(0,0));
    }
  }
  assert.deepEqual(errors,[]);
  console.log(measures.length,'timing cases and',n,'page comparisons verified at five viewport sizes');
}finally{await browser.close()}
