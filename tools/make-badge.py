# Makes icons/badge-96-v1.png: the small status-bar icon for Android phone notifications.
# Android paints that icon solid white using only its shape, so it has to be the fist + dumbbell on a clear
# background (the full purple icon would show as a white square). Cut from icon-source.png: white fist + black
# dumbbell, with a small gap around the fist so the fingers stay readable. Run: python3 tools/make-badge.py
from PIL import Image, ImageFilter
import numpy as np
im = np.asarray(Image.open("icons/icon-source.png").convert("RGB")).astype(int)
r, g, b = im[..., 0], im[..., 1], im[..., 2]
purple = (abs(r - 79) < 40) & (abs(g - 43) < 40) & (abs(b - 208) < 50)
white = (r > 170) & (g > 170) & (b > 170)
black = ~purple & ~white & (r + g + b < 200)
near_fist = np.asarray(Image.fromarray((white * 255).astype("uint8")).filter(ImageFilter.MaxFilter(25))) > 0
m = Image.fromarray(((white | (black & ~near_fist)) * 255).astype("uint8")).filter(ImageFilter.MedianFilter(5))
m = m.crop(m.getbbox()); s = max(m.size); pad = int(s * 0.06); S = s + 2 * pad
c = Image.new("L", (S, S), 0); c.paste(m, ((S - m.size[0]) // 2, (S - m.size[1]) // 2))
out = Image.new("RGBA", (S, S), (255, 255, 255, 0)); out.putalpha(c)
out.resize((96, 96), Image.LANCZOS).save("icons/badge-96-v1.png")
