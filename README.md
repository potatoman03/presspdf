# PressPDF 0.3.0

Turn HTML into a printable PDF. [Download the project ZIP](https://github.com/potatoman03/presspdf/archive/refs/heads/main.zip), extract it and open [race.html](race.html) locally. The offline report lets you compare timings, slide between rendered pages and highlight changed pixels. [Open the two-page atlas](samples/atlas.pdf) for a browser example, or compare the [native ticket](samples/ticket.native.pdf) with its [Chromium print](samples/ticket.browser.pdf).

**Use checked printing when layout matters.** It runs real Chromium and checks print assets before saving. The standalone Blood renderer is faster on many static documents. It can change layout, wrapping, fonts and page breaks. No mode can promise a lossless translation of every live web page into a static PDF.

## Change one import

Use Node 22.12 or newer. Choose the archive for the machine that will run PressPDF, then install it in your project. The npm archives are included in the project ZIP.

```sh
npm install /path/to/presspdf-0.3.0.tgz
```

| Operating system | Local npm archive | Native binary |
| --- | --- | --- |
| macOS on Apple silicon | [presspdf-0.3.0.tgz](presspdf-0.3.0.tgz) | [presspdf](presspdf) |
| Linux x86-64 | [linux/x64/presspdf-0.3.0.tgz](linux/x64/presspdf-0.3.0.tgz) | [linux/x64/presspdf](linux/x64/presspdf) |
| Linux ARM64 | [linux/arm64/presspdf-0.3.0.tgz](linux/arm64/presspdf-0.3.0.tgz) | [linux/arm64/presspdf](linux/arm64/presspdf) |

Each npm archive includes the same JavaScript and one platform-specific executable. The install may also download a browser. Browser modes need a browser that Puppeteer supports. The browser results here cover macOS. For native printing alone, you can use the corresponding executable without npm or Chrome.

For existing Puppeteer code that calls `launch`, `newPage` and `page.pdf`, change the import.

```diff
- import puppeteer from 'puppeteer'
+ import puppeteer from 'presspdf'
```

| Import path | What runs | When to use it |
| --- | --- | --- |
| `presspdf` | Puppeteer with checked Chromium printing | HTML with JavaScript, linked CSS, web fonts, pictures, complex layouts or exact browser printing |
| `presspdf/native` | The Blood executable, with a persistent worker per launch | Self-contained, tested static inputs. Unsupported inputs raise `Unsupported` |
| `presspdf/auto` | Try native, then switch the page to checked Chromium on unsupported input or a browser call | Trusted inputs where some layout differences are acceptable |

```js
import puppeteer from 'presspdf'

const browser = await puppeteer.launch({ headless: 'shell' })
try {
  const page = await browser.newPage()
  await page.setContent('<style>@page{margin:20mm}h1{color:#006b55}</style><h1>Hello</h1>')
  await page.pdf({ path: 'hello.pdf', format: 'A4', printBackground: true })
} finally {
  await browser.close()
}
```

For a real file with relative URLs, use `page.goto(pathToFileURL(absolutePath).href)` from `node:url` or the file CLI. For a dynamic app, wait for its own ready signal, for example `await page.waitForSelector('[data-ready=yes]')`, before printing. A completed network request cannot prove that the app finished drawing.

### What the import changes

- The default wraps normal pages from `launch` and `connect`. It uses print media unless you explicitly chose a media type. Printed backgrounds and CSS page sizes default to true. You can override either option. To instrument an existing Puppeteer page, call the named export `checkPage(page)` before loading content.
- It checks for failed resources and script errors, changes lazy frames to eager while loading, waits for image decoding and fonts, and examines CSS backgrounds, pseudo-elements, SVG image references, posters and image buttons. It checks open shadow trees and frames. An asset change during the real `beforeprint` event can cause a rejection. A failed check leaves the previous destination in place. Use one page per concurrent print. Chrome can suspend image decoding and responsive source selection in hidden tabs. The checked driver can bring a hidden tab to the front during printing. Use a dedicated browser for these jobs.
- Strict checks may reject pages with broken optional resources. They cannot detect every missing glyph, changed canvas frame, closed shadow tree, intentional font substitution, hidden state or late asynchronous change. Print CSS can intentionally differ from the screen. Interactivity, animations and audio do not persist in a printed page. Chromium can transform or recompress images. Pixel comparisons in this release measure the printed pages.
- The native import implements `launch`, `newPage`, `setContent`, `pdf` and `close`. It accepts A4 or Letter, landscape, nonnegative margins, a timeout and a file path. It prints backgrounds, honors CSS page size and emits untagged PDF. The request must fit into 16 MiB including JSON. It does no navigation or script execution. See [the native API](native.d.mts).
- Automatic mode supports [these page calls](auto.d.mts). Inspect `page.lastRenderer` and `page.fallbackReason` after printing. Once a page moves to Chromium, it stays there. A successful native parse does **not** guarantee a visual match. Automatic mode does not compare pixels before choosing an engine.

## Use the command line

Run the native executable directly. It requires no browser or Node installation. These commands use the macOS build. For Linux substitute `./linux/x64/presspdf` or `./linux/arm64/presspdf` for `./presspdf`.

```sh
./presspdf render examples/ticket.html ticket.pdf
./presspdf < examples/native/field-report.html > field.pdf
./presspdf batch examples/native new-pdfs 4
./presspdf archive examples/native new-pdfs.zip 4
```

`render` resolves local stylesheets, images and fonts beneath the HTML directory. CSS asset paths are relative to their stylesheet. Use `-` for the output to write to stdout. The HTML and its local asset reads share a 16 MiB budget. Absolute URLs, traversal outside the document directory and nested symlinks are declined. Stdin and Node `setContent` jobs must be self-contained.

`batch` and `archive` scan regular `.html` files directly in a directory. Add `--local` after the subcommand to resolve relative assets. Choose 1–32 workers, with 4 by default. Use fresh output paths. A failed batch returns a nonzero status and keeps successful files. A ZIP export writes one uncompressed archive only if every document succeeds. The writer streams to a temporary file beside the destination. It requires hard-link support to publish without replacing another file. A ZIP must be under 4 GiB with at most 65,535 entries. Shell redirection can truncate an existing file, so prefer `render` when preserving an existing destination matters.

For browser printing from the source folder, first install the Node dependencies with `npm ci`. The installed package also exposes `presspdf-print` in place of `node print.mjs`.

```sh
node print.mjs --wait-for '[data-ready=yes]' examples/browser/atlas.html atlas.pdf
node print.mjs --auto examples/ticket.html auto-ticket.pdf
node print.mjs --network https://example.org/ site.pdf
```

The file CLI uses A4 by default and intercepts ordinary HTTP requests unless you opt into `--network`. A URL or readiness selector always uses Chromium. Successful Node writes replace the destination via a temporary sibling. **Use trusted documents.** Browser modes can execute arbitrary page scripts and access resources. The Node API uses normal Puppeteer network behavior. The CLI controls are not a sandbox. Run untrusted work in a separately isolated environment with file, network and resource limits.

## Native rendering

The Blood code in [src](src) parses HTML, applies CSS and lays out each document, paginates, then emits PDF drawing commands, image objects, links and selectable text. It reuses assets and style resolutions only within the current input. There is no cross-document template, rendered page or PDF cache.

- **Formatting** includes a subset of the CSS cascade, variables, lengths, colors, borders, rounded corners, gradients, shadows, clipping, text decoration, and print rules. Layout covers blocks, inline runs, wrapping, lists, columns, floats, common flex and grid cases, tables, repeated headers, spans, page counters and explicit page breaks. The output paper size uses the print grid measured in Chromium. Native CSS accepts A3, A4, A5, B4, B5, JIS B4 and B5, Letter, Legal, Ledger and custom dimensions.
- **Images** include supported PNG, JPEG, static GIF, BMP and WebP inputs, plus a subset of vector SVG. Native JPEG embedding keeps the compressed stream and uses the orientation when painting. PNG can carry a separate transparency mask. Fitting, cropping and painting can still affect the page.
- **Typography** includes standard PDF fonts, five bundled IBM Plex faces and supported TrueType fonts with subsetting, kerning and Unicode maps. For predictable layout, supply identical fonts to every renderer.
- **Choose checked mode** for scripts, remote dependencies, dynamic canvas, responsive images, advanced selectors, unsupported SVG, full browser layout, variable or WOFF fonts, complex script shaping, bidirectional text and accessible tagged output. Native support is partial across HTML and CSS. It rejects many unsupported constructs and approximates some accepted ones.

## Results on this machine

On an Apple M5 Pro running macOS 26.4.1 with Node 25.9.0, the native binary was 3,178,389 bytes. Timings below include startup and shutdown. They are specific to this run. No general 100× or 10× guarantee holds for arbitrary HTML.

| Workload | Native CLI | BloodPDF | Chromium | Chromium ÷ native | BloodPDF ÷ native |
| --- | ---: | ---: | ---: | ---: | ---: |
| One field report | 4.96 ms | 12.8 ms | 350.9 ms | 70.82× | 2.59× |
| 500 separate PDFs, 1 worker | 111.1 ms | 810.6 ms | 5.304 s | 47.74× | 7.30× |
| 500 separate PDFs, 2 workers | 62.5 ms | 401.4 ms | 2.945 s | 47.08× | 6.42× |
| 500 separate PDFs, 4 workers | 49.8 ms | 206.9 ms | 1.943 s | 39.01× | 4.15× |
| 500 separate PDFs, 8 workers | 51.7 ms | 136.1 ms | 1.643 s | 31.76× | 2.63× |
| 500 separate PDFs, 16 workers | 55.9 ms | 151.7 ms | 2.277 s | 40.73× | 2.71× |
| 500 PDFs in a ZIP, 1 worker | 59.2 ms | 739.0 ms | 5.351 s | 90.33× | 12.47× |
| 500 PDFs in a ZIP, 2 workers | 35.9 ms | 400.0 ms | 2.962 s | 82.46× | 11.14× |
| 500 PDFs in a ZIP, 4 workers | 23.9 ms | 223.7 ms | 2.140 s | 89.66× | 9.37× |
| 500 PDFs in a ZIP, 8 workers | 22.1 ms | 155.0 ms | 1.874 s | 84.73× | 7.01× |
| 500 PDFs in a ZIP, 16 workers | 20.3 ms | 141.2 ms | 2.042 s | 100.57× | 6.96× |
| 200 more reports | 42.8 ms | 348.5 ms | 2.428 s | 56.70× | 8.14× |
| 96 image plates | 111.9 ms | 917.2 ms | 2.254 s | 20.14× | 8.20× |
| 24 public documents | 115.9 ms | 446.4 ms | 1.931 s | 16.66× | 3.85× |
| Same 24 with fonts | 211.4 ms | 744.0 ms | 2.193 s | 10.37× | 3.52× |

Compare engines within a row. Each worker count ran in its own group on the same Mac with varying background activity. See [the measured ranges](race.html) and [an earlier run of the same native binary](results/earlier-native.json). The figures above use the full rerun after adjusting responsive image handling in the browser driver. The runs are separate.

The **one-line Node imports** took 308.4 ms for native, 318.7 ms for automatic and 6.505 s for checked on the 500 separate files with one worker. Direct Puppeteer took 5.304 s. Node native was 17.20× faster than direct Puppeteer here. The native renderer does not run scripts embedded in the document.

With the 64 independent CSS inputs, automatic printing used Chromium for 57 files. It took 3.336 s, compared with 3.434 s for direct Puppeteer. The scripted atlas took 390.0 ms checked and 386.9 ms direct. A page waiting on a live service or a script must still wait for that content before a faithful print.

On the one-worker 500-file job, the sampled peak resident memory medians were 5.0 MB for native CLI, 64.5 MB for the native import with Node, 9.7 MB for BloodPDF and 621.0 MB for the Chromium process tree. Sampling limitations are described below.

### What matched

- **Checked browser** matched 1,047 of 1,070 timed reference pages pixel for pixel at 144 dpi and 1,070 of 1,070 in the image-decoded browser control. The 23 differences came from the 96 image plates. The totals include both variants of the public documents. The ticket, field report and atlas matched separate Chromium prints at 192 dpi.
- **Full Chrome** passed a [separate two-page check](results/formats.json) at 192 dpi. We sampled expected colors in AVIF, WebP, PNG, JPEG, GIF and BMP images, an alpha PNG in an open shadow tree and a canvas at 144 dpi. The test also checks for two paper orientations, print-specific sources on four concurrent tabs, a relative stylesheet import, an embedded font and a link.
- **Native layout** matched the per-page text after removing whitespace, page counts, link targets and image counts for all 500 generated documents. At 120 dpi, 0 of 521 native pages were pixel-identical to Chromium. The average changed-pixel fraction per document was 2.51% for native and 12.76% for BloodPDF, including blank space.
- **Source image checks** found the original 135 JPEG streams and identical RGB values for 246 PNG occurrences with 128 separate transparency masks across the mixed set, image plates and unmodified public documents. These checks cover HTML image elements. The number of image objects drawn per page still differed in 4 of the 24 public files. A renderer may also rasterize shadows or other styling.
- **Fonts matter.** On the unmodified public examples, native matched the per-page text without whitespace in 20/24 documents. Mean absolute RGB error on a 0–255 scale was 11.65 native and 7.86 BloodPDF. With the same font files provided, text matched in 24/24 native documents and 8/24 BloodPDF documents. Error was 0.80 native and 1.06 BloodPDF. These averages include blank space and only files with matching page counts.
- **Integrity** passed qpdf checks for 10,569 separate PDFs from the last rounds. At all five worker counts, all 500 native PDFs matched the one-worker outputs byte for byte. Each final native ZIP also contained 500 byte-identical matches. Structural checks cannot guarantee layout fidelity.

### How the race works

Each time is the median total for a fresh process. Every round includes discovery of ready-to-print files, reading the inputs, parsing, layout, painting, PDF generation, writing the outputs and process shutdown. File writes finish without a forced disk sync. The OS file cache stays enabled. Measurements rotate the driver order and retain the first run. Each Chromium trial launches one browser and reuses a page per worker, apart from the independent CSS cases, which get fresh pages. The scripts do not launch Chromium once per document in a batch.

Both Blood executables use the same file and ZIP driver, release optimization, full link-time optimization and a compiler profile from 9,000 separate generated documents, seed 5819302. An [input audit](results/inputs.json) hashes the timed reports, image plates and regenerated training files. The two sets share no identical HTML files. The compiler reported two stale cleanup functions with zero counts on each profile. The baseline calls the untouched core from [BloodPDF 9d19f80](https://github.com/ilyasakin/bloodpdf/tree/9d19f80ba29801f9af7a8a5311413f31d09f0a39) directly. No HTTP server, JavaScript wrapper or browser startup is charged to BloodPDF. The browser baseline is Puppeteer 26.3.0 with Chrome Headless Shell 160.0.8195.19. Every timed print requests backgrounds and CSS page sizes, defaults to A4, and leaves tagging off.

| Inputs | Scope |
| --- | --- |
| 500 generated reports | Seed 196816. There are 481 tag sequences, 228 grids, 320 flex layouts, 189 tables, 213 SVG plots and 256 image-bearing files. Some source graphics repeat. [Inspect file 287](examples/native/south-bay.html) or open its [native](samples/south-bay.native.pdf) and [checked](samples/south-bay.browser.pdf) prints. |
| 200 further reports | Seed 148210, 197 tag sequences. These share the same generator, so they measure generalization within that set of features. |
| 96 image plates | Each has a different raster and a different combination of presentation parameters. There are 32 JPEGs, 32 RGB PNGs and 32 transparent PNGs. |
| 24 public examples | BloodPDF’s original sample HTML, including two ledgers. The font-supplied run adds five identical IBM Plex TrueType files to every input and charges every engine for the extra bytes. |
| 64 independent CSS cases | Four files per category from [Web Platform Tests](https://github.com/web-platform-tests/wpt/tree/afc95417eede8a4adacc640c8e6434f409cf257a), selected by a deterministic hash order and eligibility rules. See [the pinned inputs](bench/wpt.json). The check compares PDFs with Chromium, without running the web conformance suite. |
| Two single-file jobs | A self-contained field report and a scripted atlas that loads local styles, fonts, a lazy JPEG, SVG and a canvas plot. The atlas uses file navigation and waits for its own ready signal. |

[Raw timings](results/mixed-1.json) record per-run totals, input hashes, driver and binary hashes, worker counts, output bytes and the one-minute system load before each round. The [memory trials](results/memory.json) are separate. They report the median of three peak sampled sums of resident memory across each process tree. The sampler pauses for 2 ms between readings. Shared pages can count more than once, and short peaks can be missed. Memory samples and latency samples should be interpreted separately.

[Output checks](results/fidelity.json) use the last trial of each case. For the checked driver, the suite preserves both the timed reference and a separate plain Puppeteer control that explicitly waits for image decoding and fonts. Both comparisons use the same saved candidate. The direct reference normally prints after the load event. The file-navigation case also decodes images. Chromium can paint a different backing color at a clipped image edge depending on image readiness. The control time never enters a speed ratio.

### Linux output

The [Linux ARM64](results/linux-arm64.json) and [Linux x86-64](results/linux-x64.json) executables are statically linked. Each produced 646 byte-identical PDFs compared with the Mac executable. The check covered 500 reports, 96 image plates, both 24-file public sets, the ticket and the field report. I ran Linux in a container with networking disabled on the same Mac. The x86-64 binary ran under emulation. No Linux timing enters the tables. The [Linux build script](bench/build-linux.sh) uses generic CPU targets and no profile. Both binaries matched a second build byte for byte.

## Verify your own pages

Use the full ZIP to reproduce the 500-file native run with only Node and the supplied executable. The [sample archive](samples/reports.zip) is the actual one-worker output. These commands make a fresh input directory, run the eight-worker export and check every byte against that archive. Use fresh paths for both outputs.

```sh
node bench/generate.mjs survey-inputs 500 196816
time ./presspdf archive survey-inputs survey.zip 8
cmp samples/reports.zip survey.zip
```

Change the seed to try another set. Only the supplied seed should match the bundled output.

For a visual check, run `npm ci` once in the full project folder. Then run a trusted local HTML file through both paths. Choose a new output directory.

```sh
uv run bench/audit.py examples/ticket.html ticket-check
```

See [the included ticket comparison](samples/ticket.diff.pdf). Open `ticket-check/diff.pdf` to inspect Chromium, native and a pixel difference map on each sheet. The directory also contains the two original PDFs and `comparison.json`. If the native engine declines a page, the checked PDF and the reason remain available. Pass `--exact` to fail on a mismatch. For trusted pages, `--wait-for` and `--network` are passed to the browser. The comparison job runs separately from the speed tests.

Use your production print settings, fonts and readiness condition. Print reference PDFs with your existing browser and candidates with the proposed import. Compare two files, or directories containing PDFs with matching names, with this command.

```sh
uv run --with pymupdf --with numpy python tests/compare.py reference.pdf candidate.pdf diff.json --dpi 192 --exact
```

The command exits nonzero on a mismatch. It checks every page for exact RGB output at the chosen resolution, page dimensions, whitespace-normalized extracted text, link destinations and image counts. The JSON separates visual equality from content checks. Identical pixels at one DPI cannot prove identical source assets, reading order, accessibility tags, metadata, font programs or rendering at every zoom.

## Reproduce the measurements

The following development commands and the source folder’s Node scripts target Apple silicon macOS. On Linux, use the matching archive above in your project. A source build requires Blood 0.0.25 and the packages in `package.lock`. Rebuilding replaces the executable at the top level for the current platform. Use Node with npm, Python 3.10 or newer, uv, qpdf, Poppler, unzip and Git for the suite. The full-browser tests use Chrome and Chrome Headless Shell, as well as a Pillow build with AVIF support. The optional type test uses TypeScript 6 on PATH. The profile build uses `llvm-profdata` from the matching toolchain, located with `xcrun` on macOS.

```sh
npm ci
npm run build
npm test
npm run test:types
```

To rebuild both standalone Linux binaries into a new directory on the Mac, add Zig 0.16.0 and Blood 0.0.25 to PATH, then run `bash bench/build-linux.sh new-linux-builds`. The script uses Blood’s generated LLVM IR and the Zig C driver to link musl. The supplied macOS executable is ad hoc signed. This is a local development release without Apple notarization.

The full bench needs a fresh working directory and network access to obtain the pinned external inputs. The release uses a profile-guided build for both native renderers. The build command below replaces the local PressPDF executable. Capture both the sample PDFs and benchmark results after building.

```sh
work=$(mktemp -d)
git clone https://github.com/ilyasakin/bloodpdf.git "$work/bloodpdf"
node bench/prepare.mjs "$work/bloodpdf" "$work/base"
node bench/optimize.mjs "$work/base"
node bench/samples.mjs "$work/proof"
python3 bench/race.py "$work/base" "$work/outputs" "$work/results"
uv run bench/memory.py "$work/base" "$work/results"
python3 bench/inputs.py "$work/base" "$work/results"
uv run --with numpy --with pymupdf --with "pillow>=11.3" python tests/formats.py "$work/results/formats.json"
uv run --with numpy --with pymupdf --with pillow --with fonttools python tests/evidence.py "$work/base" "$work/outputs" "$work/results"
uv run --with numpy --with pymupdf python bench/report.py "$work/outputs" "$work/proof" "$work/results" "$work/race.html"
```

Keep `samples/`, `README.md` and `results/` alongside the report for its file links. The visual comparison itself is embedded. Check the packaged results against the bundled executable with `python3 tests/results.py` before rebuilding. Exercise the interactive report with `node tests/report.mjs`. The command `node tests/consumer.mjs` checks the package imports. See [component notices](NOTICES.md) for license information and upstream links.
