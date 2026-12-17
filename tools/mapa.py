"""Desde la raíz, con Pillow. Calles © colaboradores de OpenStreetMap, ODbL."""
import json
import math
from pathlib import Path
from PIL import Image, ImageDraw

ways = json.loads(Path('walk.json').read_text())['ways']
tiles = []
for z in range(13, 19):
    def project(lat, lon):
        n = 2**z
        return ((lon + 180) / 360 * n,
                (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n)

    x0, y0 = map(int, project(-34.617, -58.496))
    x1, y1 = map(int, project(-34.643, -58.458))
    scale = 512
    img = Image.new('L', ((x1-x0+1)*scale, (y1-y0+1)*scale), 0)
    draw = ImageDraw.Draw(img)
    lines = [[((x-x0)*scale, (y-y0)*scale) for x,y in map(lambda pt: project(*pt), way)] for way in ways]
    width = max(3, round(44 * 2**(z-18)))
    for color, size in [(1, width+3), (2, width)]:
        for line in lines:
            draw.line(line, fill=[0, 85, 255][color], width=size, joint='curve')
    for x in range(x0, x1+1):
        for y in range(y0, y1+1):
            left, top = (x-x0)*scale, (y-y0)*scale
            tile = img.crop((left, top, left+scale, top+scale)).resize((256,256))
            tile = tile.point(lambda v: round(v/17))
            palette = []
            for i in range(16):
                a,b,t = ((233,230,223),(188,184,176),i/5) if i<=5 else ((188,184,176),(255,255,255),(i-5)/10)
                palette.extend(round(u+(v-u)*t) for u,v in zip(a,b))
            tile.putpalette(palette)
            path = Path(f'mapa/{z}/{x}/{y}.png')
            path.parent.mkdir(parents=True, exist_ok=True)
            tile.save(path, bits=4)
            tiles.append(str(path))
Path('mapa/lista.json').write_text(json.dumps(tiles))
print(len(tiles))
