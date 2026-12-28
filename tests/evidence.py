"""Verify every retained final trial independently of rendering time."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import subprocess
import sys
from statistics import mean
from tempfile import TemporaryDirectory
from zipfile import ZipFile

import compare
import mixed
import ledger
import sources

root=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(root/'bench'))
from race import matrix

def save(path,obj):
    path.parent.mkdir(exist_ok=True,parents=True)
    path.write_text(json.dumps(obj,indent=2,ensure_ascii=False)+'\n')

def run_suite(base,outputs,results):
    details=results/'checks'
    details.mkdir(exist_ok=True)
    summary={}
    parity_failures={}
    load_differences={}
    def compare_job(name,driver,dpi,require_exact=False,reference=None):
        directory=outputs/name
        source=reference if reference is not None else directory/'chrome'
        records=compare.directory(source,directory/driver,dpi)
        key=name+'-'+driver+('-decoded' if reference is not None else '')
        save(details/(key+'.json'),{'dpi':dpi,'documents':records})
        docs=list(records.values())
        if any(d.get('missing') for d in docs):
            raise RuntimeError('Missing PDF in '+key)
        matching=[d for d in docs if d['pages'][0]==d['pages'][1]]
        stats={
            'dpi':dpi,'documents':len(docs),
            'referencePages':sum(d['pages'][0] for d in docs),
            'outputPages':sum(d['pages'][1] for d in docs),
            'exactPages':sum(d['exactPages'] for d in docs),
            'equalPageCounts':len(matching),
            **{k:sum(int(d[k]) for d in docs) for k in (
                'exact','pixelIdentical','sameText','sameTextWithoutWhitespace','sameImageCount','sameLinks','sameSize')},
            'averageChangedPctOnEqualLengthDocs':round(mean(d['changedPct'] for d in matching),5) if matching else None,
            'averageChannelErrorOnEqualLengthDocs':round(mean(d['meanAbsError'] for d in matching),5) if matching else None,
        }
        summary[key]=stats
        print(key,stats['exact'],'/',len(docs),'exact,',stats['exactPages'],'pixel-identical pages,',
              stats['sameTextWithoutWhitespace'],'non-space text matches',flush=True)
        if stats['exact']!=len(docs):
            differences=[name for name,item in records.items() if not item['exact']]
            if require_exact:
                parity_failures[key]=differences
            elif driver=='press':
                load_differences[key]=differences
                if any(stats[test]!=len(docs) for test in
                       ('sameText','sameImageCount','sameSize','sameLinks','equalPageCounts')):
                    parity_failures[key]=differences
    def qcheck(path):
        result=subprocess.run(['qpdf','--check',path],capture_output=True,timeout=30)
        if result.returncode:
            return str(path.relative_to(outputs)),result.stderr.decode(errors='replace')[:300]
    for name in matrix:
        data=json.loads((results/(name+'.json')).read_text())
        if data['archive']:
            other=outputs/('mixed-'+str(data['workers']))/'presspdf'
            with ZipFile(outputs/name/'presspdf.zip') as zipfile:
                entries=zipfile.namelist()
                assert len(entries)==len(set(entries))==data['documents']
                assert {p.name for p in other.glob('*.pdf')}==set(entries),name
                for p in other.glob('*.pdf'):
                    assert zipfile.read(p.name)==p.read_bytes(),p.name
            summary[name]={'matchesSeparateNativeFiles':len(entries)}
            print(name,len(entries),'archive members verified against individual PDFs',flush=True)
            continue
        corpus=data['corpus']
        directory=outputs/name
        if 'press' in data['mediansMs']:
            # Compare the timed pair and an untimed control. A browser can paint
            # a backing color differently before it knows a bitmap is opaque.
            compare_job(name,'press',144)
            with TemporaryDirectory() as folder:
                control=Path(folder)/'decoded'
                subprocess.run(['node',root/'bench/browser.mjs','decoded',base/corpus,control,
                                str(data['workers']),'file' if data.get('fileNavigation') else 'setContent',
                                'fresh' if data['freshPages'] else 'reuse',data.get('readySelector') or ''],
                               cwd=root,check=True)
                if len(list(control.glob('*.pdf')))!=data['documents']:
                    raise AssertionError('Incomplete control set for '+name)
                compare_job(name,'press',144,True,control)
        if name in ('atlas','wpt'):
            compare_job(name,'auto',144,name=='atlas')
        if 'presspdf' in data['mediansMs']:
            result=sources.inspect(base/corpus,directory/'presspdf')
            summary[name+'-sources']=result
            assert not result['mismatches'],result
            if corpus in ('mixed','heldout'):
                stats=mixed.inspect(base/corpus,directory/'presspdf',directory/'chrome')
                assert not any(stats['mismatches'].values()),stats
                summary[name+'-content']=stats
            if corpus!='mixed' or data['workers']==1:
                for engine in ('presspdf','bloodpdf'):
                    compare_job(name,engine,144 if name in ('public','embedded','single','raster') else 120)
            if name in ('public','embedded'):
                summary[name+'-ledgers']=ledger.inspect(base,directory/'presspdf',directory/'chrome',outputs/'embedded'/'chrome')
                subprocess.run([sys.executable,root/'tests/fonts.py',directory/'presspdf'],check=True)
            for variant in ('native','auto'):
                if variant in data['mediansMs']:
                    for path in (directory/'presspdf').glob('*.pdf'):
                        assert path.read_bytes()==(directory/variant/path.name).read_bytes(),path
                    summary[name+'-'+variant]={'matchesNativeFiles':data['documents']}
            if corpus=='mixed' and data['workers']>1:
                original=outputs/'mixed-1'/'presspdf'
                files=list((directory/'presspdf').glob('*.pdf'))
                assert len(files)==data['documents']
                for path in files:
                    assert path.read_bytes()==(original/path.name).read_bytes(),path
                summary[name]={'matchesOneWorkerFiles':len(files)}
        save(results/'fidelity.json',summary)
    files=list(outputs.glob('*/*/*.pdf'))
    with ThreadPoolExecutor(max_workers=4) as executor:
        errors=dict(result for result in executor.map(qcheck,files) if result)
    summary['qpdf']={'checked':len(files),'failures':errors}
    summary['loadEventDifferences']=load_differences
    summary['parityFailures']=parity_failures
    save(results/'fidelity.json',summary)
    print('qpdf:',len(files),'PDFs checked,',len(errors),'with diagnostics')
    if any('/bloodpdf/' not in name for name in errors):
        raise SystemExit('Review PDF errors in fidelity.json')
    if parity_failures:
        raise AssertionError(f'Browser parity failed for {parity_failures}')

if __name__=='__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('base',type=Path)
    ap.add_argument('outputs',type=Path)
    ap.add_argument('results',type=Path)
    args=ap.parse_args()
    run_suite(args.base,args.outputs,args.results)
