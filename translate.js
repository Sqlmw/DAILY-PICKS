/* 公共摘要翻译模块
 * 使用 MyMemory 免费翻译接口，无需 API Key（前端不能放密钥）。
 * 按句分段以避开单次 500 字符上限，带内存缓存与失败降级。
 */
(function () {
  var CACHE = Object.create(null);
  var MAX_PART = 450; // MyMemory 单次上限 500，留余量

  function splitText(text) {
    var s = String(text || "").replace(/\s+/g, " ").trim();
    if (!s) return [];
    if (s.length <= MAX_PART) return [s];

    // 优先按句子切分，保留句末标点，避免从单词中间断开
    var sentences = s.match(/[^.!?。！？]+[.!?。！？]?/g) || [s];
    var parts = [];
    var cur = "";
    sentences.forEach(function (sent) {
      sent = sent.trim();
      if (!sent) return;
      if (cur && (cur + " " + sent).length > MAX_PART) {
        parts.push(cur);
        cur = sent;
      } else {
        cur = cur ? cur + " " + sent : sent;
      }
    });
    if (cur) parts.push(cur);

    // 单句仍超长时按空格硬切
    var out = [];
    parts.forEach(function (part) {
      while (part.length > MAX_PART) {
        var cut = part.lastIndexOf(" ", MAX_PART);
        if (cut < MAX_PART * 0.6) cut = MAX_PART;
        out.push(part.slice(0, cut).trim());
        part = part.slice(cut).trim();
      }
      if (part) out.push(part);
    });
    return out;
  }

  function isChinese(text) {
    var s = String(text || "");
    var zh = (s.match(/[\u4e00-\u9fa5]/g) || []).length;
    return zh > s.length * 0.15;
  }

  function translatePart(text) {
    var url = "https://api.mymemory.translated.net/get?q=" +
      encodeURIComponent(text) + "&langpair=en|zh-CN";
    return new Promise(function (resolve, reject) {
      var done = false;
      var timer = setTimeout(function () {
        if (!done) { done = true; reject(new Error("翻译超时")); }
      }, 12000);
      fetch(url, { headers: { Accept: "application/json" } })
        .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
        .then(function (d) {
          if (done) return;
          done = true; clearTimeout(timer);
          if (d.responseStatus !== 200 || !d.responseData || !d.responseData.translatedText) {
            throw new Error(d.responseDetails || "翻译服务暂时不可用");
          }
          resolve(d.responseData.translatedText);
        })
        .catch(function (e) {
          if (done) return;
          done = true; clearTimeout(timer); reject(e);
        });
    });
  }

  // 翻译整段摘要；已是中文则原样返回
  window.translateAbstract = function (text) {
    var s = String(text || "").trim();
    if (!s) return Promise.resolve("");
    if (CACHE[s]) return Promise.resolve(CACHE[s]);
    if (isChinese(s)) return Promise.resolve(s);
    var parts = splitText(s);
    return Promise.all(parts.map(translatePart)).then(function (arr) {
      var out = arr.join("");
      CACHE[s] = out;
      return out;
    });
  };

  /* 创建「翻译 / 原文」切换按钮
   * opts.state    外部状态对象（可选，用于列表重绘后保留翻译状态）
   * opts.getText  返回当前原文
   * opts.setText  设置显示内容：(text, translated) => void
   * opts.onError  失败回调（可选）
   * opts.label    按钮初始文案，默认「翻译」
   * opts.className 按钮类名，默认 text-copy
   */
  window.createTranslateButton = function (opts) {
    var state = opts.state || { translated: false, text: "", translatedText: "" };
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = opts.className || "text-copy";
    btn.textContent = state.translated ? "原文" : (opts.label || "翻译");
    btn.title = "一键翻译摘要为中文";

    btn.addEventListener("click", function (ev) {
      ev.stopPropagation();
      if (state.translated) {
        state.translated = false;
        opts.setText(state.text, false);
        btn.textContent = opts.label || "翻译";
        return;
      }
      var original = opts.getText();
      if (!original) return;
      if (state.text !== original) {
        state.text = original;
        state.translatedText = "";
      }
      if (state.translatedText) {
        state.translated = true;
        opts.setText(state.translatedText, true);
        btn.textContent = "原文";
        return;
      }
      btn.textContent = "翻译中…";
      btn.disabled = true;
      window.translateAbstract(original).then(function (out) {
        btn.disabled = false;
        if (!out || out === original) {
          btn.textContent = "翻译";
          return;
        }
        state.translatedText = out;
        state.translated = true;
        opts.setText(out, true);
        btn.textContent = "原文";
      }).catch(function (e) {
        btn.disabled = false;
        btn.textContent = "翻译";
        if (opts.onError) opts.onError(e);
      });
    });
    return btn;
  };
})();
