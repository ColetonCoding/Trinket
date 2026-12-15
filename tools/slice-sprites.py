# Cuts the six-pose sheet into transparent sprites that share one canvas size and foot position.
import sys
import numpy as np
from PIL import Image
from scipy import ndimage

src, out = sys.argv[1], sys.argv[2]
names = ['interested', 'talking', 'suspicious', 'delighted', 'startled', 'sleepy']
a = np.asarray(Image.open(src).convert('RGB')).astype(int)
lum = a.sum(axis=2)
# The outline is near-black with brighter pixels close by; the far background is near-black in the dark.
smooth = ndimage.gaussian_filter(lum.astype(float), 1)
grad = np.hypot(ndimage.sobel(smooth, 0), ndimage.sobel(smooth, 1))
edgy = ndimage.maximum_filter(grad, size=9) > 45
barrier = (lum < 26) & edgy
passable = ~barrier
labels, _ = ndimage.label(passable)
edge = set(np.unique(np.concatenate([labels[0], labels[-1], labels[:, 0], labels[:, -1]]))) - {0}
bg = np.isin(labels, list(edge))
alpha = ~bg
alpha = ndimage.binary_opening(alpha, iterations=2)
lab2, n = ndimage.label(alpha)
sizes = ndimage.sum(alpha, lab2, range(1, n + 1))
alpha = np.isin(lab2, [i + 1 for i, s in enumerate(sizes) if s > 5000])
# Background caught between the legs: enclosed, dark, grey (not feather-blue), low on the bird.
holes, hn = ndimage.label(alpha & passable)
for i in range(1, hn + 1):
    m = holes == i
    if m.sum() < 150 or m.sum() > 12000: continue
    ys = np.nonzero(m)[0]
    rgb = a[m].mean(axis=0)
    if (ys.mean() % 512) > 370 and rgb.sum() < 110 and rgb[2] - rgb[0] < 9:
        alpha &= ~ndimage.binary_dilation(m, iterations=1)
        print('hole removed', int(m.sum()), rgb.round())
print('blobs kept:', int((sizes > 5000).sum()))
rgba = np.dstack([a, alpha * 255]).astype(np.uint8)

cells = []
for i, name in enumerate(names):
    r, c = divmod(i, 3)
    cell = rgba[r * 512:(r + 1) * 512, c * 512:(c + 1) * 512]
    ys, xs = np.nonzero(cell[..., 3])
    crop = cell[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
    fy, fx = np.nonzero(crop[-25:, :, 3])
    cells.append((name, crop, int(round(fx.mean())), crop.shape))
    print(name, crop.shape, 'feet x', int(fx.mean()))

left = max(fx for _, _, fx, _ in cells)
right = max(s[1] - fx for _, _, fx, s in cells)
height = max(s[0] for _, _, _, s in cells)
W, H = left + right + 8, height + 8
for name, crop, fx, s in cells:
    canvas = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    canvas.paste(Image.fromarray(crop), (4 + left - fx, H - 4 - s[0]))
    canvas.resize((W * 2 // 3, H * 2 // 3), Image.LANCZOS).save(f'{out}/{name}.png')
print('canvas', W, H, '->', W * 2 // 3, H * 2 // 3)
