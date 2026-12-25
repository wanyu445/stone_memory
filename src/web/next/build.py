#!/usr/bin/env python3
"""产出两份：

  index.html       外链样式与脚本 —— 给本地服务器和预览代理用。
  standalone.html  同一份单文件输出，拷走也能看。

样式与脚本每次构建都写成 v/<name>.<stamp>.css|js 的新文件，
HTML 里引用新文件名、图片再加 ?v=<stamp>，所以“刷新却还是旧的”不会发生。
"""
import re
import time
from pathlib import Path

here = Path(__file__).parent
src = (here / "index.src.html").read_text(encoding="utf-8")

stamp = int(time.time() * 1000)

# ── 版本化产物 ─────────────────────────────────────────────
vdir = here / "v"
vdir.mkdir(exist_ok=True)

ASSET_RE = re.compile(r'url\((\s*["\']?)(assets/[^"\')]+)(["\']?\s*)\)')


def version_assets(text, prefix=""):
    """assets/x.webp -> assets/x.webp?v=<stamp>，prefix 用于 css 里的 ../"""
    return ASSET_RE.sub(
        lambda m: f'url({m.group(1)}{prefix}{m.group(2)}?v={stamp}{m.group(3)})',
        text,
    )


for name in ("theme.css", "strata.css", "app-shell.css"):
    out = vdir / f"{name[:-4]}.{stamp}.css"
    styles = [name, "notes.css", "dreams.css"] if name == "strata.css" else [name]
    if name == 'app-shell.css':
        styles.append('session.css')
    out.write_text(version_assets("\n".join((here / item).read_text(encoding="utf-8") for item in styles), "../"))

# 局部视图在所属闭包内展开；共享服务先加载，不额外增加请求。
INCLUDE = re.compile(r"^[ \t]*// @include ([a-z0-9_/-]+\.js)[ \t]*$", re.M)


def expand(text):
    return INCLUDE.sub(lambda m: source(m[1]), text)


def source(name):
    return expand((here / name).read_text(encoding="utf-8"))


src = expand(src)
bundles = {
    "api.js": ("backup.js", "workflows/session.js", "workflows/libraries.js", "workflows/access.js", "workflows/windows.js", "workflows/automation.js", "install-view.js", "session-view.js", "session-api.js", "api.js", "rule-api.js", "mock/rules.js", "workflows/rules.js", "workflows/archive.js", "workflows/record-pages.js", "workflows/journal.js", "workflows/evidence.js",
               "workflows/notes.js", "mock/notes.js", "workflows/dreams.js", "mock/dreams.js", "workflows/retain.js",
               "mock/summaries.js", "workflows/summaries.js", "workflows/experience-writes.js", "summary-card.js", "mock/prompts.js", "workflows/prompts.js", "workflows/profile.js", "memory-service.js", "rule-service.js"),
    "providers.js": ("workflows/providers.js", "mock/providers.js", "provider-api.js", "providers.js"),
    "injection.js": ("injection.js",),
    "strata.js": ("strata.js",),
    "app-shell.js": ("app-shell.js",),
}
for name, modules in bundles.items():
    out = vdir / f"{name[:-3]}.{stamp}.js"
    out.write_text("\n;\n".join(map(source, modules)), encoding="utf-8")

# 只保留最近 3 次构建，避免目录越堆越大
keep = {p.name for p in sorted(vdir.glob("*.*.*"), key=lambda p: p.stat().st_mtime)[-3 * (4 + len(bundles)):]}
for old in vdir.iterdir():
    if old.is_file() and old.name not in keep:
        old.unlink()


def version_html(text):
    for name in ("theme.css", "strata.css", "app-shell.css"):
        text = text.replace(f'href="{name}"', f'href="v/{name[:-4]}.{stamp}.css"')
    for name in bundles:
        text = text.replace(f'src="{name}"', f'src="v/{name[:-3]}.{stamp}.js"')
    return version_assets(text)


src_versioned = version_html(src)

linked = src_versioned
inlined = src_versioned

(here / "index.html").write_text(linked, encoding="utf-8")
(here / "standalone.html").write_text(inlined, encoding="utf-8")

print(f"index.html      {len(linked.encode('utf-8'))/1024:8.0f} KB")
print(f"build.json      v={stamp}")
(here / "build.json").write_text(__import__("json").dumps({"v": stamp}), encoding="utf-8")
print(f"standalone.html {len(inlined.encode('utf-8'))/1024/1024:8.2f} MB")
print(f"v/              {len(list(vdir.glob('*')))} files")
