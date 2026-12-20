# Packs the renders into one sheet per look, plus atlas.json saying where each piece is.
#   python3 tools/sprites/pack.py tools/sprites/out public/img/island
#   python3 tools/sprites/pack.py tools/sprites/out-top public/img/island top-     (the world map's top-down set)
import sys, os, json
import numpy as np
from PIL import Image, ImageFilter


def bleed(im, passes=6):
    """Carry the colour of each sprite's edge out into the clear pixels round it. The game scales sprites
    up when you zoom in, and filtering blends an edge with its clear neighbours: with their colour set to
    the edge's own (and kept by a lossless-alpha WebP), the edge stays crisp instead of growing a dark halo."""
    a = np.asarray(im, dtype=np.float32)
    col, known = a[..., :3].copy(), a[..., 3] > 8
    col[~known] = 0
    w = known.astype(np.float32)
    for _ in range(passes):
        s, n = np.zeros_like(col), np.zeros_like(w)
        for d in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            s += np.roll(col * w[..., None], d, (0, 1)); n += np.roll(w, d, (0, 1))
        fill = ~known & (n > 0)
        col[fill] = s[fill] / n[fill][:, None]
        known = known | fill; w = known.astype(np.float32)
    return Image.fromarray(np.concatenate([col, a[..., 3:4]], -1).clip(0, 255).astype(np.uint8), 'RGBA')


src, dst = sys.argv[1], sys.argv[2]
PREFIX = sys.argv[3] if len(sys.argv) > 3 else ''
os.makedirs(dst, exist_ok=True)
meta = json.load(open(os.path.join(src, 'meta-dirty-good-verygood.json')))
# pieces re-rendered on their own (--only) replace the full run's
part = os.path.join(src, 'meta-dirty-good-verygood-part.json')
if os.path.exists(part):
    for look, pieces in json.load(open(part))['looks'].items(): meta['looks'][look].update(pieces)
AX, AY, WIDTH, PAD = meta['ax'], meta['ay'], 2048, 2
atlas = {'ss': meta['ss'], 'looks': {}}

for look, pieces in meta['looks'].items():
    cut = []
    for key, info in pieces.items():
        im = Image.open(os.path.join(src, look, key + '.png')).convert('RGBA')
        # the shadow catcher leaves faint noise everywhere: keep what can be seen
        a = im.getchannel('A').point(lambda v: 255 if v > 8 else 0)
        x0, y0, x1, y1 = a.filter(ImageFilter.MinFilter(3)).getbbox()   # lone specks from the denoiser don't count
        x0, y0, x1, y1 = max(0, x0 - 2), max(0, y0 - 2), min(im.width, x1 + 2), min(im.height, y1 + 2)
        im = im.crop((x0, y0, x1, y1))
        im.putalpha(Image.composite(im.getchannel('A'), Image.new('L', im.size, 0), a.crop((x0, y0, x1, y1))))
        im = bleed(im)
        rel = lambda p: [round(p[0] - x0, 1), round(p[1] - y0, 1)]
        e = {'ax': AX - x0, 'ay': AY - y0}
        if 'emit' in info: e['emit'] = [rel(p) for p in info['emit']]
        for k in ('hub', 'pivot'):
            if k in info: e[k] = rel(info[k])
        cut.append((key, im, e))
    # shelves, tallest first
    cut.sort(key=lambda c: -c[1].height)
    x = y = shelf = 0
    for key, im, e in cut:
        if x + im.width > WIDTH: x, y, shelf = 0, y + shelf + PAD, 0
        e.update(x=x, y=y, w=im.width, h=im.height); x += im.width + PAD; shelf = max(shelf, im.height)
    sheet = Image.new('RGBA', (WIDTH, y + shelf), (0, 0, 0, 0))
    for key, im, e in cut: sheet.paste(im, (e['x'], e['y']))
    # exact: keep the bled colour under clear pixels (the encoder would otherwise blank it)
    sheet.save(os.path.join(dst, PREFIX + look + '.webp'), 'WEBP', quality=92, alpha_quality=100, method=6, exact=True)
    atlas['looks'][look] = {key: e for key, im, e in cut}
    print(look, sheet.size, os.path.getsize(os.path.join(dst, PREFIX + look + '.webp')) // 1024, 'KB')

json.dump(atlas, open(os.path.join(dst, ('atlas-' + PREFIX.rstrip('-') if PREFIX else 'atlas') + '.json'), 'w'), separators=(',', ':'))
