#!/usr/bin/env python3
"""Before/after screenshots for the Studio redesign.

Runs against the browser mock (VITE_USE_MOCK_IPC=1 bun run dev, port 1420) and
captures every view in light and dark at 1440x900 with the populated scenario.

  shots.py routes OUT "inbox,tasks,knowledge?tab=explore"   one image per route and theme
  shots.py flow OUT chat|memory                             scripted interactions
  shots.py compare BEFORE AFTER OUT NAME [NAME...]          stack BEFORE over AFTER per image

Files are named {theme}-{route with / replaced by _}.png ("home" for /).
For the "before" set, stash or check out the old code, shoot, then restore:
  git stash && shots.py routes before "scope" && git stash pop

Needs: pip install playwright pillow, and either `playwright install chromium`
or Google Chrome installed (used as a fallback).
"""

import os
import sys

BASE = os.environ.get("STUDIO_URL", "http://localhost:1420")
THEMES = ("light", "dark")


def _launch(p):
    # Playwright's bundled Chromium if installed, else the system Chrome.
    try:
        return p.chromium.launch()
    except Exception:
        return p.chromium.launch(channel="chrome")


def _pages(p):
    browser = _launch(p)
    for theme in THEMES:
        page = browser.new_page(viewport={"width": 1440, "height": 900}, color_scheme=theme)
        page.goto(BASE + "/")
        page.evaluate(
            "localStorage.clear();"
            f"localStorage.setItem('cambrian-studio:theme','{theme}');"
            "localStorage.setItem('cambrian-studio:mock-scenario','populated')"
        )
        yield theme, page
        page.close()
    browser.close()


def routes(out, spec):
    from playwright.sync_api import sync_playwright

    os.makedirs(out, exist_ok=True)
    with sync_playwright() as p:
        for theme, page in _pages(p):
            for r in spec.split(","):
                page.goto(f"{BASE}/{r}")
                page.wait_for_timeout(1200)
                page.screenshot(path=f"{out}/{theme}-{(r or 'home').replace('/', '_')}.png")


def _chat(page, out, theme):
    page.goto(BASE + "/chat")
    page.wait_for_timeout(800)
    page.screenshot(path=f"{out}/{theme}-chat-empty.png")
    box = page.get_by_role("textbox").first
    box.fill("Find customers who were refunded twice this month")
    box.press("Enter")
    page.wait_for_timeout(2500)
    page.screenshot(path=f"{out}/{theme}-chat-interview.png")


def _memory(page, out, theme):
    page.goto(BASE + "/memory")
    page.wait_for_timeout(800)
    page.get_by_role("button", name="Paste text").click()
    page.locator("#paste-text").fill(
        "Refund policy: customers may be refunded once per order. "
        "Duplicate refunds must be escalated to finance within 2 days."
    )
    page.get_by_role("button", name="Ingest text").click()
    page.wait_for_timeout(1500)
    box = page.get_by_placeholder("Ask a question", exact=False)
    box.fill("How many times can a customer be refunded per order?")
    box.press("Enter")
    page.wait_for_timeout(2500)
    page.screenshot(path=f"{out}/{theme}-memory-answer.png")
    page.get_by_role("tab", name="inspect").click()
    page.wait_for_timeout(600)
    page.screenshot(path=f"{out}/{theme}-memory-inspect.png")


FLOWS = {"chat": _chat, "memory": _memory}


def flow(out, name):
    from playwright.sync_api import sync_playwright

    os.makedirs(out, exist_ok=True)
    with sync_playwright() as p:
        for theme, page in _pages(p):
            try:
                FLOWS[name](page, out, theme)
            except Exception as e:  # keep the shots taken so far
                print(f"{theme}: {name} flow stopped: {e}", file=sys.stderr)


def compare(before, after, out, names):
    """Crop the shell's sidebar off and stack BEFORE above AFTER."""
    from PIL import Image, ImageDraw

    os.makedirs(out, exist_ok=True)
    box = (240, 0, 1440, 560)
    for n in names:
        a, b = (Image.open(f"{d}/{n}").crop(box) for d in (before, after))
        w, h = a.size
        img = Image.new("RGB", (w, h * 2 + 60), "white")
        draw = ImageDraw.Draw(img)
        draw.text((10, 8), "BEFORE", fill="black")
        img.paste(a, (0, 28))
        draw.text((10, h + 36), "AFTER", fill="black")
        img.paste(b, (0, h + 58))
        img.save(f"{out}/{n}")
        print(f"{out}/{n}")


if __name__ == "__main__":
    cmd, *args = sys.argv[1:] or ["help"]
    if cmd == "routes" and len(args) == 2:
        routes(*args)
    elif cmd == "flow" and len(args) == 2 and args[1] in FLOWS:
        flow(*args)
    elif cmd == "compare" and len(args) >= 4:
        compare(args[0], args[1], args[2], args[3:])
    else:
        print(__doc__)
        sys.exit(2)
