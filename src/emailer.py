"""生成并发送 HTML 日报。"""
from __future__ import annotations

import html
import os
import smtplib
from email.header import Header
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText

BUCKET_LABEL = {
    "focus": "当前关注",
    "adjacent": "邻近探索",
    "serendipity": "发散推荐",
}
BUCKET_COLOR = {
    "focus": "#1f6b57",
    "adjacent": "#1c4268",
    "serendipity": "#b23a20",
}
PAGE_BG = "#ebe3d0"


def build_html(digest: dict, pages_url: str) -> str:
    cards = []
    for item in digest["items"]:
        bucket = item.get("bucket", "focus")
        color = BUCKET_COLOR.get(bucket, "#1f6b57")
        title = html.escape(item.get("title", ""))
        url = html.escape(item.get("url", ""), quote=True)
        reason_lines = [html.escape(line) for line in item.get("reason", "").splitlines()]
        reason_html = "<br>".join(reason_lines)
        tags = "".join(
            f'<span style="display:inline-block;padding:2px 8px;margin-right:6px;border-radius:999px;background:#e3eee6;color:#1f6b57;font-size:11px;">{html.escape(t)}</span>'
            for t in (item.get("matched_terms") or [])[:4]
        )
        cards.append(
            f'''
            <div style="background:#fbf6ea;border:1px solid #c6d5c8;border-left:3px solid {color};border-radius:8px;padding:16px 18px;margin:0 0 14px;">
              <div style="font-size:11px;color:{color};letter-spacing:1px;">{BUCKET_LABEL.get(bucket, '推荐')} · {html.escape(item.get('journal', ''))}</div>
              <div style="font-family:Georgia,'Songti SC',serif;font-size:16px;line-height:1.5;margin:6px 0 4px;color:#1c4268;">{title}</div>
              <div style="font-size:11px;color:#6b756f;margin-bottom:8px;">{html.escape(item.get('published', ''))} · {html.escape('、'.join(item.get('authors', [])[:3]))}</div>
              <div style="font-size:12px;line-height:1.85;color:#24302c;">{reason_html}</div>
              <div style="margin-top:10px;">{tags}</div>
              <div style="margin-top:10px;"><a href="{url}" style="color:#b23a20;text-decoration:none;font-size:12px;">查看原文 →</a></div>
            </div>
            '''
        )
    return f'''
    <div style="background:{PAGE_BG};padding:20px 0;font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft Yahei',sans-serif;color:#24302c;">
      <div style="max-width:640px;margin:0 auto;background:#fbf6ea;border-radius:10px;overflow:hidden;">
        <div style="padding:18px 22px;border-bottom:1px solid #d8e2d5;">
          <div style="font-size:15px;font-weight:600;color:#1c4268;">虚拟细胞文献</div>
          <div style="font-size:11px;color:#6b756f;letter-spacing:2px;margin-top:4px;">让每一篇前沿文献，都被好好读一遍</div>
        </div>
        <div style="padding:22px;">
          <div style="font-size:11px;letter-spacing:3px;color:#b23a20;">DAILY PICKS</div>
          <div style="font-family:Georgia,'Songti SC',serif;font-size:22px;margin-top:4px;color:#1c4268;">今日推荐 · {html.escape(digest['date'])}</div>
          <div style="font-size:11px;color:#6b756f;margin:6px 0 18px;">3 篇当前关注 + 1 篇邻近 + 1 篇发散</div>
          {''.join(cards)}
          <div style="text-align:center;margin-top:18px;">
            <a href="{html.escape(pages_url, quote=True)}" style="display:inline-block;padding:9px 18px;background:#1f6b57;color:#fff;border-radius:999px;text-decoration:none;font-size:12px;">去看今日看板 →</a>
          </div>
        </div>
        <div style="background:#1c4268;color:#cbd4de;text-align:center;padding:16px;font-size:11px;line-height:1.7;">
          虚拟细胞文献 · 每天 10:07 与你见面<br>
          数据来自 PubMed / arXiv / bioRxiv / Europe PMC / OpenAlex / medRxiv
        </div>
      </div>
    </div>
    '''


def send_digest(digest: dict, pages_url: str) -> bool:
    host = os.getenv("SMTP_HOST", "smtp.qq.com")
    port = int(os.getenv("SMTP_PORT", "465"))
    user = os.getenv("SMTP_USER")
    password = os.getenv("SMTP_PASSWORD")
    recipient = os.getenv("MAIL_TO", user)
    if not user or not password:
        print("[email] 缺少 SMTP_USER / SMTP_PASSWORD，跳过发送")
        return False

    message = MIMEMultipart("alternative")
    message["Subject"] = Header(f"虚拟细胞文献 · {digest['date']} · 5 篇新推荐", "utf-8")
    message["From"] = user
    message["To"] = recipient
    message.attach(MIMEText(f"虚拟细胞文献 {digest['date']} 的 5 篇推荐，请查看 HTML 邮件。", "plain", "utf-8"))
    message.attach(MIMEText(build_html(digest, pages_url), "html", "utf-8"))

    try:
        with smtplib.SMTP_SSL(host, port, timeout=30) as server:
            server.login(user, password)
            server.sendmail(user, [recipient], message.as_string())
        print(f"[email] 已发送到 {recipient}")
        return True
    except Exception as exc:  # noqa: BLE001
        print(f"[email] 发送失败：{exc}")
        return False
