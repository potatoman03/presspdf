"""Audit the release report against the saved trials and PDF comparisons."""
from hashlib import sha256
import json
from pathlib import Path
from statistics import median
from zipfile import ZipFile
import sys

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root/'bench'))
from race import matrix
from run import driver_hashes

def read(name):
    return json.loads((root/'results'/f'{name}.json').read_text())

def verify():
    rows = {key:read(key) for key in matrix}
    checks = read('fidelity')
    memory = read('memory')['cases']
    digest = sha256((root/'presspdf').read_bytes()).hexdigest()
    baseline = rows['mixed-1']['bloodpdfSha256']
    inputs = read('inputs')
    assert inputs['identicalTrainingAndTestFiles']==0 and inputs['verifiedWPTFiles']==64
    assert inputs['training']['uniqueFiles']==rows['mixed-1']['presspdfBuild']['profile']['documents']
    for folder,case in [('mixed','mixed-1'),('heldout','heldout'),('raster','raster')]:
        assert inputs[folder]['sha256']==rows[case]['sha256']
        assert inputs[folder]['uniqueFiles']==rows[case]['documents']
    assert inputs['raster']['uniqueInlineRasterImages']==rows['raster']['documents']
    totals = {'files':0, 'pages':0, 'load':0, 'decoded':0}
    scripts=driver_hashes()
    for name,(corpus,engines,workers,cycles,flags) in matrix.items():
        case=rows[name]
        drivers=engines.split(',')
        n=case['documents']
        assert case['driverHashes']==scripts, name
        assert len(case['loadAverage1mBeforeRounds']) in (0,case['rounds']), name
        assert case['corpus']==corpus and case['workers']==workers, name
        assert case['archive']==('--archive' in flags), name
        assert case['rounds']==cycles*len(drivers)==len(case['order']), name
        if not case['archive']:
            totals['files']+=n*len(drivers)
        assert case['nativeSha256']==case['presspdfBuild']['binary']==digest, name
        if 'bloodpdf' in drivers:
            assert case['bloodpdfSha256']==case['bloodpdfBuild']['binary']==baseline, name
            for field in ('profile','flags'):
                assert case['presspdfBuild'][field]==case['bloodpdfBuild'][field], name
        assert set(drivers)==set(case['timesMs'])==set(case['mediansMs']), name
        for i,order in enumerate(case['order']):
            j=i%len(drivers)
            assert order==drivers[j:]+drivers[:j], name
        for driver in drivers:
            values=case['timesMs'][driver]
            assert len(values)==case['rounds'] and min(values)>0, name
            assert median(values)==case['mediansMs'][driver], name
            assert case['pdfBytesLastRound'][driver]>0
        if 'auto' in drivers:
            assert len(case['autoRoutes'])==case['rounds']
            assert all(sum(turn.values())==n for turn in case['autoRoutes'])
        if name in memory:
            assert case['sha256']==memory[name]['sha256']
            for driver in drivers:
                samples=memory[name]['trials'][driver]
                assert len(samples)==3 and min(x['samples'] for x in samples)>0
                assert median(r['sampledPeakBytes'] for r in samples)==memory[name]['medianPeakBytes'][driver]
        if 'press' in drivers:
            ready=checks[name+'-press-decoded']
            normal=checks[name+'-press']
            totals['pages']+=normal['referencePages']
            totals['load']+=normal['exactPages']
            totals['decoded']+=ready['exactPages']
            assert ready['exact']==n and ready['outputPages']==normal['referencePages']
        if corpus=='mixed':
            assert case['sha256']==inputs['mixed']['sha256']
            if not case['archive'] and workers>1:
                assert checks[name]['matchesOneWorkerFiles']==n
        if case['archive']:
            assert checks[name]['matchesSeparateNativeFiles']==n
        elif 'presspdf' in drivers:
            assert not checks[name+'-sources']['mismatches']
            if corpus in ('mixed','heldout'):
                assert not any(checks[name+'-content']['mismatches'].values())
    for file in (root/'results/checks').glob('*.json'):
        report = json.loads(file.read_text())
        summary = checks[file.stem]
        docs = report['documents']
        assert len(docs)==summary['documents'] and summary['dpi']==report['dpi']
        assert summary['referencePages']==sum(d['pages'][0] for d in docs.values())
        assert summary['outputPages']==sum(d['pages'][1] for d in docs.values())
        for key in ('exact','exactPages','pixelIdentical','sameText','sameTextWithoutWhitespace',
                    'sameImageCount','sameLinks','sameSize'):
            assert summary[key]==sum(d[key] for d in docs.values()),(file,key)
    assert totals['pages']==totals['decoded']
    assert not checks['parityFailures']
    assert checks['qpdf']=={'checked':totals['files'],'failures':{}}
    assert all(item['exact'] for item in read('samples')['documents'].values())
    advanced=read('formats')
    assert advanced['comparison']['exact'] and advanced['comparison']['pages']==[2,2]
    assert advanced['tabs']['brokenPrintImageRejected']
    assert advanced['tabs']['screenWidths']==[96,96,96,96]
    assert advanced['tabs']['printWidths']==[[900,900]]*4 and advanced['tabs']['recoveryWidth']==900
    assert len(advanced['samples'])==8 and advanced['channelTolerance']<=4
    for item in advanced['samples']:
        assert len(item['expectedRGB'])==len(item['renderedRGB'])==3
        assert all(abs(a-b)<=advanced['channelTolerance'] for a,b in zip(item['expectedRGB'],item['renderedRGB']))
    archive=root/'samples'/'reports.zip'
    with ZipFile(archive) as bundle:
        assert len(bundle.namelist())==len(set(bundle.namelist()))==inputs['mixed']['files']
        assert bundle.testzip() is None
        assert bundle.read('obs-00287.pdf')==(root/'samples'/'south-bay.native.pdf').read_bytes()
        assert sum(m.file_size for m in bundle.infolist())==rows['mixed-1']['pdfBytesLastRound']['presspdf']
    for item in rows.values():
        if item['archive']:
            assert archive.stat().st_size==item['pdfBytesLastRound']['presspdf']
    for target in ('arm64','x64'):
        platform=read('linux-'+target)
        binary=(root/'linux'/target/'presspdf').read_bytes()
        assert binary[:4]==b'\x7fELF'
        assert int.from_bytes(binary[18:20],'little')=={'arm64':183,'x64':62}[target]
        assert platform['bytes']==len(binary) and platform['sha256']==sha256(binary).hexdigest()
        assert platform['mixed']['archiveIdentical']
        assert platform['mixed']['archiveSha256']==sha256(archive.read_bytes()).hexdigest()
        for name,expected in {'examples':2,'mixed':500,'raster':96,'public':24,'embedded':24}.items():
            assert platform[name]['byteIdentical']==platform[name]['files']==expected
    earlier=read('earlier-native')['cases']
    assert set(earlier)=={key for key,row in rows.items() if 'presspdf' in row['mediansMs']}
    for key,case in earlier.items():
        for field in ['nativeSha256','bloodpdfSha256','sha256','workers','rounds','chromium']:
            assert case[field]==rows[key][field]
        for driver,values in case['timesMs'].items():
            assert median(values)==case['mediansMs'][driver] and len(values)==case['rounds']
    page=(root/'race.html').read_text()
    live=json.loads(page.split('<script type="application/json" id="data">',1)[1].split('</script>',1)[0])
    assert live['bench']==rows and live['stats']==checks and live['memory']==memory
    for item in live['pages']:
        for preview in item['renderers'].values():
            assert live['images'][preview['key']].startswith('data:image/png;base64,')
            if preview['link']:
                assert (root/preview['link']).is_file()
    print('Trial order, medians, controls, output counts, executable and report data verified',totals)

if __name__=='__main__':
    verify()
