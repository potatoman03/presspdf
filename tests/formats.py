"""Full Chrome test with a visual oracle independent of the browser control."""
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import shutil
import subprocess

from PIL import Image
import pymupdf as fitz

from compare import compare

root = Path(__file__).resolve().parents[1]
swatches = [
    ('red.avif', (222, 32, 55)),
    ('green.webp', (27, 171, 85)),
    ('blue.png', (31, 83, 212)),
    ('gold.jpg', (239, 175, 22)),
    ('pink.gif', (201, 48, 142)),
    ('cyan.bmp', (27, 177, 194)),
]
page = """<!doctype html><html lang="en"><meta charset="utf-8">
<link rel="stylesheet" href="css/base.css">
<body>
<section id="images">
  <header><strong>Print plate</strong> <span id="counter"></span><i>Screen only</i></header>
  <main>
    <picture><source media="print" type="image/avif" srcset="red.avif"><img src="screen.png"></picture>
    <div class="stamp"></div>
    <img loading="lazy" src="blue.png">
    <svg width="160" height="120"><image width="160" height="120" href="gold.jpg" preserveAspectRatio="xMidYMid slice"/></svg>
    <div class="poster"></div>
    <img src="cyan.bmp">
  </main>
</section>
<section id="notes">
  <header>Portrait notes</header>
  <article><canvas width="320" height="128"></canvas><div id="photo"></div></article>
  <p>Lettering in print &nbsp; <bdi lang="ar" dir="rtl">ملاحظات</bdi></p>
  <a href="https://example.org/notes">Read the notes</a>
</section>
<script>
const ctx=document.querySelector('canvas').getContext('2d');
ctx.fillStyle='rgb(68,41,149)';
ctx.fillRect(0,0,320,128);
const host=document.querySelector('#photo').attachShadow({mode:'open'});
host.innerHTML='<style>img{display:block;width:320px;height:128px;object-fit:cover}</style><img src="alpha.png">';
window.printCount=0;
addEventListener('beforeprint',()=>document.querySelector('#counter').textContent='Print '+(++window.printCount));
document.body.dataset.rendered='yes';
</script></body></html>"""
css = """
@page wide {size:640px 480px;margin:0}
@page tall {size:480px 640px;margin:0}
@font-face{font-family:Label;src:url('../sans.ttf')}
body {font:20px/1.3 Label,sans-serif;margin:0}
header{height:100px;line-height:100px;padding-left:40px}
i{display:none}
#images{page:wide}
#notes{page:tall}
main{margin-left:40px;display:grid;grid-template-columns:repeat(3,160px);grid-auto-rows:120px;gap:20px}
img,.stamp::before{display:block;width:160px;height:120px;object-fit:cover;border-radius:20px}
.stamp::before{content:"";background:center/cover image-set(url('../green.webp') 1x)}
.poster{background:linear-gradient(transparent,transparent),center/cover url('../pink.gif')}
article{display:flex;flex-direction:column-reverse;gap:24px;margin:0 40px}
#notes p, #notes a {margin-left:40px}
"""

observations=[]
def pixel(sheet,x,y,expected,label,page):
    observations.append(dict(page=page,content=label,positionCSSPx=[x,y],expectedRGB=expected))
    actual=sheet.pixel(round(x*1.5),round(y*1.5))
    observations[-1]['renderedRGB']=actual
    assert all(abs(a-b)<=4 for a,b in zip(actual,expected)), (x,y,expected,actual)

with TemporaryDirectory() as scratch:
    folder=Path(scratch)
    for name,color in swatches:
        Image.new('RGB',(84,52),color).save(folder/name, quality=97)
    Image.new('RGB',(32,32),'black').save(folder/'screen.png')
    Image.new('RGBA',(100,50),(237,49,9,128)).save(folder/'alpha.png')
    shutil.copyfile(root/'examples/assets/IBMPlexSans-Regular.ttf',folder/'sans.ttf')
    (folder/'css').mkdir()
    (folder/'css/base.css').write_text('@import url("paper.css") print;')
    (folder/'css/paper.css').write_text(css)
    (folder/'index.html').write_text(page)
    subprocess.run(['node',root/'tests/formats.mjs',folder],cwd=root,check=True,timeout=60)
    candidate=folder/'checked.pdf'
    subprocess.run(['qpdf','--check',candidate],check=True,stdout=subprocess.PIPE)
    result=compare(folder/'direct.pdf',candidate,192)
    assert result['exact'] and result['pages']==[2,2],result
    with fitz.open(candidate) as pdf:
        a,b=pdf[0],pdf[1]
        assert abs(a.rect.width-480)<1 and abs(a.rect.height-360)<1
        assert abs(b.rect.width-360)<1 and abs(b.rect.height-480)<1
        assert 'Print 1' in a.get_text() and 'Screen only' not in a.get_text()
        assert 'Portrait notes' in b.get_text() and 'Lettering in print' in b.get_text()
        assert 'https://example.org/notes' in [link.get('uri') for link in b.get_links()]
        assert any('IBMPlexSans' in font[3] for font in b.get_fonts())
        grid=a.get_pixmap(dpi=144)
        for index,(name,color) in enumerate(swatches):
            pixel(grid,120+(index%3)*180,160+(index//3)*140,color,name,1)
        notes=b.get_pixmap(dpi=144)
        pixel(notes,160,164,(246,152,132),'Alpha PNG in a shadow tree',2)
        pixel(notes,160,316,(68,41,149),'Canvas',2)
        if len(sys.argv)>1:
            record=dict(dpi=192,comparison=result,mediaBoxesPt=[list(a.rect),list(b.rect)],
                        sampleDPI=144,channelTolerance=4,samples=observations,
                        tabs=json.loads((folder/'tabs.json').read_text()))
            Path(sys.argv[1]).write_text(json.dumps(record,indent=2)+'\n')
    print('Full Chrome matched at 192 dpi. Verified six image formats, alpha, canvas, media selection, printed type, links and two page orientations.')
