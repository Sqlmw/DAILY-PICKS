"""虚拟细胞文献日报入口。

用法：
    python -m src.main --dry-run    # 只采集、打分、生成页面，不发邮件
    python -m src.main              # 完整流程（供 GitHub Actions 使用）
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
from pathlib import Path

from .collect import collect_all
from .competitions import fetch_competitions
from .emailer import send_digest
from .issue import pages_url, read_interest
from .reason import build_abstracts_batch, build_reason
from .render import render_site, save_digest
from .scoring import dedupe, interest_terms, score_item, select_picks

ROOT = Path(__file__).resolve().parent.parent


def run(dry_run: bool = False) -> int:
    config = json.loads((ROOT / "config.json").read_text(encoding="utf-8"))
    today = dt.date.today()
    repo = os.getenv("GITHUB_REPOSITORY", "") or config.get("repo", "")

    interest = read_interest(config)
    explicit, base = interest_terms(interest, config)
    print(f"[main] 当前兴趣：{interest[:80]}")

    items = dedupe(collect_all(config))
    adjacent = {t.lower() for t in config["interest"]["adjacent_terms"]}
    negative = {t.lower() for t in config["interest"]["negative_terms"]}
    weights = config["scoring"]
    for item in items:
        score_item(item, explicit, base, adjacent, negative, weights, today)

    picks = select_picks(items, config, today)
    for item in picks:
        build_reason(item, interest)
    # 推送时批量翻译摘要（一次模型调用），前端只做展示
    build_abstracts_batch(picks)

    # 赛事动态每天抓取；失败时回退到 config.json 中的静态配置
    fetched = fetch_competitions()
    if fetched:
        config["competitions"] = fetched
    else:
        print("[main] 赛事抓取失败，使用 config.json 静态配置")

    digest = {
        "date": today.isoformat(),
        "generated_at": dt.datetime.now().astimezone().isoformat(timespec="seconds"),
        "interest": interest[:300],
        "items": picks,
    }
    save_digest(digest)
    render_site(digest, config, repo)

    print(f"[main] 选中 {len(picks)} 篇：")
    for item in picks:
        print(f"  - [{item['bucket']}] {item['title'][:70]} ({item['score']})")

    if dry_run:
        print("[main] dry-run 模式，跳过邮件发送")
    else:
        send_digest(digest, pages_url(repo))
    return 0


def main() -> None:
    parser = argparse.ArgumentParser(description="虚拟细胞文献日报")
    parser.add_argument("--dry-run", action="store_true", help="不发送邮件，仅生成本地预览")
    args = parser.parse_args()
    raise SystemExit(run(args.dry_run))


if __name__ == "__main__":
    main()
