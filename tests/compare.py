"""Compare *every* page at a fixed DPI. Exact visual equality is a separate gate."""
import argparse
import json
from pathlib import Path
from itertools import zip_longest
import pymupdf as fitz
import numpy as np

def normalize(text):
    return ' '.join(text.split())

def links(page):
    return sorted((a.get('uri') or '', a.get('page') if isinstance(a.get('page'),int) else -1) for a in page.get_links())

def compare(ref, candidate, dpi=120, on_page=None):
    with fitz.open(ref) as a, fitz.open(candidate) as b:
        counts = [len(a), len(b)]
        text = nonspace = sizes = targets = images = True
        pixels = diff = total = 0
        delta = 0
        exact = []
        for p, q in zip_longest(a, b):
            if p is None or q is None:
                sizes = text = nonspace = targets = images = False
                exact.append(False)
                if on_page:
                    on_page(p,q,None,None)
                continue
            src, dst = normalize(p.get_text()), normalize(q.get_text())
            text &= src == dst
            nonspace &= src.replace(' ', '') == dst.replace(' ', '')
            images &= len(p.get_image_info()) == len(q.get_image_info())
            targets &= links(p) == links(q)
            sizes &= p.rect == q.rect
            x = p.get_pixmap(dpi=dpi, alpha=False, colorspace=fitz.csRGB)
            y = q.get_pixmap(dpi=dpi, alpha=False, colorspace=fitz.csRGB)
            same = x.width == y.width and x.height == y.height and np.array_equal(
                np.frombuffer(x.samples_mv,dtype=np.uint8),np.frombuffer(y.samples_mv,dtype=np.uint8))
            exact.append(same)
            if same:
                pixels += x.width * x.height
                if on_page:
                    view = np.frombuffer(x.samples_mv,dtype=np.uint8).reshape(x.height,x.width,3)
                    on_page(p,q,view,None)
                continue
            h, w = max(x.height,y.height), max(x.width,y.width)
            def rgb(z):
                array = np.frombuffer(z.samples_mv,dtype=np.uint8).reshape(z.height,z.width,3)
                if z.height == h and z.width == w:
                    return array
                return np.pad(array, ((0,h-z.height),(0,w-z.width),(0,0)), constant_values=255)
            u,v = rgb(x),rgb(y)
            pixels += h*w
            d = np.abs(u.astype(np.int16)-v)
            changed = d[:,:,0] | d[:,:,1] | d[:,:,2]
            diff += int(np.count_nonzero(changed))
            if on_page:
                on_page(p,q,u,changed)
            total += int(d.sum())
            delta = max(delta,int(d.max()))
        comparable = len(a) == len(b)
        return dict(pages=counts, sameText=bool(text), sameTextWithoutWhitespace=bool(nonspace),
                    sameImageCount=bool(images), sameLinks=bool(targets), sameSize=bool(sizes),
                    exactPages=sum(exact), pixelIdentical=all(exact) and comparable,
                    exact=bool(all(exact) and sizes and targets and text and images and comparable),
                    differentPixels=diff if comparable else None,
                    changedPct=round(100*diff/max(1,pixels),5) if comparable else None,
                    meanAbsError=round(total/max(1,pixels*3),5) if comparable else None,
                    maxError=delta if comparable else None)

def directory(reference, candidate, dpi):
    if reference.is_file():
        return {reference.stem:compare(reference,candidate,dpi)}
    out={}
    for p in sorted(reference.glob('*.pdf')):
        q = candidate / p.name
        if not q.is_file():
            out[p.stem] = {'missing':True}
        else:
            out[p.stem] = compare(p,q,dpi)
    if not out:
        raise RuntimeError('No reference PDFs')
    return out

def main():
    ap=argparse.ArgumentParser()
    ap.add_argument('reference',type=Path)
    ap.add_argument('candidate',type=Path)
    ap.add_argument('output',type=Path)
    ap.add_argument('--dpi',type=int,default=120)
    ap.add_argument('--exact',action='store_true')
    args=ap.parse_args()
    if not 1<=args.dpi<=1200: ap.error('Expected DPI between 1 and 1200')
    out=directory(args.reference,args.candidate,args.dpi)
    args.output.write_text(json.dumps({'dpi':args.dpi,'documents':out},indent=2)+'\n')
    same=sum(item.get('exact',False) for item in out.values())
    print(f'{same}/{len(out)} exact documents, {sum(item.get("exactPages",0) for item in out.values())} pixel-identical pages at {args.dpi} dpi')
    if args.exact and same!=len(out):
        print('Differences:',', '.join(k for k,v in out.items() if not v.get('exact')))
        raise SystemExit(1)

if __name__=='__main__':
    main()
