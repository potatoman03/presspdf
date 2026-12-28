// Deterministic sample of independent WPT rendering inputs. This is PDF
// comparison against headless Chrome, not a run of the WPT conformance suite.
import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';

const [dest,treeFile]=process.argv.slice(2);
if(!dest) throw new Error('Usage: node bench/wpt.mjs NEW_FOLDER [CSS_TREE_JSON]');
const revision='afc95417eede8a4adacc640c8e6434f409cf257a';
const root='https://raw.githubusercontent.com/web-platform-tests/wpt/'+revision+'/css/';
const manifest=new URL('wpt.json',import.meta.url);
const groups=['backgrounds','break','color','display','flexbox','grid','images','multicol',
  'overflow','page','position','sizing','tables','text','transforms','writing-modes'];
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const perGroup=4;
function eligible(text) {
  // No test harness, script, navigation, relative font, media, or server
  // dependency. Do not reject on CSS features or any renderer result.
  return /<link\b[^>]*\brel\s*=\s*["']?match\b/i.test(text)
    && !/<(?:script|frame|iframe|object|embed|video|audio|base|portal|applet|fencedframe)\b|\son\w+\s*=|@import\b|@font-face\b|ahem|reftest-wait|http-equiv|rel\s*=\s*["']?(?:stylesheet|preload|prefetch|preconnect)\b/i.test(text)
    && !/\b(?:src|srcset|poster|background)\s*=/i.test(text)
    && !/url\((?!\s*['"]?#)/i.test(text)
    && !/<(?:use|image)\b[^>]*href\s*=/i.test(text);
}
async function get(path) {
  if(!/^css-[a-z-]+\/[a-zA-Z0-9_.\/-]+\.html$/.test(path) || path.includes('..')) throw Error('Unexpected WPT path');
  const url=root+path;
  for(let i=0;i<3;i++){
    const res=await fetch(url,{signal:AbortSignal.timeout(25000)});
    if(res.ok) return Buffer.from(await res.arrayBuffer());
    if(res.status<500 || i===2) throw Error(url+' HTTP '+res.status);
  }
}
const tree=treeFile?JSON.parse(await readFile(treeFile)).tree:null;
const pinned=tree?null:JSON.parse(await readFile(manifest));
if(pinned && pinned.revision!==revision) throw new Error('Unexpected WPT revision');
await mkdir(dest);
async function select(group){
  const paths=tree ? tree.map(e=>e.path)
    .filter(path=>path.startsWith('css-'+group+'/') && /^[a-zA-Z0-9_.\/-]+\.html$/.test(path))
    .filter(path=>!/(?:reference|[-._/]ref\b|[-._/]ref\d|support|resources|crash|tentative|manual|invalid)/i.test(path))
    .sort((a,b)=>hash(a).localeCompare(hash(b))) :
    pinned.files.filter(entry=>entry.group===group).map(entry=>entry.path);
  const out=[];
  for(const path of paths){
    const bytes=await get(path);
    if(!eligible(bytes.toString('utf8'))) continue;
    const id=group+'-'+String(out.length+1);
    const sha256=hash(bytes);
    if(pinned && !pinned.files.some(item=>item.id===id && item.path===path && item.sha256===sha256))
      throw new Error('Source mismatch for '+path);
    await writeFile(join(dest,id+'.html'),bytes,{flag:'wx'});
    out.push({id,group,path,sha256});
    if(out.length===perGroup) break;
  }
  if(out.length!==perGroup) throw Error('Too few eligible files in '+group);
  return out;
}
const files=[];
for(let i=0;i<groups.length;i+=4){
  const result=await Promise.all(groups.slice(i,i+4).map(select));
  files.push(...result.flat());
  console.log('Downloaded',files.length,'of',perGroup*groups.length);
}
if(tree) await writeFile(manifest,JSON.stringify({revision,files},null,2)+'\n');

