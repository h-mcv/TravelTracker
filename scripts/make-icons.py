"""Draws the home screen icons (needs Pillow)."""
from PIL import Image, ImageDraw
import math

S = 1024
img = Image.new('RGB', (S, S), (11, 16, 32))
d = ImageDraw.Draw(img)
p0, p1, p2 = (190, 760), (330, 230), (760, 300)
curve = lambda t: tuple((1-t)**2*p0[i] + 2*(1-t)*t*p1[i] + t*t*p2[i] for i in (0, 1))
for k in range(0, 15):
    a, b = curve(k/16), curve(k/16 + 0.032)
    d.line([a, b], fill=(255, 181, 71), width=34)
d.ellipse([150, 720, 230, 800], fill=(94, 224, 192))
tip, prev = curve(1.0), curve(0.94)
ang = math.atan2(tip[1]-prev[1], tip[0]-prev[0])
turn = lambda x, y: (tip[0] + x*math.cos(ang) - y*math.sin(ang), tip[1] + x*math.sin(ang) + y*math.cos(ang))
d.polygon([turn(150, 0), turn(-60, -120), turn(-20, 0), turn(-60, 120)], fill=(255, 181, 71))
for size in (180, 192, 512):
    img.resize((size, size), Image.LANCZOS).save(f'public/icons/icon-{size}.png')
