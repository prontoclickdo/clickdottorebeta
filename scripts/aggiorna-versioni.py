#!/usr/bin/env python3
"""Aggiorna il parametro ?v= degli script in js/ nelle pagine HTML (impronta del contenuto del file).

Così, quando uno script cambia, il browser scarica la versione nuova invece di quella in memoria.
Uso (dalla cartella del sito):  python3 scripts/aggiorna-versioni.py
"""
import hashlib
import pathlib
import re

RADICE = pathlib.Path(__file__).resolve().parent.parent


def main() -> None:
    for pagina in sorted(RADICE.glob("*.html")):
        html = pagina.read_text(encoding="utf-8")

        def versione(m: re.Match) -> str:
            file = RADICE / "js" / f"{m.group(1)}.js"
            impronta = hashlib.sha256(file.read_bytes()).hexdigest()[:8]
            return f"/js/{m.group(1)}.js?v={impronta}"

        nuovo = re.sub(r"/js/([\w-]+)\.js\?v=[0-9a-f]+", versione, html)
        if nuovo != html:
            pagina.write_text(nuovo, encoding="utf-8")
            print("aggiornata", pagina.name)


if __name__ == "__main__":
    main()
