"""Repeat the first three Coast frames. Measures geometry submissions, not FPS."""
from argparse import ArgumentParser
from pathlib import Path
from shutil import which
from playwright.sync_api import sync_playwright

parser = ArgumentParser()
parser.add_argument("url", nargs="?", default="http://127.0.0.1:8190")
parser.add_argument("--quality", choices=["Low", "Medium", "High", "Ultra"], default="Medium")
parser.add_argument("--output", type=Path, default=Path("/tmp/190sl-benchmark"))
args = parser.parse_args()
args.output.mkdir(parents=True, exist_ok=True)
errors = []


def console(message):
    if message.type == "error" or "GL_INVALID" in message.text:
        errors.append(message.text)


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=which("chromium"), args=["--enable-unsafe-swiftshader"])
    page = browser.new_page(viewport={"width": 640, "height": 360})
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.on("console", console)
    # Step only the driving loop. Allow loaders and the interface to keep running.
    page.add_init_script("""
        const raf = window.requestAnimationFrame;
        window.requestAnimationFrame = fn => raf(t => {
          if (window.DONE && fn.name === 'frame') window.tick = fn;
          else fn(t);
        });
        localStorage.setItem('190sl-config', JSON.stringify({
          graphicsMode: '%s', start: 17, day: 0, musicOn: false
        }));
    """ % args.quality)
    page.goto(args.url)
    page.wait_for_function("window.DONE && !!window.tick", timeout=300000)
    page.evaluate("document.querySelector('#go').click(); __g.renderer.info.autoReset=false")
    page.add_style_tag(content="#garage,#loading,#hud,#toast{display:none!important}")
    for i in range(3):
        print(i, page.evaluate("""() => {
          const {renderer,vehicle}=__g;
          renderer.info.reset();
          vehicle.vx=12;
          tick();
          return renderer.info.render;
        }"""), flush=True)
        page.screenshot(path=args.output / f"{i}.jpg", timeout=120000, quality=96)
    browser.close()
if errors:
    raise RuntimeError(errors)
