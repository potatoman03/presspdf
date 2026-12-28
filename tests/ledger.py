"""Check the ordered transaction list and compare actual page boundaries."""
import json
from pathlib import Path
import re
import sys

import pymupdf as fitz


def pages(path):
    with fitz.open(path) as pdf:
        return [page.get_text() for page in pdf]


def ids(page):
    return re.findall(r'TX-\d+', page)


def inspect(root, target, reference_dir, matched_fonts=None):
    results={}
    for name in ('preset-stress50', 'preset-stress100'):
        source = ids((root/'upstream'/f'{name}.html').read_text())
        raw = pages(reference_dir/f'{name}.pdf')
        output = pages(target/f'{name}.pdf')
        assert len(set(source)) == len(source)
        for label, book in [('Chromium',raw), ('PressPDF',output)]:
            assert [i for page in book for i in ids(page)]==source, (label,name,'changed ID order')
            assert all('TX ID' in page and f'Page {i+1} of {len(book)}' in page
                       for i,page in enumerate(book)), (label,name,'repeated headings or counters')
        assert len(output)==len(raw), 'wrong number of pages'
        ref_pages=[ids(page) for page in raw]
        out_pages=[ids(page) for page in output]
        page_of={i:k for k,line in enumerate(ref_pages) for i in line}
        moved=[i for k,line in enumerate(out_pages) for i in line if page_of[i]!=k]
        # A named font missing on this host changes the height of the heading.
        # Keep that result visible. Require exact row breaks against the print
        # with the same supplied font, as well as the same content on both.
        expected=ref_pages if matched_fonts is None else [
            ids(page) for page in pages(matched_fonts/f'{name}.pdf')]
        assert out_pages==expected, (name,'unexpected page boundaries with matching fonts')
        results[name]=dict(orderedIDs=len(source),pages=len(output),
                           matchingPageAssignments=len(source)-len(moved),
                           movedIDs=moved,sameBreaksWithSharedFonts=True)
        print(f'{name} preserved {len(source)} IDs on {len(output)} pages. '
              f'{len(moved)} changed page compared with this input in Chromium.')
    return results


if __name__=='__main__':
    base=Path(sys.argv[1])
    ref=Path(sys.argv[3]) if len(sys.argv)>3 else base/'chrome'
    shared=Path(sys.argv[4]) if len(sys.argv)>4 else None
    print(json.dumps(inspect(base,Path(sys.argv[2]),ref,shared),indent=2))
