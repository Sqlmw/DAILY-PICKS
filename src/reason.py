"""生成中文推荐理由。

优先使用可选的 OpenAI 兼容模型；未配置密钥时，从标题与摘要中抽取可确认的
具体信息（方法名、数值、指标、研究对象）生成中文导读。
只写有依据的内容，缺失段落直接省略，不写占位说明，也不说“摘要中提到”。
"""
from __future__ import annotations

import json
import os
import re

import requests

SECTIONS = ["研究问题", "方法", "数据规模", "关键结果", "局限"]

TERM_ZH = {
    "cross-species": "跨物种", "cross species": "跨物种", "cross-cell": "跨细胞系",
    "cell line transfer": "细胞系迁移", "species transfer": "物种迁移",
    "domain adaptation": "域适应", "gene regulatory network": "基因调控网络",
    "regulatory network": "调控网络", "transcription factor": "转录因子",
    "regulon": "调节子", "gene network": "基因网络",
    "chromatin accessibility": "染色质可及性", "drug response": "药物响应",
    "drug perturbation": "药物扰动", "pharmacological": "药理学",
    "compound perturbation": "化合物扰动", "chemical perturbation": "化学扰动",
    "drug sensitivity": "药物敏感性", "foundation model": "基础模型",
    "representation learning": "表征学习", "spatial transcriptomics": "空间转录组",
    "single-cell atlas": "单细胞图谱", "cell embedding": "细胞嵌入",
    "perturbation screening": "扰动筛选", "perturbation": "扰动",
    "single-nucleus": "单细胞核", "single-cell": "单细胞", "transcriptome": "转录组",
    "transcriptomic": "转录组", "gene expression": "基因表达",
    "knockdown": "基因敲低", "CRISPRi": "CRISPRi", "zero-shot": "零样本",
    "prediction": "预测", "generative": "生成式", "multi-omics": "多组学",
    "deep learning": "深度学习", "graph neural network": "图神经网络",
    "epigenetic": "表观遗传", "enhancer": "增强子", "prognosis": "预后",
    "tumor": "肿瘤", "cancer": "癌症", "immune": "免疫", "atlas": "图谱",
    "case study": "案例研究", "benchmark": "基准", "baseline": "基线",
    "cohort": "队列", "cell type": "细胞类型", "cell identity": "细胞身份",
    "organ": "器官", "development": "发育", "patient": "患者", "tissue": "组织",
    "improvement": "提升", "increase": "提高", "gain": "增益", "reduction": "降低",
    "decrease": "下降", "baseline": "基线", "state-of-the-art": "当前最优",
}

METHOD_VERBS = r"(?:propose|develop|introduce|present|construct|build|train|design|create|establish)"

UNIT_ZH = {
    "cells": "个细胞", "cell": "个细胞", "nuclei": "个细胞核", "nucleus": "个细胞核",
    "samples": "份样本", "sample": "份样本", "patients": "名患者", "patient": "名患者",
    "genes": "个基因", "gene": "个基因", "types": "种类型", "type": "种类型",
    "perturbations": "项扰动", "perturbation": "项扰动", "guides": "条向导",
    "cell lines": "个细胞系", "cell line": "个细胞系", "replicates": "次重复",
    "models": "个模型", "datasets": "个数据集", "tissues": "份组织", "tissue": "份组织",
    "organs": "个器官", "organ": "个器官", "features": "个特征",
    "screens": "次筛选", "screen": "次筛选", "profiles": "份图谱",
}


def _clean(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


def _zh_terms(text: str) -> list[str]:
    found: list[str] = []
    lower = text.lower()
    for en, zh in TERM_ZH.items():
        if en.lower() in lower and zh not in found:
            found.append(zh)
    return found[:6]


def _call_llm(item: dict, interest_text: str) -> str | None:
    api_key = os.getenv("LLM_API_KEY")
    if not api_key:
        return None
    base_url = os.getenv("LLM_BASE_URL", "https://api.openai.com/v1").rstrip("/")
    model = os.getenv("LLM_MODEL", "gpt-4o-mini")
    prompt = (
        "你是科研文献助手。只根据下面给出的论文标题和摘要，输出中文 JSON，"
        "键为：研究问题、方法、数据规模、关键结果、局限。"
        "每段必须具体：写出论文里的模型/方法名称、数据集规模、指标名称及具体数值，"
        "不要写“性能提升”“取得改进”这类空话。"
        "每段 30-70 字，合计 150-300 字，全部使用中文（专有名词和指标英文缩写可保留）。"
        "不得编造摘要中没有的数字或结论；某段找不到依据时不要输出该键，"
        "不要写占位说明，不要写“摘要中提到/显示/报告”，直接陈述事实。"
        "不要输出“与你的关系”或任何解释性文字。\n"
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
            if not part or part.startswith(("摘要未", "未", "无")):
                continue
            lines.append(f"{section}：{part}")
        return "\n".join(lines) if lines else None
    except Exception as exc:  # noqa: BLE001
        print(f"[reason] 模型生成失败，改用中文导读：{exc}")
        return None


def _sentences(text: str) -> list[str]:
    parts = re.split(r"(?<=[.!?])\s+(?=[A-Z])", text)
    return [_clean(p) for p in parts if len(_clean(p)) > 20]


def _method_names(title: str, abstract: str) -> list[str]:
    names: list[str] = []
    head = title.split(":")[0].strip()
    # 只有短且像专有名词的标题前缀才算方法名，整句标题不算
    if (
        head and len(head) <= 25
        and not re.search(r"\b(we|the|a|an|analysis|approach|study|motivation|towards|integrative|bridging|rethinking|predicting)\b", head, re.I)
        and (re.search(r"[-0-9]", head) or head.isupper() or not re.search(r"\s", head))
    ):
        names.append(head)
    for match in re.finditer(
        rf"\bwe\s+{METHOD_VERBS}\s+([A-Z][A-Za-z0-9]{{2,30}}(?:-[A-Za-z0-9]+)*)", abstract, re.I
    ):
        name = match.group(1)
        if name not in names and name.lower() not in ("the", "a", "an", "we", "this", "our"):
            names.append(name)
    return names[:4]


def _extract_scales(abstract: str) -> list[str]:
    clean = re.sub(r"https?://\S+|doi[:\s]*\S+", " ", abstract, flags=re.I)
    pattern = re.compile(
        r"\b(\d{1,3}(?:[,\s]\d{3})+|\d+(?:\.\d+)?)\s*"
        r"(cells|nuclei|samples|patients|genes|types|perturbations|guides|"
        r"cell lines|replicates|models|datasets|tissues|organs|screens|profiles|features|"
        r"cell|nucleus|sample|patient|gene|type|perturbation|guide|"
        r"cell line|replicate|model|dataset|tissue|organ|screen|profile|feature)\b",
        re.I,
    )
    results: list[str] = []
    for match in pattern.finditer(clean):
        number = re.sub(r"\s+", "", match.group(1))
        if "." in number and float(number) < 2:
            continue
        unit = UNIT_ZH.get(match.group(2).lower(), match.group(2))
        value = f"{number} {unit}"
        if value not in results:
            results.append(value)
    return results[:8]


def _extract_metrics(abstract: str) -> list[str]:
    """提取带具体数值的指标描述，直接转成中文短句。"""
    clean = re.sub(r"https?://\S+|doi[:\s]*\S+", " ", abstract, flags=re.I)
    results: list[str] = []
    patterns = [
        # "up to 13.7% improvement over the strongest baseline"
        (r"(?:up to )?(\d+(?:\.\d+)?%)\s*(?:of\s*)?(improvement|increase|gain|reduction|decrease)([^.;]{0,70})",
         lambda m: f"性能{TERM_ZH.get(m.group(2).lower(), m.group(2).lower())}达 {m.group(1)}" + (f"（{'、'.join(_zh_terms(m.group(3))[:2])}）" if _zh_terms(m.group(3)) else "")),
        # "ranked 57% of confirmed enriched hits in the top 10% of genome-wide predictions"
        (r"(\d+(?:\.\d+)?%)\s+of\s+([^.;]{0,60}?)\s+in\s+the\s+top\s+(\d+(?:\.\d+)?%)",
         lambda m: f"{_zh_terms(m.group(2)) and '、'.join(_zh_terms(m.group(2))[:2]) or '命中项'}中 {m.group(1)} 进入前 {m.group(3)}"),
        # "accounted for 65% of regulon activity variance ... compared with only 17% for cell type"
        (r"(\d+(?:\.\d+)?%)\s+of\s+([^.;]{0,60}?)(?:,|\s+compared)[^.;]{0,40}?(\d+(?:\.\d+)?%)",
         lambda m: f"{_zh_terms(m.group(2)) and '、'.join(_zh_terms(m.group(2))[:2]) or '指标'}占 {m.group(1)}，对比为 {m.group(3)}"),
        # "AUROC of 0.92" / "Pearson r = 0.85"
        (r"(AUROC|AUPRC|AUC|Pearson r|Spearman r|accuracy|precision|recall|F1)(?:\s+of|\s*=|:)?\s*(\d+\.?\d*)",
         lambda m: f"{m.group(1)} 为 {m.group(2)}"),
    ]
    for pattern, formatter in patterns:
        for match in re.finditer(pattern, clean, re.I):
            value = _clean(formatter(match)).strip("，。 ")
            if value and value not in results:
                results.append(value)
    return results[:6]


def _extractive_reason(item: dict, interest_text: str) -> str:
    abstract = item.get("abstract", "")
    title = item.get("title", "")
    if not abstract:
        return ""
    sentences = _sentences(abstract)
    names = _method_names(title, abstract)
    zh_terms = _zh_terms(title + " " + abstract)
    scales = _extract_scales(abstract)
    metrics = _extract_metrics(abstract)
    lines: list[str] = []

    # 研究问题：从标题提取该论文独特的研究对象（去掉方法名前缀后翻译）
    subject = title.split(":")[-1].strip() if ":" in title else title.strip()
    subject_terms = _zh_terms(subject)
    if subject_terms:
        focus = "、".join(subject_terms[:3])
        lines.append(f"研究问题：围绕{focus}展开，针对该任务的关键难点给出新方案。")
    elif zh_terms:
        lines.append(f"研究问题：聚焦{'、'.join(zh_terms[:3])}。")
    elif title:
        lines.append(f"研究问题：围绕{_clean(title)[:60]}展开。")

    # 方法：方法名 + 中文术语描述其做法
    if names:
        method_line = f"方法：{names[0]}"
        if len(names) > 1:
            method_line += f"、{names[1]}"
        if zh_terms:
            method_line += f"，将{'、'.join(zh_terms[:3])}纳入统一框架。"
        else:
            method_line += "。"
        lines.append(method_line)

    # 数据规模：具体数值与单位
    if scales:
        lines.append(f"数据规模：{'、'.join(scales)}。")

    # 关键结果：具体指标数值
    if metrics:
        lines.append(f"关键结果：{'；'.join(metrics)}。")

    # 局限：只在摘要明确讨论时写，取含 however/limitation 且中后段的句子
    for index, sentence in enumerate(sentences):
        if index < len(sentences) // 2:
            continue
        if re.search(r"\b(limitation|nevertheless)\b", sentence, re.I) or (
            sentence.lower().startswith("however") and index >= 2
        ):
            terms = _zh_terms(sentence)
            if terms:
                lines.append(f"局限：该研究在{'、'.join(terms[:2])}方面仍有改进空间。")
            break

    return "\n".join(lines)


def build_reason(item: dict, interest_text: str) -> str:
    reason = _call_llm(item, interest_text)
    item["reason"] = reason or _extractive_reason(item, interest_text)
    item["is_extractive"] = reason is None
    item["one_line"] = _one_line(item)
    return item["reason"]


def _one_line(item: dict) -> str:
    names = _method_names(item.get("title", ""), item.get("abstract", ""))
    terms = _zh_terms(item.get("title", ""))
    if names and terms:
        return f"{names[0]} · {'、'.join(terms[:2])}"
    if names:
        return names[0]
    if terms:
        return "、".join(terms[:3])
    return {"focus": "当前关注方向", "adjacent": "邻近探索方向", "serendipity": "发散阅读方向"}.get(
        item.get("bucket", "focus"), "前沿文献"
    )
