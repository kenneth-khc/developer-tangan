"""Rebuild app/data/build_your_own_x.json from the build-your-own-x README (CC0).

  python tools/update_byox.py [path/to/README.md]   # default: download from GitHub
"""

import json
import pathlib
import re
import sys
import urllib.request

SRC = "https://raw.githubusercontent.com/codecrafters-io/build-your-own-x/master/README.md"
OUT = pathlib.Path(__file__).resolve().parent.parent / "app" / "data" / "build_your_own_x.json"
HEADING = re.compile(r"^#### (?:Build your own `(.+?)`|(Uncategorized))")
ENTRY = re.compile(r"^\* \[\*\*(.+?)\*\*:\s*_?(.+?)_?\]\((https?://[^)\s]+)\)(.*)$")


def parse(text: str) -> list[dict]:
    items, category = [], None
    for line in text.splitlines():
        if line.startswith("## ") and category:
            break  # "## Contribute": end of the catalog
        if m := HEADING.match(line):
            category = m.group(1) or m.group(2)
        elif category and (m := ENTRY.match(line.strip())):
            langs, title, url, rest = m.groups()
            items.append({"id": f"byox-{len(items) + 1}", "category": category,
                          "languages": [x.strip() for x in langs.split("/") if x.strip()],
                          "title": title.strip(" _"), "url": url, "video": "[video]" in rest})
    return items


if __name__ == "__main__":
    text = (pathlib.Path(sys.argv[1]).read_text() if len(sys.argv) > 1
            else urllib.request.urlopen(SRC, timeout=30).read().decode())
    items = parse(text)
    OUT.write_text(json.dumps({"source": "https://github.com/codecrafters-io/build-your-own-x", "license": "CC0-1.0",
                               "items": items}, ensure_ascii=False, indent=1) + "\n")
    print(f"{len(items)} tutorials in {len({i['category'] for i in items})} categories → {OUT}")
