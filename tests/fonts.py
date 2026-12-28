"""Verify PDF font checksums, used glyphs, accents and the character map."""
import base64
import struct
import subprocess
import sys
from pathlib import Path
from io import BytesIO

import pymupdf as fitz
from fontTools.ttLib import TTFont

root = Path(__file__).resolve().parents[1]
assets = root / 'examples' / 'assets'
originals = {}
for source in assets.glob('*.ttf'):
    face = TTFont(source)
    originals[face['name'].getDebugName(6)] = face

def check_font(data):
    assert len(data) % 4 == 0
    assert sum(v for (v,) in struct.iter_unpack('>I', data)) & 0xffffffff == 0xb1b0afba
    face = TTFont(BytesIO(data), checkChecksums=2)
    original = originals[face['name'].getDebugName(6)]
    assert face['head'].unitsPerEm == original['head'].unitsPerEm
    assert face['maxp'].numGlyphs == original['maxp'].numGlyphs
    for tag in face.reader.keys():
        face.reader[tag]  # force verification of every sfnt directory entry
    short = face['loca'].locations
    full = original['loca'].locations
    src, used = original.reader['glyf'], face.reader['glyf']
    assert 0 < len(used) < len(src)
    for i, name in enumerate(face.getGlyphOrder()):
        if short[i] == short[i+1]:
            continue
        assert used[short[i]:short[i+1]] == src[full[i]:full[i+1]], (i, name)
        glyph = face['glyf'][name]
        if glyph.isComposite():
            for component in glyph.components:
                j = face.getGlyphID(component.glyphName)
                if full[j] != full[j+1]:
                    assert short[j] != short[j+1], ('dropped component', i, j)
    return len(used), len(src)

def check_pdf(pdf):
    seen = set()
    for page in pdf:
        for ref, _, kind, name, *_ in page.get_fonts():
            if kind != 'Type0' or ref in seen:
                continue
            seen.add(ref)
            assert name[6] == '+' and name[:6].isupper()
            assert pdf.xref_get_key(ref, 'ToUnicode')[0] == 'xref'
            _, fmt, _, data = pdf.extract_font(ref)
            assert fmt == 'ttf'
            check_font(data)
    return len(seen)

def run(html):
    return subprocess.run([root/'presspdf'],input=html.encode(),capture_output=True,timeout=15)

def render(html):
    job = run(html)
    assert job.returncode == 0, job.stderr[:160]
    return fitz.open(stream=job.stdout, filetype='pdf')

text = 'İstanbul Şçüş Ğığ Çalışma Zürich € Łódź Œuvre ğüşiöç'
with render('<p style="font-family:IBM Plex Sans">' + text + '</p>') as builtin:
    assert text in builtin[0].get_text()
    assert check_pdf(builtin) == 1
    ttf = (assets/'IBMPlexSans-Regular.ttf').read_bytes()
    def inline(raw):
        url = base64.b64encode(raw).decode()
        return ('<style>@font-face{font-family:Local;src:url(data:font/ttf;base64,'+
                url+')}p{font-family:Local}</style><p>'+text+'</p>')
    with render(inline(ttf)) as custom:
        assert text in custom[0].get_text()
        assert check_pdf(custom) == 1
        assert custom[0].get_pixmap(dpi=150).samples == builtin[0].get_pixmap(dpi=150).samples
    for bad in [b'Not a font', ttf[:1200], ttf[:4]+b'\xff\xff'+ttf[6:]]:
        failure = run(inline(bad))
        assert failure.returncode != 0 and not failure.stdout
print('Embedded and custom fonts preserve text, checksums and composite outlines. Three corrupt fonts rejected.')
if len(sys.argv)>1:
    fonts = 0
    files = list(Path(sys.argv[1]).glob('*.pdf'))
    for name in files:
        with fitz.open(name) as pdf:
            fonts += check_pdf(pdf)
    assert fonts and files
    print(f'Checked {fonts} font subsets in {len(files)} PDFs')

# This font's A advance is 641 units and the AV pair adjustment is -41.
# Check the actual PDF glyph positions as well as shaping on/off.
for feature,delta in [('auto',12.0),('none',12.82),('normal',12.0)]:
    style=f'font:20pt IBM Plex Sans;font-kerning:{feature}'
    with render(f'<p style="{style}">AV</p>') as doc:
        span=doc[0].get_text('rawdict')['blocks'][0]['lines'][0]['spans'][0]
        left,right=span['chars']
        assert abs(right['origin'][0]-left['origin'][0]-delta)<0.002
with render('<p style="font:20pt IBM Plex Sans;width:24.84pt">AV</p>') as doc:
    assert doc[0].get_text().strip()=='AV'
bad=bytearray(ttf)
position=TTFont(BytesIO(ttf)).reader.tables['GPOS'].offset
bad[position+8:position+10]=b'\xff\xff'
failure=run(inline(bad))
assert failure.returncode==2 and not failure.stdout, 'bad positioning table must not emit a PDF'
print('Kerning, line fitting and corrupt GPOS handling passed.')
