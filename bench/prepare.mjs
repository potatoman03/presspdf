// Offline except for WPT downloads and uncached Blood package dependencies.
import {execFileSync} from 'node:child_process';
import {copyFileSync,mkdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve,join} from 'node:path';

const project=fileURLToPath(new URL('../',import.meta.url));
const [repo,base]=process.argv.slice(2).map(path=>resolve(path));
if (!base) throw Error('Usage: node bench/prepare.mjs BLOODPDF_GIT_DIR NEW_BENCH_DIR');
const run=(job,...args)=>execFileSync(process.execPath,['bench/'+job+'.mjs',...args],{cwd:project,stdio:'inherit'});
run('setup',repo,base);
run('fonts',join(base,'upstream'),join(base,'fonts'));
run('generate',join(base,'mixed'),'500','196816');
run('generate',join(base,'heldout'),'200','148210');
execFileSync('uv',['run','--with','numpy','--with','pillow','python','bench/patterns.py',join(base,'raster')],
  {cwd:project,stdio:'inherit'});
mkdirSync(join(base,'single'));
copyFileSync(join(project,'examples/native/field-report.html'),join(base,'single/field-report.html'));
for(const sub of ['atlas','assets']) mkdirSync(join(base,sub));
for(const f of ['atlas.html','atlas.css'])
  copyFileSync(join(project,'examples/browser',f),join(base,'atlas',f));
for(const f of ['IBMPlexSans-Regular.ttf','IBMPlexSans-Bold.ttf','IBMPlexMono-Regular.ttf','relief.png','marker.png','detail.jpg'])
  copyFileSync(join(project,'examples/assets',f),join(base,'assets',f));
run('wpt',join(base,'wpt'));
