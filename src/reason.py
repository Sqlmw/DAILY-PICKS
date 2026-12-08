"""生成中文推荐理由。

优先使用可选的 OpenAI 兼容模型；未配置密钥时，从标题与摘要中抽取可确认的
具体信息（方法名、数值、指标、研究对象）生成中文导读。
只写有依据的内容，缺失段落直接省略，不写占位说明，也不说“摘要中提到”。
"""
from __future__ import annotations

import json
import os
import re
import time

import requests

# 智谱免费模型有 QPS 限制：全局串行 + 间隔，避免连续调用触发 429
_LAST_LLM_CALL = 0.0
_LLM_INTERVAL = 2.0  # 秒；两次请求最小间隔


def _llm_request(prompt: str, timeout: int = 60) -> str | None:
    """调用 OpenAI 兼容接口，带限速与 429 指数退避重试。返回文本内容。"""
    global _LAST_LLM_CALL
    api_key = os.getenv("LLM_API_KEY")
    if not api_key:
        return None
    # GitHub Actions 未设置的 Secret 传空字符串，必须用 `or` 回退默认值。
    base_url = (os.getenv("LLM_BASE_URL") or "https://open.bigmodel.cn/api/paas/v4").rstrip("/")
    model = os.getenv("LLM_MODEL") or "glm-4.7-flash"
    url = f"{base_url}/chat/completions"
    headers = {"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"}
    payload = {"model": model, "messages": [{"role": "user", "content": prompt}], "temperature": 0.2}

    for attempt in range(4):
        wait = _LLM_INTERVAL - (time.monotonic() - _LAST_LLM_CALL)
        if wait > 0:
            time.sleep(wait)
        try:
            response = requests.post(url, headers=headers, json=payload, timeout=timeout)
            _LAST_LLM_CALL = time.monotonic()
            if response.status_code == 429 and attempt < 3:
                backoff = 5 * (2 ** attempt)
                print(f"[llm] 429 限流，{backoff}s 后重试（{attempt + 1}/3）")
                time.sleep(backoff)
                continue
            response.raise_for_status()
            return str(response.json()["choices"][0]["message"]["content"])
        except Exception as exc:  # noqa: BLE001
            _LAST_LLM_CALL = time.monotonic()
            if attempt < 3:
                print(f"[llm] 请求失败，重试（{attempt + 1}/3）：{exc}")
                time.sleep(3 * (attempt + 1))
                continue
            print(f"[llm] 请求最终失败：{exc}")
            return None
    return None

SECTIONS = [
    "研究问题", "现状不足", "方法", "模型功能", "特点优势",
    "数据规模", "关键结果", "局限",
]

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
    "decrease": "下降", "state-of-the-art": "当前最优",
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

# 摘要英文措辞 → 中文要点。命中即输出对应中文短句，不输出英文原文。
GAP_RULES = [
    (r"static expression features", "依赖静态表达特征"),
    (r"direction and sign separately", "将调控方向与激活/抑制符号分开建模"),
    (r"restrict\w* candidate regulators to predefined", "候选调控因子局限于预定义清单"),
    (r"incomplete reference networks and (?:TF|transcription factor) catalogues", "参考网络与转录因子目录不完整"),
    (r"tend to overfit|prone to overfitting", "依赖单一训练图，易过拟合"),
    (r"overlook\w* (?:the )?global topological structure", "忽略全局拓扑结构"),
    (r"remain\w* (?:largely )?(?:unclear|unexplored|unknown)", "相关机制尚不清楚"),
    (r"each approach exhibits limitations", "两类方法各有局限"),
    (r"poor (?:outcome|prognosis)", "预后较差"),
    (r"lack\w* (?:of )?(?:understanding|knowledge|evidence|robustness)", "相关认识或鲁棒性不足"),
    (r"challeng\w*", "仍存在挑战"),
    (r"however", "已有方法仍有改进空间"),
]

FUNCTION_RULES = [
    (r"support\w* both .{0,70}? and .{0,70}? prediction", "同时支持两类预测任务"),
    (r"drug response prediction|predict\w* drug response", "预测药物响应"),
    (r"predict\w* gene expression|expression prediction", "预测基因表达"),
    (r"predict\w* (?:regulatory|regulator)|\bgrn prediction", "预测调控关系"),
    (r"infer\w* gene regulatory network|grn inference", "推断基因调控网络"),
    (r"identify\w* (?:potential |candidate )?regulator", "识别潜在调控因子"),
    (r"identify\w* (?:biomarker|marker|hub)", "识别关键标志物或枢纽基因"),
    (r"reconstruct\w* (?:network|trajector|atlas|circuit)", "重建调控网络或发育轨迹"),
    (r"simulat\w*", "模拟细胞在扰动下的响应"),
    (r"generat\w* (?:expression|profile|cell)", "生成表达谱或细胞状态"),
    (r"classif\w*", "完成细胞类型分类"),
    (r"evaluat\w*", "评估候选调控关系"),
]

ADVANTAGE_RULES = [
    (r"end-to-end", "端到端建模，简化流程"),
    (r"unified framework", "统一框架，兼顾多类信息"),
    (r"state-of-the-art|superior performance|outperform|comparable or superior", "性能达到当前最优或优于基线"),
    (r"jointly model|integrative design|fusing global", "联合建模全局与局部信息"),
    (r"beyond predefined|beyond (?:the )?.{0,20}list", "突破预定义清单限制，发现新的调控因子"),
    (r"dynamic.{0,25}sampling|importance-guided", "动态重要性采样，聚焦关键局部依赖"),
    (r"magnetic laplacian", "磁拉普拉斯谱卷积统一编码方向与符号"),
    (r"pseudotime", "引入拟时序刻画动态过程"),
    (r"interpretab\w*", "可解释性强"),
    (r"generaliz\w*|transfer\w*|cross-species", "具备跨物种或跨细胞系泛化能力"),
    (r"robust", "鲁棒性较好"),
    (r"efficient|scalab\w*", "计算效率高、可扩展"),
    (r"without .{0,25}(?:label|prior|fine-tuning)", "无需额外标注或先验信息"),
]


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
    # 默认用智谱免费模型 GLM-4.7-Flash：中文好、OpenAI 兼容、国内直连。
    # 若填了 LLM_BASE_URL / LLM_MODEL 则以其为准（可换任意 OpenAI 兼容服务）。
    # 统一走 _llm_request（限速 + 429 退避重试）。
    prompt = (
        "你是科研文献助手。只根据下面给出的论文标题和摘要，输出中文 JSON，"
        "键为：研究问题、现状不足、方法、模型功能、特点优势、数据规模、关键结果、局限。\n"
        "各段要求：\n"
        "- 研究问题：这篇论文要解决的具体科学或技术问题；\n"
        "- 现状不足：摘要若指出已有方法/研究的缺陷、空白或局限，必须写出来；没有就省略该键；\n"
        "- 方法：论文提出的模型/框架名称及其核心做法；\n"
        "- 模型功能：该模型具体能做什么、支持哪些任务、输出什么结果；\n"
        "- 特点优势：相比已有方法的独特设计、技术特点与实际优势；\n"
        "- 数据规模：用到的数据集、细胞/样本/基因等数量；\n"
        "- 关键结果：具体指标名称及数值；\n"
        "- 局限：摘要明确提到的本研究局限，没有就省略该键。\n"
        "每段必须具体：写出论文里的模型/方法名称、数据集规模、指标名称及具体数值，"
        "不要写“性能提升”“取得改进”这类空话。"
        "每段 30-70 字，全部使用中文（专有名词和指标英文缩写可保留）。"
        "不得编造摘要中没有的数字或结论；某段找不到依据时不要输出该键，"
        "不要写占位说明，不要写“摘要中提到/显示/报告”，直接陈述事实。"
        "不要输出“与你的关系”或任何解释性文字。\n"
        f"用户兴趣：{interest_text}\n"
        f"标题：{item.get('title', '')}\n"
        f"摘要：{item.get('abstract', '')}\n"
    )
    content = _llm_request(prompt, timeout=60)
    if not content:
        print("[reason] 模型生成失败，改用中文导读")
        return None
    try:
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
        print(f"[reason] 模型返回解析失败，改用中文导读：{exc}")
        return None


def build_abstract_zh(item: dict) -> str | None:
    """兼容旧调用：翻译单条摘要。批量场景请用 build_abstracts_batch。"""
    abstracts = build_abstracts_batch([item])
    return item.get("abstract_zh")


def build_abstracts_batch(items: list[dict]) -> int:
    """批量翻译摘要：一次模型调用翻译全部，显著降低 429 概率。

    结果写入每个 item['abstract_zh']，返回成功翻译的条数。
    """
    targets = [it for it in items if str(it.get("abstract") or "").strip()]
    if not targets:
        return 0
    lines = []
    for idx, item in enumerate(targets, 1):
        lines.append(f"[{idx}] {item['abstract'].strip()}")
    prompt = (
        "把下面的英文论文摘要逐条翻译成准确、通顺的中文。"
        "保留模型名、方法名、数据集名与指标的英文缩写及所有数值。\n"
        "严格按 JSON 数组输出，形如 [\"译文1\", \"译文2\", ...]，"
        "每个元素对应一条摘要的译文，顺序与输入一致；只输出 JSON，不要其他文字。\n\n"
        + "\n\n".join(lines)
    )
    text = _llm_request(prompt, timeout=180)
    if not text:
        print("[translate] 批量翻译失败，跳过")
        return 0
    # 解析 JSON 数组
    translations: list[str] = []
    try:
        match = re.search(r"\[.*\]", text, re.S)
        data = json.loads(match.group(0) if match else text)
        if isinstance(data, list):
            translations = [str(x).strip() for x in data]
    except Exception as exc:  # noqa: BLE001
        print(f"[translate] 批量译文解析失败：{exc}")
        # 退路：按 [\d+] 标记切分
        parts = re.split(r"\[\d+\]", text)
        translations = [p.strip() for p in parts if p.strip()]
    count = 0
    for idx, item in enumerate(targets):
        if idx < len(translations) and translations[idx]:
            item["abstract_zh"] = translations[idx]
            count += 1
    print(f"[translate] 批量翻译完成 {count}/{len(targets)} 条")
    return count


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
        (r"(?:up to )?(\d+(?:\.\d+)?%)\s*(?:of\s*)?(improvement|increase|gain|reduction|decrease)([^.;]{0,70})",
         lambda m: f"性能{TERM_ZH.get(m.group(2).lower(), m.group(2).lower())}达 {m.group(1)}" + (f"（{'、'.join(_zh_terms(m.group(3))[:2])}）" if _zh_terms(m.group(3)) else "")),
        (r"(\d+(?:\.\d+)?%)\s+of\s+([^.;]{0,60}?)\s+in\s+the\s+top\s+(\d+(?:\.\d+)?%)",
         lambda m: f"{_zh_terms(m.group(2)) and '、'.join(_zh_terms(m.group(2))[:2]) or '命中项'}中 {m.group(1)} 进入前 {m.group(3)}"),
        (r"(\d+(?:\.\d+)?%)\s+of\s+([^.;]{0,60}?)(?:,|\s+compared)[^.;]{0,40}?(\d+(?:\.\d+)?%)",
         lambda m: f"{_zh_terms(m.group(2)) and '、'.join(_zh_terms(m.group(2))[:2]) or '指标'}占 {m.group(1)}，对比为 {m.group(3)}"),
        (r"(AUROC|AUPRC|AUC|Pearson r|Spearman r|accuracy|precision|recall|F1)(?:\s+of|\s*=|:)?\s*(\d+\.?\d*)",
         lambda m: f"{m.group(1)} 为 {m.group(2)}"),
    ]
    for pattern, formatter in patterns:
        for match in re.finditer(pattern, clean, re.I):
            value = _clean(formatter(match)).strip("，。 ")
            if value and value not in results:
                results.append(value)
    return results[:6]


def _match_clauses(text: str, rules: list[tuple[str, str]], limit: int = 4) -> list[str]:
    """按规则把英文摘要里的关键说法转成中文短句，命中多条时去重。"""
    found: list[str] = []
    for pattern, zh in rules:
        if re.search(pattern, text, re.I) and zh not in found:
            found.append(zh)
        if len(found) >= limit:
            break
    return found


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
        lines.append(f"研究问题：围绕{focus}，针对该任务的关键难点给出新方案。")
    elif zh_terms:
        lines.append(f"研究问题：聚焦{'、'.join(zh_terms[:3])}。")
    elif title:
        lines.append(f"研究问题：围绕{_clean(title)[:60]}展开。")

    # 现状不足：摘要明确说出现有方法/研究的缺陷时写出
    gap = _match_clauses(abstract, GAP_RULES, limit=3)
    if gap:
        lines.append(f"现状不足：{'；'.join(gap)}。")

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

    # 模型功能：该模型具体能做什么
    functions = _match_clauses(abstract, FUNCTION_RULES, limit=3)
    if functions:
        lines.append(f"模型功能：可{'、'.join(functions)}。")

    # 特点优势：独特设计与相对优势
    advantages = _match_clauses(abstract, ADVANTAGE_RULES, limit=3)
    if advantages:
        lines.append(f"特点优势：{'；'.join(advantages)}。")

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
