"""Stamp every game module with one version, so a browser never mixes an old
file from its cache with new ones.

    python3 tools/version.py NAME
"""
import json, pathlib, re, sys

root = pathlib.Path(__file__).resolve().parent.parent
name = sys.argv[1]
page = root / "index.html"
html = page.read_text()
imports = {f"./src/{p.name}": f"./src/{p.name}?v={name}" for p in sorted((root / "src").glob("*.js"))}
imports |= {"three": "./vendor/three/three.module.min.js", "three/addons/": "./vendor/three/addons/"}
block = '<script type="importmap">' + json.dumps({"imports": imports}, separators=(",", ":")) + "</script>"
html = re.sub(r'<script type="importmap">.*?</script>', lambda _: block, html, count=1, flags=re.S)
html = re.sub(r'((?:href|src)="src/[\w-]+\.(?:js|css))(?:\?v=[\w-]+)?"', rf'\1?v={name}"', html)
html = re.sub(r'href="style\.css(?:\?v=[\w-]+)?"', f'href="style.css?v={name}"', html)
page.write_text(html)
print(len(imports) - 2, "modules stamped", name)
