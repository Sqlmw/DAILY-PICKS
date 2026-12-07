(function () {
  var digest = window.__DIGEST__ || null;
  var history = window.__HISTORY__ || [];
  var issueUrl = window.__ISSUE_URL__ || "#";
  var competitions = window.__COMPETITIONS__ || [];
  var journalIf = window.__JOURNAL_IF__ || {};

  var bucketLabel = { focus: "当前关注", adjacent: "邻近探索", serendipity: "发散推荐" };

  // 视图状态：刷新后停留在原来的页面
  var VIEW_KEY = "virtual-cell-view";
  var DATE_KEY = "virtual-cell-date";
  var FONT_KEY = "virtual-cell-font";
  var SCROLL_KEY = "virtual-cell-scroll";
  function getSaved(key, fallback) {
    try { return localStorage.getItem(key) || fallback; } catch (e) { return fallback; }
  }
  function setSaved(key, value) {
    try { localStorage.setItem(key, value); } catch (e) { /* 隐私模式忽略 */ }
  }
  function journalIfValue(journal) {
    if (!journal) return "";
    var name = journal.toLowerCase().replace(/\s*\(.*?\)\s*/g, " ").trim();
    if (journalIf[name] !== undefined) return journalIf[name];
    var match = Object.keys(journalIf).filter(function (k) { return name.indexOf(k) >= 0; });
    return match.length ? journalIf[match[0]] : "";
  }

  // 收藏：仅保存在本机浏览器，不上传，支持导出备份
  var FAV_KEY = "virtual-cell-favorites";
  function loadFavorites() {
    try { return JSON.parse(localStorage.getItem(FAV_KEY) || "{}") || {}; }
    catch (e) { return {}; }
  }
  function saveFavorites(favs) { localStorage.setItem(FAV_KEY, JSON.stringify(favs)); }
  function favoriteId(item) { return item.uid || item.doi || item.url || item.title; }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  // 收藏悬浮窗：输入框右下角勾=完成收藏（理由可填可不填），叉=取消收藏
  function openFavoriteDialog(item, anchor, onDone) {
    var favs = loadFavorites();
    var id = favoriteId(item);
    var existing = favs[id] || {};
    var pop = el("div", "fav-popover");
    pop.appendChild(el("div", "fav-popover-title", "收藏这篇文献"));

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

  function renderCard(item) {
    var card = el("article", "card " + (item.bucket || "focus"));
    var favs = loadFavorites();
    var id = favoriteId(item);
    var isFav = !!favs[id];

    var top = el("div", "card-top");
    top.appendChild(el("span", "badge", bucketLabel[item.bucket] || "推荐"));
    var ifValue = journalIfValue(item.journal);
    var journalText = (item.journal || "") + (ifValue !== "" ? "（IF " + ifValue + "）" : "");
    top.appendChild(el("span", "meta", journalText + " · " + (item.published || "")));
    var star = el("button", "fav-star" + (isFav ? " saved" : ""), isFav ? "★" : "☆");
    star.type = "button";
    star.title = isFav ? "取消收藏" : "收藏";
    star.setAttribute("aria-label", star.title);
    top.appendChild(star);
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
    card.appendChild(top);

    card.appendChild(el("h2", "", item.title || ""));
    card.appendChild(el("div", "one-line", item.one_line || ""));

    // 推荐理由：默认展开，可点击收起
    var reason = el("div", "reason", item.reason || "");
    reason.classList.add("visible");
    var reasonHead = el("div", "toggle-head", "▾ 推荐理由");
    reasonHead.addEventListener("click", function () {
      var visible = reason.classList.toggle("visible");
      reasonHead.textContent = visible ? "▾ 推荐理由" : "▸ 推荐理由";
    });
    card.appendChild(reasonHead);
    card.appendChild(reason);

    // 原文摘要：默认折叠，点击展开
    if (item.abstract) {
      var abstract = el("div", "abstract", item.abstract);
      var abstractHead = el("div", "toggle-head abstract-head", "▸ 原文摘要");
      abstractHead.addEventListener("click", function () {
        var visible = abstract.classList.toggle("visible");
        abstractHead.textContent = visible ? "▾ 原文摘要" : "▸ 原文摘要";
      });
      card.appendChild(abstractHead);
      card.appendChild(abstract);
    }

    var tags = el("div", "tags");
    (item.matched_terms || []).slice(0, 4).forEach(function (term) {
      tags.appendChild(el("span", "tag", term));
    });
    card.appendChild(tags);

    var link = el("a", "source-link", item.doi ? "查看原文（" + item.doi + "）→" : "查看原文 →");
    link.href = item.url || "#";
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    card.appendChild(link);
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
      "每天 10:00 更新 · " + (target.items || []).length + " 篇推荐";
    var main = document.getElementById("cards");
    main.innerHTML = "";
    if (!target || !target.items || !target.items.length) {
      main.appendChild(el("div", "empty", "这一天还没有推荐数据。"));
      return;
    }
    target.items.forEach(function (item) { main.appendChild(renderCard(item)); });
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

  // 视图切换：今日 / 赛事 回首页，收藏单独显示
  function showView(view) {
    var fav = view === "favorites";
    var favorites = document.getElementById("favorites");
    var cards = document.getElementById("cards");
    var hero = document.getElementById("top");
    var comp = document.getElementById("competitions");
    if (favorites) favorites.hidden = !fav;
    if (cards) cards.hidden = fav;
    if (hero) hero.hidden = fav;
    if (comp) comp.hidden = fav;
    setSaved(VIEW_KEY, view);
    if (fav) renderFavorites();
  }
  function goTop() { window.scrollTo({ top: 0, behavior: "smooth" }); }

  var todayBtn = document.getElementById("todayBtn");
  if (todayBtn) {
    todayBtn.addEventListener("click", function (ev) {
      ev.preventDefault();
      showView("home");
      goTop();
    });
  }
  var competitionsBtn = document.getElementById("competitionsBtn");
  if (competitionsBtn) {
    competitionsBtn.addEventListener("click", function (ev) {
      ev.preventDefault();
      showView("home");
      setTimeout(function () {
        var target = document.getElementById("competitions");
        if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 0);
    });
  }

  // 设置面板：字体大小 + 修改兴趣
  var settingsBtn = document.getElementById("settingsBtn");
  var settingsPopover = document.getElementById("settingsPopover");
  var settingsWrap = document.getElementById("settingsWrap");
  var FONT_SCALE = { small: 0.9, normal: 1, large: 1.12 };
  function applyFont(level) {
    document.body.style.zoom = FONT_SCALE[level] || 1;
    setSaved(FONT_KEY, level);
    var buttons = document.querySelectorAll(".font-choices button");
    for (var i = 0; i < buttons.length; i++) {
      buttons[i].classList.toggle("active", buttons[i].getAttribute("data-font") === level);
    }
  }
  function closeSettings() {
    if (settingsPopover) settingsPopover.classList.remove("open");
    if (settingsBtn) settingsBtn.setAttribute("aria-expanded", "false");
  }
  if (settingsBtn) {
    settingsBtn.addEventListener("click", function (ev) {
      ev.stopPropagation();
      var open = settingsPopover.classList.toggle("open");
      settingsBtn.setAttribute("aria-expanded", open ? "true" : "false");
    });
  }
  var fontButtons = document.querySelectorAll(".font-choices button");
  for (var fi = 0; fi < fontButtons.length; fi++) {
    fontButtons[fi].addEventListener("click", function () {
      applyFont(this.getAttribute("data-font"));
    });
  }
  document.addEventListener("mousedown", function (ev) {
    if (settingsWrap && !settingsWrap.contains(ev.target)) closeSettings();
  });
  document.addEventListener("keydown", function (ev) {
    if (ev.key === "Escape") closeSettings();
  });
  applyFont(getSaved(FONT_KEY, "normal"));

  // 收藏列表
  var favoritesBtn = document.getElementById("favoritesBtn");
  var favoritesSection = document.getElementById("favorites");
  var favoritesList = document.getElementById("favoritesList");
  var favoritesClose = document.getElementById("favoritesClose");
  var cardsSection = document.getElementById("cards");
  var heroSection = document.getElementById("top");

  function renderFavorites() {
    if (!favoritesList) return;
    favoritesList.innerHTML = "";
    var favs = loadFavorites();
    var keys = Object.keys(favs).reverse();
    if (!keys.length) {
      favoritesList.appendChild(el("div", "empty", "还没有收藏。点击文献卡片右上角的 ☆ 收藏。"));
      return;
    }
    keys.forEach(function (key) {
      var entry = favs[key];
      var card = el("article", "favorite-item");
      card.appendChild(el("div", "fav-date", entry.date || ""));
      card.appendChild(el("h3", "", entry.title || ""));
      if (entry.reason) card.appendChild(el("div", "fav-reason", "收藏理由：" + entry.reason));
      if (entry.url) {
        var link = el("a", "source-link", "查看原文 →");
        link.href = entry.url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        card.appendChild(link);
      }
      var remove = el("button", "fav-remove", "取消收藏");
      remove.type = "button";
      remove.addEventListener("click", function () {
        var current = loadFavorites();
        delete current[key];
        saveFavorites(current);
        renderFavorites();
        render(document.getElementById("heroDate").textContent);
      });
      card.appendChild(remove);
      favoritesList.appendChild(card);
    });
  }
  if (favoritesBtn) {
    favoritesBtn.addEventListener("click", function (ev) {
      ev.preventDefault();
      showView("favorites");
      goTop();
    });
  }
  if (favoritesClose) {
    favoritesClose.addEventListener("click", function () {
      showView("home");
      goTop();
    });
  }

  // 日历：有日报的日期显示圆点并可点击，其余留空
  var available = {};
  history.forEach(function (d) { available[d.date] = d; });
  var calendar = document.getElementById("calGrid");
  var calTitle = document.getElementById("calTitle");
  var popover = document.getElementById("calendarPopover");
  var dateTrigger = document.getElementById("dateTrigger");
  var dateLabel = document.getElementById("dateLabel");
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
            dateLabel.textContent = date;
            setSaved(DATE_KEY, k);
            render(date);
            renderCalendar();
            closePopover();
          });
        })(key, key);
      }
      calendar.appendChild(cell);
    }
  }

  function openPopover() {
    popover.classList.add("open");
    dateTrigger.setAttribute("aria-expanded", "true");
  }
  function closePopover() {
    popover.classList.remove("open");
    dateTrigger.setAttribute("aria-expanded", "false");
  }

  dateTrigger.addEventListener("click", function (event) {
    event.stopPropagation();
    if (popover.classList.contains("open")) closePopover(); else openPopover();
  });
  document.getElementById("prevMonth").addEventListener("click", function (event) {
    event.stopPropagation();
    view = new Date(view.getFullYear(), view.getMonth() - 1, 1);
    renderCalendar();
  });
  document.getElementById("nextMonth").addEventListener("click", function (event) {
    event.stopPropagation();
    view = new Date(view.getFullYear(), view.getMonth() + 1, 1);
    renderCalendar();
  });
  popover.addEventListener("click", function (event) { event.stopPropagation(); });
  document.addEventListener("click", closePopover);
  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape") closePopover();
  });

  renderCalendar();

  // 恢复上次停留的页面、日期与滚动位置
  var savedView = getSaved(VIEW_KEY, "home");
  var savedDate = getSaved(DATE_KEY, "");
  if (savedDate && available[savedDate]) {
    currentDate = savedDate;
    dateLabel.textContent = savedDate;
  }
  if (digest && digest.date && !getSaved(DATE_KEY, "")) setSaved(DATE_KEY, digest.date);
  showView(savedView);
  render(currentDate || (digest && digest.date));

  try {
    var savedScroll = parseInt(sessionStorage.getItem(SCROLL_KEY) || "0", 10) || 0;
    if (savedScroll > 0) {
      setTimeout(function () { window.scrollTo(0, savedScroll); }, 80);
    }
  } catch (e) { /* 隐私模式忽略 */ }
  window.addEventListener("beforeunload", function () {
    try { sessionStorage.setItem(SCROLL_KEY, String(window.scrollY)); } catch (e) { /* 忽略 */ }
  });
})();
