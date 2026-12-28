"""Exercise the user-facing print comparison on a real local document."""
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory

import pymupdf as fitz

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root/'bench'))
import audit

def run(html, output, *args):
    invocation = [sys.executable, root/'bench/audit.py', '--exact', *args, root/html, output]
    return subprocess.run(invocation, cwd=root, capture_output=True, timeout=40)

with TemporaryDirectory() as folder:
    work = Path(folder)
    ticket = work/'proof'
    result = run('examples/ticket.html', ticket)
    assert result.returncode == 1, result
    stats = json.loads((ticket/'comparison.json').read_text())
    assert stats['pages'] == [1,1] and not stats['exact']
    assert stats['byPage'][0]['changedPixels'] == stats['differentPixels'] > 0
    subprocess.run(['qpdf', '--check', ticket/'diff.pdf'], check=True, stdout=subprocess.PIPE)
    with fitz.open(ticket/'diff.pdf') as proof:
        assert len(proof) == 1 and 'Changed pixels' in proof[0].get_text()
    atlas = work/'app'
    result = run('examples/browser/atlas.html', atlas, '--wait-for', '[data-ready=yes]')
    assert result.returncode == 2, result
    assert 'nativeError' in json.loads((atlas/'comparison.json').read_text())
    assert not (atlas/'native.pdf').exists() and (atlas/'chromium.pdf').is_file()
    check = work/'same'
    check.mkdir()
    exact = audit.audit(ticket/'chromium.pdf', ticket/'chromium.pdf', check, 96)
    assert exact['exact'] and exact['byPage'][0]['differences'] == []
    missing = audit.audit(atlas/'chromium.pdf', ticket/'native.pdf', work, 96)
    assert missing['pages'] == [2,1] and missing['byPage'][1]['differences'] == ['missing native page']
    with fitz.open(work/'diff.pdf') as doc:
        assert len(doc) == 2 and 'Page absent' in doc[1].get_text()
    print('Comparison PDF verified for matching pages, visual changes, missing pages and unsupported content')
