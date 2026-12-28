import { render } from './engine.mjs';
self.onmessage = ({ data: { module, engine, html } }) => {
  try {
    const result = render(module, engine, html);
    self.postMessage(result, result.pdf ? [result.pdf.buffer] : []);
  } catch (error) {
    const reason =
      error instanceof WebAssembly.RuntimeError
        ? 'The Wasm renderer stopped on this document. Try a shorter or simpler input.'
        : error.message;
    self.postMessage({ error: reason });
  }
};
