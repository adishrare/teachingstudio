"""
Makes a short test video of a real face (scikit-image's sample portrait) that blinks, for Chrome's fake camera:
    python3 tests/e2e/make-blink-video.py /tmp/blinkvid
Eyelids are drawn over the eyes for a few frames at a time, the way the blink test needs. Needs scikit-image,
Pillow and ffmpeg. Output: <dir>/blink.y4m (480x640, portrait, 30 pictures a second, 6 seconds, loops).
"""
import os, subprocess, sys
from PIL import Image, ImageDraw
from skimage import data

out = sys.argv[1] if len(sys.argv) > 1 else "/tmp/blinkvid"
os.makedirs(out, exist_ok=True)
SCALE = 2.7
img = Image.fromarray(data.astronaut()).resize((int(512 * SCALE), int(512 * SCALE)), Image.LANCZOS)
# Eye centres and widths found by running the face model on the sample portrait (512 px picture).
eyes = [((204.5, 102.4), 18.0, (237, 208, 192)), ((245.8, 104.7), 18.8, (220, 192, 169))]
CROP = (367, 55, 367 + 480, 55 + 640)

def frame(closure):
    f = img.copy()
    d = ImageDraw.Draw(f)
    for (cx, cy), w, skin in eyes:
        if closure <= 0:
            continue
        rx, ry = w * SCALE * 0.75, w * SCALE * 0.32 * closure
        d.ellipse((cx * SCALE - rx, cy * SCALE - ry, cx * SCALE + rx, cy * SCALE + ry), fill=skin)
    return f.crop(CROP)

# One blink: half, shut, shut, shut, shut, half (about 200 ms at 30 pictures a second).
BLINK = [0.5, 1, 1, 1, 1, 0.5]
starts = [45, 100, 150]  # blinks at 1.5 s, 3.3 s and 5 s
closure = [0.0] * 180
for s in starts:
    for i, c in enumerate(BLINK):
        closure[s + i] = c
for i, c in enumerate(closure):
    frame(c).save(f"{out}/f{i:04d}.png")
subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-framerate", "30", "-i", f"{out}/f%04d.png", "-pix_fmt", "yuv420p", f"{out}/blink.y4m"], check=True)
for i in range(len(closure)):
    os.remove(f"{out}/f{i:04d}.png")
print("wrote", f"{out}/blink.y4m")
