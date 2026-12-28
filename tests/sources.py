"""Match visible img occurrences to PDF draw operations, including original JPEGs and full PNG planes."""
from argparse import ArgumentParser
from base64 import b64decode
from collections import Counter
from hashlib import sha256
from html.parser import HTMLParser
from io import BytesIO
import json
from pathlib import Path
from urllib.parse import unquote, urlsplit

import pymupdf as fitz
from PIL import Image


def digest(data):
    return sha256(data).digest()


def source_fingerprint(raw):
    with Image.open(BytesIO(raw)) as img:
        kind = img.format
        if kind == 'JPEG':
            return kind, img.size, digest(raw), None
        if kind != 'PNG':
            raise ValueError('This check expects PNG and JPEG inputs')
        rgba = img.convert('RGBA')
        alpha = rgba.getchannel('A')
        mask = digest(alpha.tobytes()) if alpha.getextrema()[0] < 255 else None
        return kind, img.size, digest(rgba.convert('RGB').tobytes()), mask


class Images(HTMLParser):
    def __init__(self, path):
        super().__init__()
        self.path = path
        self.images = Counter()
        self.feed(path.read_text())
        self.close()

    def handle_starttag(self, tag, attrs):
        if tag != 'img':
            return
        src = dict(attrs)['src']
        if src.startswith('data:'):
            raw = b64decode(src.split(',', 1)[1])
        else:
            folder = self.path.parent.resolve()
            name = (folder / unquote(urlsplit(src).path)).resolve()
            if not name.is_relative_to(folder):
                raise ValueError('Expected a local fixture')
            raw = name.read_bytes()
        self.images[source_fingerprint(raw)] += 1


def actual(doc):
    found = Counter()
    known = {}
    for page in doc:
        masks = {img[0]: img[1] for img in page.get_images(full=True)}
        for item in page.get_image_info(xrefs=True):
            ref = item['xref']
            if not ref or (fitz.Rect(item['bbox']) & page.rect).is_empty:
                continue
            if ref not in known:
                w, h = item['width'], item['height']
                if 'DCTDecode' in doc.xref_get_key(ref, 'Filter')[1]:
                    key = ('JPEG', (w, h), digest(doc.xref_stream_raw(ref)), None)
                else:
                    rgb = fitz.Pixmap(doc, ref)
                    if rgb.n != 3:
                        rgb = fitz.Pixmap(fitz.csRGB, rgb)
                    mask = digest(fitz.Pixmap(doc, masks[ref]).samples) if masks.get(ref) else None
                    key = ('PNG', (w, h), digest(rgb.samples), mask)
                known[ref] = key
            found[known[ref]] += 1
    return found


def inspect(source, target):
    files = sorted(source.glob('*.html')) if source.is_dir() else [source]
    checked = Counter(files=len(files), withImages=0, PNG=0, JPEG=0, transparent=0)
    errors = {}
    for html in files:
        pdf = target/(html.stem+'.pdf') if target.is_dir() else target
        expected = Images(html).images
        if not expected:
            continue
        checked['withImages'] += 1
        with fitz.open(pdf) as doc:
            missing = expected - actual(doc)
        for (kind, _, _, alpha), amount in expected.items():
            checked[kind] += amount
            if alpha:
                checked['transparent'] += amount
        if missing:
            errors[html.stem] = sum(missing.values())
    if not checked['withImages']:
        raise ValueError('Expected some images')
    return dict(checked, mismatches=errors)


if __name__ == '__main__':
    parser = ArgumentParser()
    parser.add_argument('source', type=Path)
    parser.add_argument('target', type=Path)
    parser.add_argument('--output', type=Path)
    args = parser.parse_args()
    results = inspect(args.source, args.target)
    data = json.dumps(results, indent=2)
    print(json.dumps(results))
    if args.output:
        args.output.write_text(data+'\n')
    if results['mismatches']:
        raise SystemExit(1)

