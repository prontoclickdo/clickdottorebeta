#!/usr/bin/env python3
"""Sposta gli script scritti dentro le pagine HTML in file .js separati nella cartella js/.

Serve alla Content Security Policy: senza script inline si può togliere 'unsafe-inline'
da script-src, così un eventuale testo malevolo inserito in una pagina non viene mai eseguito.
Uso (dalla cartella del sito):  python3 scripts/estrai-script-inline.py
Lo script è idempotente: le pagine senza script inline restano invariate.
"""
import hashlib
import pathlib
import re

RADICE = pathlib.Path(__file__).resolve().parent.parent
CARTELLA = RADICE / "js"
TAG = re.compile(r'<script(?P<attr>(?:\s+type="module")?)>(?P<codice>.*?)</script>', re.S)


def relativi_al_modulo(codice: str) -> str:
    # i moduli spostati in js/ importano i file della radice: './app.js' diventa '../app.js'
    return re.sub(r"""(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])\./""", r"\1\2../", codice)


def main() -> None:
    CARTELLA.mkdir(exist_ok=True)
    for pagina in sorted(RADICE.glob("*.html")):
        html = pagina.read_text(encoding="utf-8")
        blocchi = [m for m in TAG.finditer(html) if m.group("codice").strip()]
        if not blocchi:
            continue
        nome = pagina.stem
        nuovo, ultimo = [], 0
        for n, m in enumerate(blocchi, 1):
            modulo = 'type="module"' in m.group("attr")
            codice = m.group("codice")
            # rientro tolto in modo uniforme (gli script erano indentati dentro l'HTML)
            righe = codice.strip("\n").split("\n")
            rientro = min((len(r) - len(r.lstrip(" ")) for r in righe if r.strip()), default=0)
            codice = "\n".join(r[rientro:] for r in righe) + "\n"
            if modulo:
                codice = relativi_al_modulo(codice)
            file = f"{nome}.js" if len(blocchi) == 1 else f"{nome}-{n}.js"
            intestazione = f"// Click Dottore - script della pagina {pagina.name}" + (f" (parte {n} di {len(blocchi)})" if len(blocchi) > 1 else "") + "\n"
            (CARTELLA / file).write_text(intestazione + codice, encoding="utf-8")
            versione = hashlib.sha256(codice.encode()).hexdigest()[:8]
            tipo = ' type="module"' if modulo else ""
            nuovo.append(html[ultimo:m.start()])
            nuovo.append(f'<script{tipo} src="/js/{file}?v={versione}"></script>')
            ultimo = m.end()
        nuovo.append(html[ultimo:])
        pagina.write_text("".join(nuovo), encoding="utf-8")
        print(f"{pagina.name}: {len(blocchi)} script spostati")


if __name__ == "__main__":
    main()
