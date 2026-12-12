# Visuels de l'installeur NSIS, tirés de l'icône. Relancer après un changement d'icône : python scripts/installer_art.py
from PIL import Image, ImageDraw, ImageFont

ACCENT, INK, CREAM = "#0a8ca9", "#046378", "#fff4d6"
icon = Image.open("branding/icone-cyan-1024.png").convert("RGBA")

def font(name, size):
    return ImageFont.truetype(f"C:/Windows/Fonts/{name}", size)

def paste(img, size, x, y):
    small = icon.resize((size, size), Image.LANCZOS)
    img.paste(small, (x, y), small)

# Bandeau latéral (accueil et fin), au double de 164 x 314 pour les écrans à forte densité.
side = Image.new("RGB", (328, 628), INK)
d = ImageDraw.Draw(side)
paste(side, 200, 64, 108)
d.text((164, 362), "Open Page", font=font("segoeuib.ttf", 46), fill="white", anchor="mm")
d.text((164, 408), "PDF et HTML", font=font("segoeui.ttf", 26), fill=CREAM, anchor="mm")
d.text((164, 584), "Paname Dev", font=font("segoeui.ttf", 24), fill="white", anchor="mm")
side.save("src-tauri/installer/sidebar.bmp")

# En-tête des autres pages : fond blanc, comme la fenêtre.
head = Image.new("RGB", (300, 114), "white")
paste(head, 94, 196, 10)
head.save("src-tauri/installer/header.bmp")
