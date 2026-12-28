// Supply identical font declarations to every renderer. Keep the original
// upstream corpus unmodified and time the added input bytes separately.
import {readFile, readdir, mkdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
const [input, output] = process.argv.slice(2);
if (!input || !output) throw new Error('Usage: node bench/fonts.mjs INPUT_DIR NEW_OUTPUT_DIR');
const faces = ['Sans-Regular','Sans-Bold','Sans-Italic','Mono-Regular','Mono-Bold'];
const rules = await Promise.all(faces.map(async name => {
  const [family, variant] = name.split('-');
  const data = await readFile(new URL('../examples/assets/IBMPlex'+name+'.ttf',import.meta.url));
  return `@font-face {
  font-family: "IBM Plex ${family}";
  src: url("data:font/ttf;base64,${data.toString('base64')}") format("truetype");
  font-weight: ${variant === 'Bold' ? 700 : 400};
  font-style: ${variant === 'Italic' ? 'italic' : 'normal'};
  font-display: block;
}`;
}));
await mkdir(output);
const style = '<style>\n'+rules.join('\n')+'\n</style>';
for (const name of (await readdir(input)).filter(f=>f.endsWith('.html')).sort()) {
  const original = await readFile(join(input,name),'utf8');
  if (!/<head\b[^>]*>/i.test(original)) throw new Error('No head element in '+name);
  const source = original.replace(/<head\b[^>]*>/i, head => head+'\n'+style);
  await writeFile(join(output,name),source,{flag:'wx'});
}
