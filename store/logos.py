"""Logos du Store et icônes sans plaque de la barre des tâches, tirés de l'icône source."""
import os
from PIL import Image

root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
src = Image.open(os.path.join(root, "branding", "icone-cyan-1024.png")).convert("RGBA")

def save(size, *path):
    out = os.path.join(root, "store", *path)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    src.resize((size, size), Image.LANCZOS).save(out)

for s in (16, 24, 32, 48, 256):
    save(s, "msix", "Assets", f"Square44x44Logo.targetsize-{s}_altform-unplated.png")
save(1080, "logos", "store-1080x1080.png")
save(300, "logos", "store-300x300.png")
