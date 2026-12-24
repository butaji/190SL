# Compact textures for tablets and small machines: tex/lite mirrors the maps
# the game loads before it starts, as WebP and at a reduced size.
#   pip install pillow; python tools/lite.py
import os
from PIL import Image
base = ['grass', 'dry', 'rock', 'sand', 'asphalt', 'plaster', 'roof', 'stone', 'bark']
jobs = {f'{n}{s}.jpg': 512 for n in base for s in ('', '_n')}
jobs |= {'hd/afternoon.jpg': 2048, 'hd/sunset.jpg': 2048, 'hd/coast_diff.jpg': 512, 'hd/coast_nor_gl.jpg': 512,
         'trees/crown_atlas.webp': 1024, 'trees/crown_n.webp': 1024, 'trees/bark.jpg': 512, 'trees/bark_n.jpg': 512}
jobs |= {f'scans/{f}': 512 if 'boulder' in f else 256 for f in os.listdir('tex/scans') if f.endswith('.jpg')}
jobs |= {f'scans/{f}': 512 for f in os.listdir('tex/scans') if f.endswith('.webp')}
jobs['asphalt_4k.jpg'] = 2048
total = [0, 0]
for f, w in jobs.items():
    im = Image.open('tex/' + f); im = im.convert('RGBA' if im.mode in ('RGBA', 'LA', 'P') else 'RGB')
    if im.width > w: im = im.resize((w, im.height * w // im.width), Image.LANCZOS)
    out = 'tex/lite/' + f.rsplit('.', 1)[0] + '.webp'; os.makedirs(os.path.dirname(out), exist_ok=True)
    normal = f.rsplit('.', 1)[0].endswith(('_n', '_gl'))
    # skies: the shader tells cloud from blue by hue, which coarse chroma turns into squares
    im.save(out, quality=84 if normal else 100 if 'afternoon' in f else 78, method=6, alpha_quality=90)
    total[0] += os.path.getsize('tex/' + f); total[1] += os.path.getsize(out)
print('KB', total[0] // 1024, '->', total[1] // 1024)
