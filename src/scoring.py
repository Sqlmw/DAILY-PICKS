"""去重、相关性打分与 3+1+1 选题。"""
from __future__ import annotations

import datetime as dt
import random
import re


STOPWORDS = {"the", "and", "for", "with", "from", "this", "that", "into", "using", "based", "via", "cell", "cells", "model", "models"}


def normalize_title(title: str) -> str:
    return re.sub(r"[^a-z0-9\u4e00-\u9fff]+", "", title.lower())


def series_key(item: dict) -> str:
    """近似同系列判重键：第一作者 + 标题首个方法名（去掉 +/* 等后缀）。

    用于识别 FlowGRN / FlowGRN+ 这类同作者同系列的重复投稿；
    返回空串表示无法判定（不会误伤）。
    """
    authors = item.get("authors") or []
    if not authors:
        return ""
    first_author = re.sub(r"[^a-z0-9]", "", str(authors[0]).lower())
    if not first_author:
        return ""
    title = (item.get("title") or "").strip()
    if not title:
        return ""
    # 取冒号前的方法名，或标题第一个单词；去掉 + 等版本后缀
    head = title.split(":", 1)[0] if ":" in title else title.split()[0]
    head = re.sub(r"[^a-z0-9]", "", head.lower())
    if len(head) < 4:
        return ""
    return f"{first_author}|{head}"


def dedupe(items: list[dict]) -> list[dict]:
    seen: set[str] = set()
    seen_series: set[str] = set()
    result: list[dict] = []
    for item in items:
        doi = item.get("doi", "").strip().lower()
        key = f"doi:{doi}" if doi else item.get("uid") or f"title:{normalize_title(item.get('title', ''))}"
        if key in seen:
            continue
        sk = series_key(item)
        # 同一作者的同一方法名系列只保留最先出现的一篇
        if sk and sk in seen_series:
            continue
        seen.add(key)
        if sk:
            seen_series.add(sk)
        result.append(item)
    return result


def interest_terms(interest_text: str, config: dict) -> tuple[set[str], set[str]]:
    """返回（用户明确提到的英文词，全部基础种子词）。"""
    seed_map = config["interest"]["seed_terms"]
    base: set[str] = set()
    explicit: set[str] = set()
    for chinese, english_terms in seed_map.items():
        base.update(t.lower() for t in english_terms)
        if chinese in interest_text:
            explicit.update(t.lower() for t in english_terms)
    words = {w.lower() for w in re.findall(r"[A-Za-z][A-Za-z-]{2,}", interest_text)}
    explicit.update(w for w in words if w not in STOPWORDS)
    return explicit, base


def score_item(item: dict, explicit: set[str], base: set[str], adjacent: set[str], negative: set[str], weights: dict, today: dt.date) -> float:
    title = item.get("title", "").lower()
    abstract = item.get("abstract", "").lower()
    all_terms = explicit | base

    title_hits = sum(1 for term in all_terms if term in title)
    abstract_hits = sum(1 for term in all_terms if term in abstract)
    explicit_hits = sum(1 for term in explicit if term in title or term in abstract)
    adjacent_hits = sum(1 for term in adjacent if term in title or term in abstract)
    negative_hits = sum(1 for term in negative if term in title)

    score = (
        title_hits * weights["title_weight"]
        + abstract_hits * weights["abstract_weight"]
        + explicit_hits * weights["interest_bonus"]
        + adjacent_hits * weights["adjacent_bonus"]
        - negative_hits * 3.0
    )

    try:
        published = dt.date.fromisoformat(item.get("published", "")[:10])
        days_old = max(0, (today - published).days)
    except ValueError:
        days_old = 7
    score += max(0.0, 1 - days_old / 7) * weights["recency_bonus_max"]
    item["score"] = round(score, 3)
    item["matched_terms"] = sorted(t for t in all_terms if t in title or t in abstract)[:6]
    return item["score"]


def select_picks(scored: list[dict], config: dict, today: dt.date) -> list[dict]:
    wanted = config["daily_picks"]
    focus_count = max(1, wanted - 2)
    ranked = sorted(scored, key=lambda x: x.get("score", 0), reverse=True)
    eligible = [item for item in ranked if item.get("score", 0) > 0.5]

    focus: list[dict] = []
    source_counts: dict[str, int] = {}
    for item in eligible:
        source = item.get("source", "")
        if source_counts.get(source, 0) >= focus_count:
            continue
        focus.append(item)
        source_counts[source] = source_counts.get(source, 0) + 1
        if len(focus) >= focus_count:
            break

    chosen_ids = {item["uid"] for item in focus}
    adjacent_terms = {t.lower() for t in config["interest"]["adjacent_terms"]}
    adjacent_pool = [
        item for item in eligible
        if item["uid"] not in chosen_ids
        and any(t in f"{item.get('title','')} {item.get('abstract','')}".lower() for t in adjacent_terms)
    ]
    adjacent = adjacent_pool[:1] if adjacent_pool else []

    for item in adjacent:
        chosen_ids.add(item["uid"])

    # 发散推荐仍需在生物/细胞领域内：标题必须出现领域词，避免摘要里偶然一词混入
    bio_terms = {
        "cell", "cells", "gene", "genes", "genomic", "genome", "transcript", "transcriptomic",
        "protein", "biological", "biology", "disease", "drug", "rna", "dna", "perturbation",
        "patient", "tissue", "single-cell", "regulatory", "expression", "atlas",
        "organism", "species", "clinical", "biomedical", "phenotype", "molecular",
    }
    def in_bio(item: dict) -> bool:
        title = item.get("title", "").lower()
        return any(re.search(rf"\b{re.escape(t)}\b", title) for t in bio_terms)

    remainder = [
        item for item in eligible
        if item["uid"] not in chosen_ids and in_bio(item)
    ]
    rng = random.Random(today.isoformat())
    serendipity = rng.sample(remainder, k=1) if remainder else []

    picks: list[dict] = []
    for item in focus:
        item["bucket"] = "focus"
        picks.append(item)
    for item in adjacent:
        item["bucket"] = "adjacent"
        picks.append(item)
    for item in serendipity:
        item["bucket"] = "serendipity"
        picks.append(item)

    if len(picks) < wanted:
        for item in remainder:
            if item["uid"] in {p["uid"] for p in picks}:
                continue
            item["bucket"] = "focus"
            picks.append(item)
            if len(picks) >= wanted:
                break
    picks = picks[:wanted]
    bucket_order = {"focus": 0, "adjacent": 1, "serendipity": 2}
    return sorted(picks, key=lambda x: bucket_order.get(x.get("bucket"), 3))
