// Shared compiled code, fresh execution state. No submitted HTML enters this cache.
const modules = new Map();
function asset(file) {
  if (!modules.has(file)) {
    const promise = fetch(new URL(file, import.meta.url), {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    })
      .then(async (r) => {
        if (!r.ok) throw Error('The renderer download failed. Check your connection and retry.');
        if (file === 'lib/pdfium.wasm') return r.arrayBuffer();
        if (r.headers.get('content-type')?.startsWith('application/wasm'))
          return WebAssembly.compileStreaming(r);
        return WebAssembly.compile(await r.arrayBuffer());
      })
      .catch((error) => {
        modules.delete(file);
        throw error;
      });
    modules.set(file, promise);
  }
  return modules.get(file);
}
export function preload() {
  return Promise.allSettled([asset('presspdf.wasm'), asset('bloodpdf.wasm'), asset('lib/pdfium.wasm')]);
}
function request(worker, payload, signal, transfer = []) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const timer = setTimeout(
      () => stop(new Error('This document exceeded the 15 second processing limit.')),
      15000,
    );
    const abort = () => stop(signal.reason);
    function cleanup() {
      clearTimeout(timer);
      worker.onmessage = worker.onerror = null;
      signal.removeEventListener('abort', abort);
    }
    function stop(error) {
      cleanup();
      worker.terminate();
      reject(error);
    }
    signal.addEventListener('abort', abort, { once: true });
    worker.onerror = (event) => {
      event.preventDefault();
      stop(Error('The browser could not run this worker. Reload to retry.'));
    };
    worker.onmessage = (event) => {
      cleanup();
      if (event.data.error) reject(Error(event.data.error));
      else resolve(event.data);
    };
    try {
      worker.postMessage(payload, transfer);
    } catch (error) {
      stop(error);
    }
  });
}
export async function printWasm(engine, html, signal) {
  const module = await asset(engine + '.wasm');
  signal.throwIfAborted();
  const worker = new Worker(new URL('./render-worker.mjs', import.meta.url), {
    type: 'module',
    name: engine,
  });
  try {
    return await request(worker, { engine, module, html }, signal);
  } finally {
    worker.terminate();
  }
}
export async function previewPDF(pdf, signal) {
  const wasmBinary = await asset('lib/pdfium.wasm');
  signal.throwIfAborted();
  const worker = new Worker(new URL('./pdf-worker.mjs', import.meta.url), {
    type: 'module',
    name: 'PDF preview',
  });
  signal.addEventListener('abort', () => worker.terminate(), { once: true });
  const first = await request(worker, { index: 0, bytes: pdf, wasmBinary }, signal, [pdf.buffer]);
  return { first, getPage: (index) => request(worker, { index }, signal) };
}
