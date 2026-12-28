"""Verify streamed ZIP publication across buffer and worker boundaries."""
from pathlib import Path
import subprocess
import tempfile
from zipfile import ZipFile

exe = Path(__file__).resolve().parents[1]/'presspdf'
report = (exe.parent/'examples/native/field-report.html').read_bytes()

with tempfile.TemporaryDirectory() as folder:
    d = Path(folder)
    docs = d/'docs'
    docs.mkdir()
    for i in range(153):
        (docs/f'sheet {i:04}.html').write_bytes(report.replace(b'Soundings',f'Station {i}'.encode()))
    (docs/'café.html').write_text('<p>Caf&eacute;</p>')
    (docs/'large.html').write_text(''.join(f'<div>Record {i}</div>' for i in range(3200)))
    target = d/'export.zip'
    problem = docs/'zz-last.html'
    problem.write_text('<script>print()</script>')
    cmd = [exe, 'archive', docs, target]
    failure = subprocess.run(cmd+['4'], capture_output=True, timeout=20)
    assert failure.returncode == 2 and 'zz-last.html' in failure.stderr.decode(), failure.stderr
    assert list(d.iterdir()) == [docs], 'Partial ZIP or temp file'
    problem.unlink()
    subprocess.run([exe,'batch',docs,d/'files','4'],check=True,capture_output=True,timeout=20)
    subprocess.run(cmd+['1'],check=True,capture_output=True,timeout=20)
    with ZipFile(target) as z:
        assert set(z.namelist()) == {p.name for p in (d/'files').iterdir()}
        assert z.getinfo('large.pdf').file_size >= 131072
        for name in z.namelist():
            assert z.read(name) == (d/'files'/name).read_bytes()
    # Two simultaneous exports to a fresh destination must have just one winner.
    competing = [subprocess.Popen([exe,'archive',docs,d/'race.zip',str(n)],
                                 stdout=subprocess.PIPE,stderr=subprocess.PIPE) for n in (2,4)]
    for child in competing:
        child.communicate(timeout=20)
    assert sorted(p.returncode for p in competing)==[0,2]
    assert target.read_bytes()==(d/'race.zip').read_bytes()
    assert {p.name for p in d.iterdir()}=={'docs','files','race.zip','export.zip'}
    print('Streamed 155 PDFs with identical output, UTF-8 filenames, safe competing writers and no partial archive')
