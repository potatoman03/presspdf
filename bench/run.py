"""Fresh-process, disk-to-disk timings. PDF correctness is checked separately."""
from __future__ import annotations
from argparse import ArgumentParser
from hashlib import sha256
from zipfile import ZipFile
from pathlib import Path
from statistics import median
from subprocess import run, check_output, DEVNULL, PIPE
from tempfile import TemporaryDirectory
from time import perf_counter_ns
import json, os, platform
project = Path(__file__).resolve().parents[1]

def driver_hashes():
    names=('press.mjs','native.mjs','auto.mjs','output.mjs','bench/browser.mjs','bench/stored-zip.mjs',
           'bench/run.py','bench/baseline.blood.in','package-lock.json')
    return {name:sha256((project/name).read_bytes()).hexdigest() for name in names}

def run_job(cmd):
    start=perf_counter_ns()
    job=run(cmd,cwd=project,stdin=DEVNULL,stdout=DEVNULL,stderr=PIPE,timeout=180)
    elapsed=(perf_counter_ns()-start)/1e6
    if job.returncode:
        raise RuntimeError(f'Failed {job.returncode}: {job.stderr.decode(errors="replace")[:950]}')
    counts=next((json.loads(line[7:]) for line in job.stderr.splitlines() if line.startswith(b'Routes ')),None)
    return elapsed,counts

def command(args,source,kind,out):
    if kind in ('presspdf','bloodpdf'):
        binary=project/'presspdf' if kind=='presspdf' else args.base/'bloodpdf'
        return [binary,'archive' if args.archive else 'batch',source,out,str(args.workers)]
    if kind not in ('chrome','press','auto','native'): raise ValueError('Unknown engine')
    return ['node','bench/browser.mjs',kind,source,out,str(args.workers),'archive' if args.archive else 'file' if args.file else 'setContent','fresh' if args.fresh_pages else 'reuse',args.ready or '']

def benchmark(args):
    source=(args.base/args.corpus).resolve()
    if args.keep and args.keep.exists():
        raise FileExistsError(f'Choose a new output directory: {args.keep}')
    inputs=sorted(source.glob('*.html'))
    if not inputs: raise ValueError('No HTML files')
    expect={p.stem+'.pdf' for p in inputs}
    digest=sha256()
    for p in inputs:
        digest.update(p.name.encode()+b'\0'+p.read_bytes()+b'\0')
    names=args.engines.split(',')
    extras=[]
    if args.file:
        if args.archive or set(names)-{'chrome','press','auto'}:
            raise ValueError('Use the browser API drivers and loose files with --file')
        extras=sorted([*source.glob('*.css'),*(source.parent/'assets').glob('*')])
        for p in extras:
            digest.update(str(p.relative_to(source.parent)).encode()+b'\0'+p.read_bytes()+b'\0')
    if len(names)!=len(set(names)): raise ValueError('Duplicate engine')
    scripts=driver_hashes()
    results={name:[] for name in names}
    sizes={}
    orders=[]
    routes=[]
    system_load=[]
    # New directories and renderer processes each round. Do not discard first runs.
    for i in range(args.rounds):
        order=names[i%len(names):]+names[:i%len(names)]
        orders.append(order)
        if hasattr(os,'getloadavg'): system_load.append(round(os.getloadavg()[0],2))
        for name in order:
            with TemporaryDirectory(dir=args.base) as tmp:
                dest=Path(tmp)/'pdf'
                elapsed,counts=run_job(command(args,source,name,dest))
                if counts is not None:
                    if sum(counts.values())!=len(expect): raise RuntimeError('Missing renderer route')
                    routes.append(counts)
                if args.archive:
                    with ZipFile(dest) as archive:
                        if set(archive.namelist())!=expect or len(archive.namelist())!=len(expect):
                            raise RuntimeError(f'Incomplete ZIP for {name}, trial {i}')
                        for member in archive.namelist():
                            data=archive.read(member)
                            if not data.startswith(b'%PDF-') or b'%%EOF' not in data[-16:]:
                                raise RuntimeError(f'Invalid ZIP entry: {member}')
                    sizes[name]=dest.stat().st_size
                else:
                    files=list(dest.glob('*.pdf'))
                    if {file.name for file in files}!=expect:
                        raise RuntimeError(f'Incomplete output for {name}, trial {i}')
                    for file in files:
                        with file.open('rb') as fp:
                            if fp.read(5)!=b'%PDF-': raise RuntimeError(f'Invalid {file.name}')
                            fp.seek(-16,2)
                            if b'%%EOF' not in fp.read(): raise RuntimeError(f'Incomplete {file.name}')
                    sizes[name]=sum(p.stat().st_size for p in files)
                results[name].append(round(elapsed,3))
                if args.keep and i==args.rounds-1:
                    args.keep.mkdir(parents=True,exist_ok=True)
                    dest.rename(args.keep/(name+'.zip' if args.archive else name))
        print('Trial',i+1,'  '.join(f'{k} {v[-1]:.2f} ms' for k,v in results.items()),flush=True)
    if scripts!=driver_hashes(): raise RuntimeError('Drivers changed during the race')
    out={
        'driverHashes':scripts,'loadAverage1mBeforeRounds':system_load,
        'corpus':args.corpus,'archive':args.archive,'documents':len(expect),'htmlBytes':sum(p.stat().st_size for p in inputs),
        'sha256':digest.hexdigest(),'rounds':args.rounds,'workers':args.workers,
        'order':orders, 'freshPages':args.fresh_pages,'autoRoutes':routes,
        'pdfBytesLastRound':sizes,'timesMs':results,
        'mediansMs':{name:median(times) for name,times in results.items()},
        'machine':platform.platform(),'cpu':check_output(['sysctl','-n','machdep.cpu.brand_string'],text=True).strip()
            if platform.system()=='Darwin' else platform.machine(),
        'node':check_output(['node','-v'],text=True).strip(),
        'blood':check_output(['blood','--version'],text=True).strip(),
        'nativeBytes':(project/'presspdf').stat().st_size,
        'nativeSha256':sha256((project/'presspdf').read_bytes()).hexdigest(),
        'bloodpdfSha256':sha256((args.base/'bloodpdf').read_bytes()).hexdigest() if 'bloodpdf' in names else None,
        'puppeteer':json.loads((project/'node_modules/puppeteer/package.json').read_text())['version'],
        'chromium':check_output(['node','--input-type=module','-e',
            "import p from 'puppeteer';const b=await p.launch({headless:'shell'});try{console.log(await b.version())}finally{await b.close()}"],
            cwd=project,text=True).strip() if {'chrome','press','auto'}.intersection(names) else None
    }
    if args.file:
        out['fileNavigation']=True
        out['readySelector']=args.ready
        out['assetBytes']=sum(p.stat().st_size for p in extras)
    for name in ('presspdf','bloodpdf'):
        info=args.base/(name+'.build.json')
        key='nativeSha256' if name=='presspdf' else 'bloodpdfSha256'
        if info.is_file() and out[key]:
            build=json.loads(info.read_text())
            if build['binary']==out[key]:
                out[name+'Build']=build
    print('Medians',out['mediansMs'])
    if args.output:
        args.output.parent.mkdir(parents=True,exist_ok=True)
        args.output.write_text(json.dumps(out,indent=2)+'\n')
    return out

if __name__=='__main__':
    parser=ArgumentParser()
    parser.add_argument('base',type=lambda s:Path(s).resolve())
    parser.add_argument('corpus')
    parser.add_argument('--archive',action='store_true')
    parser.add_argument('--fresh-pages',action='store_true')
    parser.add_argument('--file',action='store_true')
    parser.add_argument('--ready')
    parser.add_argument('--engines',default='presspdf,bloodpdf,chrome')
    parser.add_argument('--rounds',type=int,default=7)
    parser.add_argument('--workers',type=int,default=4)
    parser.add_argument('--keep',type=lambda s:Path(s).resolve())
    parser.add_argument('--output',type=Path)
    args=parser.parse_args()
    if args.rounds<1 or not 1<=args.workers<=32: parser.error('Use positive rounds and 1-32 workers')
    benchmark(args)
