(function () {
  var digest = window.__DIGEST__ || null;
  var history = window.__HISTORY__ || [];
  var issueUrl = window.__ISSUE_URL__ || "#";
  var competitions = window.__COMPETITIONS__ || [];

  var bucketLabel = { focus: "当前关注", adjacent: "邻近探索", serendipity: "发散推荐" };

  // 收藏：仅保存在本机浏览器，不上传，按分组管理
  var FAV_KEY = "virtual-cell-favorites";
  var GROUP_KEY = "virtual-cell-groups";
  var DEFAULT_GROUP = "默认分组";
  function loadFavorites() {
    var favs;
    try { favs = JSON.parse(localStorage.getItem(FAV_KEY) || "{}") || {}; }
    catch (e) { favs = {}; }
    var dirty = false;
    var fallback = firstGroup();
    Object.keys(favs).forEach(function (k) {
      if (!favs[k].group) { favs[k].group = fallback; dirty = true; }
    });
    if (dirty) saveFavorites(favs);
    return favs;
  }
  function saveFavorites(favs) { localStorage.setItem(FAV_KEY, JSON.stringify(favs)); }
  function loadGroups() {
    var groups;
    try { groups = JSON.parse(localStorage.getItem(GROUP_KEY) || "[]"); }
    catch (e) { groups = []; }
    if (!Array.isArray(groups) || !groups.length) groups = [DEFAULT_GROUP];
    return groups;
  }
  function firstGroup() {
    var groups = loadGroups();
    return groups[0] || DEFAULT_GROUP;
  }
  function saveGroups(groups) { localStorage.setItem(GROUP_KEY, JSON.stringify(groups)); }
  function favoriteId(item) { return item.uid || item.doi || item.url || item.title; }
  function formatSavedDate(value) {
    if (!value) return "";
    var d = new Date(value);
    if (isNaN(d.getTime())) return String(value).slice(0, 10);
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }
  function formatViewTime(value) {
    if (!value) return "";
    var d = new Date(value);
    if (isNaN(d.getTime())) return "";
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0") +
      " " + String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  }

  // 浏览历史：点击「查看原文」时记录，仅保存在本机浏览器
  var VIEW_KEY = "virtual-cell-view-history";
  function loadViewHistory() {
    try {
      var arr = JSON.parse(localStorage.getItem(VIEW_KEY) || "[]");
      return Array.isArray(arr) ? arr : [];
    } catch (e) { return []; }
  }
  function recordView(item) {
    var id = favoriteId(item);
    if (!id) return;
    var arr = loadViewHistory().filter(function (x) { return x.id !== id; });
    arr.unshift({
      id: id, title: item.title || "", url: item.url || "",
      journal: item.journal || "", published: item.published || "",
      doi: item.doi || "", at: new Date().toISOString()
    });
    if (arr.length > 100) arr = arr.slice(0, 100);
    try { localStorage.setItem(VIEW_KEY, JSON.stringify(arr)); } catch (e) { /* 忽略 */ }
  }

  // 已读标记：仅保存在本机浏览器
  var READ_KEY = "virtual-cell-read";
  function loadRead() {
    try { return JSON.parse(localStorage.getItem(READ_KEY) || "{}") || {}; }
    catch (e) { return {}; }
  }
  function saveRead(marks) { localStorage.setItem(READ_KEY, JSON.stringify(marks)); }

  // 深色模式：本地偏好优先，否则跟随系统
  var THEME_KEY = "virtual-cell-theme";
  function initTheme() {
    var saved = null;
    try { saved = localStorage.getItem(THEME_KEY); } catch (e) { /* 忽略 */ }
    if (saved === "dark" || saved === "light") {
      document.documentElement.setAttribute("data-theme", saved);
    } else if (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches) {
      document.documentElement.setAttribute("data-theme", "dark");
    }
  }
  initTheme();

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  // 复制整段文本：优先用 Clipboard API（需 HTTPS），失败时回退到隐藏 textarea
  function copyText(text, button) {
    if (!text) return;
    function done() {
      var old = button.textContent;
      button.textContent = "已复制";
      button.classList.add("copied");
      setTimeout(function () {
        button.textContent = old;
        button.classList.remove("copied");
      }, 1600);
    }
    function fallback() {
      var ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.top = "-9999px";
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); done(); } catch (e) { /* 复制不可用时静默 */ }
      document.body.removeChild(ta);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(fallback);
    } else {
      fallback();
    }
  }

  // 把「标签：内容」逐行的推荐理由解析成结构化段落
  var REASON_ORDER = ["研究问题", "现状不足", "方法", "模型功能", "特点优势", "数据规模", "关键结果", "局限"];
  var REASON_LABEL = { "方法": "研究方法" };
  function parseReason(text) {
    var rows = [];
    String(text || "").split(/\n+/).forEach(function (line) {
      var m = line.match(/^([^：:]{2,10})[：:]\s*(.+)$/);
      if (m) {
        var key = m[1].trim();
        rows.push({ label: REASON_LABEL[key] || key, sortKey: key, text: m[2].trim() });
      }
    });
    if (!rows.length) return null;
    rows.sort(function (a, b) {
      var ia = REASON_ORDER.indexOf(a.sortKey), ib = REASON_ORDER.indexOf(b.sortKey);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
    return rows;
  }

  // 匹配度：按推荐类型分档（当前关注 > 邻近探索 > 发散推荐），档内按分数相对位置微调。
  // 原始 score 含新鲜度加成，且发散推荐为随机抽样，直接用它归一会出现倒挂。
  var MATCH_BAND = {
    focus: [88, 99],
    adjacent: [64, 84],
    serendipity: [34, 60]
  };
  function matchPercent(item, maxScore) {
    var s = Number(item.score);
    if (!isFinite(s) || s <= 0 || !maxScore) return null;
    var band = MATCH_BAND[item.bucket] || [30, 95];
    var ratio = Math.max(0, Math.min(1, s / maxScore));
    return Math.round(band[0] + (band[1] - band[0]) * ratio);
  }

  // 收藏悬浮窗：输入框右下角勾=完成收藏（理由可填可不填），叉=取消收藏
  function openFavoriteDialog(item, anchor, onDone) {
    var favs = loadFavorites();
    var id = favoriteId(item);
    var existing = favs[id] || {};
    var pop = el("div", "fav-popover");
    pop.appendChild(el("div", "fav-popover-title", "收藏这篇文献"));

    var groupRow = el("div", "fav-group-pick");
    groupRow.appendChild(el("span", "fav-group-pick-label", "分组："));
    var groupSel = document.createElement("select");
    groupSel.className = "fav-move";
    loadGroups().forEach(function (g) {
      var opt = document.createElement("option");
      opt.value = g;
      opt.textContent = g;
      groupSel.appendChild(opt);
    });
    groupSel.value = existing.group || firstGroup();
    groupRow.appendChild(groupSel);
    pop.appendChild(groupRow);

    var box = el("div", "fav-input-wrap");
    var input = document.createElement("textarea");
    input.className = "fav-input";
    input.placeholder = "研究方法与课题相关（选填）";
    input.value = existing.reason || "";
    input.rows = 3;
    box.appendChild(input);

    var actions = el("div", "fav-actions");
    var ok = el("button", "fav-btn fav-ok");
    ok.type = "button";
    ok.title = "完成收藏";
    ok.setAttribute("aria-label", "完成收藏");
    ok.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    var cancel = el("button", "fav-btn fav-cancel");
    cancel.type = "button";
    cancel.title = "取消收藏";
    cancel.setAttribute("aria-label", "取消收藏");
    cancel.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>';
    actions.appendChild(ok);
    actions.appendChild(cancel);
    box.appendChild(actions);
    pop.appendChild(box);
    anchor.appendChild(pop);

    function close() {
      pop.remove();
      document.removeEventListener("mousedown", outside, true);
    }
    function finish() {
      favs[id] = {
        title: item.title || "",
        url: item.url || "",
        reason: input.value.trim(),
        group: groupSel.value || firstGroup(),
        journal: item.journal || "",
        published: item.published || "",
        date: (history.filter(function (d) { return (d.items || []).some(function (x) { return favoriteId(x) === id; }); })[0] || {}).date || "",
        saved_at: new Date().toISOString(),
      };
      saveFavorites(favs);
      close();
      if (onDone) onDone();
    }
    function outside(ev) { if (!pop.contains(ev.target) && ev.target !== anchor) close(); }
    ok.addEventListener("click", finish);
    cancel.addEventListener("click", close);
    setTimeout(function () { document.addEventListener("mousedown", outside, true); }, 0);
    input.focus();
  }

  function renderCard(item, maxScore) {
    var card = el("article", "card " + (item.bucket || "focus"));
    var favs = loadFavorites();
    var id = favoriteId(item);
    var isFav = !!favs[id];
    var isRead = !!loadRead()[id];

    var top = el("div", "card-top");
    top.appendChild(el("span", "meta", (item.journal || "") + " · " + (item.published || "")));
    var pct = matchPercent(item, maxScore);
    if (pct !== null) {
      var match = el("span", "match-badge");
      match.title = "与你的兴趣匹配度（命中：" + (item.matched_terms || []).slice(0, 6).join("、") + "）";
      match.appendChild(el("span", "", "匹配 "));
      var bar = el("span", "match-bar");
      var fill = el("span", "match-fill");
      fill.style.width = pct + "%";
      bar.appendChild(fill);
      match.appendChild(bar);
      match.appendChild(el("span", "match-num", pct + "%"));
      top.appendChild(match);
    }
    var star = el("button", "fav-star" + (isFav ? " saved" : ""), isFav ? "★" : "☆");
    star.type = "button";
    star.title = isFav ? "取消收藏" : "收藏";
    star.setAttribute("aria-label", star.title);
    star.addEventListener("click", function (ev) {
      ev.stopPropagation();
      if (isFav) {
        var current = loadFavorites();
        delete current[id];
        saveFavorites(current);
        render(document.getElementById("heroDate").textContent);
        return;
      }
      openFavoriteDialog(item, card, function () {
        render(document.getElementById("heroDate").textContent);
      });
    });
    top.appendChild(star);

    // 分类徽章 + 已读状态合并：点击切换已读/未读，已读时整块实心
    var bucket = item.bucket || "focus";
    var statusBtn = el("button", "bucket-mark " + bucket + (isRead ? " read" : ""));
    statusBtn.type = "button";
    statusBtn.title = isRead ? "标记为未读" : "标记为已读";
    statusBtn.appendChild(el("span", "bucket-name", bucketLabel[bucket] || "推荐"));
    statusBtn.appendChild(el("span", "dot-sep", "·"));
    statusBtn.appendChild(el("span", "read-name", isRead ? "已读" : "未读"));
    statusBtn.addEventListener("click", function (ev) {
      ev.stopPropagation();
      var marks = loadRead();
      if (marks[id]) delete marks[id]; else marks[id] = { at: new Date().toISOString() };
      saveRead(marks);
      render(document.getElementById("heroDate").textContent);
    });
    top.insertBefore(statusBtn, top.firstChild); // 分类 + 已读标签固定在最左侧
    top.appendChild(star); // 收藏星标固定在卡片最右侧
    card.appendChild(top);

    if (isRead) card.classList.add("is-read");

    card.appendChild(el("h2", "", item.title || ""));
    card.appendChild(el("div", "one-line", item.one_line || ""));

    // 推荐理由：默认展开，可点击收起；按「标签：内容」结构化分段
    var reason = el("div", "reason visible");
    var rows = parseReason(item.reason);
    if (rows) {
      rows.forEach(function (row) {
        var line = el("div", "reason-row");
        line.appendChild(el("span", "reason-label", row.label));
        line.appendChild(el("span", "reason-text", row.text));
        reason.appendChild(line);
      });
    } else {
      reason.textContent = item.reason || "";
    }
    var reasonHead = el("div", "toggle-head", "▾ 推荐理由");
    reasonHead.addEventListener("click", function () {
      var visible = reason.classList.toggle("visible");
      reasonHead.textContent = visible ? "▾ 推荐理由" : "▸ 推荐理由";
    });
    card.appendChild(reasonHead);
    card.appendChild(reason);

    // 原文摘要：默认折叠；「翻译」按钮展开模式选择（中文 / 中英对照），译文来自推送时预生成
    if (item.abstract) {
      var abstract = el("div", "abstract", item.abstract);
      var abstractHead = el("div", "toggle-head abstract-head");
      var abstractLabel = el("span", "toggle-label", "▸ 原文摘要");
      abstractHead.appendChild(abstractLabel);
      var copyBtn = el("button", "text-copy", "复制");
      copyBtn.type = "button";
      copyBtn.title = "复制当前显示的摘要";
      copyBtn.style.display = "none";
      copyBtn.addEventListener("click", function (ev) {
        ev.stopPropagation();
        copyText(abstract.textContent || "", copyBtn);
      });
      abstractHead.appendChild(copyBtn);

      // 有预生成译文时显示「翻译」按钮
      var transBtn = null;
      var modeBar = null;
      var modeZhBtn = null;
      var modeBothBtn = null;
      var transState = { mode: "en" }; // en | zh | both
      if (item.abstract_zh) {
        transBtn = el("button", "text-copy", "翻译");
        transBtn.type = "button";
        transBtn.title = "显示中文译文";
        transBtn.style.display = "none";
        abstractHead.appendChild(transBtn);

        // 两格选择：中文 / 中英对照（上英下中）
        modeBar = el("div", "trans-mode-bar");
        modeZhBtn = el("button", "trans-mode", "中文");
        modeBothBtn = el("button", "trans-mode", "中英对照");
        modeZhBtn.type = "button";
        modeBothBtn.type = "button";
        modeBar.appendChild(modeZhBtn);
        modeBar.appendChild(modeBothBtn);

        function showMode(mode) {
          transState.mode = mode;
          abstract.innerHTML = "";
          if (mode === "en") {
            abstract.textContent = item.abstract;
          } else if (mode === "zh") {
            abstract.textContent = item.abstract_zh;
          } else {
            abstract.appendChild(el("div", "trans-en", item.abstract));
            abstract.appendChild(el("div", "trans-divider", "中文译文"));
            abstract.appendChild(el("div", "trans-zh", item.abstract_zh));
          }
          abstract.classList.add("visible");
          abstractLabel.textContent = "▾ 原文摘要";
          copyBtn.style.display = "";
          if (transBtn) transBtn.style.display = "";
          modeZhBtn.classList.toggle("active", mode === "zh");
          modeBothBtn.classList.toggle("active", mode === "both");
          modeBar.style.display = mode === "en" ? "none" : "flex";
        }
        modeZhBtn.addEventListener("click", function (ev) { ev.stopPropagation(); showMode("zh"); });
        modeBothBtn.addEventListener("click", function (ev) { ev.stopPropagation(); showMode("both"); });
        transBtn.addEventListener("click", function (ev) {
          ev.stopPropagation();
          if (transState.mode === "en") {
            showMode("zh");           // 点翻译：出现两格选择，默认显示中文
          } else {
            showMode("en");           // 再点：收回译文，恢复原文
            transBtn.textContent = "翻译";
          }
          transBtn.textContent = transState.mode === "en" ? "翻译" : "收起译文";
        });
      }

      abstractHead.addEventListener("click", function () {
        var visible = abstract.classList.toggle("visible");
        abstractLabel.textContent = visible ? "▾ 原文摘要" : "▸ 原文摘要";
        copyBtn.style.display = visible ? "" : "none";
        if (transBtn) transBtn.style.display = visible ? "" : "none";
      });
      card.appendChild(abstractHead);
      if (modeBar) card.appendChild(modeBar);
      card.appendChild(abstract);
    }

    var tags = el("div", "tags");
    (item.matched_terms || []).slice(0, 4).forEach(function (term) {
      var tag = el("a", "tag", term);
      tag.href = "search.html?q=" + encodeURIComponent(term);
      tag.title = "检索此关键词";
      tags.appendChild(tag);
    });
    card.appendChild(tags);

    var actions = el("div", "card-actions");
    var link = el("a", "source-link", "查看原文 →");
    link.href = item.url || "#";
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.addEventListener("click", function () { recordView(item); });
    actions.appendChild(link);

    if (item.doi) {
      var doiBtn = el("button", "cite-btn", "复制 DOI");
      doiBtn.type = "button";
      doiBtn.title = "复制 DOI：" + item.doi;
      doiBtn.addEventListener("click", function () { copyText(item.doi, doiBtn); });
      actions.appendChild(doiBtn);
    }
    card.appendChild(actions);
    return card;
  }

  function renderCompetition(c) {
    var card = el("article", "competition " + (c.status_type || "upcoming"));
    var head = el("div", "competition-head");
    head.appendChild(el("span", "competition-status", c.status || "赛事动态"));
    head.appendChild(el("span", "competition-period", c.period || ""));
    card.appendChild(head);

    card.appendChild(el("h3", "", c.name || ""));
    card.appendChild(el("div", "competition-org", c.organizer || ""));
    card.appendChild(el("p", "competition-detail", c.detail || ""));

    if (c.url) {
      var link = el("a", "competition-link", "查看官方信息 →");
      link.href = c.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      card.appendChild(link);
    }
    return card;
  }

  function render(date) {
    var target = history.filter(function (d) { return d.date === date; })[0];
    if (!target) target = digest;
    document.getElementById("heroDate").textContent = target.date;
    document.getElementById("heroMeta").textContent =
      "每天 10 点左右更新 · " + (target.items || []).length + " 篇推荐";
    var main = document.getElementById("cards");
    main.innerHTML = "";
    if (!target || !target.items || !target.items.length) {
      main.appendChild(el("div", "empty", "这一天还没有推荐数据。"));
      return;
    }
    var maxScore = 0;
    target.items.forEach(function (item) {
      var s = Number(item.score);
      if (isFinite(s) && s > maxScore) maxScore = s;
    });
    target.items.forEach(function (item) { main.appendChild(renderCard(item, maxScore)); });
  }

  var competitionList = document.getElementById("competitionList");
  if (competitionList) {
    if (!competitions.length) {
      competitionList.appendChild(el("div", "empty", "赛事信息即将更新。"));
    } else {
      competitions.forEach(function (c) { competitionList.appendChild(renderCompetition(c)); });
    }
  }

  var interestBtn = document.getElementById("interestBtn");
  if (interestBtn) interestBtn.href = issueUrl;

  // 检索历史：首页与检索页共用同一份本地记录
  var SEARCH_HISTORY_KEY = "virtual-cell-search-history";
  function loadSearchHistory() {
    try {
      var arr = JSON.parse(localStorage.getItem(SEARCH_HISTORY_KEY) || "[]");
      return Array.isArray(arr) ? arr : [];
    } catch (e) { return []; }
  }
  function saveSearchHistory(q) {
    q = String(q || "").trim();
    if (!q) return;
    var arr = loadSearchHistory().filter(function (x) { return x !== q; });
    arr.unshift(q);
    if (arr.length > 10) arr = arr.slice(0, 10);
    try { localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(arr)); } catch (e) { /* 忽略 */ }
  }
  var searchHistoryBox = document.getElementById("searchHistory");
  var searchFormEl = document.querySelector(".search-form");
  var searchInputEl = searchFormEl && searchFormEl.querySelector(".search-input");
  function renderSearchHistory() {
    if (!searchHistoryBox) return;
    var arr = loadSearchHistory();
    searchHistoryBox.innerHTML = "";
    searchHistoryBox.hidden = !arr.length;
    if (!arr.length) return;
    searchHistoryBox.appendChild(el("span", "search-history-label", "搜索历史"));
    arr.forEach(function (q) {
      var chip = el("button", "search-history-chip", q);
      chip.type = "button";
      chip.title = "重新检索：" + q;
      chip.addEventListener("click", function () {
        if (searchInputEl) searchInputEl.value = q;
        window.location.href = "search.html?q=" + encodeURIComponent(q);
      });
      searchHistoryBox.appendChild(chip);
    });
    var clear = el("button", "search-history-clear", "清空");
    clear.type = "button";
    clear.title = "清空搜索历史";
    clear.addEventListener("click", function () {
      try { localStorage.removeItem(SEARCH_HISTORY_KEY); } catch (e) { /* 忽略 */ }
      renderSearchHistory();
    });
    searchHistoryBox.appendChild(clear);
  }
  if (searchFormEl) {
    searchFormEl.addEventListener("submit", function () {
      if (searchInputEl) saveSearchHistory(searchInputEl.value);
    });
  }
  renderSearchHistory();

  // 深色模式切换
  var themeBtn = document.getElementById("themeBtn");
  function syncThemeBtn() {
    if (!themeBtn) return;
    var isDark = document.documentElement.getAttribute("data-theme") === "dark" ||
      (!document.documentElement.getAttribute("data-theme") &&
        window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
    themeBtn.textContent = isDark ? "☀ 浅色" : "☾ 深色";
    themeBtn.title = isDark ? "切换到浅色模式" : "切换到深色模式";
  }
  syncThemeBtn();
  if (themeBtn) {
    themeBtn.addEventListener("click", function (ev) {
      ev.preventDefault();
      var isDark = document.documentElement.getAttribute("data-theme") === "dark" ||
        (!document.documentElement.getAttribute("data-theme") &&
          window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
      var next = isDark ? "light" : "dark";
      document.documentElement.setAttribute("data-theme", next);
      try { localStorage.setItem(THEME_KEY, next); } catch (e) { /* 忽略 */ }
      syncThemeBtn();
    });
  }

  // 阅读进度：总量统计 + 每日已读热力图
  var statsTrigger = document.getElementById("statsTrigger");
  var statsPanel = document.getElementById("statsPanel");
  var statsSummary = document.getElementById("statsSummary");
  var statsHeatmap = document.getElementById("statsHeatmap");
  function renderStats() {
    if (!statsPanel || !statsSummary || !statsHeatmap) return;
    var marks = loadRead(), favs = loadFavorites(), views = loadViewHistory();
    var total = 0, readCount = 0;
    var days = [];
    history.forEach(function (day) {
      var items = day.items || [];
      var read = items.filter(function (it) { return !!marks[favoriteId(it)]; }).length;
      total += items.length; readCount += read;
      days.push({ date: day.date, total: items.length, read: read });
    });
    var pct = total ? Math.round(readCount / total * 100) : 0;
    statsSummary.innerHTML = "";
    [
      ["累计推荐", total + " 篇"],
      ["已读", readCount + " 篇（" + pct + "%）"],
      ["收藏", Object.keys(favs).length + " 篇"],
      ["浏览历史", views.length + " 篇"]
    ].forEach(function (pair) {
      var box = el("div", "stats-cell");
      box.appendChild(el("div", "stats-num", pair[1]));
      box.appendChild(el("div", "stats-key", pair[0]));
      statsSummary.appendChild(box);
    });
    statsHeatmap.innerHTML = "";
    if (!days.length) {
      statsHeatmap.appendChild(el("div", "empty", "暂无推荐数据。"));
      return;
    }
    days.forEach(function (d) {
      var ratio = d.total ? d.read / d.total : 0;
      var level = d.read === 0 ? 0 : ratio >= 1 ? 4 : ratio >= .66 ? 3 : ratio >= .34 ? 2 : 1;
      var cell = el("div", "heat-cell level-" + level);
      cell.title = d.date + "：" + d.read + " / " + d.total + " 篇已读";
      cell.appendChild(el("span", "heat-day", d.date.slice(5)));
      cell.appendChild(el("span", "heat-num", d.read + "/" + d.total));
      statsHeatmap.appendChild(cell);
    });
  }
  if (statsTrigger) {
    statsTrigger.addEventListener("click", function (ev) {
      ev.stopPropagation();
      statsPanel.hidden = !statsPanel.hidden;
      statsTrigger.textContent = statsPanel.hidden ? "阅读进度 ▸" : "阅读进度 ▾";
      if (!statsPanel.hidden) renderStats();
    });
  }
  if (statsPanel) {
    statsPanel.addEventListener("click", function (ev) { ev.stopPropagation(); });
    document.addEventListener("click", function () {
      if (statsPanel && !statsPanel.hidden) {
        statsPanel.hidden = true;
        if (statsTrigger) statsTrigger.textContent = "阅读进度 ▸";
      }
    });
  }

  // 收藏列表
  var favoritesBtn = document.getElementById("favoritesBtn");
  var favoritesSection = document.getElementById("favorites");
  var favoritesList = document.getElementById("favoritesList");
  var favoritesClose = document.getElementById("favoritesClose");
  var favGroupsBox = document.getElementById("favGroups");
  var favSearch = document.getElementById("favSearch");
  var favGroupEditor = document.getElementById("favGroupEditor");
  var favGroupInput = document.getElementById("favGroupInput");
  var cardsSection = document.getElementById("cards");
  var heroSection = document.getElementById("top");
  var activeGroup = firstGroup();
  var groupEditMode = "";

  function renderFavorites() {
    if (!favoritesList) return;
    var favs = loadFavorites();
    var groups = loadGroups();
    if (groups.indexOf(activeGroup) < 0) activeGroup = groups[0];
    favoritesList.innerHTML = "";

    if (favGroupsBox) {
      favGroupsBox.innerHTML = "";
      groups.forEach(function (g) {
        var count = Object.keys(favs).filter(function (k) { return (favs[k].group || firstGroup()) === g; }).length;
        var chip = el("div", "fav-group-chip" + (g === activeGroup ? " active" : ""));
        chip.setAttribute("role", "button");
        chip.tabIndex = 0;
        chip.appendChild(el("span", "fav-group-name", g + " (" + count + ")"));

        if (g === activeGroup) {
          var tools = el("span", "fav-group-tools");
          var rename = el("button", "fav-group-icon rename", "✎");
          rename.type = "button";
          rename.title = "重命名分组";
          rename.addEventListener("click", function (ev) {
            ev.stopPropagation();
            openGroupEditor("rename");
          });
          var del = el("button", "fav-group-icon delete", "×");
          del.type = "button";
          var isFirst = g === firstGroup();
          del.title = isFirst ? "最后一个分组不能删除" : "删除分组";
          del.disabled = isFirst;
          del.addEventListener("click", function (ev) {
            ev.stopPropagation();
            if (isFirst) { alert("最后一个分组不能删除"); return; }
            deleteGroup(g);
          });
          tools.appendChild(rename);
          tools.appendChild(del);
          chip.appendChild(tools);
        }

        var select = function () {
          if (activeGroup === g) return;
          activeGroup = g;
          renderFavorites();
        };
        chip.addEventListener("click", select);
        chip.addEventListener("keydown", function (ev) {
          if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); select(); }
        });
        favGroupsBox.appendChild(chip);
      });
      var addChip = el("div", "fav-group-chip fav-group-add", "＋");
      addChip.setAttribute("role", "button");
      addChip.tabIndex = 0;
      addChip.title = "新建分组";
      var addGroup = function () { openGroupEditor("add"); };
      addChip.addEventListener("click", function (ev) { ev.stopPropagation(); addGroup(); });
      addChip.addEventListener("keydown", function (ev) {
        if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); ev.stopPropagation(); addGroup(); }
      });
      favGroupsBox.appendChild(addChip);
    }

    var query = (favSearch && favSearch.value || "").trim().toLowerCase();
    var keys = Object.keys(favs).reverse().filter(function (k) {
      if ((favs[k].group || firstGroup()) !== activeGroup) return false;
      if (!query) return true;
      var entry = favs[k];
      return [entry.title, entry.reason, entry.date, entry.url].some(function (v) {
        return String(v || "").toLowerCase().indexOf(query) >= 0;
      });
    });
    if (!keys.length) {
      favoritesList.appendChild(el("div", "empty", query
        ? "这个分组里没有匹配的收藏。"
        : "这个分组还没有收藏。点击文献卡片右上角的 ☆ 收藏，或用检索页的勾选框收藏。"));
      return;
    }
    keys.forEach(function (key) {
      var entry = favs[key];
      var card = el("article", "favorite-item");

      // 右上角收藏星标：已收藏状态，点击即取消收藏
      var star = el("button", "fav-star fav-item-star saved", "★");
      star.type = "button";
      star.title = "取消收藏";
      star.setAttribute("aria-label", "取消收藏");
      star.addEventListener("click", function () {
        var current = loadFavorites();
        delete current[key];
        saveFavorites(current);
        renderFavorites();
        var hd = document.getElementById("heroDate");
        if (hd) render(hd.textContent);
      });
      card.appendChild(star);

      // 标题上方：期刊与发表日期（老收藏从历史记录里补）
      var metaItem = null;
      history.some(function (day) {
        return (day.items || []).some(function (x) {
          if (favoriteId(x) === key) { metaItem = x; return true; }
          return false;
        });
      });
      var journal = entry.journal || (metaItem && metaItem.journal) || "";
      var published = entry.published || (metaItem && metaItem.published) || "";
      var metaText = [journal, published].filter(Boolean).join(" · ");
      if (metaText) card.appendChild(el("div", "fav-date", metaText));

      card.appendChild(el("h3", "", entry.title || ""));
      if (entry.reason) card.appendChild(el("div", "fav-reason", "收藏理由：" + entry.reason));
      if (entry.url) {
        var link = el("a", "source-link", "查看原文 →");
        link.href = entry.url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        card.appendChild(link);
      }
      var footer = el("div", "fav-card-footer");
      var moveRow = el("div", "fav-move-row");
      moveRow.appendChild(el("span", "fav-date", "移动到："));
      var move = document.createElement("select");
      move.className = "fav-move";
      groups.forEach(function (g) {
        var opt = document.createElement("option");
        opt.value = g; opt.textContent = g;
        move.appendChild(opt);
      });
      move.value = entry.group || firstGroup();
      move.addEventListener("change", function () {
        var current = loadFavorites();
        if (current[key]) { current[key].group = move.value; saveFavorites(current); }
        renderFavorites();
      });
      moveRow.appendChild(move);
      footer.appendChild(moveRow);
      // 右下角：收藏时间
      footer.appendChild(el("span", "fav-saved-at", "收藏于：" + formatSavedDate(entry.saved_at || entry.date)));
      card.appendChild(footer);
      favoritesList.appendChild(card);
    });
  }

  function deleteGroup(name) {
    var target = firstGroup();
    if (name === target) { alert("最后一个分组不能删除"); return; }
    var favs = loadFavorites();
    var affected = Object.keys(favs).filter(function (k) {
      return (favs[k].group || target) === name;
    });
    var message = affected.length
      ? "分组「" + name + "」里有 " + affected.length + " 篇收藏。删除后这些收藏会移回「" + target + "」，确定吗？"
      : "确定删除分组「" + name + "」吗？";
    if (!window.confirm(message)) return;
    var groups = loadGroups().filter(function (g) { return g !== name; });
    if (!groups.length) groups = [target];
    affected.forEach(function (k) { favs[k].group = target; });
    saveFavorites(favs);
    saveGroups(groups);
    activeGroup = target;
    renderFavorites();
    render(document.getElementById("heroDate").textContent);
  }

  function openGroupEditor(mode) {
    groupEditMode = mode;
    if (!favGroupEditor || !favGroupInput) return;
    var anchor = favGroupsBox && favGroupsBox.querySelector(".fav-group-chip.active");
    if (!anchor && favGroupsBox) anchor = favGroupsBox.querySelector(".fav-group-add");
    if (anchor) {
      var rect = anchor.getBoundingClientRect();
      var left = Math.max(8, Math.min(rect.left, window.innerWidth - 320));
      favGroupEditor.style.left = left + "px";
      favGroupEditor.style.top = (rect.bottom + 6) + "px";
    }
    favGroupEditor.hidden = false;
    favGroupInput.value = mode === "rename" ? activeGroup : "";
    favGroupInput.placeholder = mode === "rename" ? "输入新名称" : "输入分组名称";
    favGroupInput.focus();
  }
  function closeGroupEditor() {
    groupEditMode = "";
    if (favGroupEditor) favGroupEditor.hidden = true;
  }
  function commitGroup() {
    if (!favGroupInput) return;
    var name = favGroupInput.value.trim();
    if (!name) { favGroupInput.focus(); return; }
    var groups = loadGroups();
    if (groupEditMode === "add") {
      if (groups.indexOf(name) < 0) { groups.push(name); saveGroups(groups); }
      activeGroup = name;
    } else if (groupEditMode === "rename") {
      if (name === activeGroup) { closeGroupEditor(); return; }
      if (groups.indexOf(name) >= 0) {
        favGroupInput.value = "";
        favGroupInput.placeholder = "名称已存在，换一个";
        return;
      }
      var oldName = activeGroup;
      groups[groups.indexOf(oldName)] = name;
      saveGroups(groups);
      var favs = loadFavorites();
      Object.keys(favs).forEach(function (k) {
        if (!favs[k].group || favs[k].group === oldName) favs[k].group = name;
      });
      saveFavorites(favs);
      activeGroup = name;
    }
    closeGroupEditor();
    renderFavorites();
  }
  if (favSearch) favSearch.addEventListener("input", renderFavorites);
  var favSearchBtn = document.getElementById("favSearchBtn");
  if (favSearchBtn) {
    favSearchBtn.addEventListener("click", function () {
      if (favSearch) favSearch.blur();
      renderFavorites();
    });
  }
  if (document.getElementById("favGroupOk")) {
    document.getElementById("favGroupOk").addEventListener("click", commitGroup);
  }
  if (document.getElementById("favGroupCancel")) {
    document.getElementById("favGroupCancel").addEventListener("click", closeGroupEditor);
  }
  if (favGroupInput) {
    favGroupInput.addEventListener("keydown", function (ev) {
      if (ev.key === "Enter") { ev.preventDefault(); commitGroup(); }
      if (ev.key === "Escape") closeGroupEditor();
    });
  }
  document.addEventListener("click", function (ev) {
    if (!favGroupEditor || favGroupEditor.hidden) return;
    if (favGroupEditor.contains(ev.target)) return;
    if (ev.target.closest && ev.target.closest(".fav-group-chip")) return;
    closeGroupEditor();
  });
  window.addEventListener("resize", closeGroupEditor);
  function showToday() {
    if (favoritesSection) favoritesSection.hidden = true;
    var historySection = document.getElementById("viewHistory");
    if (historySection) historySection.hidden = true;
    if (cardsSection) cardsSection.hidden = false;
    if (heroSection) heroSection.hidden = false;
    var comp = document.getElementById("competitions");
    if (comp) comp.hidden = false;
    window.scrollTo(0, 0);
  }
  var todayLinks = document.querySelectorAll('a[href="#top"]');
  for (var i = 0; i < todayLinks.length; i++) {
    todayLinks[i].addEventListener("click", function (ev) {
      ev.preventDefault();
      showToday();
    });
  }
  var compLinks = document.querySelectorAll('a[href="#competitions"]');
  for (var j = 0; j < compLinks.length; j++) {
    compLinks[j].addEventListener("click", function (ev) {
      ev.preventDefault();
      showToday();
      var comp = document.getElementById("competitions");
      if (comp) comp.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }
  function showOnlySection(section) {
    if (favoritesSection) favoritesSection.hidden = section !== "favorites";
    var historySection = document.getElementById("viewHistory");
    if (historySection) historySection.hidden = section !== "history";
    if (cardsSection) cardsSection.hidden = !!section;
    if (heroSection) heroSection.hidden = !!section;
    var comp = document.getElementById("competitions");
    if (comp) comp.hidden = !!section;
    window.scrollTo(0, 0);
  }
  if (favoritesBtn) {
    favoritesBtn.addEventListener("click", function (ev) {
      ev.preventDefault();
      showOnlySection("favorites");
      renderFavorites();
    });
  }
  if (favoritesClose) {
    favoritesClose.addEventListener("click", showToday);
  }

  // 浏览历史列表
  var viewHistoryBtn = document.getElementById("viewHistoryBtn");
  var viewHistoryList = document.getElementById("viewHistoryList");
  var viewHistoryClose = document.getElementById("viewHistoryClose");
  function renderViewHistory() {
    if (!viewHistoryList) return;
    viewHistoryList.innerHTML = "";
    var arr = loadViewHistory();
    if (!arr.length) {
      viewHistoryList.appendChild(el("div", "empty", "还没有历史记录。点击文献的「查看原文」后会出现在这里。"));
      return;
    }
    var favs = loadFavorites();
    arr.forEach(function (entry) {
      var card = el("article", "favorite-item view-history-item");
      var star = el("button", "fav-star fav-item-star" + (favs[entry.id] ? " saved" : ""), favs[entry.id] ? "★" : "☆");
      star.type = "button";
      star.title = favs[entry.id] ? "取消收藏" : "收藏";
      star.setAttribute("aria-label", star.title);
      star.addEventListener("click", function () {
        var current = loadFavorites();
        if (current[entry.id]) delete current[entry.id];
        else {
          var srcItem = null;
          history.some(function (day) {
            return (day.items || []).some(function (x) { if (favoriteId(x) === entry.id) { srcItem = x; return true; } return false; });
          });
          current[entry.id] = {
            title: entry.title, url: entry.url, reason: "", group: firstGroup(),
            journal: entry.journal, published: entry.published,
            date: "", saved_at: new Date().toISOString()
          };
          if (srcItem) {
            current[entry.id].journal = srcItem.journal || entry.journal;
            current[entry.id].published = srcItem.published || entry.published;
          }
        }
        saveFavorites(current);
        renderViewHistory();
      });
      card.appendChild(star);
      var metaText = [entry.journal, entry.published].filter(Boolean).join(" · ");
      if (metaText) card.appendChild(el("div", "fav-date", metaText));
      card.appendChild(el("h3", "", entry.title || ""));
      var footer = el("div", "fav-card-footer");
      if (entry.url) {
        var link = el("a", "source-link", "查看原文 →");
        link.href = entry.url; link.target = "_blank"; link.rel = "noopener noreferrer";
        link.addEventListener("click", function () { recordView(entry); });
        footer.appendChild(link);
      }
      footer.appendChild(el("span", "fav-saved-at", "浏览于：" + formatViewTime(entry.at)));
      card.appendChild(footer);
      viewHistoryList.appendChild(card);
    });
  }
  if (viewHistoryBtn) {
    viewHistoryBtn.addEventListener("click", function (ev) {
      ev.preventDefault();
      showOnlySection("history");
      renderViewHistory();
    });
  }
  if (viewHistoryClose) viewHistoryClose.addEventListener("click", showToday);
  function openFromHash() {
    var h = window.location.hash || "";
    if (h === "#viewHistory") { showOnlySection("history"); renderViewHistory(); }
    else if (h === "#favorites") { showOnlySection("favorites"); renderFavorites(); }
  }
  window.addEventListener("hashchange", openFromHash);
  openFromHash();

  // 日历：有日报的日期显示圆点并可点击，其余留空
  var available = {};
  history.forEach(function (d) { available[d.date] = d; });
  var calendar = document.getElementById("calGrid");
  var calTitle = document.getElementById("calTitle");
  var today = new Date();
  var view = digest && digest.date
    ? new Date(digest.date + "T00:00:00")
    : new Date(today.getFullYear(), today.getMonth(), 1);
  var currentDate = digest && digest.date;

  function dateKey(y, m, d) {
    return y + "-" + String(m + 1).padStart(2, "0") + "-" + String(d).padStart(2, "0");
  }

  function isFuture(y, m, d) {
    var t = new Date(y, m, d);
    var now = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    return t > now;
  }

  function renderCalendar() {
    var y = view.getFullYear();
    var m = view.getMonth();
    calTitle.textContent = y + " 年 " + (m + 1) + " 月";
    calendar.innerHTML = "";

    var firstDay = new Date(y, m, 1).getDay(); // 0=周日
    var offset = (firstDay + 6) % 7; // 周一为第一列
    var daysInMonth = new Date(y, m + 1, 0).getDate();
    var i;

    for (i = 0; i < offset; i++) {
      calendar.appendChild(el("div", "cal-cell cal-empty"));
    }
    for (i = 1; i <= daysInMonth; i++) {
      var key = dateKey(y, m, i);
      var hasData = !!available[key];
      var cell = el("div", "cal-cell" + (hasData ? " has-data" : "") + (key === currentDate ? " selected" : ""));
      cell.appendChild(el("span", "cal-day", String(i)));
      if (hasData) {
        cell.appendChild(el("span", "cal-dot"));
        cell.title = key + " · " + (available[key].items || []).length + " 篇推荐";
        (function (date, k) {
          cell.addEventListener("click", function (event) {
            event.stopPropagation();
            currentDate = k;
            render(date);
            renderCalendar();
            window.scrollTo({ top: 0, behavior: "smooth" });
          });
        })(key, key);
      }
      calendar.appendChild(cell);
    }
  }

  document.getElementById("prevMonth").addEventListener("click", function () {
    view = new Date(view.getFullYear(), view.getMonth() - 1, 1);
    renderCalendar();
  });
  document.getElementById("nextMonth").addEventListener("click", function () {
    view = new Date(view.getFullYear(), view.getMonth() + 1, 1);
    renderCalendar();
  });

  renderCalendar();
  render(digest && digest.date);
})();
