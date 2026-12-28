// PDFium is only used for displaying completed PDFs. Its work is outside the render timer.
import { init } from './lib/pdfium.mjs';

let api, documentHandle, buffer, pages;
function close() {
  if (documentHandle) api.FPDF_CloseDocument(documentHandle);
  if (buffer) api.pdfium._free(buffer);
  buffer = 0;
  documentHandle = 0;
  pages = 0;
}
function open(bytes) {
  close();
  buffer = api.pdfium._malloc(bytes.byteLength);
  if (!buffer) throw new Error('No space for this PDF.');
  api.pdfium.HEAPU8.set(bytes, buffer);
  documentHandle = api.FPDF_LoadMemDocument(buffer, bytes.byteLength, '');
  if (!documentHandle) throw new Error('The preview could not open this PDF.');
  pages = api.FPDF_GetPageCount(documentHandle);
  if (!pages) throw new Error('The PDF contains no pages.');
}
function paint(index) {
  if (index < 0 || index >= pages) return { missing: true, pages };
  const page = api.FPDF_LoadPage(documentHandle, index);
  if (!page) throw new Error('The preview could not open this page.');
  let bitmap;
  try {
    const w = api.FPDF_GetPageWidthF(page),
      h = api.FPDF_GetPageHeightF(page);
    if (!(w > 0 && h > 0 && w <= 50000 && h <= 50000)) throw new Error('Invalid PDF page dimensions.');
    const scale = Math.min(2.3, 2400 / Math.max(w, h), Math.sqrt(3000000 / (w * h)));
    const width = Math.ceil(w * scale),
      height = Math.ceil(h * scale);
    bitmap = api.FPDFBitmap_Create(width, height, 1);
    if (!bitmap) throw new Error('Could not allocate the preview bitmap.');
    api.FPDFBitmap_FillRect(bitmap, 0, 0, width, height, 0xffffffff);
    api.FPDF_RenderPageBitmap(bitmap, page, 0, 0, width, height, 0, 0x10 | 0x01);
    const offset = api.FPDFBitmap_GetBuffer(bitmap);
    if (!offset || api.FPDFBitmap_GetStride(bitmap) !== 4 * width)
      throw new Error('Unexpected preview format.');
    const pixels = api.pdfium.HEAPU8.slice(offset, offset + 4 * width * height);
    return { pixels, width, height, pages };
  } finally {
    if (bitmap) api.FPDFBitmap_Destroy(bitmap);
    api.FPDF_ClosePage(page);
  }
}
self.onmessage = async ({ data: { bytes, index, id, wasmBinary } }) => {
  try {
    if (!api) {
      api = await init({ wasmBinary });
      api.PDFiumExt_Init();
    }
    if (bytes) open(bytes);
    const result = paint(index);
    self.postMessage({ ...result, id }, result.pixels ? [result.pixels.buffer] : []);
  } catch (error) {
    self.postMessage({ id, error: error.message });
  }
};
