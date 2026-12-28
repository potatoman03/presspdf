"""Original synthetic image test patterns. Run with uv run --with pillow tests/fixtures.py."""
from math import sin, cos, hypot, atan2, pi
from pathlib import Path
from PIL import Image
root = Path(__file__).resolve().parents[1] / 'examples' / 'assets'
root.mkdir(exist_ok=True)

def topography(x, y):
    u = x/450
    v = y/400
    height = (0.55*sin(6*u + 2.0*v + sin(5*v)) + 0.4*cos(8*v-1.2*u)
              - 0.22*sin(10*u - 3*v) + 0.1*cos(14*u + 11*v) + v - .58)
    palette = [(14,46,63),(19,65,77),(24,82,91),(24,99,101),(33,123,117),(63,152,134),
               (112,179,146),(161,204,158),(211,224,170),(240,225,166),(248,197,129),
               (241,152,98),(225,118,83),(198,89,72),(163,67,61)]
    k = max(0, min(len(palette)-1, int(height * 5.5+7)))
    return palette[k]

def focus(x,y):
    angle = atan2(y-48,x-48)
    r = hypot(x-48,y-48)
    m = 32 + 11 * cos(9*angle)
    alpha = round(max(0,min(1, (m-r)*1.8))*max(0,min(1,(r-11)*1.8))*255)
    return (236,95,60,alpha)

def make(name, mode, size, pixel, **opts):
    data = Image.new(mode, size)
    data.putdata([pixel(x,y) for y in range(size[1]) for x in range(size[0])])
    data.save(root / name, **opts)

make('relief.png','RGB',(900,320),topography)
make('detail.jpg','RGB',(320,228),lambda x,y: topography(250+x,60+y),quality=93,subsampling=0)
make('marker.png','RGBA',(96,96),focus)
make('test-gray.png','L',(59,113),lambda x,y: (x*5+y*11)%256)
make('test-gray.jpg','L',(59,113),lambda x,y: (x*5+y*11)%256,quality=84)
make('test-matte.png','RGBA',(141,47),lambda x,y: (x%256,y%256,30,round(255*x/140)))

