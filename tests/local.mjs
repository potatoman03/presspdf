import {mkdtemp, mkdir, writeFile, readFile, copyFile, symlink, rm, readdir} from 'node:fs/promises';
import {spawnSync,execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const base=await mkdtemp(join(tmpdir(),'press-files-'));
const dir=join(base,'site');
const binary=fileURLToPath(new URL('../presspdf',import.meta.url));
const source=join(dir,'station sheet.html');
const dest=join(base,'out.pdf');
const run=(path=dest)=>spawnSync(binary,['render',source,path],{encoding:'utf8',timeout:5000});
try {
  await mkdir(dir);
  await Promise.all(['styles','img','type'].map(d=>mkdir(join(dir,d))));
  for (const [name,path] of [['IBMPlexSans-Regular.ttf','type/Regular.ttf'],
      ['marker.png','img/map logo.png'],['detail.jpg','img/cover.jpg']]) {
    await copyFile(new URL('../examples/assets/'+name,import.meta.url),join(dir,path));
  }
  const style='@font-face{font-family:Local;src:url("../type/Regular.ttf") format("truetype")}\n'+
    'body{margin:0;font:16px/1.3 Local;color:#153330}\n'+
    '.map{height:125px;background:url(../img/cover.jpg?theme=1) center / cover no-repeat}\n'+
    '.screen{display:none}.after{display:none}';
  await writeFile(join(dir,'styles','print.css'),style);
  const html=`<!doctype html><meta charset="utf-8">
    <style>.after{display:none}.screen{display:block}</style>
    <link rel="stylesheet" href="styles/print.css?v=8" media="print">
    <style>.after{display:block}</style>
    <body><p class="screen">OMIT</p><div class="map"></div>
      <p class="after">İzmir / Çeşme</p><img width="35" src="img/map%20logo.png#v">
      <section style="height:22px;background:url('./img/cover.jpg') no-repeat"></section>
    </body>`;
  await writeFile(source,html);
  const result=run();
  assert.equal(result.status,0,result.stderr);
  const data=await readFile(dest);
  execFileSync('qpdf',['--check',dest]);
  const text=execFileSync('pdftotext',[dest,'-'],{encoding:'utf8'});
  assert.match(text,/İzmir \/ Çeşme/);
  assert.doesNotMatch(text,/OMIT/);
  assert.ok(data.includes(await readFile(join(dir,'img/cover.jpg'))));
  assert.equal((data.toString('latin1').match(/\/Subtype \/Image\b/g)??[]).length,3);
  assert.match(execFileSync('pdffonts',[dest],{encoding:'utf8'}),/IBMPlexSans/);
  const stdout=execFileSync(binary,['render',source,'-']);
  assert.ok(stdout.equals(data));
  const batch=join(base,'many');
  execFileSync(binary,['batch','--local',dir,batch,'2'],{stdio:'pipe'});
  assert.ok((await readFile(join(batch,'station sheet.pdf'))).equals(data));
  const archive=join(base,'many.zip');
  execFileSync(binary,['archive','--local',dir,archive,'2'],{stdio:'pipe'});
  assert.ok(execFileSync('unzip',['-p',archive,'station sheet.pdf']).equals(data));
  assert.notEqual(run().status,0);
  assert.ok(data.equals(await readFile(dest)));
  assert.equal(spawnSync(binary,[],{input:html}).status,2);
  await symlink('img',join(dir,'alias'));
  await symlink('cover.jpg',join(dir,'img','link.jpg'));
  await copyFile(join(dir,'img','cover.jpg'),join(base,'other.jpg'));
  for(const bad of ['../other.jpg','%2E%2e/other.jpg','/tmp/other.jpg','https://example.org/other.jpg',
    'alias/cover.jpg','img/link.jpg','file:///tmp/a.jpg','img/missing.png','img/bad%00.png','styles/print.css']) {
    const newPath=join(base,'error.pdf');
    await writeFile(source,'<img src="'+bad+'">');
    const fail=run(newPath);
    assert.equal(fail.status,2,bad+': '+fail.stderr);
    assert.ok(!(await readdir(base)).includes('error.pdf'));
  }
  await writeFile(source,'<link rel="stylesheet" href="missing.css"><p>Cannot print</p>');
  assert.equal(run(join(base,'error.pdf')).status,2);
  assert.ok(!(await readdir(base)).includes('error.pdf'));
  console.log('Relative CSS, source order, font, JPEG, alpha, escaped paths and 11 invalid file references passed');
} finally {
  await rm(base,{recursive:true,force:true});
}
