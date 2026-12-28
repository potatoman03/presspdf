import {spawn} from 'node:child_process';
import {open, access, constants} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {publish} from './output.mjs';

export class Unsupported extends Error {
  constructor(reason) {
    super('PressPDF native: ' + reason);
    this.name = 'Unsupported';
  }
}

function only(options, supported) {
  for (const key of Object.keys(options)) {
    if (!supported.includes(key)) throw new Unsupported('unsupported option ' + key);
  }
}

function points(value = 0) {
  const match = /^(\d+(?:\.\d+)?)(mm|cm|in|px)?$/.exec(String(value));
  if (!match) throw new Unsupported('expected a nonnegative length');
  if (!Number.isFinite(Number(match[1]))) throw new RangeError('Invalid length');
  return Number(match[1]) * ({mm:72/25.4, cm:72/2.54, in:72, px:.75}[match[2] ?? 'px']);
}

function message(html, opts) {
  only(opts, ['format', 'landscape', 'margin', 'printBackground', 'path', 'tagged', 'preferCSSPageSize', 'timeout']);
  if (opts.printBackground === false || opts.tagged === true)
    throw new Unsupported('requires printed backgrounds and untagged output');
  if (opts.preferCSSPageSize === false && /@page/i.test(html))
    throw new Unsupported('CSS page size takes precedence in native mode');
  const format = (opts.format ?? 'letter').toLowerCase();
  if (!['a4', 'letter'].includes(format)) throw new Unsupported('expected A4 or Letter');
  const sides = ['top', 'right', 'bottom', 'left'];
  only(opts.margin ?? {}, sides);
  if (opts.landscape !== undefined && typeof opts.landscape !== 'boolean') throw new TypeError('landscape must be a boolean');
  const job = {
    html, letter:format === 'letter', landscape:opts.landscape ?? false,
    margins:sides.map(s => points(opts.margin?.[s]))
  };
  const request = JSON.stringify(job) + '\n';
  if (Buffer.byteLength(request) > 16777216) throw new Unsupported('job exceeds 16 MiB');
  return request;
}

export async function executable() {
  const command = fileURLToPath(new URL('./presspdf', import.meta.url));
  try {
    await access(command, constants.X_OK);
    if (process.platform !== 'darwin' || process.arch !== 'arm64') {
      const f = await open(command,'r');
      try {
        const magic = Buffer.alloc(8);
        await f.read(magic,0,magic.length,0);
        if (magic.readUInt32LE(0)===0xfeedfacf && magic.readUInt32LE(4)===0x0100000c)
          throw new Unsupported('The bundled binary requires macOS on Apple silicon. Rebuild with Blood for this machine.');
      } finally {
        await f.close();
      }
    }
  } catch(error) {
    if (!['ENOENT','EACCES'].includes(error.code)) throw error;
    throw new Unsupported('No runnable native executable. Build presspdf or restore its executable permission.');
  }
  return command;
}

export async function launch(options = {}) {
  only(options, ['headless']);
  if (options.headless === false) throw new Unsupported('cannot open a window');
  const command = await executable();
  const child = spawn(command, ['--worker'], {stdio:['pipe','pipe','inherit']});
  const pending = [];
  let header = '', pdf, offset = 0, failure, closed = false;
  function abort(error) {
    failure ??= error;
    for (const request of pending.splice(0)) {
      clearTimeout(request.timer);
      request.reject(failure);
    }
    child.kill();
  }
  function next() {
    const request = pending.shift();
    clearTimeout(request.timer);
    return request;
  }
  child.on('error', abort);
  child.stdin.on('error', abort);
  child.stdout.on('error', abort);
  const exited = new Promise(resolve => child.once('close', (code, signal) => {
    if (code !== 0 || pending.length || !closed) abort(new Error('PressPDF worker stopped: ' + (signal ?? code)));
    resolve();
  }));
  child.stdout.on('data', chunk => {
    let i = 0;
    while (i < chunk.length) {
      if (!pending.length) return abort(new Error('Unexpected worker response'));
      if (!pdf) {
        const end = chunk.indexOf(10, i);
        header += chunk.toString('utf8', i, end === -1 ? chunk.length : end);
        if (header.length > 65536) return abort(new Error('Invalid worker response'));
        if (end === -1) return;
        i = end + 1;
        if (header.startsWith('!')) {
          next().reject(new Unsupported(header.slice(1)));
          header = '';
          continue;
        }
        const n = Number(header);
        header = '';
        if (!Number.isSafeInteger(n) || n < 5 || n > 270000000) return abort(new Error('Invalid response length'));
        if (chunk.length - i >= n) {
          pdf = chunk.subarray(i, i + n);
          offset = n;
          i += n;
        } else {
          pdf = Buffer.allocUnsafe(n);
          offset = 0;
        }
      }
      if (offset < pdf.length) {
        const count = chunk.copy(pdf, offset, i);
        i += count;
        offset += count;
        if (offset < pdf.length) return;
      }
      if (pdf.toString('ascii', 0, 5) !== '%PDF-') return abort(new Error('Invalid PDF header'));
      next().resolve(pdf);
      pdf = undefined;
    }
  });
  function active() {
    if (failure) throw failure;
    if (closed) throw new Error('Browser is closed');
  }
  return {
    async close() {
      if (!closed) { closed = true; child.stdin.end(); }
      await exited;
      if (failure) throw failure;
    },
    async newPage() {
      active();
      let html = '', pageClosed = false;
      function check() {
        active();
        if (pageClosed) throw new Error('Page is closed');
      }
      return {
        async close() { pageClosed = true; html = ''; },
        async setContent(source, opts = {}) {
          check();
          only(opts, ['waitUntil', 'timeout']);
          if (typeof source !== 'string') throw new TypeError('HTML must be a string');
          html = source;
        },
        async pdf(opts = {}) {
          check();
          const request = message(html, opts);
          const timeout = opts.timeout ?? 30000;
          if (!Number.isFinite(timeout) || timeout < 0) throw new RangeError('Invalid timeout');
          const bytes = await new Promise((resolve, reject) => {
            const timer = timeout ? setTimeout(() => abort(new Error('PressPDF queue timed out')), timeout) : null;
            pending.push({resolve, reject, timer});
            child.stdin.write(request);
          });
          if (opts.path !== undefined) await publish(opts.path, bytes);
          return bytes;
        }
      };
    }
  };
}
export default {launch};
