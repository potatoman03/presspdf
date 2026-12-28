"""Make an offline, interactive release report from the last measured trial."""
import argparse
import base64
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import sys
import pymupdf as fitz

root=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(root/'tests'))
from compare import compare, directory
from audit import audit
from race import matrix


def json_data(value):
    return json.dumps(value,ensure_ascii=True,separators=(',',':')).replace('<','\\u003c')


def main():
    ap=argparse.ArgumentParser()
    ap.add_argument('outputs',type=Path)
    ap.add_argument('proof',type=Path)
    ap.add_argument('results',type=Path)
    ap.add_argument('destination',type=Path)
    args=ap.parse_args()
    data=args.results
    times={key:json.loads((data/(key+'.json')).read_text()) for key in matrix}
    if len({value['nativeSha256'] for value in times.values()})!=1:
        raise ValueError('The measurements do not share one build')
    checks=json.loads((data/'fidelity.json').read_text())
    if checks.get('parityFailures'):
        raise AssertionError('Checked outputs failed browser controls')
    memory=json.loads((data/'memory.json').read_text())['cases'] if (data/'memory.json').is_file() else {}
    for case, values in memory.items():
        if values['sha256']!=times[case]['sha256']:
            raise AssertionError('Memory and timing inputs differ')
    proof=directory(args.proof/'reference',args.proof/'checked',192)
    if len(proof)!=3 or not all(d['exact'] for d in proof.values()):
        raise AssertionError('Sample output differs from the independent Chrome print')
    (data/'samples.json').write_text(json.dumps(dict(dpi=192,documents=proof),indent=2)+'\n')
    samples=root/'samples'
    archive=(args.outputs/'archive-1'/'presspdf.zip').read_bytes()
    for name,case in times.items():
        if case['archive'] and (args.outputs/name/'presspdf.zip').read_bytes()!=archive:
            raise AssertionError('Native archive changed with the worker count')
    (samples/'reports.zip').write_bytes(archive)
    with TemporaryDirectory() as scratch:
        saved=Path(scratch)
        result=audit(samples/'ticket.browser.pdf',samples/'ticket.native.pdf',saved,144)
        (samples/'ticket.diff.pdf').write_bytes((saved/'diff.pdf').read_bytes())
        (data/'ticket-diff.json').write_text(json.dumps(dict(dpi=144,**result),indent=2)+'\n')
    entries=[]
    previews={}
    def example(title,description,pages,docs,links,focus='presspdf',case=None):
        for page in pages:
            item={'title':title,'case':case,'description':description,'page':page+1,'focus':focus,'renderers':{}}
            for driver,path in docs.items():
                with fitz.open(path) as pdf:
                    if page>=len(pdf): continue
                    sheet=pdf[page]
                    pix=sheet.get_pixmap(dpi=144,alpha=False,colorspace=fitz.csRGB)
                    key=str(len(entries))+'-'+driver
                    stats={'pages':len(pdf),'bytes':path.stat().st_size,
                           'size':[round(sheet.rect.width,2),round(sheet.rect.height,2)],
                           'width':pix.width,'height':pix.height,'link':links.get(driver)}
                    if driver!='chrome' and 'chrome' in item['renderers']:
                        ref=item['renderers']['chrome']
                        with fitz.open(docs['chrome']) as other:
                            view=other[page].get_pixmap(dpi=144,alpha=False,colorspace=fitz.csRGB)
                            same=(view.width,view.height)==(pix.width,pix.height) and view.samples==pix.samples
                            stats['same']=same
                            if same: key=ref['key']
                    if key not in previews:
                        previews[key]='data:image/png;base64,'+base64.b64encode(pix.tobytes('png')).decode()
                    stats['key']=key
                    item['renderers'][driver]=stats
            entries.append(item)

    def trial(title,description,group,name,page=0,links=None):
        folder=args.outputs/group
        drivers=('chrome','auto','press') if group=='wpt' else ('chrome','presspdf','bloodpdf','press')
        paths={d:folder/d/(name+'.pdf') for d in drivers if d in times[group]['mediansMs']}
        example(title,description,[page],paths,links or {},'auto' if group=='wpt' else 'presspdf',group)
    trial('Field report','CSS grid, a clipped map, a vector line plot and a table.','single','field-report',
          links={'presspdf':'samples/field-report.native.pdf','press':'samples/field-report.browser.pdf'})
    example('Gallery pass','A linked stylesheet, custom type, a JPEG background and 41 vector paths.',[0],{
        'chrome':args.proof/'reference/ticket.pdf','presspdf':root/'samples/ticket.native.pdf',
        'press':args.proof/'checked/ticket.pdf'},
        {'presspdf':'samples/ticket.native.pdf','press':'samples/ticket.browser.pdf'})
    example('Channel atlas','Local CSS, lazy images, a script-drawn canvas and multilingual text. Browser only.',
            [0,1],{'chrome':args.proof/'reference/atlas.pdf','press':args.proof/'checked/atlas.pdf'},
            {'press':'samples/atlas.pdf'},'press','atlas')
    for driver,variant in [('presspdf','native'),('press','browser')]:
        source=args.outputs/'mixed-1'/driver/'obs-00287.pdf'
        (samples/('south-bay.'+variant+'.pdf')).write_bytes(source.read_bytes())
    trial('South Bay','File 287 of 500. The one-worker trial shows a JPEG, SVG plot, table, grid and link. The ZIPs contain identical native pages.',
          'mixed-1','obs-00287',links={'presspdf':'samples/south-bay.native.pdf','press':'samples/south-bay.browser.pdf'})
    trial('Station log','File 198 of 200 from the second seed. Look for the plot, image and table.','heldout','obs-00198')
    trial('CSS color test','One of 64 independent WPT files. The selector compares automatic and checked printing against direct Chromium.', 'wpt','color-1')
    trial('Image plate','The image benchmark includes a different raster in each file. Compare the transparent edges here.','raster','plate-003')
    trial('Product catalog','BloodPDF sample with shadows, images and positioned badges. Its text is fixture content.',
          'public','preset-catalog')
    trial('Invoice','BloodPDF sample with all five font files supplied to each engine.','embedded','preset-invoice')
    trial('Long ledger','Page 51 of the BloodPDF 4,300-row stress test. Check the repeated headers.','public','preset-stress100',50)
    payload={'bench':times,'memory':memory,'stats':checks,'pages':entries,'images':previews}
    source=(root/'bench/report.html.in').read_text()
    args.destination.write_text(source.replace('<!--results-->',json_data(payload)))
    print('Saved',args.destination,len(entries),'page views,',len(previews),'distinct PNGs')
if __name__=='__main__':
    main()

