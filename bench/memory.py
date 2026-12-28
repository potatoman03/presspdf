# /// script
# requires-python = ">=3.10"
# dependencies = ["psutil"]
# ///
"""Sample the renderer's process tree separately from elapsed-time trials."""
from argparse import ArgumentParser, Namespace
import hashlib
import json
from pathlib import Path
from statistics import median
from subprocess import Popen, DEVNULL
from tempfile import TemporaryDirectory, TemporaryFile
import time
from zipfile import ZipFile

import psutil

from run import command, project, driver_hashes


def sample(argv):
    peak = processes = count = 0
    with TemporaryFile() as log, Popen(argv, cwd=project, stdin=DEVNULL, stdout=DEVNULL, stderr=log) as proc:
        parent=psutil.Process(proc.pid)
        started=time.perf_counter()
        while proc.poll() is None:
            if time.perf_counter()-started>180:
                proc.kill()
                raise TimeoutError('Render exceeded 180 s')
            try:
                tree=[parent,*parent.children(recursive=True)]
            except psutil.NoSuchProcess:
                break
            rss=0
            for task in tree:
                try:
                    rss+=task.memory_info().rss
                except (psutil.ZombieProcess, psutil.NoSuchProcess):
                    continue
            if rss>peak:
                peak=rss
                processes=len(tree)
            count+=1
            time.sleep(0.002)
        if proc.wait() or not peak:
            log.seek(0)
            raise RuntimeError(log.read(500))
    return dict(sampledPeakBytes=peak,processesAtPeak=processes,samples=count)


def main():
    ap=ArgumentParser()
    ap.add_argument('base',type=Path)
    ap.add_argument('results',type=Path)
    args=ap.parse_args()
    data={}
    for case in ('mixed-1','archive-1','raster'):
        results=json.loads((args.results/(case+'.json')).read_text())
        if results['driverHashes']!=driver_hashes(): raise ValueError('Drivers changed since the timed trial')
        engines=list(results['mediansMs'])
        for binary,key in [(project/'presspdf','nativeSha256'),(args.base/'bloodpdf','bloodpdfSha256')]:
            if hashlib.sha256(binary.read_bytes()).hexdigest()!=results[key]:
                raise ValueError(f'{binary.name} changed since the timed trial')
        render=Namespace(base=args.base.resolve(), workers=results['workers'], archive=results['archive'],
                         file=False,fresh_pages=results['freshPages'],ready=None)
        source=render.base/results['corpus']
        inputs=sorted(source.glob('*.html'))
        fingerprint=hashlib.sha256()
        for p in inputs:
            fingerprint.update(p.name.encode()+b'\0'+p.read_bytes()+b'\0')
        assert fingerprint.hexdigest()==results['sha256']
        expected={p.stem+'.pdf' for p in inputs}
        stats={engine:[] for engine in engines}
        for rotation in range(3):
            for key in engines[rotation:]+engines[:rotation]:
                with TemporaryDirectory(dir=render.base) as temp:
                    output=Path(temp)/'out'
                    reading=sample(command(render, source, key, output))
                    if render.archive:
                        with ZipFile(output) as archive:
                            assert set(archive.namelist())==expected
                    else:
                        assert {f.name for f in output.glob('*.pdf')}==expected
                    stats[key].append(reading)
        totals={key:median(r['sampledPeakBytes'] for r in readings) for key,readings in stats.items()}
        data[case]=dict(sha256=results['sha256'],medianPeakBytes=totals,trials=stats)
        print(case,{key:round(n/1e6,1) for key,n in totals.items()},flush=True)
    out=dict(method='Sum of sampled resident bytes for each process and its descendants. Shared pages can count more than once. Short peaks can be missed. Independent of latency trials.',
             pauseMs=2,cases=data)
    (args.results/'memory.json').write_text(json.dumps(out,indent=2)+'\n')


if __name__=='__main__':
    main()
