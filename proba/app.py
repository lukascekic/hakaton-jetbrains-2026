"""Probe app for the Friday setup check: renders every card in kartice/ on one page."""
import html
import os
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

CARDS_DIR = Path(__file__).parent / "kartice"


def load_cards(cards_dir=CARDS_DIR):
    """Return (name, sentence) per *.md card: the first non-empty line is the name, the rest is the sentence."""
    cards = []
    for path in sorted(Path(cards_dir).glob("*.md")):
        lines = [line.strip() for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]
        if lines:
            cards.append((lines[0], " ".join(lines[1:])))
    return cards


def render(cards_dir=CARDS_DIR):
    cards = load_cards(cards_dir)
    items = "\n".join(
        f'<li class="card"><strong>{html.escape(name)}</strong>: {html.escape(sentence)}</li>'
        for name, sentence in cards
    )
    return (
        '<!doctype html><html lang="sr"><head><meta charset="utf-8"><title>Hakaton proba</title></head>'
        f"<body><h1>Hakaton proba: {len(cards)} kartica</h1><ul>\n{items}\n</ul></body></html>"
    )


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        body = render().encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def main():
    port = int(os.environ.get("PORT") or (sys.argv[1] if len(sys.argv) > 1 else 0))
    if not port:
        sys.exit("Set PORT. Your port range is in CLAUDE.md / AGENTS.md.")
    # 0.0.0.0 so that a teammate's laptop can open the page over Tailscale.
    server = ThreadingHTTPServer(("0.0.0.0", port), Handler)
    print(f"Serving on http://0.0.0.0:{port}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
