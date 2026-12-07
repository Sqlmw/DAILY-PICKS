"""每天自动抓取虚拟细胞赛事动态。

数据源：
- Virtual Cell Challenge 官网（Next.js 内嵌 JSON，解析统计数字与状态）
- Arc Institute 新闻列表（抓取 virtual cell 相关新闻标题、日期、链接）

抓取失败时返回空列表，由调用方回退到 config.json 中的静态配置。
"""
from __future__ import annotations

import html
import json
import re

import requests

VCC_URL = "https://virtualcellchallenge.org/"
ARC_NEWS_URL = "https://arcinstitute.org/news"


def _clean(text: str) -> str:
    return re.sub(r"\s+", " ", html.unescape(text or "")).strip()


def _parse_next_payload(page: str) -> str:
    """把 Next.js 的 self.__next_f.push([1,"..."]) 片段拼成可解析文本。"""
    chunks: list[str] = []
    for match in re.finditer(r'self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)', page):
        try:
            chunks.append(json.loads(match.group(1)))
        except json.JSONDecodeError:
            continue
    return "".join(chunks)


def _extract_stats(text: str) -> dict[str, str]:
    """从内嵌文本中抽取 “数字 :: 标签” 形式的赛事统计。"""
    stats: dict[str, str] = {}
    pattern = re.compile(r'"children":"([\d,]+)"\}\],\["\$","p",null,\{"className":"[^"]*","children":"([A-Za-z ]+)"')
    for match in pattern.finditer(text):
        label = _clean(match.group(2))
        if label and label.lower() not in {"logo", "title"}:
            stats[label] = match.group(1)
    return stats


def fetch_vcc(status_hint: str = "") -> dict | None:
    """抓取 Virtual Cell Challenge 官网，返回一条赛事卡片。"""
    try:
        response = requests.get(VCC_URL, timeout=25, headers={"User-Agent": "Mozilla/5.0"})
        response.raise_for_status()
        page = response.text
    except Exception as exc:  # noqa: BLE001
        print(f"[competitions] 官网抓取失败：{exc}")
        return None

    payload = _parse_next_payload(page)
    stats = _extract_stats(payload)
    all_text = _clean(payload)

    closed = bool(re.search(r"challenge is closed|the challenge (?:has )?(?:concluded|ended)|final leaderboard", all_text, re.I))
    winners = bool(re.search(r"winners announced|congratulations to the winners|BioInsight", all_text, re.I))

    if closed:
        status, status_type = ("已结束 · 获奖名单已公布", "closed") if winners else ("已结束", "closed")
    elif re.search(r"register now|join the challenge", all_text, re.I):
        status, status_type = "报名/进行中", "active"
    else:
        status, status_type = (status_hint or "进行中", "active")

    stat_parts = []
    for label in ("Teams", "Registrations", "Countries", "Submissions", "Final Competitors"):
        if label in stats:
            stat_parts.append(f"{stats[label]} {label}")
    stat_text = " · ".join(stat_parts)

    detail_bits = []
    if stat_text:
        detail_bits.append(f"官网数据显示：{stat_text}。")
    if closed:
        detail_bits.append("本届赛事已结束，最终榜单与获奖名单已在官网公布。")
    if not detail_bits:
        detail_bits.append("赛事时间线、数据说明与评测规则以官网公告为准。")

    return {
        "name": "Virtual Cell Challenge",
        "organizer": "Arc Institute（NVIDIA / 10x Genomics / Ultima Genomics 赞助）",
        "status": status,
        "status_type": status_type,
        "period": "按年度举办 · 具体时间以官网为准",
        "detail": "".join(detail_bits),
        "url": VCC_URL,
        "source": "virtualcellchallenge.org",
        "fetched_at": __import__("datetime").datetime.now().astimezone().isoformat(timespec="seconds"),
    }


def fetch_arc_news(keywords: list[str] | None = None, limit: int = 3) -> list[dict]:
    """抓取 Arc Institute 新闻列表中与虚拟细胞相关的条目。"""
    keywords = keywords or ["virtual cell", "virtual-cell", "cell model", "perturbation"]
    try:
        response = requests.get(ARC_NEWS_URL, timeout=25, headers={"User-Agent": "Mozilla/5.0"})
        response.raise_for_status()
        page = response.text
    except Exception as exc:  # noqa: BLE001
        print(f"[competitions] Arc 新闻抓取失败：{exc}")
        return []

    results: list[dict] = []
    seen: set[str] = set()
    for match in re.finditer(
        r'<a[^>]+href="(/news/[^"]+)"[^>]*>(.*?)</a>', page, re.S | re.I
    ):
        href, inner = match.group(1), match.group(2)
        title = _clean(re.sub(r"<[^>]+>", " ", inner))
        if not title or len(title) < 8 or href in seen:
            continue
        if not any(kw in title.lower() for kw in keywords):
            continue
        seen.add(href)
        results.append({
            "name": title,
            "organizer": "Arc Institute 新闻",
            "status": "官方动态",
            "status_type": "news",
            "period": "",
            "detail": "Arc Institute 发布的虚拟细胞相关新闻，点击查看详情。",
            "url": f"https://arcinstitute.org{href}" if href.startswith("/") else href,
            "source": "arcinstitute.org",
        })
        if len(results) >= limit:
            break
    return results


def fetch_competitions() -> list[dict]:
    """返回当日抓取到的赛事/动态列表；失败返回空列表。"""
    items: list[dict] = []
    vcc = fetch_vcc()
    if vcc:
        items.append(vcc)
    items.extend(fetch_arc_news())
    print(f"[competitions] 抓取到 {len(items)} 条赛事/动态")
    return items
