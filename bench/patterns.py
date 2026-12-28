"""Make 96 distinct, self-contained print inputs with 96 distinct images."""
from base64 import b64encode
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import random
import sys

import numpy as np
from PIL import Image

root=Path(sys.argv[1])
root.mkdir()
rng=random.Random(479913)
images=set()
layouts=set()
panels=['Cross section','Interference','Wave front','Phase field']
colors=['#a63a25','#126a61','#253e71','#7b3b72']
for i in range(96):
    w,h=rng.randrange(280,820),rng.randrange(180,480)
    kind=['JPEG','RGB','RGBA'][i%3]
    # Generate the channels independently for each file, including alpha.
    y,x=np.mgrid[-1:1:complex(h),-1:1:complex(w)]
    a,b,c=[rng.uniform(0.5,4.5) for _ in range(3)]
    r=np.hypot(x+.15*np.cos(a*y),y+.14*np.sin(b*x))
    phase=np.sin(r*12*a+.7*b*x+np.cos(c*5*y))+.3*np.cos(8*x*y*b)
    bands=np.round(phase*rng.randrange(4,14))/14
    channels=[147+83*np.sin(bands*b),154-80*np.cos(bands*a),130+106*np.cos(c*x+bands*2)]
    if kind=='RGBA':
        channels.append(255*np.clip((.95-r)*6,0,1)*np.clip(1+.45*phase,.1,1))
    data=BytesIO()
    image=Image.fromarray(np.stack(channels,axis=-1).astype('uint8'))
    image.save(data,format='JPEG' if kind=='JPEG' else 'PNG',quality=rng.randrange(78,97),subsampling=i%2)
    raw=data.getvalue()
    images.add(sha256(raw).digest())
    uri='data:image/'+('jpeg' if kind=='JPEG' else 'png')+';base64,'+b64encode(raw).decode()
    code=f'PLATE-{i+1:03}'
    accent=rng.choice(colors)
    heading=f'<header><code>{code} &nbsp; / &nbsp; {kind}</code><h1>{rng.choice(panels)}</h1></header>'
    metadata=[('Source',f'{w} x {h} px'),('Frequency',f'{a:.2f} Hz'),('Phase shift',f'{b:.2f} rad'),('Scale',f'{c:.2f}')]
    rng.shuffle(metadata)
    cells=''.join(f'<div><small>{label}</small><br><strong>{value}</strong></div>'
                  for label,value in metadata[:rng.choice([2,3,4])])
    fig=(f'<figure><img alt="Generated pattern {i+1}" src="{uri}">'
         f'<figcaption>{code} &nbsp; / &nbsp; Synthetic calibration pattern</figcaption></figure>')
    summary=f'<section>{cells}</section>'
    blocks=[heading,fig,summary]
    if rng.random()<.5:
        blocks[1:]=reversed(blocks[1:])
    if rng.random()<.45:
        blocks.insert(rng.randrange(1,len(blocks)+1),'<p>Each band traces a change in amplitude. Compare the edges against the paper.</p>')
    if rng.random()<.5:
        blocks.append(f'<footer><a href="https://example.org/plates/{i+1}">Plate index</a></footer>')
    fit=rng.choice(['contain','cover'])
    radius=rng.randrange(0,26)
    display=rng.choice(['flex','grid'])
    grid=f'grid-template-columns:repeat({cells.count("<div>")},1fr)' if display=='grid' else ''
    height=rng.randrange(238,464)
    layouts.add((radius,height,display,fit,len(blocks)))
    html=f"""<!doctype html><html lang="en"><head><meta charset="utf-8"><title>{code}</title><style>
@page{{size:{rng.choice(['A4','Letter'])};margin:{rng.randrange(34,72)}px}}
*{{box-sizing:border-box}}
body{{margin:0;color:#142634;font:16px/1.35 Arial,sans-serif}}
code,figcaption{{font:13px Courier;color:{accent}}}
h1{{font-size:{rng.randrange(30,47)}px;margin:6px 0 0;letter-spacing:-1px}}
header{{border-bottom:2px solid {accent};padding-bottom:12px}}
figure,section,p,footer{{margin:{rng.randrange(12,22)}px 0 0}}
img{{display:block;width:100%;height:{height}px;object-fit:{fit};background:#e8efec;border-radius:{radius}px}}
figcaption{{margin-top:7px}}
section{{display:{display};gap:9px;{grid}}}
div{{flex:1;padding:12px;background:#f2f3f5;border-left:3px solid {accent}}}
a{{color:{accent}}}
@media print{{aside{{display:none}}}}
</style></head><body><aside>Screen only</aside>{''.join(blocks)}</body></html>"""
    (root/f'{code.lower()}.html').write_text(html)
assert len(images)==96
print(json.dumps(dict(files=96,distinctPayloads=len(images),layouts=len(layouts),jpeg=32,rgb=32,alpha=32)))
