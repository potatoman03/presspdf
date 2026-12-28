// Pin the comparison to a local upstream checkout. Import only that tree's
// self-contained public examples. External QA paths in the upstream script are disabled.
import {execFileSync} from 'node:child_process';
import {mkdirSync, readFileSync, writeFileSync, copyFileSync} from 'node:fs';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {join, resolve} from 'node:path';
const project = fileURLToPath(new URL('../', import.meta.url));
const [source, output] = process.argv.slice(2).map(name => resolve(name));
if (!output) throw new Error('Usage: node bench/setup.mjs BLOODPDF_GIT_CHECKOUT NEW_BENCH_DIR');
const revision = '9d19f80ba29801f9af7a8a5311413f31d09f0a39';
const git = (...args) => execFileSync('git', ['-C', source, ...args], {maxBuffer: 16777216});
if (git('rev-parse', revision + '^{commit}').toString().trim() !== revision)
  throw new Error('Expected BloodPDF commit ' + revision);
mkdirSync(output);
for (const dir of ['core/src','adapter/src','web','upstream']) mkdirSync(join(output, dir), {recursive:true});
const files = git('ls-tree', '-r', '--name-only', revision, 'core').toString().trim().split('\n');
for (const path of [...files,'web/presets.js','web/preset-media.js','LICENSE']) {
  writeFileSync(join(output, path), git('show', revision+':'+path));
}
writeFileSync(join(output,'package.json'),'{"type":"module"}\n');
const harness = git('show',revision+':scripts/chrome-parity.mjs').toString();
const subset = harness.slice(0, harness.indexOf('function selectSamplePages('))
  .replace("const REPO_ROOT = resolve(__dirname, '..');","const REPO_ROOT = __dirname;")
  .replace(/const DEFAULT_QA_DIR =[\s\S]*?const FONT_SPECS =/, "const DEFAULT_QA_DIR = join(REPO_ROOT, 'empty'), DEFAULT_RICH_QA_DIR = DEFAULT_QA_DIR;\nconst FONT_SPECS =");
writeFileSync(join(output,'load.mjs'), subset + '\nexport {buildCorpus};\n');
const {buildCorpus} = await import(pathToFileURL(join(output,'load.mjs')));
const cases = await buildCorpus();
const meta = [];
for (const {id,group,name,html,landscape,pageSize} of cases) {
  if (!/^[a-zA-Z0-9_-]+$/.test(id) || /<script\b/i.test(html)) throw new Error('Unexpected fixture ' + id);
  writeFileSync(join(output,'upstream',id+'.html'),html);
  meta.push({id,group,name,landscape,pageSize,bytes:Buffer.byteLength(html)});
}
writeFileSync(join(output,'corpus.json'),JSON.stringify(meta,null,2));
console.log('Loaded', cases.length, 'public BloodPDF documents');
writeFileSync(join(output,'workspace.blood'), 'Workspace {members:["core","adapter"], toolchain:"0.0.25"}\n');
writeFileSync(join(output,'adapter/package.blood'),
  'Package {name:"presspdf", version:"0.3.0", entry:"presspdf.main", caps:[.Stdio,.Env,.Fs,.Scheduler], deps:[Dep {name:"bloodpdf",caps:[]}]}\n');
for (const name of ['src/main.blood','src/batch.blood','src/archive.blood','bench/baseline.blood.in']) {
  copyFileSync(join(project,name),join(output,'adapter/src',name.split('/')[1].replace('.blood.in','.blood')));
}
execFileSync('blood',['pkg','lock'],{cwd:join(output,'adapter'),stdio:'inherit'});
execFileSync('blood',['build','--release','--opt','3','--lto','full','-o',join(output,'bloodpdf')],{cwd:join(output,'adapter'),stdio:'inherit'});

