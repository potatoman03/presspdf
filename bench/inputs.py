"""Verify the benchmark inputs, independently of the rendered outputs."""
from argparse import ArgumentParser
from base64 import b64decode
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory

root = Path(__file__).resolve().parents[1]

def inspect(folder):
    documents=set()
    structures=set()
    bitmaps=set()
    summary=Counter()
    digest=sha256()
    for file in sorted(folder.glob('*.html')):
        content=file.read_bytes()
        digest.update(file.name.encode()+b'\0'+content+b'\0')
        documents.add(sha256(content).digest())
        structures.add(tuple(re.findall(rb'<\w+',content)))
        summary['files']+=1
        for key,pattern in [('images',b'<img '),('tables',b'<table>'),('svgs',b'<svg '),
                            ('grid',b'class="grid"'),('flex',b'display:flex')]:
            summary[key]+=int(pattern in content)
        for encoded in re.findall(rb'data:image/(?:png|jpeg);base64,([^"]+)"',content):
            bitmaps.add(sha256(b64decode(encoded,validate=True)).digest())
    assert len(documents)==summary['files']
    return documents,dict(summary,sha256=digest.hexdigest(),uniqueFiles=len(documents),
                          tagSequences=len(structures),uniqueInlineRasterImages=len(bitmaps))

def main():
    ap=ArgumentParser()
    ap.add_argument('base',type=Path)
    ap.add_argument('results',type=Path)
    args=ap.parse_args()
    info={}
    seen=set()
    for group,case in [('mixed','mixed-1'),('heldout','heldout'),('raster','raster')]:
        keys,info[group]=inspect(args.base/group)
        record=json.loads((args.results/(case+'.json')).read_text())
        assert info[group]['sha256']==record['sha256']
        assert not (keys & seen), 'Duplicate benchmark input'
        seen.update(keys)
    assert info['raster']['uniqueInlineRasterImages']==info['raster']['files']
    profile=record['presspdfBuild']['profile']
    with TemporaryDirectory() as temp:
        train=Path(temp)/'profile'
        subprocess.run(['node','bench/generate.mjs',train,str(profile['documents']),str(profile['seed'])],
                       check=True,cwd=root,stdout=subprocess.PIPE)
        keys,info['training']=inspect(train)
    info['identicalTrainingAndTestFiles']=len(seen&keys)
    assert not info['identicalTrainingAndTestFiles']
    manifest=json.loads((root/'bench/wpt.json').read_text())
    for entry in manifest['files']:
        file=args.base/'wpt'/(entry['id']+'.html')
        assert sha256(file.read_bytes()).hexdigest()==entry['sha256']
    info['verifiedWPTFiles']=len(manifest['files'])
    (args.results/'inputs.json').write_text(json.dumps(info,indent=2)+'\n')
    print('Compared',len(seen),'distinct timed files with',len(keys),'separate compiler training inputs')
    print('Verified',info['verifiedWPTFiles'],'WPT source hashes')

if __name__=='__main__':
    main()
