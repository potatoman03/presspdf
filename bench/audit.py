# /// script
# requires-python = ">=3.10"
# dependencies = ["pymupdf", "numpy"]
# ///
"""Audit a trusted local HTML file against checked Chromium printing."""
import argparse
import json
from pathlib import Path
import subprocess
import sys

import numpy as np
import pymupdf as fitz

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / 'tests'))
from compare import compare, links, normalize

ink = (0.07, 0.18, 0.17)
quiet = (0.27, 0.37, 0.35)
green = (0, 0.43, 0.34)
orange = (0.8, 0.24, 0.07)
rule = (0.82, 0.86, 0.83)


def fitted(bounds, width, height):
    s = min(bounds.width / width, bounds.height / height)
    return fitz.Rect(bounds.x0, bounds.y0, bounds.x0 + width*s, bounds.y0 + height*s)


def audit(reference, candidate, out, dpi):
    """One proof sheet per page. All three panels use the same scale."""
    details = []
    with fitz.open() as proof:
        def sheet(a, b, expected, mask):
            pair = [page for page in (a, b) if page is not None]
            width = max(p.rect.width for p in pair)
            height = max(p.rect.height for p in pair)
            page = proof.new_page(width=1140, height=696)
            page.draw_rect(page.rect, color=None, fill=(0.961, 0.967, 0.95))
            serial = len(details) + 1
            def label(x, y, value, size=11, face='helv', color=ink):
                page.insert_text((x, y), value, fontname=face, fontsize=size, color=color)
            label(34, 36, 'PRESSPDF   /   PRINT COMPARISON', 11, 'cour', green)
            label(970, 36, f'{dpi} DPI   /   {serial:03}', 11, 'cour', quiet)
            page.draw_line((34, 49), (1106, 49), color=rule)
            mismatch = []
            changed = 0
            if a is None:
                mismatch.append('extra native page')
            elif b is None:
                mismatch.append('missing native page')
            else:
                if a.rect != b.rect:
                    mismatch.append('paper size')
                if normalize(a.get_text()) != normalize(b.get_text()):
                    mismatch.append('text')
                if links(a) != links(b):
                    mismatch.append('link targets')
                if len(a.get_image_info()) != len(b.get_image_info()):
                    mismatch.append('image count')
                changed = 0 if mask is None else int(np.count_nonzero(mask))
                if mask is not None:
                    mismatch.append('page pixels' if changed else 'raster dimensions')
            details.append({'page': serial, 'differences': mismatch, 'changedPixels':
                            None if expected is None else changed})
            status = 'Matches the reference' if not mismatch else 'Differences in ' + ', '.join(mismatch)
            label(34, 80, status, 19, 'hebo')
            for index, title in enumerate(('Checked Chromium', 'Native', 'Changed pixels')):
                x = 34 + index*364
                label(x, 112, title, 13, 'hebo')
                box = fitz.Rect(x, 126, x+344, 608)
                frame = fitted(box, width, height)
                page.draw_rect(frame, color=rule, fill=(1, 1, 1), width=0.7)
                if index < 2:
                    source = (a, b)[index]
                    if source is None:
                        label(x+14, 154, 'Page absent', 13, 'hebo', orange)
                        continue
                    pos = fitz.Rect(x, 126, x+frame.width*source.rect.width/width,
                                    126+frame.height*source.rect.height/height)
                    if source.get_contents():
                        page.show_pdf_page(pos, source.parent, source.number)
                    label(x, 631, f'{source.rect.width:.2f} x {source.rect.height:.2f} pt', 11, 'cour', quiet)
                elif expected is None:
                    label(x+14, 154, 'No corresponding page', 13, 'hebo', orange)
                else:
                    h, w = expected.shape[:2]
                    gray = 202 + (expected.sum(axis=2, dtype=np.uint16) * 53 // 765).astype(np.uint8)
                    rgb = np.repeat(gray[:, :, None], 3, axis=2)
                    if mask is not None:
                        rgb[mask != 0] = [235, 73, 18]
                    pix = fitz.Pixmap(fitz.csRGB, w, h, rgb.tobytes(), False)
                    page.insert_image(frame, pixmap=pix, keep_proportion=False)
                    percent = 100 * changed / (w*h)
                    label(x, 631, f'{percent:.4f}%    {changed:,} pixels', 11, 'cour', orange if changed else green)
            page.draw_line((34, 647), (1106, 647), color=rule)
            label(34, 671, 'Orange marks any RGB difference. Pages align at the top left on white. Blank space counts toward the total.', 11, 'helv', quiet)

        result = compare(reference, candidate, dpi, on_page=sheet)
        proof.set_metadata({'title':'PressPDF print comparison', 'creator':'PressPDF'})
        proof.save(out / 'diff.pdf', garbage=3, deflate=True)
    return {**result, 'byPage': details}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('output', type=Path, help='A new directory')
    parser.add_argument('--network', action='store_true', help='Allow HTTP requests in the checked print')
    parser.add_argument('--wait-for', metavar='SELECTOR')
    parser.add_argument('--dpi', type=int, default=144)
    parser.add_argument('--exact', action='store_true', help='Exit 1 for differences, 2 if native declines')
    args = parser.parse_args()
    if not 36 <= args.dpi <= 600:
        parser.error('Choose a DPI from 36 to 600')
    source, out = args.source.resolve(strict=True), args.output.resolve()
    if not source.is_file():
        parser.error('Expected a regular HTML file')
    out.mkdir()
    reference = out / 'chromium.pdf'
    candidate = out / 'native.pdf'
    flags = ['--network'] if args.network else []
    if args.wait_for:
        flags.extend(['--wait-for', args.wait_for])
    subprocess.run(['node', root/'print.mjs', *flags, source, reference], cwd=root, check=True)
    job = subprocess.run([root/'presspdf', 'render', source, candidate], cwd=root, stderr=subprocess.PIPE, timeout=60)
    if job.returncode == 2 and not candidate.exists():
        reason = job.stderr.decode(errors='replace').strip()
        print('Native did not produce a PDF.', reason)
        result = {'exact': False, 'nativeError': reason}
        status = 2
    else:
        job.check_returncode()
        result = audit(reference, candidate, out, args.dpi)
        status = 0 if result['exact'] else 1
        print(result['exactPages'], 'pixel-identical pages out of', result['pages'][0], 'reference pages.')
        print('Open', out / 'diff.pdf')
    (out/'comparison.json').write_text(json.dumps({'dpi':args.dpi, **result}, indent=2)+'\n')
    return status if args.exact else 0


if __name__ == '__main__':
    sys.exit(main())
