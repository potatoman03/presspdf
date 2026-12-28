"""Extract the actual PDF streams, including masks, and check placement."""
from pathlib import Path
from PIL import Image
from io import BytesIO
from base64 import b64encode
from struct import pack
import pymupdf as fitz
import subprocess

root=Path(__file__).resolve().parents[1]
assets=root/'examples/assets'
def render(data,kind='png',width=160):
    html=f'<style>@page{{size:480px 480px;margin:0}}body{{margin:0}}</style><img width="{width}" src="data:image/{kind};base64,{b64encode(data).decode()}">'
    return subprocess.run([root/'presspdf'],input=html.encode(),capture_output=True,timeout=10)

def convert(data,kind,width):
    r=render(data,kind,width)
    assert r.returncode==0,r.stderr
    return fitz.open(stream=r.stdout,filetype='pdf')

def pixels(data):
    image=Image.open(BytesIO(data))
    with convert(data,'png',min(144,32*image.width)) as pdf:
        ref,mask,*_=pdf[0].get_images()[0]
        rgb=fitz.Pixmap(pdf,ref)
        expected=image.convert('L' if rgb.n==1 else 'RGB')
        assert (rgb.width,rgb.height)==image.size
        assert rgb.samples==expected.tobytes(),'changed PNG pixels'
        if 'A' in image.getbands() and image.getchannel('A').getextrema()[0]!=255:
            assert mask and fitz.Pixmap(pdf,mask).samples==image.getchannel('A').tobytes(),'changed mask'

def orientation_data(jpeg,o,little):
    endian='<' if little else '>'
    base=b'Exif\x00\x00'+(b'II' if little else b'MM')
    body=base+pack(endian+'HIHHHIHHI',42,8,1,274,3,1,o,0,0)
    return jpeg[:2]+b'\xff\xe1'+pack('>H',2+len(body))+body+jpeg[2:]

for name in ('relief.png','marker.png','test-matte.png','test-gray.png'):
    pixels((assets/name).read_bytes())
for name in ('detail.jpg','test-gray.jpg'):
    data=(assets/name).read_bytes()
    with convert(data,'jpeg',190) as pdf:
        xref=pdf[0].get_images()[0][0]
        assert pdf.xref_stream_raw(xref)==data,'changed JPEG data'
original=(assets/'detail.jpg').read_bytes()
maps=[(1,0,0,1),( -1,0,0,1),(-1,0,0,-1),(1,0,0,-1),(0,1,1,0),(0,1,-1,0),(0,-1,-1,0),(0,-1,1,0)]
for o in range(1,9):
    raw=orientation_data(original,o,o%2==0)
    with convert(raw,'jpeg',228 if o>=5 else 320) as pdf:
        info=pdf[0].get_image_info(xrefs=True)[0]
        assert pdf.xref_stream_raw(info['xref'])==raw
        w,h=(171,240) if o>=5 else (240,171)
        a,b,c,d,x,y=info['transform']
        assert (round(a/w),round(b/h),round(c/w),round(d/h))==maps[o-1],(o,info['transform'])
        assert tuple(round(i) for i in info['bbox'])==(0,0,w,h),(o,info['bbox'])
bad=(assets/'relief.png').read_bytes()
for data,kind in [(bad[:-4],'png'),(bad[:47]+bytes([bad[47]^4])+bad[48:],'png'),(original[:-4],'jpeg'),(orientation_data(original,10,False),'jpeg')]:
    result=render(data,kind)
    assert result.returncode!=0 and not result.stdout, 'damaged image printed'
print('4 PNG pixel arrays, 2 mask planes, 2 JPEG streams, 8 EXIF orientations and 4 damaged input rejections passed')

def encoded(img, fmt, **settings):
    buffer=BytesIO()
    img.save(buffer,format=fmt,**settings)
    return buffer.getvalue()

source=Image.open(assets/'relief.png').crop((172,45,302,128))
for kind, dat in [('gif',encoded(source,'GIF')), ('bmp',encoded(source,'BMP')),
                  ('webp',encoded(Image.open(assets/'marker.png'),'WEBP',lossless=True,exact=True))]:
    original=Image.open(BytesIO(dat))
    with convert(dat,kind,173) as doc:
        ref,alpha,*_=doc[0].get_images()[0]
        rgb=fitz.Pixmap(doc,ref)
        assert original.size==(rgb.width,rgb.height)
        assert rgb.samples==original.convert('RGB').tobytes(),kind
        if 'A' in original.getbands():
            assert alpha and fitz.Pixmap(doc,alpha).samples==original.getchannel('A').tobytes()

for kind in ['gif','webp','png']:
    frames=[source,Image.new('RGB',source.size,(255,20,50))]
    anim=encoded(frames[0],kind.upper(),save_all=True,append_images=frames[1:],duration=300,loop=0)
    result=render(anim,kind)
    assert result.returncode!=0 and not result.stdout,kind
print('Static GIF, BMP and lossless WebP decoded exactly. Animated GIF, WebP and PNG rejected.')

# Valid chunk checksums alone do not guarantee a valid PNG image. Cover the
# zlib stream, row predictor and output length checks independently.
import zlib
def chunk(name,data):
    return pack('>I',len(data))+name+data+pack('>I',zlib.crc32(name+data))

def gray(w,h,compressed):
    return (b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',pack('>II5B',w,h,8,0,0,0,0))+
            chunk(b'IDAT',compressed[:7])+chunk(b'IDAT',compressed[7:])+chunk(b'IEND',b''))

for size in [1, 62, 63, 64, 65, 220, 5502, 5503, 5504, 5551, 8191]:
    rows=(b'\x00'+bytes([255])*size)*3
    dat=zlib.compress(rows,6)
    data=gray(size,3,dat)
    with convert(data,'png',77) as doc:
        ref=doc[0].get_images()[0][0]
        assert fitz.Pixmap(doc,ref).samples==bytes([255])*(3*size)
        assert doc.xref_stream_raw(ref)==dat
rows=(b'\x00'+bytes(range(256)))*26
good=zlib.compress(rows)
for broken in (good[:-1]+bytes([good[-1]^1]),good[:-5],b'\x00'+good[1:],
               zlib.compress(rows+b'\0'),zlib.compress(rows[:-1]),good+b'!',
               zlib.compress(b'\5'+rows[1:])):
    result=render(gray(256,26,broken))
    assert result.returncode!=0 and not result.stdout,'invalid compressed PNG accepted'
print('Eleven checksum boundary cases and seven malformed zlib or predictor inputs passed')


# Validate the original DCT stream for odd sizes, different chroma sampling,
# optimized code tables and progressive scans, across low and high entropy.
import random
rng=random.Random(86421)
tested=0
for kind,w,h in [('L',3,7),('RGB',127,91),('RGB',167,59),('L',203,187),('RGB',8,8),('RGB',32,23)]:
    raw=rng.randbytes(w*h*len(kind)) if w!=32 else b'\x7f'*(w*h*len(kind))
    rgb=Image.frombytes(kind,(w,h),raw)
    for subsampling in ([0] if kind=='L' else [0,1,2]):
        for optimize,progressive in [(False,False),(True,False),(True,True)]:
            dat=encoded(rgb,'JPEG',quality=rng.choice([22,60,85,95,100]),
                        progressive=progressive,subsampling=subsampling,optimize=optimize)
            with convert(dat,'jpeg',100) as doc:
                ref=doc[0].get_images()[0][0]
                assert doc.xref_stream_raw(ref)==dat
                pix=fitz.Pixmap(doc,ref)
                assert (pix.width,pix.height)==(w,h)
            tested+=1

jpeg=(assets/'detail.jpg').read_bytes()
qtable=jpeg.index(b'\xff\xdb')+5
huffman=jpeg.index(b'\xff\xc4')+5
tail=jpeg.index(b'\xff\xda')+14
for altered in (jpeg[:tail]+jpeg[-2:],jpeg[:-251]+jpeg[-2:],jpeg[:-2]+b'BAD'+jpeg[-2:],
                jpeg[:tail]+b'\xff\xd9'+jpeg[tail+2:],
                jpeg[:qtable]+b'\0'+jpeg[qtable+1:],
                jpeg[:huffman]+b'\xff'+jpeg[huffman+1:]):
    r=render(altered,'jpeg')
    assert r.returncode==2 and not r.stdout,('corrupt JPEG',len(altered),r.stderr)
print(f'{tested} baseline, optimized and progressive JPEGs retained the source stream. Six damaged JPEGs rejected.')


# Generate valid filtered rows directly. Every byte is a random residual.
# Pillow reconstructs the originals independently, including all five filters.
for typ,channels in [(4,2),(6,4)]:
    for w in (1,15,16,17,31,32,97,257):
        rows = b''.join(bytes([f])+rng.randbytes(w*channels) for f in range(5))
        raw = zlib.compress(rows)
        data = (b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',pack('>II5B',w,5,8,typ,0,0,0))+
                chunk(b'IDAT',raw[:9])+chunk(b'IDAT',raw[9:])+chunk(b'IEND',b''))
        pixels(data)
        with convert(data,'png',min(144,32*w)) as pdf:
            ref,mask,*_=pdf[0].get_images()[0]
            for obj in (ref,mask):
                assert pdf.xref_get_key(obj,'DecodeParms/Predictor')==('int','15')
            assert pdf.xref_get_key(mask,'DecodeParms/Colors')==('int','1')
        kind='LA' if typ==4 else 'RGBA'
        opaque=encoded(Image.new(kind,(w,5),tuple([150]*(channels-1)+[255])),'PNG')
        with convert(opaque,'png',min(144,32*w)) as pdf:
            assert not pdf[0].get_images()[0][1]
print('All five PNG filters verified on 16 color/mask pairs and 16 opaque controls.')
