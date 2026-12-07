# 虚拟细胞文献

一个每天 10:00 自动抓取、筛选并推送虚拟细胞领域前沿文献的个人工具。论文数据由 GitHub Actions 生成，邮件负责当日推送，GitHub Pages 负责回顾。

## 交付内容

- `.github/workflows/daily.yml`：每天 10:00（Asia/Shanghai）运行，采集、打分、写数据、发邮件、提交结果。
- `.github/workflows/keepalive.yml`：定期提交，避免公开仓库因长期无活动被 GitHub 禁用定时任务。
- `.github/ISSUE_TEMPLATE/interest.md`：修改兴趣的 Issue 模板。
- `config.json`：数据源、检索词、兴趣种子词、评分权重。
- `src/`：采集、去重、打分、推荐理由、邮件、站点生成、Issue 配置读取。
- `site/`：页面模板、样式和交互源码。
- `data/`：按日期累积的日报数据。
- 根目录 `index.html` / `style.css` / `app.js` / `data.json`：由脚本生成，供 GitHub Pages 发布。

## 工作流程

1. 从 7 个来源抓取最近 7 天的候选论文：PubMed、arXiv、bioRxiv、Europe PMC、OpenAlex、medRxiv，以及 Nature Methods / Nature Biotechnology / Nature Biomedical Engineering / Nature Communications 的 RSS。任一来源失败不影响整体。
2. 按 DOI / PMID / 规范化标题去重。
3. 根据 GitHub Issue 中的兴趣描述和种子词打分。
4. 选出 5 篇：3 篇当前关注 + 1 篇邻近探索 + 1 篇发散推荐。
5. 为每篇生成五段式中文推荐理由（研究问题 / 方法 / 数据规模 / 关键结果 / 局限）。
6. 发送 HTML 邮件，并把数据提交回仓库，Pages 页面同步更新。

推荐理由全部用中文书写，默认展开；只呈现能从标题/摘要确认的内容，抽不到的段落直接省略，不写占位说明。英文原文摘要在页面中单独折叠展示，便于核对。配置 `LLM_API_KEY` 后由模型生成更完整的中文理由，未配置时使用中文导读。

页面的“虚拟细胞赛事”栏目**每天自动抓取**：Virtual Cell Challenge 官网的赛事状态与统计数据、Arc Institute 新闻列表中与虚拟细胞相关的动态。抓取失败时回退到 `config.json` 的 `competitions` 静态配置，不会让栏目空白。

页面交互说明：

- 刷新后仍停留在当前所在页面（今日/收藏）与滚动位置；点“今日”回到首页顶部，点“赛事”从任意页面切回首页并滚动到赛事栏目。
- 卡片期刊名后括号内的 IF 来自 `config.json` 的 `journal_if` 表，数值取自各期刊官网当前公布的 Journal Impact Factor。目前收录 Gene 2.7、The Plant Journal 6.2、Nature Communications 18.1（2025）、Genome Biology 9.2（2025）。要增加期刊，在 `journal_if` 里加 `"期刊名小写": 数值` 即可；预印本和未收录期刊不显示 IF。
- 原文链接显示文章 DOI（无 DOI 时只显示“查看原文”）。
- 右上角“设置”里可切换字体大小（小 / 标准 / 大）和修改兴趣；字体偏好保存在浏览器本地。收藏同样只保存在本机浏览器，不上传仓库。

## 部署步骤

1. 在 GitHub 新建一个**公开**仓库（Free 账户的 Pages 只支持公开仓库）。
2. 开启 **Issues** 和 **Pages**：Settings → Pages → Build and deployment → Source 选择 `Deploy from a branch`，Branch 选 `main`、目录选 `/ (root)`。
3. 把本目录所有文件推送到仓库 `main` 分支。
4. 在 Settings → Secrets and variables → Actions 里添加以下 Secrets：
   - `SMTP_HOST`：发信服务器，QQ 邮箱填 `smtp.qq.com`
   - `SMTP_PORT`：QQ 邮箱 SSL 端口填 `465`
   - `SMTP_USER`：发件邮箱地址
   - `SMTP_PASSWORD`：QQ 邮箱 SMTP 授权码（不是登录密码）
   - `MAIL_TO`：收件邮箱地址
   - `PAGES_URL`（可选）：博客完整地址，例如 `https://你的用户名.github.io/仓库名/`
   - `LLM_API_KEY`（可选）：OpenAI 兼容接口密钥；不填则使用基于摘要的抽取式理由
   - `LLM_BASE_URL`（可选）：例如 `https://api.openai.com/v1`
   - `LLM_MODEL`（可选）：例如 `gpt-4o-mini`
5. 在 QQ 邮箱设置 → 账户中开启 SMTP 服务并生成授权码。
6. 到 Actions 页面手动运行一次 `daily` 工作流，确认邮件和页面都正常。之后会自动按 10:00 运行。

## 修改兴趣

在仓库 Issues 里新建 Issue，模板选择“修改兴趣”，标题形如 `[兴趣] 最近关注跨物种迁移`，正文用一两句话写清现在想看什么方向，提交即可。

工作流只读取**仓库所有者（你）发布的、标题带 `[兴趣]` 且带 `interest` 标签的最新 Issue**作为兴趣描述；其他人开的 Issue 不会生效。同一浏览器勾选“保持登录状态”后，无需每次重新登录。

## 本地验证

```bash
pip install -r requirements.txt
python -m src.main --dry-run
```

`--dry-run` 只采集、打分并生成页面，不发送邮件、不提交 Git。生成结果可以用浏览器直接打开根目录 `index.html` 查看。

## 素材与许可

- `site/rabbit.jpg` 兔子插画由用户提供，仅用于本项目个人文献看板。
- 页面配色取自该兔子插画的青绿、砖红、米白与石蓝，视觉语言参考敦煌藻井纹样。
- 论文元数据来自 PubMed / arXiv / bioRxiv / Europe PMC / OpenAlex / medRxiv 及 Nature 系列期刊 RSS，页面只展示摘要与链接，不托管全文 PDF。
- 赛事信息来自 Virtual Cell Challenge 官网与 Arc Institute 公告，链接见页面赛事栏目。

## 已知边界

- 每天固定 5 篇，不提供“再看几篇”重新抓取。
- 不做 Zotero 联动、本地 PDF 下载、跨设备收藏同步、周报导出。
- GitHub 定时事件在高负载时可能延迟几分钟，设为 10:00 整点偶尔会晚几分钟到达，属正常现象。
