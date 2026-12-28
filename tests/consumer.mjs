// Run from this source tree or copy this one file into a fresh npm consumer.
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import puppeteer from 'presspdf';
import automatic from 'presspdf/auto';
import fast, {Unsupported} from 'presspdf/native';

const require=createRequire(import.meta.url);
assert.equal(typeof require('presspdf').launch,'function');
const out=await mkdtemp(join(tmpdir(),'press-consumer-'));
const html='<!doctype html><style>@page{size:A4;margin:15mm}h1{color:#07a}</style><h1>One import</h1>';
const dynamic='<main></main><script>document.querySelector("main").textContent="Script ran"</script>';
const options={format:'A4', printBackground:true, preferCSSPageSize:true};
const words=bytes=>execFileSync('pdftotext',['-','-'],{input:bytes,encoding:'utf8'});
try {
  for(const [name,api] of Object.entries({checked:puppeteer,fast,automatic})){
    const browser=await api.launch();
    try{
      const page=await browser.newPage();
      const path=join(out,name+'.pdf');
      await page.setContent(html);
      const bytes=await page.pdf({...options,path});
      assert.ok(Buffer.from(bytes).equals(await readFile(path)));
      assert.match(words(bytes),/One import/);
      if(name==='automatic') assert.equal(page.lastRenderer,'native');
      await page.setContent(dynamic);
      if(name==='fast'){
        await assert.rejects(page.pdf(options),Unsupported);
      }else{
        const data=await page.pdf(options);
        assert.match(words(data),/Script ran/);
        if(name==='automatic') assert.equal(page.lastRenderer,'chromium');
      }
      await page.close();
      execFileSync('qpdf',['--check',path]);
    } finally {
      await browser.close();
    }
  }
  if(process.argv.includes('--installed')){
    const bin=name=>join(process.cwd(),'node_modules','.bin',name);
    assert.match(execFileSync(bin('presspdf'),['--version'],{encoding:'utf8'}),/^PressPDF 0\.3\.0/);
    await writeFile(join(out,'input.html'),html);
    for(const args of [[],['--auto']]){
      const path=join(out,'file.pdf');
      await writeFile(path,'old');
      execFileSync(bin('presspdf-print'),[...args,join(out,'input.html'),path]);
      assert.match(words(await readFile(path)),/One import/);
    }
  }
  console.log('All three package entry points produced searchable PDFs and handled dynamic HTML as documented');
} finally {
  await rm(out,{recursive:true,force:true});
}
