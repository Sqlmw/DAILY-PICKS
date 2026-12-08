"""生成 GitHub Pages 站点文件。"""
from __future__ import annotations

import datetime as dt
import json
import shutil
from pathlib import Path

from .issue import issue_url

ROOT = Path(__file__).resolve().parent.parent
SITE_SOURCE = ROOT / "site"


def _json_for_script(value) -> str:
    return json.dumps(value, ensure_ascii=False).replace("</", "<\\/")


def load_history() -> list[dict]:
    history = []
    for path in sorted((ROOT / "data").glob("*.json")):
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
            if payload.get("date") and payload.get("items") is not None:
                history.append(payload)
        except Exception as exc:  # noqa: BLE001
            print(f"[render] 跳过 {path.name}：{exc}")
    return sorted(history, key=lambda d: d["date"], reverse=True)


def render_site(digest: dict, config: dict, repo: str = "") -> None:
    template = (SITE_SOURCE / "template.html").read_text(encoding="utf-8")
    history = load_history()
    if not any(d["date"] == digest["date"] for d in history):
        history.insert(0, digest)
    history = sorted(history, key=lambda d: d["date"], reverse=True)

    replacements = {
        "{{SITE_TITLE}}": config["site_title"],
        "{{DATE}}": digest["date"],
        "{{DIGEST_JSON}}": _json_for_script(digest),
        "{{HISTORY_JSON}}": _json_for_script(history),
        "{{ISSUE_URL_JSON}}": _json_for_script(issue_url(repo)),
        "{{COMPETITIONS_JSON}}": _json_for_script(config.get("competitions", [])),
    }
    html_output = template
    for key, value in replacements.items():
        html_output = html_output.replace(key, value)

    (ROOT / "index.html").write_text(html_output, encoding="utf-8")

    # 检索页：用同一份站点标题 / Issue 链接生成
    search_template = (SITE_SOURCE / "search-template.html").read_text(encoding="utf-8")
    search_output = search_template
    for key in ("{{SITE_TITLE}}", "{{ISSUE_URL_JSON}}"):
        search_output = search_output.replace(key, replacements[key])
    (ROOT / "search.html").write_text(search_output, encoding="utf-8")

    shutil.copyfile(SITE_SOURCE / "style.css", ROOT / "style.css")
    shutil.copyfile(SITE_SOURCE / "app.js", ROOT / "app.js")
    shutil.copyfile(SITE_SOURCE / "search.js", ROOT / "search.js")
    shutil.copyfile(SITE_SOURCE / "translate.js", ROOT / "translate.js")
    rabbit = SITE_SOURCE / "rabbit.jpg"
    if rabbit.exists():
        shutil.copyfile(rabbit, ROOT / "rabbit.jpg")
    for name in ("manifest.json", "icon-192.png", "icon-512.png"):
        source = SITE_SOURCE / name
        if source.exists():
            shutil.copyfile(source, ROOT / name)
    (ROOT / "data.json").write_text(
        json.dumps(history, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(f"[render] 已生成 index.html / search.html / style.css / app.js / search.js / translate.js / data.json（{len(history)} 天）")


def save_digest(digest: dict) -> None:
    target = ROOT / "data" / f"{digest['date']}.json"
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(digest, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"[render] 已保存 {target.name}")
