"""从 PubMed、arXiv、bioRxiv 抓取候选论文。

只使用公开接口；任何单一来源失败都不会中断整体流程。
"""
from __future__ import annotations

import datetime as dt
import html
import re
import time
import urllib.parse
import xml.etree.ElementTree as ET

import requests

NS_ARXIV = {"a": "http://www.w3.org/2005/Atom", "arxiv": "http://arxiv.org/schemas/atom"}


def _clean(text: str | None) -> str:
    if not text:
        return ""
    text = re.sub(r"\s+", " ", html.unescape(text)).strip()
    return text


def _parse_date(value: str | None) -> str:
    if not value:
        return dt.date.today().isoformat()
    value = value.strip()
    for fmt in ("%Y-%m-%d", "%Y/%m/%d", "%Y-%m", "%Y"):
        try:
            return dt.datetime.strptime(value[:10] if fmt == "%Y-%m-%d" else value, fmt).date().isoformat()
        except ValueError:
            continue
    match = re.search(r"(\d{4})", value)
    return f"{match.group(1)}-01-01" if match else dt.date.today().isoformat()


def _get(url: str, timeout: int, headers: dict | None = None):
    response = requests.get(url, timeout=timeout, headers=headers or {})
    response.raise_for_status()
    return response


def fetch_pubmed(query: str, max_results: int, timeout: int, user_agent: str) -> list[dict]:
    base = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils"
    headers = {"User-Agent": user_agent}
    try:
        search = _get(
            f"{base}/esearch.fcgi?db=pubmed&term={urllib.parse.quote(query)}&retmode=json&retmax={max_results}&sort=date",
            timeout,
            headers,
        ).json()
        ids = search.get("esearchresult", {}).get("idlist", [])
        if not ids:
            return []
        id_string = ",".join(ids)
        efetch = _get(
            f"{base}/efetch.fcgi?db=pubmed&id={id_string}&retmode=xml&rettype=abstract",
            timeout,
            headers,
        )
        root = ET.fromstring(efetch.content)
    except Exception as exc:  # noqa: BLE001 - 单源失败不影响其他来源
        print(f"[pubmed] 抓取失败：{exc}")
        return []

    items = []
    for article in root.findall(".//PubmedArticle"):
        citation = article.find("MedlineCitation")
        if citation is None:
            continue
        pmid = _clean(citation.findtext("PMID"))
        article_node = citation.find("Article")
        if article_node is None:
            continue
        title = _clean("".join(article_node.find("ArticleTitle").itertext())) if article_node.find("ArticleTitle") is not None else ""
        if not title:
            continue
        abstract_parts = [_clean("".join(node.itertext())) for node in article_node.findall("./Abstract/AbstractText")]
        abstract = " ".join(part for part in abstract_parts if part)
        journal = _clean(article_node.findtext("./Journal/Title"))
        authors = [
            _clean(" ".join(filter(None, [author.findtext("ForeName"), author.findtext("LastName")])))
            for author in article_node.findall("./AuthorList/Author")
        ]
        published = ""
        for path in ("./ArticleDate", "./Journal/JournalIssue/PubDate"):
            node = article_node.find(path)
            if node is not None:
                year = _clean(node.findtext("Year"))
                month = _clean(node.findtext("Month")) or "01"
                day = _clean(node.findtext("Day")) or "01"
                if year:
                    month_num = {"Jan": "01", "Feb": "02", "Mar": "03", "Apr": "04", "May": "05", "Jun": "06",
                                 "Jul": "07", "Aug": "08", "Sep": "09", "Oct": "10", "Nov": "11", "Dec": "12"}.get(month, month.zfill(2))
                    published = f"{year}-{month_num}-{day.zfill(2)}"
                    break
        doi = ""
        for aid in article.findall(".//ArticleId"):
            if aid.get("IdType") == "doi":
                doi = _clean(aid.text)
                break
        items.append({
            "uid": f"pubmed:{pmid}",
            "source": "pubmed",
            "source_id": pmid,
            "title": title,
            "abstract": abstract,
            "authors": [a for a in authors if a][:8],
            "journal": journal,
            "published": _parse_date(published),
            "doi": doi,
            "url": f"https://pubmed.ncbi.nlm.nih.gov/{pmid}/" if pmid else "",
        })
    return items


def fetch_arxiv(terms: list[str], max_results: int, timeout: int, user_agent: str) -> list[dict]:
    seen: set[str] = set()
    items: list[dict] = []
    query = " OR ".join(f'all:"{term}"' for term in terms)
    url = (
        "https://export.arxiv.org/api/query?"
        f"search_query={urllib.parse.quote(query)}&start=0&max_results={max_results}"
        "&sortBy=submittedDate&sortOrder=descending"
    )
    root = None
    for attempt in range(3):
        try:
            response = _get(url, timeout, {"User-Agent": user_agent})
            root = ET.fromstring(response.content)
            break
        except Exception as exc:  # noqa: BLE001
            if attempt == 2:
                print(f"[arxiv] 抓取失败：{exc}")
                return []
            time.sleep(3 * (attempt + 1))
    if root is None:
        return []

    for entry in root.findall("a:entry", NS_ARXIV):
        link = _clean(entry.findtext("a:id", default="", namespaces=NS_ARXIV))
        uid = link.rsplit("/", 1)[-1] if link else ""
        if not uid or uid in seen:
            continue
        seen.add(uid)
        title = _clean(entry.findtext("a:title", default="", namespaces=NS_ARXIV))
        if not title:
            continue
        abstract = _clean(entry.findtext("a:summary", default="", namespaces=NS_ARXIV))
        authors = [_clean(a.findtext("a:name", default="", namespaces=NS_ARXIV)) for a in entry.findall("a:author", NS_ARXIV)]
        published = _parse_date(entry.findtext("a:published", default="", namespaces=NS_ARXIV))
        doi = _clean(entry.findtext("arxiv:doi", default="", namespaces=NS_ARXIV))
        journal = _clean(entry.findtext("arxiv:journal_ref", default="", namespaces=NS_ARXIV))
        items.append({
            "uid": f"arxiv:{uid}",
            "source": "arxiv",
            "source_id": uid,
            "title": title,
            "abstract": abstract,
            "authors": [a for a in authors if a][:8],
            "journal": journal or "arXiv 预印本",
            "published": published,
            "doi": doi,
            "url": link,
        })
    return items


def fetch_biorxiv(terms: list[str], start_date: str, end_date: str, max_results: int, timeout: int, user_agent: str) -> list[dict]:
    items: list[dict] = []
    cursor = 0
    headers = {"User-Agent": user_agent}
    while len(items) < max_results:
        url = f"https://api.biorxiv.org/details/biorxiv/{start_date}/{end_date}/{cursor}/json"
        try:
            payload = _get(url, timeout, headers).json()
        except Exception as exc:  # noqa: BLE001
            print(f"[biorxiv] 抓取失败：{exc}")
            break
        collection = payload.get("collection", [])
        if not collection:
            break
        for row in collection:
            title = _clean(row.get("title"))
            abstract = _clean(row.get("abstract"))
            haystack = f"{title} {abstract}".lower()
            if not any(term.lower() in haystack for term in terms):
                continue
            doi = _clean(row.get("doi"))
            items.append({
                "uid": f"biorxiv:{doi}" if doi else f"biorxiv:{cursor}-{len(items)}",
                "source": "biorxiv",
                "source_id": doi,
                "title": title,
                "abstract": abstract,
                "authors": [a for a in _clean(row.get("authors")).split(";") if a][:8],
                "journal": "bioRxiv 预印本",
                "published": _parse_date(row.get("date")),
                "doi": doi,
                "url": f"https://www.biorxiv.org/content/{doi}v1" if doi else "",
            })
            if len(items) >= max_results:
                break
        cursor += len(collection)
        if len(collection) < 100:
            break
    return items


def collect_all(config: dict) -> list[dict]:
    pipeline = config["pipeline"]
    queries = config["queries"]
    timeout = pipeline["request_timeout"]
    user_agent = pipeline["user_agent"]
    max_results = pipeline["max_per_source"]
    today = dt.date.today()
    start = (today - dt.timedelta(days=pipeline["lookback_days"])).isoformat()

    results: list[dict] = []
    results.extend(fetch_pubmed(queries["pubmed"], max_results, timeout, user_agent))
    results.extend(fetch_arxiv(queries["arxiv"], max_results, timeout, user_agent))
    results.extend(fetch_biorxiv(queries["biorxiv"], start, today.isoformat(), max_results, timeout, user_agent))
    print(f"[collect] 共抓取 {len(results)} 篇候选论文")
    return results
