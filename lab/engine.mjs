// One fresh instance per document. The worker sends the complete PDF back as
// a transferable buffer, then the browser can reclaim its whole linear memory.
const encode = new TextEncoder(),
  decode = new TextDecoder();
const maxInput = 16 * 1024 * 1024,
  maxOutput = 64 * 1024 * 1024;
export function render(module, engine, html) {
  const start = performance.now();
  if (WebAssembly.Module.imports(module).length)
    throw new Error('The renderer requested unexpected host functions.');
  const e = new WebAssembly.Instance(module, {}).exports;
  e.__wasm_call_ctors?.();
  function allocate(length) {
    const pointer = e.blood_alloc(length, 16) >>> 0;
    if (!pointer) throw new Error('The document is too large for this browser.');
    return pointer;
  }
  function copy(length, read) {
    if (!length || length > maxOutput)
      throw new Error('The output is empty or exceeds the 64 MiB preview limit.');
    const pointer = allocate(length);
    if (read(pointer, length) !== length) throw new Error('Incomplete PDF output.');
    return new Uint8Array(e.memory.buffer, pointer, length).slice();
  }
  const input = encode.encode(html);
  if (!input.length || input.length > maxInput)
    throw new Error('Enter a non-empty HTML document up to 16 MiB.');
  const pointer = allocate(input.length);
  new Uint8Array(e.memory.buffer, pointer, input.length).set(input);
  let pdf,
    warning = '';
  if (engine === 'presspdf') {
    const handle = e.presspdf_render(pointer, input.length);
    if (!handle) throw new Error('PressPDF could not allocate the output.');
    const size = e.presspdf_size(handle);
    pdf = copy(Math.abs(size), (p, n) => e.presspdf_take(handle, p, n));
    if (size < 0) return { unsupported: decode.decode(pdf).slice(0, 350), ms: performance.now() - start };
  } else if (engine === 'bloodpdf') {
    if (e.bloodpdf_abi_version() !== 1) throw new Error('Unsupported BloodPDF interface.');
    const handle = e.bloodpdf_create();
    if (!handle) throw new Error('BloodPDF could not start.');
    const result = e.bloodpdf_render(handle, pointer, input.length, 0, 0, 0, 0, 0, 0, 0, 0, 0);
    function message(type) {
      const n = e['bloodpdf_' + type + '_len'](handle);
      if (!n) return '';
      return decode.decode(copy(n, (p, l) => e['bloodpdf_copy_' + type](handle, p, l))).slice(0, 350);
    }
    if (result !== 0) throw new Error(message('error') || 'BloodPDF could not print the document.');
    pdf = copy(e.bloodpdf_output_len(handle), (p, n) => e.bloodpdf_copy_output(handle, p, n));
    warning = message('warnings');
    e.bloodpdf_destroy(handle);
  } else throw new Error('Unknown renderer.');
  if (decode.decode(pdf.subarray(0, 5)) !== '%PDF-')
    throw new Error('The renderer returned an invalid PDF header.');
  return { pdf, ms: performance.now() - start, warning };
}
