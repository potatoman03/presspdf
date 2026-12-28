// Local regression suite. No public corpus or source checkout required.
import {execFileSync} from 'node:child_process';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const root=fileURLToPath(new URL('../',import.meta.url));
const temp=mkdtempSync(join(tmpdir(),'press-check-'));
const run=(exe,...args)=>execFileSync(exe,args,{cwd:root,stdio:'inherit'});
const node=(...args)=>run(process.execPath,...args);
const py=(script,...args)=>run('uv','run','--with','pymupdf','--with','numpy','--with','pillow>=11.3',
  '--with','fonttools','python','tests/'+script+'.py',...args);
const out=name=>join(temp,name);
try {
  run('./presspdf','--version');
  node('tests/native.mjs');
  node('tests/paper.mjs');
  node('tests/local.mjs');
  py('images');
  py('color');
  py('fonts');
  py('proof');
  py('formats');
  py('archive');
  node('tests/browser.mjs',temp);
  py('compare',out('reference.pdf'),out('checked.pdf'),out('atlas.json'),'--dpi','192','--exact');
  for(const [input,name] of [['examples/ticket.html','ticket'],['examples/native/field-report.html','field']]) {
    const target=out(name+'.pdf');
    run('./presspdf','render',input,target);
    run('qpdf','--check',target);
    py('sources',input,target);
    const info=execFileSync('pdfinfo',[target],{encoding:'utf8'});
    assert.match(info,/Pages:\s+1\b/);
    node('print.mjs','--auto',input,out(name+'-auto.pdf'));
    assert.ok(readFileSync(target).equals(readFileSync(out(name+'-auto.pdf'))));
  }
  node('print.mjs','--auto','examples/browser/atlas.html',out('browser-auto.pdf'));
  py('compare',out('reference.pdf'),out('browser-auto.pdf'),out('auto.json'),'--dpi','144','--exact');
  console.log('Local regression suite passed');
} finally {
  rmSync(temp,{recursive:true,force:true});
}
