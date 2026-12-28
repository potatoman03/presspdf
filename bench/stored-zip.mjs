// Small uncompressed ZIP writer for the Puppeteer benchmark. Each PDF goes
// directly from page.pdf() to the archive, with no intermediate output files.
import {crc32} from 'node:zlib';
import {writeFile} from 'node:fs/promises';

export async function saveArchive(path, pdfs) {
  const files=[], index=[];
  let offset=0, size=0;
  if(pdfs.size>65535) throw new Error('Too many entries');
  for (const key of [...pdfs.keys()].sort()) {
    const name=Buffer.from(key), data=pdfs.get(key);
    if (name.length>65535 || offset+data.byteLength>0xffffffff) throw new Error('ZIP limit');
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(20,4);
    header.writeUInt16LE(0x800,6);
    header.writeUInt16LE(33,12);
    header.writeUInt32LE(crc32(data),14);
    header.writeUInt32LE(data.byteLength,18);
    header.writeUInt32LE(data.byteLength,22);
    header.writeUInt16LE(name.length,26);
    files.push(header,name,data);
    const entry=Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50);
    entry.writeUInt16LE(20,4);
    header.copy(entry,6,4,30);
    entry.writeUInt32LE(offset,42);
    index.push(entry,name);
    offset+=header.length+name.length+data.byteLength;
    size+=entry.length+name.length;
  }
  const end=Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(pdfs.size,8);
  end.writeUInt16LE(pdfs.size,10);
  end.writeUInt32LE(size,12);
  end.writeUInt32LE(offset,16);
  await writeFile(path,Buffer.concat([...files,...index,end]),{flag:'wx'});
}
