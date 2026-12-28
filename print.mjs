#!/usr/bin/env node
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {access} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {publish} from './output.mjs';
import {executable, Unsupported} from './native.mjs';

const usage = 'Usage: presspdf-print [--auto] [--network] [--wait-for selector] trusted.html output.pdf';
const args = process.argv.slice(2);
let network = false, automatic = false, selector;
while (args[0]?.startsWith('--')) {
  const arg = args.shift();
  if (arg === '--network') network = true;
  else if (arg === '--auto') automatic = true;
  else if (arg === '--wait-for' && args.length) selector = args.shift();
  else if (arg === '--help') { console.log(usage); process.exit(0); }
  else throw new Error('Unknown or incomplete option '+arg);
}
if (args.length !== 2 || !args[1].toLowerCase().endsWith('.pdf')) throw new Error(usage);
const path = resolve(args[1]);
const remote = /^https?:\/\//i.test(args[0]);
if (remote && !network) throw new Error('For a trusted remote URL, explicitly enable --network.');
const source = remote ? new URL(args[0]).href : resolve(args[0]);
if (!remote) await access(source);
if (source === path) throw new Error('Input and output must differ');

async function nativeFile() {
  let bytes;
  try {
    ({stdout:bytes}=await promisify(execFile)(await executable(),['render',source,'-'],{
      encoding:'buffer',maxBuffer:270000000,timeout:30000
    }));
  } catch (error) {
    if (!(error instanceof Unsupported) && error.code !== 2) throw error;
    const reason=error.stderr?.toString().trim() ?? error.message;
    console.error('Using Chromium because native rendering declined the document.',reason.slice(0,200));
    return false;
  }
  if (bytes.toString('ascii',0,5)!=='%PDF-' || !bytes.subarray(-16).includes('%%EOF'))
    throw new Error('Incomplete native PDF');
  await publish(path,bytes);
  console.log('Native printed',bytes.length,'bytes to',path);
  return true;
}

async function checkedFile() {
  const {launch}=await import('./press.mjs');
  const browser=await launch({headless:'shell'});
  try {
    const page=await browser.newPage();
    if (!network) {
      await page.setRequestInterception(true);
      page.on('request',request=>{
        const allowed=/^(file:|data:|about:|blob:)/i.test(request.url());
        return allowed ? request.continue() : request.abort('blockedbyclient');
      });
    }
    const url=remote ? source : pathToFileURL(source).href;
    await page.goto(url,{waitUntil:'load'});
    if (selector) await page.waitForSelector(selector);
    const bytes=await page.pdf({format:'A4',path});
    console.log('Chromium printed',bytes.length,'bytes to',path);
  } finally {
    await browser.close();
  }
}
if (!automatic || remote || selector || !await nativeFile()) await checkedFile();
