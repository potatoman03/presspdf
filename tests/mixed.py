"""Check content and pagination for every file in the generated corpus."""
import json, sys
from pathlib import Path
import pymupdf as fitz

def normalized(p):
    return ''.join(p.get_text().split())

def inspect(root, out, reference):
    rows = []
    for source in sorted(root.glob('*.html')):
        path = out/(source.stem+'.pdf')
        html = source.read_text()
        with fitz.open(path) as pdf, fitz.open(reference/path.name) as chrome:
            text = [normalized(page) for page in pdf]
            expected = [normalized(page) for page in chrome]
            links = sorted(link.get('uri') for page in pdf for link in page.get_links())
            targets = sorted(link.get('uri') for page in chrome for link in page.get_links())
            pictures = [tuple(img['bbox']) for page in pdf for img in page.get_image_info()]
            photos = [tuple(img['bbox']) for page in chrome for img in page.get_image_info()]
            captions = ''.join(text)
            i = source.stem[-5:]
            assert 'OBS-'+i in captions and 'END-'+i in captions and 'Screenonly' not in captions, path
            rows.append(dict(id=source.stem,pages=len(pdf),reference=len(chrome),
                pageCount=len(chrome)==len(pdf),text=''.join(text)==''.join(expected),
                textByPage=text==expected,links=links==targets,
                images=len(pictures)==len(photos)==html.count('<img '),
                hasImage=bool(pictures),hasLink=bool(links)))
    if not rows:
        raise RuntimeError('Expected at least one test file')
    return {'files':len(rows),'pages':sum(r['pages'] for r in rows),
            'referencePages':sum(r['reference'] for r in rows),
            'imageFiles':sum(r['hasImage'] for r in rows),'linkFiles':sum(r['hasLink'] for r in rows),
            'mismatches':{k:[r['id'] for r in rows if not r[k]] for k in ('pageCount','text','textByPage','links','images')}}

if __name__=='__main__':
    root, output, reference = map(Path,sys.argv[1:4])
    result = inspect(root,output,reference)
    print(json.dumps(result))
    if len(sys.argv)>4:
        Path(sys.argv[4]).write_text(json.dumps(result,indent=2)+'\n')
    if any(result['mismatches'].values()):
        raise SystemExit(1)
