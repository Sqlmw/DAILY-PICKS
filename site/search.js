(function () {
  var form = document.getElementById("searchForm");
  var input = document.getElementById("searchInput");
  var statusBox = document.getElementById("searchStatus");
  var resultsBox = document.getElementById("searchResults");
  var issueBtn = document.getElementById("interestBtn");
  if (issueBtn && window.__ISSUE_URL__) issueBtn.href = window.__ISSUE_URL__;

  // 检索历史：与首页共用同一份本地记录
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
  // 浏览历史：点击原文链接时记录，与首页共用同一份本地记录
  var VIEW_KEY = "virtual-cell-view-history";
  function loadViewHistory() {
    try {
      var arr = JSON.parse(localStorage.getItem(VIEW_KEY) || "[]");
      return Array.isArray(arr) ? arr : [];
    } catch (e) { return []; }
  }
  function recordView(item) {
    var id = item.uid || item.doi || (item.links[0] && item.links[0].url) || item.title;
    if (!id) return;
    var arr = loadViewHistory().filter(function (x) { return x.id !== id; });
    arr.unshift({
      id: id, title: item.title || "",
      url: (item.links[0] && item.links[0].url) || "",
      journal: item.journal || "", published: item.published || item.year || "",
      doi: item.doi || "", at: new Date().toISOString()
    });
    if (arr.length > 100) arr = arr.slice(0, 100);
    try { localStorage.setItem(VIEW_KEY, JSON.stringify(arr)); } catch (e) { /* 忽略 */ }
  }

  var historyBox = document.getElementById("searchHistory");
  function renderSearchHistory() {
    if (!historyBox) return;
    var arr = loadSearchHistory();
    historyBox.innerHTML = "";
    historyBox.hidden = !arr.length;
    if (!arr.length) return;
    var label = document.createElement("span");
    label.className = "search-history-label";
    label.textContent = "搜索历史";
    historyBox.appendChild(label);
    arr.forEach(function (q) {
      var chip = document.createElement("button");
      chip.type = "button";
      chip.className = "search-history-chip";
      chip.textContent = q;
      chip.title = "重新检索：" + q;
      chip.addEventListener("click", function () { input.value = q; run(q); });
      historyBox.appendChild(chip);
    });
    var clear = document.createElement("button");
    clear.type = "button";
    clear.className = "search-history-clear";
    clear.textContent = "清空";
    clear.title = "清空搜索历史";
    clear.addEventListener("click", function () {
      try { localStorage.removeItem(SEARCH_HISTORY_KEY); } catch (e) { /* 忽略 */ }
      renderSearchHistory();
    });
    historyBox.appendChild(clear);
  }

  // 深色模式：与首页共用同一份本地偏好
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
  var themeBtn = document.getElementById("themeBtn");
  function syncThemeBtn() {
    if (!themeBtn) return;
    var isDark = document.documentElement.getAttribute("data-theme") === "dark" ||
      (!document.documentElement.getAttribute("data-theme") &&
        window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
    themeBtn.textContent = isDark ? "☀ 浅色" : "☾ 深色";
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

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function escapeHtml(s) {
    return String(s || "").replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function escapeReg(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function highlight(text, query) {
    var safe = escapeHtml(text);
    if (!query) return safe;
    var terms = [];
    if (/^10\.\d{4,9}\//i.test(query)) {
      terms = [query];
    } else {
      terms = query.split(/[\s,，、]+/).filter(function (t) { return t.length >= 2; }).slice(0, 8);
    }
    terms.forEach(function (term) {
      try {
        safe = safe.replace(new RegExp("(" + escapeReg(escapeHtml(term)) + ")", "gi"), '<em class="hl">$1</em>');
      } catch (e) { /* 忽略非法正则 */ }
    });
    return safe;
  }

  function isDoi(q) { return /^10\.\d{4,9}\/\S+$/i.test(q.trim()); }

  // 统一 DOI：去掉 https://doi.org/ 前缀、首尾空白、大小写、结尾标点
  function normDoi(d) {
    return String(d || "").trim().toLowerCase()
      .replace(/^https?:\/\/(dx\.)?doi\.org\//i, "")
      .replace(/^doi:\s*/i, "")
      .replace(/[.,;)\]]+$/, "");
  }

  function fetchJson(url, timeout, attempt) {
    attempt = attempt || 0;
    return new Promise(function (resolve, reject) {
      var done = false;
      var timer = setTimeout(function () {
        if (!done) { done = true; reject(new Error("超时")); }
      }, timeout || 9000);
      fetch(url, { headers: { "Accept": "application/json" } })
        .then(function (r) {
          if (r.status === 429 && attempt < 1) throw { retry: true };
          if (!r.ok) throw new Error("HTTP " + r.status);
          return r.json();
        })
        .then(function (data) { if (!done) { done = true; clearTimeout(timer); resolve(data); } })
        .catch(function (e) {
          if (done) return;
          done = true; clearTimeout(timer);
          if (e && e.retry) {
            setTimeout(function () {
              fetchJson(url, timeout, attempt + 1).then(resolve, reject);
            }, 500);
          } else {
            reject(e);
          }
        });
    });
  }

  // Europe PMC：先用 lite 快速取列表（0.2s），摘要另行按条补，避免 core 全量 20s+
  function searchEuropePmc(q) {
    var query = isDoi(q) ? "DOI:" + q : 'TITLE:"' + q + '" OR "' + q + '"';
    var url = "https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=" +
      encodeURIComponent(query) + "&format=json&pageSize=12&sort_cited:y";
    return fetchJson(url).then(function (data) {
      return ((data.resultList || {}).result || []).map(function (r) {
        var names = [];
        if (r.authorString) names = r.authorString.replace(/\.$/, "").split(/,\s*/).filter(Boolean);
        return {
          uid: normDoi(r.doi) || ("epmc:" + r.source + ":" + r.id),
          title: (r.title || "").replace(/<[^>]+>/g, "").replace(/\.$/, ""),
          authors: names,
          authorString: r.authorString || "",
          journal: r.journalTitle || "",
          year: r.pubYear || "",
          volume: r.journalVolume || "",
          issue: r.issue || "",
          pages: r.pageInfo || "",
          issn: r.journalIssn || "",
          doi: normDoi(r.doi),
          abstract: "",
          type: /preprint/i.test(r.pubType || "") ? "preprint" : "journal",
          oa: r.isOpenAccess === "Y" || r.inPMC === "Y",
          platform: "Europe PMC",
          pmid: r.pmid || "",
          pmcid: r.pmcid || "",
          links: buildLinks({ doi: r.doi, pmid: r.pmid, pmcid: r.pmcid })
        };
      });
    });
  }

  // 按 PMID 批量补 Europe PMC 摘要（core 单条查询很快）
  function fillEpmcAbstracts(items) {
    var need = items.filter(function (x) { return !x.abstract && x.pmid; }).slice(0, 10);
    if (!need.length) return Promise.resolve();
    var query = need.map(function (x) { return "EXT_ID:" + x.pmid; }).join(" OR ");
    var url = "https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=" +
      encodeURIComponent(query) + "&format=json&pageSize=10&resultType=core";
    return fetchJson(url, 9000).then(function (data) {
      var byPmid = {};
      (((data.resultList || {}).result) || []).forEach(function (r) {
        if (r.abstractText) byPmid[String(r.pmid)] = String(r.abstractText).replace(/<[^>]+>/g, "");
      });
      need.forEach(function (x) { if (byPmid[String(x.pmid)]) x.abstract = byPmid[String(x.pmid)]; });
    }).catch(function () { /* 摘要补不到不影响结果 */ });
  }

  // OpenAlex：覆盖 arXiv / bioRxiv / medRxiv / 期刊
  function searchOpenAlex(q) {
    var url = "https://api.openalex.org/works?per-page=15&mailto=virtualcell@example.com&";
    url += isDoi(q) ? "filter=doi:" + encodeURIComponent(q) : "search=" + encodeURIComponent(q);
    return fetchJson(url).then(function (data) {
      return (data.results || []).map(function (w) {
        var inv = w.abstract_inverted_index;
        var abstract = "";
        if (inv) {
          var words = [];
          Object.keys(inv).forEach(function (word) {
            (inv[word] || []).forEach(function (pos) { words[pos] = word; });
          });
          abstract = words.filter(Boolean).join(" ");
        }
        var src = ((w.primary_location || {}).source || {});
        var authors = (w.authorships || []).map(function (a) { return (a.author || {}).display_name; }).filter(Boolean);
        var ids = w.ids || {};
        return {
          uid: normDoi(w.doi) || (ids.openalex || w.id || "").toLowerCase(),
          title: (w.display_name || w.title || ""),
          authors: authors,
          authorString: authors.join(", "),
          journal: src.display_name || "",
          year: w.publication_year || "",
          volume: w.biblio && w.biblio.volume || "",
          issue: w.biblio && w.biblio.issue || "",
          pages: w.biblio && w.biblio.first_page ? (w.biblio.first_page + (w.biblio.last_page ? "-" + w.biblio.last_page : "")) : "",
          issn: (src.issn_l || ""),
          doi: normDoi(w.doi),
          abstract: abstract,
          type: w.type === "preprint" ? "preprint" : "journal",
          oa: !!(w.open_access && w.open_access.is_oa),
          platform: "OpenAlex",
          links: buildLinks({ doi: w.doi, url: (w.primary_location || {}).landing_page_url || ids.doi })
        };
      });
    });
  }

  // Crossref：DOI 权威元数据；标题查询用 query.bibliographic，限制条数
  function searchCrossref(q) {
    var url;
    if (isDoi(q)) {
      url = "https://api.crossref.org/works/" + encodeURIComponent(q);
    } else {
      url = "https://api.crossref.org/works?query.bibliographic=" + encodeURIComponent(q) +
        "&rows=12&select=DOI,title,author,container-title,published,volume,issue,page,ISSN,abstract,type,URL,link";
    }
    return fetchJson(url).then(function (data) {
      var raw = isDoi(q) ? (data.message ? [data.message] : []) : ((data.message || {}).items || []);
      return raw.map(function (m) {
        var authors = (m.author || []).map(function (a) { return [a.given, a.family].filter(Boolean).join(" "); }).filter(Boolean);
        var dt = m.published && m.published["date-parts"] && m.published["date-parts"][0];
        var abstract = (m.abstract || "").replace(/<[^>]+>/g, "");
        return {
          uid: normDoi(m.DOI),
          title: (m.title || [])[0] || "",
          authors: authors,
          authorString: authors.join(", "),
          journal: (m["container-title"] || [])[0] || "",
          year: dt ? String(dt[0]) : "",
          volume: m.volume || "",
          issue: m.issue || "",
          pages: m.page || "",
          issn: (m.ISSN || [])[0] || "",
          doi: normDoi(m.DOI),
          abstract: abstract,
          type: m.type === "posted-content" ? "preprint" : "journal",
          oa: false,
          platform: "Crossref",
          links: buildLinks({ doi: m.DOI, url: m.URL })
        };
      });
    });
  }

  function buildLinks(x) {
    var links = [];
    if (x.doi) links.push({ label: "DOI", url: "https://doi.org/" + normDoi(x.doi) });
    if (x.pmid) links.push({ label: "PubMed", url: "https://pubmed.ncbi.nlm.nih.gov/" + x.pmid + "/" });
    if (x.doi) links.push({ label: "Europe PMC", url: "https://europepmc.org/article/MED/" + encodeURIComponent(normDoi(x.doi)) });
    if (x.url) {
      var arr = Array.isArray(x.url) ? x.url : [x.url];
      var target = arr.find(function (u) { return u.url && /pdf/i.test((u.documentStyle || u.site || u.format || "")); }) || arr[0];
      var href = typeof target === "string" ? target : (target && target.url);
      if (href) links.push({ label: "原文", url: href });
    }
    var seen = {};
    return links.filter(function (l) { if (seen[l.url]) return false; seen[l.url] = 1; return true; });
  }

  function normTitle(t) {
    return String(t || "").toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]+/g, "");
  }

  // 合并去重：先按 DOI（归一化后），DOI 缺失时按标题；若两者之一命中即合并
  function createMerger() {
    var map = {};
    var order = [];
    var byDoi = {};
    var byTitle = {};
    return {
      absorb: function (items) {
        items.forEach(function (item) {
          if (!item.title) return;
          var dk = item.doi ? "doi:" + item.doi : "";
          var tk = "title:" + normTitle(item.title);
          var key = (dk && byDoi[dk]) || byTitle[tk] || dk || tk;
          if (!map[key]) {
            map[key] = Object.assign({}, item);
            map[key].platforms = item.platforms ? item.platforms.slice() : [item.platform];
            order.push(key);
          } else {
            var cur = map[key];
            if (item.platforms) {
              item.platforms.forEach(function (p) { if (cur.platforms.indexOf(p) < 0) cur.platforms.push(p); });
            } else if (cur.platforms.indexOf(item.platform) < 0) cur.platforms.push(item.platform);
            ["title", "journal", "year", "volume", "issue", "pages", "issn", "abstract", "authorString"].forEach(function (f) {
              if (!cur[f] && item[f]) cur[f] = item[f];
            });
            if (item.authors && item.authors.length > cur.authors.length) cur.authors = item.authors;
            if (item.oa) cur.oa = true;
            item.links.forEach(function (l) {
              if (!cur.links.some(function (c) { return c.url === l.url; })) cur.links.push(l);
            });
          }
          if (item.doi) byDoi["doi:" + item.doi] = key;
          byTitle[tk] = key;
        });
        return order.map(function (k) { return map[k]; });
      }
    };
  }

  function coverText(item) {
    var j = item.journal || "";
    var words = j.replace(/[^A-Za-z\u4e00-\u9fa5\s]/g, " ").trim().split(/\s+/).filter(Boolean);
    var abbr = words.length >= 2 && words.length <= 5
      ? words.map(function (w) { return w.charAt(0).toUpperCase(); }).join("")
      : j.replace(/[^A-Za-z\u4e00-\u9fa5]/g, "").slice(0, 4).toUpperCase();
    return abbr || item.platform || "文献";
  }

  function renderItem(item, query) {
    var article = el("article", "search-item");

    var favBox = el("div", "search-fav-box");
    var check = document.createElement("input");
    check.type = "checkbox";
    check.className = "search-check";
    check.title = "收藏这篇文献";
    check.addEventListener("change", function () {
      if (check.checked) saveFavorite(item); else removeFavorite(item);
    });
    favBox.appendChild(check);
    favBox.appendChild(el("span", "search-fav-label", "收藏"));
    article.appendChild(favBox);

    // 封面占位：期刊缩写 + 年份 + 卷号，做成期刊封面样式
    var cover = el("div", "search-cover");
    cover.appendChild(el("span", "cover-abbr", coverText(item)));
    cover.appendChild(el("span", "cover-meta", [item.year, item.volume ? "Vol." + item.volume : ""].filter(Boolean).join(" · ")));
    article.appendChild(cover);

    var body = el("div", "search-body");

    var titleLine = el("div", "search-title-line");
    titleLine.appendChild(el("span", "search-kind", item.type === "preprint" ? "[预印本]" : "[期刊]"));
    var title = el("a", "search-title");
    title.innerHTML = highlight(item.title, query);
    title.href = (item.links[0] && item.links[0].url) || "#";
    title.target = "_blank";
    title.rel = "noopener noreferrer";
    titleLine.appendChild(title);
    item.platforms.forEach(function (p) {
      var tag = el("span", "search-tag platform-tag", p);
      tag.classList.add("platform-" + p.toLowerCase().replace(/[^a-z]/g, ""));
      tag.title = "来源数据库：" + p;
      titleLine.appendChild(tag);
    });
    if (item.oa) titleLine.appendChild(el("span", "search-tag oa", "开放获取"));
    body.appendChild(titleLine);

    var authors = item.authors && item.authors.length ? item.authors : (item.authorString ? item.authorString.split(/[,;]/).map(function (s) { return s.trim(); }) : []);
    if (authors.length) {
      var authorLine = el("div", "search-line");
      authorLine.appendChild(el("span", "search-label", "作者："));
      var shown = authors.slice(0, 8).join("; ");
      var authorText = el("span", "", shown);
      authorLine.appendChild(authorText);
      if (authors.length > 8) {
        var more = el("button", "search-more", "（更多）");
        more.type = "button";
        more.addEventListener("click", function () {
          if (more.textContent === "（更多）") {
            authorText.textContent = authors.join("; ");
            more.textContent = "（收起）";
          } else {
            authorText.textContent = shown;
            more.textContent = "（更多）";
          }
        });
        authorLine.appendChild(more);
      }
      body.appendChild(authorLine);
    }

    var src = [];
    if (item.journal) src.push(item.journal);
    if (item.year) src.push(item.year);
    if (item.volume) src.push("Vol." + item.volume);
    if (item.issue) src.push("No." + item.issue);
    if (item.pages) src.push("pp." + item.pages);
    if (item.issn) src.push(item.issn);
    if (src.length) body.appendChild(el("div", "search-line", "出处：" + src.join(" ")));

    if (item.abstract) {
      var abs = item.abstract.length > 320 ? item.abstract.slice(0, 320) + "……" : item.abstract;
      var absLine = el("div", "search-line search-abstract");
      absLine.appendChild(el("span", "search-label", "摘要："));
      var absText = el("span");
      absText.innerHTML = highlight(abs, query);
      absLine.appendChild(absText);
      body.appendChild(absLine);
    }

    if (item.links.length) {
      var getLine = el("div", "search-line search-get");
      getLine.appendChild(el("span", "search-label", "获取："));
      item.links.forEach(function (l, i) {
        if (i) getLine.appendChild(document.createTextNode("  "));
        var a = el("a", "search-get-link", l.label);
        a.href = l.url;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.addEventListener("click", function () { recordView(item); });
        getLine.appendChild(a);
      });
      body.appendChild(getLine);
    }

    article.appendChild(body);
    check.checked = !!loadFavorites()[item.uid];
    return article;
  }

  var FAV_KEY = "virtual-cell-favorites";
  var GROUP_KEY = "virtual-cell-groups";
  function loadFavorites() {
    try { return JSON.parse(localStorage.getItem(FAV_KEY) || "{}") || {}; } catch (e) { return {}; }
  }
  function firstGroup() {
    var groups;
    try { groups = JSON.parse(localStorage.getItem(GROUP_KEY) || "[]"); } catch (e) { groups = []; }
    if (!Array.isArray(groups) || !groups.length) return "默认分组";
    return groups[0];
  }
  function saveFavorite(item) {
    var favs = loadFavorites();
    var old = favs[item.uid] || {};
    favs[item.uid] = {
      title: item.title, url: (item.links[0] && item.links[0].url) || old.url || "",
      reason: old.reason || "", group: old.group || firstGroup(),
      journal: item.journal || old.journal || "",
      published: item.published || item.year || old.published || "",
      date: old.date || "", saved_at: old.saved_at || new Date().toISOString()
    };
    localStorage.setItem(FAV_KEY, JSON.stringify(favs));
  }
  function removeFavorite(item) {
    var favs = loadFavorites();
    delete favs[item.uid];
    localStorage.setItem(FAV_KEY, JSON.stringify(favs));
  }

  function setStatus(text, isError) {
    statusBox.textContent = text;
    statusBox.className = "search-status" + (isError ? " error" : "");
  }

  // 检索结果筛选与排序
  var resultToolbar = document.getElementById("resultToolbar");
  var filterYear = document.getElementById("filterYear");
  var filterSource = document.getElementById("filterSource");
  var sortBy = document.getElementById("sortBy");
  var resultCount = document.getElementById("resultCount");
  var currentQuery = "";
  var currentResults = [];
  function fillFilterOptions(items) {
    if (!filterYear || !filterSource) return;
    var years = {}, sources = {};
    items.forEach(function (it) {
      var y = String(it.year || (it.published || "").slice(0, 4) || "").trim();
      if (y) years[y] = 1;
      (it.platforms || []).forEach(function (p) { sources[p] = 1; });
    });
    function fill(sel, keys, label) {
      var keep = sel.value;
      sel.innerHTML = '<option value="">全部' + label + '</option>';
      keys.sort().reverse().forEach(function (k) {
        var opt = document.createElement("option");
        opt.value = k; opt.textContent = k;
        sel.appendChild(opt);
      });
      sel.value = keys.indexOf(keep) >= 0 ? keep : "";
    }
    fill(filterYear, Object.keys(years), "年份");
    fill(filterSource, Object.keys(sources), "来源");
  }
  function renderResults(items) {
    resultsBox.innerHTML = "";
    var frag = document.createDocumentFragment();
    items.forEach(function (item) { frag.appendChild(renderItem(item, currentQuery)); });
    resultsBox.appendChild(frag);
    if (resultCount) resultCount.textContent = "显示 " + items.length + " 篇";
    setStatus("找到 " + currentResults.length + " 篇文献" +
      (items.length !== currentResults.length ? "，当前显示 " + items.length + " 篇" : ""));
  }
  function applyFilters() {
    var y = filterYear ? filterYear.value : "";
    var src = filterSource ? filterSource.value : "";
    var sort = sortBy ? sortBy.value : "relevance";
    var list = currentResults.filter(function (it) {
      var iy = String(it.year || (it.published || "").slice(0, 4) || "").trim();
      if (y && iy !== y) return false;
      if (src && (it.platforms || []).indexOf(src) < 0) return false;
      return true;
    });
    if (sort === "newest" || sort === "oldest") {
      list.sort(function (a, b) {
        var ya = Number(String(a.year || (a.published || "").slice(0, 4)).replace(/\D/g, "")) || 0;
        var yb = Number(String(b.year || (b.published || "").slice(0, 4)).replace(/\D/g, "")) || 0;
        return sort === "newest" ? yb - ya : ya - yb;
      });
    }
    renderResults(list);
  }
  if (resultToolbar) {
    [filterYear, filterSource, sortBy].forEach(function (sel) {
      if (sel) sel.addEventListener("change", applyFilters);
    });
  }

  var runToken = 0;
  function run(query) {
    query = (query || "").trim();
    if (!query) { setStatus("请输入 DOI 或文章名称", true); return; }
    input.value = query;
    currentQuery = query;
    saveSearchHistory(query);
    renderSearchHistory();
    setStatus("正在检索 " + (isDoi(query) ? "DOI " + query : "「" + query + "」") + " …");
    resultsBox.innerHTML = "";
    if (resultToolbar) resultToolbar.hidden = true;
    currentResults = [];
    var token = ++runToken;
    var merger = createMerger();
    var merged = [];

    // 渐进式：哪个平台先返回就先渲染，不必等最慢的
    function paint() {
      if (token !== runToken) return;
      currentResults = merged;
      fillFilterOptions(merged);
      if (resultToolbar) resultToolbar.hidden = !merged.length;
      applyFilters();
    }

    var tasks = [searchEuropePmc(query), searchOpenAlex(query), searchCrossref(query)];
    var done = 0;
    tasks.forEach(function (p) {
      p.catch(function () { return []; }).then(function (items) {
        if (token !== runToken) return;
        merged = merger.absorb(items);
        paint();
        done++;
        if (done === tasks.length && !merged.length) {
          setStatus("没有找到匹配的文献，换个关键词或 DOI 试试", true);
        }
      });
    });

    // 摘要后台补齐后重绘（不阻塞首屏）
    Promise.all(tasks.map(function (p) { return p.catch(function () { return []; }); }))
      .then(function () {
        if (token !== runToken) return;
        var before = merged.filter(function (x) { return x.abstract; }).length;
        return fillEpmcAbstracts(merged).then(function () {
          if (token !== runToken) return;
          var after = merged.filter(function (x) { return x.abstract; }).length;
          if (after > before) paint();
        });
      });
  }

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var q = input.value.trim();
    if (window.history && history.pushState) {
      history.pushState({}, "", "search.html?q=" + encodeURIComponent(q));
    }
    run(q);
  });
  window.addEventListener("popstate", function () {
    var q = new URLSearchParams(location.search).get("q") || "";
    input.value = q;
    run(q);
  });

  var initial = new URLSearchParams(location.search).get("q") || "";
  if (initial) { input.value = initial; run(initial); }
  renderSearchHistory();
})();
