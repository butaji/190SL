"""Take the colour cast out of a surface scan, so that the game's own tints
decide the colour. The scans came out of the bake with red half as strong again
and blue halved, so earth turned orange and walls yellow as they streamed in.
Usage: python3 tools/neutral.py IN.jpg SMALL.jpg OUT.jpg   (SMALL: the map shown before)"""
import sys
import numpy as np
from PIL import Image
def linear(f):
    a = np.asarray(Image.open(f).convert('RGB'), np.float32) / 255
    return np.where(a <= .04045, a / 12.92, ((a + .055) / 1.055) ** 2.4)
a, aim = linear(sys.argv[1]), linear(sys.argv[2]).reshape(-1, 3).mean(0)
r = a / a.reshape(-1, 3).mean(0)
light = r @ np.float32([.42, .52, .06])                        # blue is mostly compression noise
r = light[..., None] + (r - light[..., None]) * np.float32([.18, .18, .08])
r = np.clip(r * aim, 0, None)
r = np.where(r > .75, .75 + .25 * np.tanh((r - .75) / .25), r)  # no burnt specks
r = np.where(r <= .0031308, r * 12.92, 1.055 * r ** (1 / 2.4) - .055)
Image.fromarray((r * 255 + .5).astype(np.uint8)).save(sys.argv[3], quality=88, optimize=True)
