"""读取 GitHub Issue 中的兴趣配置。"""
from __future__ import annotations

import os

import requests


def read_interest(config: dict) -> str:
    repo = os.getenv("GITHUB_REPOSITORY", "")
    if not repo:
        return config["interest"]["default"]

    owner = repo.split("/", 1)[0]
    token = os.getenv("GITHUB_TOKEN", "")
    headers = {"Accept": "application/vnd.github+json", "User-Agent": "VirtualCellLiteratureBot/1.0"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    url = f"https://api.github.com/repos/{repo}/issues"
    params = {"labels": "interest", "state": "open", "sort": "updated", "direction": "desc", "per_page": 20}
    try:
        response = requests.get(url, headers=headers, params=params, timeout=20)
        response.raise_for_status()
        issues = response.json()
        # 仓库是公开的，任何人都能开 Issue；只认仓库所有者发的、标题带 [兴趣] 的 Issue，
        # 其他人即使打了 interest 标签也不能修改推荐方向。
        for issue in issues:
            author = (issue.get("user") or {}).get("login", "")
            title = issue.get("title", "")
            body = (issue.get("body") or "").strip()
            if author.lower() != owner.lower() or "[兴趣]" not in title or not body:
                continue
            return body
    except Exception as exc:  # noqa: BLE001
        print(f"[issue] 读取兴趣失败，使用默认配置：{exc}")
    return config["interest"]["default"]


def issue_url(repo: str) -> str:
    if not repo:
        return "#"
    return f"https://github.com/{repo}/issues/new?labels=interest&title=%5B%E5%85%B4%E8%B6%A3%5D%20%E4%BF%AE%E6%94%B9%E5%85%B4%E8%B6%A3&body=%E8%AF%B7%E7%94%A8%E4%B8%80%E4%B8%A4%E5%8F%A5%E8%AF%9D%E5%86%99%E4%B8%8B%E4%BD%A0%E5%BD%93%E5%89%8D%E6%83%B3%E7%9C%8B%E7%9A%84%E7%A0%94%E7%A9%B6%E6%96%B9%E5%90%91%E3%80%82"


def pages_url(repo: str) -> str:
    override = os.getenv("PAGES_URL", "").strip()
    if override:
        return override.rstrip("/") + "/"
    if not repo:
        return "#"
    owner, _, name = repo.partition("/")
    if name == f"{owner}.github.io":
        return f"https://{owner}.github.io/"
    return f"https://{owner}.github.io/{name}/"
