# Écrit public/licences.html : les logiciels tiers livrés avec l'appli et leurs licences.
# À relancer après un changement de dépendance : python scripts/licences.py
import glob, html, json, os, subprocess

def read(path):
    return open(path, encoding="utf-8", errors="replace").read().strip()

def licence_files(folder):
    return sorted(f for f in glob.glob(os.path.join(folder, "*")) if os.path.basename(f).upper().startswith(("LICENSE", "LICENCE", "COPYING", "NOTICE")) and os.path.isfile(f))

def section(title, text):
    return f"<details><summary>{html.escape(title)}</summary><pre>{html.escape(text)}</pre></details>"

parts = ["<h2>Bibliothèques JavaScript</h2>"]
lock = json.load(open("package-lock.json", encoding="utf-8"))["packages"]
for key, meta in sorted(lock.items()):
    if not key or meta.get("dev") or "@napi-rs/" in key:  # @napi-rs/canvas : facultatif, jamais livré
        continue
    name = key.split("node_modules/")[-1]
    texts = "\n\n".join(read(f) for f in licence_files(key)) or f"Licence : {meta.get('license', '?')}"
    parts.append(section(f"{name} {meta.get('version', '')} ({meta.get('license', '?')})", texts))

parts.append("<h2>Polices et tables de caractères</h2>")
for f in sorted(glob.glob("public/standard_fonts/LICENSE*") + glob.glob("public/cmaps/LICENSE*")):
    parts.append(section(os.path.relpath(f, "public").replace("\\", "/"), read(f)))

parts.append("<h2>Composants Rust</h2>")
crates = {}
for target in ("aarch64-pc-windows-msvc", "x86_64-pc-windows-msvc"):
    meta = json.loads(subprocess.check_output(["cargo", "metadata", "--format-version", "1", "--manifest-path", "src-tauri/Cargo.toml", "--filter-platform", target]))
    used = {n["id"] for n in meta["resolve"]["nodes"]}
    for p in meta["packages"]:
        if p["id"] in used and p["source"]:
            crates[(p["name"], p["version"])] = (p["license"] or "voir le dépôt", os.path.dirname(p["manifest_path"]))
seen = {}
for (name, version), (licence, folder) in sorted(crates.items()):
    for f in licence_files(folder):
        seen.setdefault(read(f), []).append(f"{name} {version}")
parts.append(section(f"Liste des {len(crates)} composants", "\n".join(f"{n} {v} : {l}" for (n, v), (l, _) in sorted(crates.items()))))
for i, (text, users) in enumerate(sorted(seen.items(), key=lambda kv: kv[1][0]), 1):
    parts.append(section(f"Texte {i} : {', '.join(users[:3])}{'…' if len(users) > 3 else ''}", "Utilisé par : " + ", ".join(users) + "\n\n" + text))

page = """<!doctype html>
<html lang="fr"><head><meta charset="UTF-8"><meta name="color-scheme" content="light dark"><title>Licences</title>
<style>body{font:13px/1.5 system-ui,sans-serif;margin:16px}h1{font-size:18px}h2{font-size:14px;margin-top:20px}summary{cursor:pointer;padding:3px 0}pre{white-space:pre-wrap;font-size:11px}</style></head>
<body><h1>Licences des logiciels tiers</h1><p>Open Page est construit avec les logiciels libres ci-dessous.</p>
""" + "\n".join(parts) + "\n</body></html>\n"
open("public/licences.html", "w", encoding="utf-8", newline="\n").write(page)
print(len(crates), "crates,", len(page) // 1024, "Ko")
