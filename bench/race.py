"""Balanced process-to-process races. Run sequentially on an otherwise idle machine."""
import argparse
import json
from pathlib import Path
import subprocess
import sys

root=Path(__file__).resolve().parents[1]
cli='presspdf,bloodpdf,chrome'
public=cli+',press'
all_drivers=public+',native,auto'
# corpus, engines, worker count, rotations, extra flags
matrix={
    'single':('single',all_drivers,1,2,[]),
    'public':('upstream',public,1,2,[]),
    'embedded':('fonts',public,1,2,[]),
    'raster':('raster',all_drivers,1,1,[]),
    'atlas':('atlas','chrome,press,auto',1,4,['--file','--ready','[data-ready=yes]']),
    'wpt':('wpt','chrome,press,auto',1,2,['--fresh-pages']),
    'mixed-1':('mixed',all_drivers,1,1,[]),
    'mixed-4':('mixed',cli,4,3,[]),
    'archive-1':('mixed',cli,1,3,['--archive']),
    'archive-4':('mixed',cli,4,2,['--archive']),
    'heldout':('heldout',cli,1,2,[]),
}
for workers in (2,8,16):
    matrix[f'mixed-{workers}']=('mixed',cli,workers,2,[])
    matrix[f'archive-{workers}']=('mixed',cli,workers,2,['--archive'])

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('base',type=Path)
    parser.add_argument('outputs',type=Path)
    parser.add_argument('results',type=Path)
    parser.add_argument('names',nargs='*')
    args=parser.parse_args()
    args.outputs.mkdir(parents=True,exist_ok=True)
    args.results.mkdir(parents=True,exist_ok=True)
    for name in (args.names or matrix):
        source,engines,workers,rotations,flags=matrix[name]
        path=args.results/(name+'.json')
        if path.exists():
            raise FileExistsError(path)
        count=rotations*len(engines.split(','))
        print(f'[{name}] {count} trials per engine, {workers} worker(s)',flush=True)
        subprocess.run([sys.executable,root/'bench/run.py',args.base,source,
                        '--engines',engines,'--rounds',str(count),'--workers',str(workers),
                        '--keep',args.outputs/name,'--output',path,*flags],check=True)
        item=json.loads(path.read_text())
        if item['autoRoutes']:
            print('Automatic routing',item['autoRoutes'][-1],flush=True)
        if 'presspdf' in item['mediansMs']:
            t=item['mediansMs']
            print(name,'Chromium time / native %.2f  BloodPDF time / native %.2f' %
                  (t['chrome']/t['presspdf'],t['bloodpdf']/t['presspdf']),flush=True)

if __name__=='__main__':
    main()
