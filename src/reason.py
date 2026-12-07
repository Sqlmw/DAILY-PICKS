"""生成六段式推荐理由。

优先使用可选的 OpenAI 兼容模型；未配置密钥时，基于论文摘要做抽取式生成，
缺失信息明确标注，不编造实验细节。
"""
from __future__ import annotations

import json
import os
import re

import requests

SECTIONS = ["研究问题", "方法", "数据规模", "关键结果", "局限", "与你的关系"]


def _snippet(text: str, limit: int = 90) -> str:
    text = re.sub(r"\s+", " ", text).strip(" .;:，。；：")
    return text[:limit] + ("…" if len(text) > limit else "")


def _find_sentence(sentences: list[str], keywords: list[str]) -> str:
    for sentence in sentences:
        lower = sentence.lower()
        if any(keyword in lower for keyword in keywords):
            return _snippet(sentence)
    return ""


def _call_llm(item: dict, interest_text: str) -> str | None:
    api_key = os.getenv("LLM_API_KEY")
    if not api_key:
        return None
    base_url = os.getenv("LLM_BASE_URL", "https://api.openai.com/v1").rstrip("/")
    model = os.getenv("LLM_MODEL", "gpt-4o-mini")
    prompt = (
        "你是科研文献助手。请只根据下面提供的论文标题和摘要，输出中文 JSON，"
        "键依次为：研究问题、方法、数据规模、关键结果、局限、与你的关系。"
        "每段 30-60 字，合计 150-250 字。不得编造摘要中没有的数字或结论；"
        "信息缺失时写“摘要未披露”。与你的关系要结合用户兴趣说明推荐原因。\n"
        f"用户兴趣：{interest_text}\n"
        f"标题：{item.get('title', '')}\n"
        f"摘要：{item.get('abstract', '')}\n"
    )
    try:
        response = requests.post(
            f"{base_url}/chat/completions",
            headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
            json={
                "model": model,
                "messages": [{"role": "user", "content": prompt}],
                "temperature": 0.2,
            },
            timeout=40,
        )
        response.raise_for_status()
        content = response.json()["choices"][0]["message"]["content"]
        match = re.search(r"\{.*\}", content, re.S)
        data = json.loads(match.group(0) if match else content)
        parts = [str(data.get(section, "")).strip() for section in SECTIONS]
        if not all(parts):
            return None
        return "\n".join(f"{section}：{part}" for section, part in zip(SECTIONS, parts))
    except Exception as exc:  # noqa: BLE001
        print(f"[reason] 模型生成失败，改用摘要抽取：{exc}")
        return None


def _extractive_reason(item: dict, interest_text: str) -> str:
    abstract = item.get("abstract", "")
    sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+", abstract) if s.strip()]
    numbers = re.findall(r"\b\d+(?:\.\d+)?\b", abstract)[:6]

    problem = _find_sentence(sentences, ["we investigate", "we study", "aim", "question", "challenge", "here we", "we address", "problem"])
    method = _find_sentence(sentences, ["we propose", "we develop", "we present", "method", "framework", "model", "using", "approach"])
    result = _find_sentence(sentences, ["we show", "results", "achieve", "outperform", "improve", "performance", "accuracy", "score"])
    limitation = _find_sentence(sentences, ["however", "limitation", "remains", "future", "not well", "still"])

    matched = item.get("matched_terms") or []
    bucket = item.get("bucket", "focus")
    relation = {
        "focus": "直接命中你当前关注的重点",
        "adjacent": "属于邻近方向，可补一个不同视角",
        "serendipity": "刻意跳出当前重点，作为发散阅读",
    }.get(bucket, "与当前兴趣相关")

    parts = [
        f"研究问题：{problem or '摘要未明确描述研究问题，需读全文确认'}。",
        f"方法：{method or '摘要未给出方法细节'}。",
        f"数据规模：{'摘要披露的数字包括 ' + '、'.join(numbers) if numbers else '摘要未披露具体规模'}。",
        f"关键结果：{result or '摘要未给出明确数值结果'}。",
        f"局限：{limitation or '摘要未讨论局限，需读全文判断'}。",
        f"与你的关系：结合你关注的“{interest_text[:40]}”，{relation}；匹配关键词为 {'、'.join(matched[:4]) or '标题与摘要主题'}。",
    ]
    return "基于摘要抽取。" + "\n".join(parts)


def build_reason(item: dict, interest_text: str) -> str:
    reason = _call_llm(item, interest_text)
    item["reason"] = reason or _extractive_reason(item, interest_text)
    item["is_extractive"] = reason is None
    item["one_line"] = _one_line(item)
    return item["reason"]


def _one_line(item: dict) -> str:
    numbers = re.findall(r"\b\d+(?:\.\d+)?\b", item.get("abstract", ""))[:3]
    terms = item.get("matched_terms") or []
    head = terms[0] if terms else item.get("source", "文献")
    if numbers:
        return f"{head} · 摘要关键数字 {'、'.join(numbers)}"
    return f"{head} · 摘要未提供关键数值"
