from pathlib import Path
import pymupdf as f
s='namespace presspdf\n\n// Standard PDF font advances in thousandths of an em, indexed by WinAnsi byte.\n'
for face,name in [('helv','SANS'),('hebo','BOLD'),('tiro','SERIF'),('tibo','SERIF_BOLD'),('tiit','SERIF_ITALIC'),('tibi','SERIF_BOTH')]:
 font=f.Font(face)
 a=[]
 for i in range(32,256):
  try: c=bytes([i]).decode('cp1252')
  except UnicodeDecodeError:c=' '
  a.append(str(round(font.glyph_advance(ord(c))*1000)))
 s+='const '+name+': [u16; 224] = [\n'
 for i in range(0,len(a),16):s+='    '+', '.join(a[i:i+16])+',\n'
 s+=']\n\n'
Path('src/metrics.blood').write_text(s)
