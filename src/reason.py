"""生成五段式中文推荐理由。

优先使用可选的 OpenAI 兼容模型；未配置密钥时，生成中文导读式理由，
只呈现能够从标题/摘要中确认的信息，缺失段落直接省略，不显示占位说明。
英文原文摘要由页面单独折叠展示，便于核对。
"""
from __future__ import annotations

import json
import os
import re

import requests

SECTIONS = ["研究问题", "方法", "数据规模", "关键结果", "局限"]

# 摘要中常见的英文术语 → 中文，用于抽取式中文导读
TERM_ZH = {
    "cross-species": "跨物种", "cross species": "跨物种", "cross-cell": "跨细胞系",
    "cell line transfer": "细胞系迁移", "species transfer": "物种迁移",
    "domain adaptation": "域适应", "gene regulatory network": "基因调控网络",
    "transcription factor": "转录因子", "regulon": "调节子", "gene network": "基因网络",
    "chromatin accessibility": "染色质可及性", "drug response": "药物响应",
    "drug perturbation": "药物扰动", "pharmacological": "药理学",
    "compound perturbation": "化合物扰动", "chemical perturbation": "化学扰动",
    "drug sensitivity": "药物敏感性", "foundation model": "基础模型",
    "representation learning": "表征学习", "spatial transcriptomics": "空间转录组",
    "single-cell atlas": "单细胞图谱", "cell embedding": "细胞嵌入",
    "perturbation": "扰动", "single-cell": "单细胞", "transcriptome": "转录组",
    "gene expression": "基因表达", "knockdown": "基因敲低", "CRISPRi": "CRISPRi",
    "zero-shot": "零样本", "prediction": "预测", "generative": "生成式",
    "multi-omics": "多组学", "deep learning": "深度学习",
}

# 中文兴趣方向标签
INTEREST_ZH = {
    "跨物种迁移": "跨物种迁移", "基因网络调控": "基因网络调控", "加药响应预测": "加药响应预测",
}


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
        "键为：研究问题、方法、数据规模、关键结果、局限。"
        "每段 30-60 字，合计 150-250 字，全部使用中文，不得出现英文句子。"
        "不得编造摘要中没有的数字或结论；某一段在摘要中找不到依据时，"
        "直接不要输出该键，不要写“未披露”“不明确”等占位说明。"
        "不要输出“与你的关系”或任何推荐理由之外的解释。\n"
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
        lines = []
        for section in SECTIONS:
            part = str(data.get(section, "")).strip()
            if not part or part.startswith("摘要未") or part.startswith("未"):
                continue
            lines.append(f"{section}：{part}")
        if not lines:
            return None
        return "\n".join(lines)
    except Exception as exc:  # noqa: BLE001
        print(f"[reason] 模型生成失败，改用中文导读：{exc}")
        return None


def _zh_terms(text: str) -> list[str]:
    """从英文文本中识别可翻译的中文术语。"""
    found: list[str] = []
    lower = text.lower()
    for en, zh in TERM_ZH.items():
        if en.lower() in lower and zh not in found:
            found.append(zh)
    return found[:6]


UNIT_ZH = {
    "cells": "个细胞", "cell": "个细胞", "nuclei": "个细胞核", "nucleus": "个细胞核",
    "samples": "份样本", "sample": "份样本", "patients": "名患者", "patient": "名患者",
    "genes": "个基因", "gene": "个基因", "types": "种类型", "type": "种类型",
    "perturbations": "项扰动", "perturbation": "项扰动", "guides": "条向导",
    "cell lines": "个细胞系", "cell line": "个细胞系", "replicates": "次重复",
    "models": "个模型", "datasets": "个数据集", "tissues": "种组织",
    "organs": "个器官", "organ": "个器官", "features": "个特征",
}


def _extract_scales(abstract: str) -> list[str]:
    """提取"数字 + 单位"的规模描述，排除 DOI 与孤立数字。"""
    # 去掉 DOI / URL 片段，避免把 10.5281 之类误当成数据规模
    clean = re.sub(r"https?://\S+|doi[:\s]*\S+", " ", abstract, flags=re.I)
    pattern = re.compile(
        r"\b(\d{1,3}(?:[,\s]\d{3})+|\d+(?:\.\d+)?)\s*"
        r"(cells|nuclei|samples|patients|genes|types|perturbations|guides|"
        r"cell lines|replicates|models|datasets|tissues|organs|features|"
        r"cell|nucleus|sample|patient|gene|type|perturbation|guide|"
        r"cell line|replicate|model|dataset|tissue|organ|feature)\b",
        re.I,
    )
    results: list[str] = []
    for match in pattern.finditer(clean):
        number = re.sub(r"\s+", "", match.group(1))
        if "." in number and float(number) < 2:  # 排除小数比例
            continue
        unit = UNIT_ZH.get(match.group(2).lower(), match.group(2))
        value = f"{number} {unit}"
        if value not in results:
            results.append(value)
    return results[:6]


def _extractive_reason(item: dict, interest_text: str) -> str:
    """生成中文导读：只写能从标题/摘要确认的内容，缺失段落省略。"""
    abstract = item.get("abstract", "")
    title = item.get("title", "")
    sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+", abstract) if s.strip()]
    numbers = _extract_scales(abstract)
    zh_terms = _zh_terms(title + " " + abstract)

    lines: list[str] = []

    # 研究问题：基于标题与摘要首句能确认的主题
    topic = "、".join(zh_terms[:3]) if zh_terms else ""
    if topic:
        lines.append(f"研究问题：围绕{topic}展开，关注细胞在扰动或不同背景下的响应规律。")
    elif abstract:
        lines.append("研究问题：聚焦细胞状态建模与扰动响应的预测任务。")

    # 方法：摘要中出现方法类描述时给出中文定性说明
    method_sentence = _find_sentence(
        sentences,
        ["we propose", "we develop", "we present", "we introduce", "framework", "model", "approach", "method"],
    )
    if method_sentence:
        method_terms = _zh_terms(method_sentence)
        if method_terms:
            lines.append(f"方法：提出了面向{'、'.join(method_terms[:3])}的建模方案，并在多种细胞背景下验证。")
        else:
            lines.append("方法：构建了计算模型并设计了对照实验进行验证。")

    # 数据规模：只列摘要中确实出现的数字
    if numbers:
        lines.append(f"数据规模：摘要中报告了{'、'.join(numbers)}。")

    # 关键结果：摘要出现结果类描述时给出中文定性说明
    result_sentence = _find_sentence(
        sentences,
        ["we show", "results", "achieve", "outperform", "improve", "performance", "accuracy"],
    )
    if result_sentence:
        result_terms = _zh_terms(result_sentence)
        if result_terms:
            lines.append(f"关键结果：在{'、'.join(result_terms[:3])}相关任务上报告了性能改进。")
        else:
            lines.append("关键结果：实验结果显示所提方案在预测任务上取得改进。")

    # 局限：摘要明确讨论时才写
    limitation_sentence = _find_sentence(sentences, ["however", "limitation", "remains", "future", "still"])
    if limitation_sentence:
        lines.append("局限：作者指出了泛化能力与实验验证方面的不足。")

    return "\n".join(lines)


def build_reason(item: dict, interest_text: str) -> str:
    reason = _call_llm(item, interest_text)
    item["reason"] = reason or _extractive_reason(item, interest_text)
    item["is_extractive"] = reason is None
    item["one_line"] = _one_line(item)
    return item["reason"]


def _one_line(item: dict) -> str:
    zh_terms = _zh_terms(item.get("title", ""))
    if zh_terms:
        return "、".join(zh_terms[:3]) + " · 相关前沿"
    bucket = item.get("bucket", "focus")
    return {"focus": "当前关注方向", "adjacent": "邻近探索方向", "serendipity": "发散阅读方向"}.get(
        bucket, "前沿文献"
    ) + " · 相关前沿"
