// A seeded document grammar. Each input is written to disk before a timed run.
// The engines receive ordinary HTML, with no layout hints or field positions.
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';

const [root, count = '500', seed = '196816'] = process.argv.slice(2);
if (!root || !(Number(count) > 0)) throw new Error('Expected NEW_INPUT_DIR [count] [seed]');
let state = Number(seed) >>> 0;
function random(n) {
  state = (Math.imul(1664525,state)+1013904223) >>> 0;
  return Math.floor(state*n / 4294967296);
}
function pick(xs) { return xs[random(xs.length)]; }
const list = (n,fn) => Array.from({length:n},(_,i)=>fn(i)).join('');
const data = filename => 'data:image/' + (filename.endsWith('.jpg')?'jpeg':'png') +
  ';base64,'+readFileSync(new URL('../examples/assets/'+filename,import.meta.url)).toString('base64');
const [map, jpg, icon] = ['relief.png','detail.jpg','marker.png'].map(data);
const palette = ['#20393f','#224a87','#814239','#5a4475','#1f594f','#40522a'];
const places = ['Cape Rowan','Moor Island','South Bay','East Strait','Bay Point','South Pier','West Bank','Point Red'];
const lines = [
  'The survey crew mapped both banks on foot and took the remaining readings from the launch.',
  'The second sounding confirmed the depth at the edge of the old channel.',
  'Station markers are visible from the path above the sheltered inlet.',
  'The high tide reached the south pier just before the wind changed.',
  'The two newest stations share a reference point on the western ridge.',
  'After sunset, the crew returned to the harbor with the recorder and sample cases.',
  'The passage curves north below a long shelf of weathered stone.',
  'Readings are rounded to one decimal place and use the elevation at the pier as zero.'
];
function document(index) {
  const id='OBS-'+String(index).padStart(5,'0');
  const accent=pick(palette), site=pick(places), base=12+random(4), gap=8+random(13);
  const sections=[
    () => '<section><h2>Field notes</h2><p>'+list(2+random(4),()=>pick(lines)+' ')+'</p></section>',
    () => '<aside style="padding:'+ (9+random(13)) +'px;border-left:4px solid '+accent+';background:#f0f4f6"><b>Observation</b><p>'+pick(lines)+'</p></aside>',
    () => '<section><h2>Station readings</h2><table><thead><tr><th>Position</th><th>Depth</th><th>Time</th><th>Samples</th></tr></thead><tbody>'+
      list(2+random(8), i=>'<tr><td>'+pick(places)+'</td><td>'+(2+random(20))+'.'+random(10)+' m</td><td>'+String(6+i).padStart(2,'0')+':'+(10+random(49))+'</td><td>'+(20+random(240))+'</td></tr>')+'</tbody></table></section>',
    () => {
      const n = 2+random(3);
      return '<section class="grid" style="grid-template-columns:repeat('+n+',1fr);gap:'+(5+random(11))+'px">'+
        list(n,i=>'<div class="value"><small>'+places[(i+index)%places.length]+'</small><div style="font-size:'+(17+random(10))+'px"><b>'+(1+random(15))+'.'+random(10)+' m</b></div></div>')+'</section>';
    },
    () => '<div style="display:flex;gap:14px;align-items:center">'+list(2+random(2),i=>'<div style="flex:'+(1+random(2))+';border-top:2px solid '+accent+';padding-top:8px"><b>Track '+(i+1)+'</b><p>'+pick(lines)+'</p></div>')+'</div>',
    () => '<section><h2>Depth trace</h2><svg style="display:block;width:100%;height:76px" viewBox="0 0 640 76">'+
      '<line x1="0" y1="74" x2="640" y2="74" stroke="#b7c1c1"/><polyline fill="none" stroke="'+accent+'" stroke-width="3" points="'+
      list(17,i=>i*40+','+(8+random(58))+' ')+'"/></svg></section>',
    () => '<section><h2>Next visits</h2><ol>'+list(2+random(3),()=>'<li>'+pick(lines)+'</li>')+'</ol></section>',
    () => '<section><h2>Review</h2><p>Checked by <strong>Marine surveys</strong> &amp; <em>Field services</em>. See <a href="https://example.org/survey/'+id+'">the complete log</a>.</p><p>'+pick(lines)+'</p></section>'
  ];
  const blocks=[];
  const total=2+random(4);
  for (let i=0;i<total;i++) blocks.push(sections.splice(random(sections.length),1)[0]());
  const mode = random(6);
  if (mode < 3) {
    const photo = mode===0 ? '<img alt="Map" width="100%" style="height:'+(96+random(61))+'px;object-fit:cover" src="'+map+'">' :
      '<div style="display:flex;align-items:center;gap:19px"><img alt="Detail" width="'+(mode===1?138:42)+'" src="'+(mode===1?jpg:icon)+'"><div style="flex:1"><b>'+site+'</b><p>'+pick(lines)+'</p></div></div>';
    blocks.splice(random(blocks.length+1),0,photo);
  }
  const orientation = random(8)===0?'landscape':'portrait';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${id}</title>
<style>
@page{size:${pick(['A4','Letter'])} ${orientation};margin:${27+random(36)}px ${33+random(27)}px}
*{box-sizing:border-box}
body{margin:0;font:${base}px/1.4 Arial,sans-serif;color:#233b42}
header{padding-bottom:${gap}px;border-bottom:${1+random(3)}px solid ${accent}}
code{font:12px Courier;color:${accent};letter-spacing:1px}
h1{font-size:${28+random(18)}px;line-height:1.1;letter-spacing:-1px;color:${accent};margin:8px 0 0}
h2{font-size:${base+3}px;margin:0 0 5px}
article{margin-top:${gap}px;break-inside:avoid}
p{margin:4px 0 0}
ol{margin:0;padding-left:25px}
.grid{display:grid}
.value{border-radius:${random(11)}px;background:#eef3f4;padding:${8+random(9)}px}
table{border-collapse:collapse;table-layout:fixed;width:100%}
td,th{font-size:${base-1}px;text-align:right;padding:${4+random(6)}px;border-bottom:1px solid #c5d2cf}
td:first-child,th:first-child{width:34%;text-align:left}
th{background:${accent};color:white}
tbody tr:nth-child(even){background:#f2f7f7}
a{color:${accent}}
footer{font:11px Courier;margin-top:${gap}px;border-top:1px solid #bfcaca;padding-top:9px}
img{display:block;border-radius:${random(10)}px}
@media print{.note{display:none}}
</style></head><body><header><code>${id}</code><h1>${site} ${pick(['observations','survey','station log','field record'])}</h1></header>
${blocks.map(part=>'<article>'+part+'</article>').join('\n')}
<p class="note">Screen only</p><footer>END-${String(index).padStart(5,'0')} &nbsp; / &nbsp; Coastal survey</footer></body></html>`;
}
mkdirSync(root);
const hashes = new Set(), structures = new Set();
let images=0, tables=0, svgs=0, grid=0, flex=0, bytes=0;
for(let i=1;i<=Number(count);i++) {
  const html=document(i);
  hashes.add(createHash('sha256').update(html).digest('hex'));
  structures.add((html.match(/<\w+/g)??[]).join(','));
  images+=Number(html.includes('<img '));
  tables+=Number(html.includes('<table>'));
  svgs+=Number(html.includes('<svg '));
  grid+=Number(html.includes('class="grid"'));
  flex+=Number(html.includes('display:flex'));
  bytes+=Buffer.byteLength(html);
  writeFileSync(join(root,'obs-'+String(i).padStart(5,'0')+'.html'),html);
}
const summary = {count:Number(count),seed:Number(seed),unique:hashes.size,structures:structures.size,bytes,images,tables,svgs,grid,flex};
console.log(JSON.stringify(summary));

