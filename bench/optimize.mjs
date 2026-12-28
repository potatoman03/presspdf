// Optional profile-guided release build. Both binaries see the same extra
// workload. No generated profile input participates in the timed trials.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtempSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve, join, dirname} from 'node:path';

const project=fileURLToPath(new URL('../', import.meta.url));
const [path,only]=process.argv.slice(2);
if (!path || (only && !['presspdf','bloodpdf'].includes(only)))
  throw Error('Usage: node bench/optimize.mjs BENCHMARK_DIR [presspdf|bloodpdf]');
const base=resolve(path);
const temp=mkdtempSync(join(base,'profile-'));
const input=join(temp,'input');
const seed=5819302, documents=9000;
const run=(cwd,exe,...args)=>execFileSync(exe,args,{cwd,stdio:'inherit'});
const sha=file=>createHash('sha256').update(readFileSync(file)).digest('hex');
const flags=['build','--release','--opt','3','--lto','full'];
try {
  run(project,process.execPath,'bench/generate.mjs',input,String(documents),String(seed));
  const profdata=process.platform==='darwin'
    ? execFileSync('xcrun',['--find','llvm-profdata'],{encoding:'utf8'}).trim()
    : 'llvm-profdata';
  for (const name of ['presspdf','bloodpdf']) {
    if (only && only!==name) continue;
    const primary=name==='presspdf';
    const cwd=primary?project:join(base,'adapter');
    const target=join(primary?project:base,name);
    const raw=join(temp,name);
    const driver=join(temp,name+'-instrumented');
    const result=join(temp,name+'.profdata');
    mkdirSync(raw);
    run(cwd,'blood',...flags,'--pgo=generate='+raw,'-o',driver);
    run(cwd,driver,'archive',input,join(temp,name+'.zip'),'1');
    const chunks=readdirSync(raw).filter(n=>n.endsWith('.profraw')).map(n=>join(raw,n));
    if (!chunks.length) throw Error('Empty compiler profile');
    run(cwd,profdata,'merge',...chunks,'-o',result);
    const stage=mkdtempSync(join(dirname(target),'.build-'));
    try {
      const output=join(stage,name);
      run(cwd,'blood',...flags,'--pgo=use='+result,'-o',output);
      run(cwd,output,'--version');
      renameSync(output,target);
    } finally {
      rmSync(stage,{recursive:true,force:true});
    }
    const record={compiler:'blood',flags,profile:{documents,seed},binary:sha(target)};
    writeFileSync(join(base,name+'.build.json'),JSON.stringify(record,null,2)+'\n');
  }
} finally {
  rmSync(temp,{recursive:true,force:true});
}
