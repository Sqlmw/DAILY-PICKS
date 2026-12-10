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
from .render import load_history, render_site, save_digest
from .scoring import dedupe, interest_terms, normalize_title, score_item, select_picks

ROOT = Path(__file__).resolve().parent.parent


def item_keys(item: dict) -> set[str]:
    """一篇文献的多重标识：DOI、uid、归一化标题，任一命中即视为同一篇。"""
    keys: set[str] = set()
    doi = (item.get("doi") or "").strip().lower()
    if doi:
        keys.add(f"doi:{doi}")
    uid = (item.get("uid") or "").strip()
    if uid:
        keys.add(f"uid:{uid}")
    title_key = normalize_title(item.get("title", ""))
    if title_key:
        keys.add(f"title:{title_key}")
    return keys


def history_key_dates(history_days: list[dict]) -> dict[str, str]:
    """历史标识 -> 最早推荐日期（兜底时按最久未推荐补回）。"""
    result: dict[str, str] = {}
    for day in history_days:
        date = day.get("date", "")
        if not date:
            continue
        for item in day.get("items", []):
            for key in item_keys(item):
                prev = result.get(key)
                if prev is None or date < prev:
                    result[key] = date
    return result


def filter_recommended(items: list[dict], key_dates: dict[str, str]) -> tuple[list[dict], list[dict]]:
    """把候选分成（历史未推荐、历史已推荐）；已推荐项标注 _last_recommended。"""
    fresh: list[dict] = []
    repeated: list[dict] = []
    for item in items:
        hits = [key_dates[k] for k in item_keys(item) if k in key_dates]
        if hits:
            item["_last_recommended"] = min(hits)
            repeated.append(item)
        else:
            fresh.append(item)
    return fresh, repeated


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

    # 历史去重：排除过去推荐过的文献，避免连续多天推同一批
    key_dates = history_key_dates(load_history())
    fresh, repeated = filter_recommended(items, key_dates)
    print(f"[main] 候选 {len(items)} 篇，其中历史已推荐 {len(repeated)} 篇，可用 {len(fresh)} 篇")
    picks = select_picks(fresh, config, today)

    # 兜底：可用候选不足时，按「最久未推荐」补回，保证每天仍有 daily_picks 篇
    wanted = config["daily_picks"]
    if len(picks) < wanted:
        repeated.sort(key=lambda x: x.get("_last_recommended", ""))
        chosen_ids = {p["uid"] for p in picks}
        bucket_order = {"focus": 0, "adjacent": 1, "serendipity": 2}
        for item in repeated:
            if item["uid"] in chosen_ids:
                continue
            item["bucket"] = "focus"
            picks.append(item)
            chosen_ids.add(item["uid"])
            if len(picks) >= wanted:
                break
        picks.sort(key=lambda x: bucket_order.get(x.get("bucket"), 3))
        print(f"[main] 可用候选不足，按最久未推荐补回，最终 {len(picks)} 篇")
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
