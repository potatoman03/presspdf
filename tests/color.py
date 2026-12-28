"""Check rendered samples and isolated compositing against known pixels."""
from pathlib import Path
import subprocess
import pymupdf as fitz

root=Path(__file__).resolve().parents[1]

def raster(style,markup):
    html='<!doctype html><style>@page{size:240px 240px;margin:0}body{margin:0}'+style+'</style>'+markup
    job=subprocess.run([root/'presspdf'],input=html.encode(),capture_output=True,timeout=10)
    assert job.returncode==0,job.stderr
    with fitz.open(stream=job.stdout,filetype='pdf') as pdf:
        assert len(pdf)==1
        return pdf[0].get_pixmap(dpi=96)

def sample(img,x,y,expected,tolerance=3):
    result=img.pixel(x,y)
    assert max(abs(a-b) for a,b in zip(result,expected))<=tolerance,(x,y,result,expected)

# Verify numerical paint values, independent of a viewer's byte rounding.
swatches = ''.join(f'<div style="height:1px;background:#{i:02x}{255-i:02x}{i:02x}"></div>'
                   for i in range(256))
doc = subprocess.check_output([root/'presspdf'],input=swatches.encode(),timeout=15)
with fitz.open(stream=doc, filetype='pdf') as pdf:
    colors = [d['fill'] for d in pdf[0].get_drawings() if d['fill']]
    assert len(colors) == 256, len(colors)
    for i, rgb in enumerate(colors):
        assert max(abs(a-b/255) for a,b in zip(rgb,(i,255-i,i))) <= .0000501, (i,rgb)
print('All 256 channel values within half a unit at four decimal places.')

for color in ['rgba(255, 0, 0, .5)','#ff000080','rgb(255 0 0 / 50%)',
              'hsl(360deg 100% 50% / 50%)','hsla(-1turn, 100%, 50%, .5)','color(srgb 1 0 0 / .5)']:
    im=raster('div{height:80px;background:#00f}div:first-child{background:'+color+
              ';border:10px solid rgba(0,0,255,.5)}','<div></div><div></div>')
    sample(im,30,30,(255,127,127))
    sample(im,5,30,(127,64,191))
    sample(im,5,120,(0,0,255))
im=raster('div{width:200px;height:80px;background:linear-gradient(to right,red,transparent)}','<div></div>')
sample(im,50,20,(255,64,64))
sample(im,150,20,(255,192,192))
im=raster('div{width:200px;height:100px;background:radial-gradient(ellipse farthest-side at center, #00f,#fff)}','<div></div>')
for x,y in [(50,50),(100,25)]:
    sample(im,x,y,(127,127,255),5)
im=raster('div{width:180px;height:150px;background:radial-gradient(circle closest-side at 25% 50%,#0009,#fff0)}','<div></div>')
sample(im,45,75,(102,102,102),6)
sample(im,135,75,(255,255,255))
im=raster('','<svg width="190" height="90"><rect x="0" y="0" width="160" height="90" fill="#00ff0080" fill-opacity=".5"/></svg>')
sample(im,45,45,(191,255,191))
print('CSS colors, shared borders, alpha isolation, vector gradient masks and SVG opacity passed.')

from base64 import b64encode
from urllib.parse import quote
from tempfile import TemporaryDirectory

def symbol(start,end,label):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="80" height="60" viewBox="0 0 80 60">'
            f'<defs><linearGradient id="ink"><stop offset="0%" stop-color="{start}"/>'
            f'<stop offset="100%" stop-color="{end}"/></linearGradient></defs>'
            f'<rect width="80" height="60" fill="url(#ink)"/>'
            f'<text x="4" y="46" font-family="IBM Plex Sans" font-size="10" fill="white">{label}</text></svg>')

a, b = symbol('red','blue','Map A'), symbol('green','green','Map B')
data='data:image/svg+xml;base64,'+b64encode(a.encode()).decode()
uri='data:image/svg+xml,'+quote(b,safe='')
im=raster('img{display:block}',f'<img src="{data}"><img src="{uri}">')
sample(im,40,20,(127,0,128),4)
sample(im,40,85,(0,128,0))
with TemporaryDirectory() as tmp:
    d=Path(tmp)
    (d/'map.svg').write_text('<?xml version="1.0" encoding="UTF-8"?>\n'+a)
    (d/'second.svg').write_text(b)
    (d/'print.css').write_text('body{margin:0}img{display:block}div{width:160px;height:60px;background:url(second.svg) repeat}')
    source=d/'a.html'
    source.write_text('<!doctype html><link rel="stylesheet" href="print.css">'
                      '<img src="map.svg" width="80"><div></div>')
    def vector_document():
        return subprocess.run([root/'presspdf','render',source,'-'],capture_output=True,timeout=10)
    doc=vector_document()
    assert doc.returncode==0,doc.stderr
    with fitz.open(stream=doc.stdout,filetype='pdf') as pdf:
        assert not pdf[0].get_images()
        assert all(label in pdf[0].get_text() for label in ('Map A','Map B'))
        pix=pdf[0].get_pixmap(dpi=96)
        sample(pix,40,20,(127,0,128),4)
        sample(pix,120,80,(0,128,0))
        sample(pix,185,80,(255,255,255))
    for unsupported in ['<script>alert(1)</script>','<image href="https://example.org/img.png"/>',
                        '<foreignObject><div>Unsafe</div></foreignObject>','<path onload="run()"/>']:
        (d/'map.svg').write_text('<svg>'+unsupported+'</svg>')
        failed=vector_document()
        assert failed.returncode==2 and not failed.stdout
print('Local, base64 and URL-encoded SVG images preserve vector paths, labels and isolated gradient IDs.')
