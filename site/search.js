(function () {
  var form = document.getElementById("searchForm");
  var input = document.getElementById("searchInput");
  var statusBox = document.getElementById("searchStatus");
  var resultsBox = document.getElementById("searchResults");
  var issueBtn = document.getElementById("interestBtn");
  if (issueBtn && window.__ISSUE_URL__) issueBtn.href = window.__ISSUE_URL__;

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

  // 把 DOI 里的特殊字符转义成正则字面量，用于高亮
  function escapeReg(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  // 把查询词在文本中标红；DOI 与长串按整串匹配，普通词按词组匹配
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

  function fetchJson(url, timeout, attempt) {
    attempt = attempt || 0;
    return new Promise(function (resolve, reject) {
      var done = false;
      var timer = setTimeout(function () {
        if (!done) { done = true; reject(new Error("超时")); }
      }, timeout || 18000);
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
            }, 900);
          } else {
            reject(e);
          }
        });
    });
  }

  // Europe PMC：覆盖 PubMed / PMC / 预印本，字段最全
  function searchEuropePmc(q) {
    var query = isDoi(q) ? "DOI:" + q : 'TITLE:"' + q + '" OR "' + q + '"';
    var url = "https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=" +
      encodeURIComponent(query) + "&format=json&pageSize=25&resultType=core";
    return fetchJson(url).then(function (data) {
      return ((data.resultList || {}).result || []).map(function (r) {
        var ji = r.journalInfo || {};
        var authors = (r.authorList || {}).author || [];
        var names = authors.map(function (a) { return a.fullName || ((a.firstName || "") + " " + (a.lastName || "")).trim(); }).filter(Boolean);
        return {
          uid: (r.doi || ("epmc:" + r.source + ":" + r.id)).toLowerCase(),
          title: (r.title || "").replace(/<[^>]+>/g, "").replace(/\.$/, ""),
          authors: names,
          authorString: r.authorString || "",
          journal: ji.journalTitle || r.journalTitle || "",
          year: r.pubYear || "",
          volume: ji.volume || r.journalVolume || "",
          issue: ji.issue || r.issue || "",
          pages: r.pageInfo || "",
          issn: (ji.journal || {}).issn || (ji.journal || {}).essn || r.journalIssn || "",
          doi: r.doi || "",
          abstract: (r.abstractText || "").replace(/<[^>]+>/g, ""),
          type: ((r.pubTypeList || {}).pubType || []).some(function (t) { return /preprint/i.test(t); }) ? "preprint" : "journal",
          oa: r.isOpenAccess === "Y",
          platform: "Europe PMC",
          links: buildLinks({
            doi: r.doi, pmid: r.pmid, pmcid: r.pmcid,
            url: (r.fullTextUrlList || {}).fullTextUrl
          })
        };
      });
    });
  }

  // OpenAlex：覆盖 arXiv / bioRxiv / medRxiv / 期刊，补上预印本
  function searchOpenAlex(q) {
    var url = "https://api.openalex.org/works?per-page=25&mailto=virtualcell@example.com&";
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
          uid: (w.doi || ids.openalex || w.id || "").toLowerCase(),
          title: (w.display_name || w.title || ""),
          authors: authors,
          authorString: authors.join(", "),
          journal: src.display_name || "",
          year: w.publication_year || "",
          volume: w.biblio && w.biblio.volume || "",
          issue: w.biblio && w.biblio.issue || "",
          pages: w.biblio && w.biblio.first_page ? (w.biblio.first_page + (w.biblio.last_page ? "-" + w.biblio.last_page : "")) : "",
          issn: (src.issn_l || ""),
          doi: w.doi || "",
          abstract: abstract,
          type: w.type === "preprint" ? "preprint" : "journal",
          oa: !!(w.open_access && w.open_access.is_oa),
          platform: "OpenAlex",
          links: buildLinks({ doi: w.doi, url: (w.primary_location || {}).landing_page_url || ids.doi })
        };
      });
    });
  }

  // Crossref：DOI 权威元数据，补充期刊卷期页与封面
  function searchCrossref(q) {
    var url;
    if (isDoi(q)) {
      url = "https://api.crossref.org/works/" + encodeURIComponent(q);
    } else {
      url = "https://api.crossref.org/works?query.bibliographic=" + encodeURIComponent(q) + "&rows=20&select=DOI,title,author,container-title,published,volume,issue,page,ISSN,abstract,type,URL,link";
    }
    return fetchJson(url).then(function (data) {
      var raw = isDoi(q) ? (data.message ? [data.message] : []) : ((data.message || {}).items || []);
      return raw.map(function (m) {
        var authors = (m.author || []).map(function (a) { return [a.given, a.family].filter(Boolean).join(" "); }).filter(Boolean);
        var dt = m.published && m.published["date-parts"] && m.published["date-parts"][0];
        var abstract = (m.abstract || "").replace(/<[^>]+>/g, "");
        return {
          uid: (m.DOI || "").toLowerCase(),
          title: (m.title || [])[0] || "",
          authors: authors,
          authorString: authors.join(", "),
          journal: (m["container-title"] || [])[0] || "",
          year: dt ? String(dt[0]) : "",
          volume: m.volume || "",
          issue: m.issue || "",
          pages: m.page || "",
          issn: (m.ISSN || [])[0] || "",
          doi: m.DOI || "",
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
    if (x.doi) links.push({ label: "DOI", url: "https://doi.org/" + x.doi });
    if (x.pmid) links.push({ label: "PubMed", url: "https://pubmed.ncbi.nlm.nih.gov/" + x.pmid + "/" });
    if (x.doi) links.push({ label: "Europe PMC", url: "https://europepmc.org/article/MED/" + encodeURIComponent(x.doi) });
    if (x.url) {
      var arr = Array.isArray(x.url) ? x.url : [x.url];
      var target = arr.find(function (u) { return u.url && /pdf/i.test((u.documentStyle || u.site || u.format || "")); }) || arr[0];
      var href = typeof target === "string" ? target : (target && target.url);
      if (href) links.push({ label: "原文", url: href });
    }
    // 去重
    var seen = {};
    return links.filter(function (l) { if (seen[l.url]) return false; seen[l.url] = 1; return true; });
  }

  function normTitle(t) {
    return String(t || "").toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]+/g, "");
  }

  // 合并去重：DOI 相同视为同一篇；否则按标题归一化
  function mergeResults(groups) {
    var map = {};
    var order = [];
    groups.forEach(function (items) {
      items.forEach(function (item) {
        if (!item.title) return;
        var key = item.doi ? "doi:" + item.doi.toLowerCase() : "title:" + normTitle(item.title);
        if (!map[key]) {
          map[key] = Object.assign({}, item);
          map[key].platforms = [item.platform];
          order.push(key);
        } else {
          var cur = map[key];
          if (cur.platforms.indexOf(item.platform) < 0) cur.platforms.push(item.platform);
          // 取更丰富的字段
          ["title", "journal", "year", "volume", "issue", "pages", "issn", "abstract", "authorString"].forEach(function (f) {
            if (!cur[f] && item[f]) cur[f] = item[f];
          });
          if (item.authors && item.authors.length > cur.authors.length) cur.authors = item.authors;
          if (item.oa) cur.oa = true;
          item.links.forEach(function (l) {
            if (!cur.links.some(function (c) { return c.url === l.url; })) cur.links.push(l);
          });
        }
      });
    });
    return order.map(function (k) { return map[k]; });
  }

  function renderItem(item, query) {
    var article = el("article", "search-item");

    // 复选框：加入收藏
    var check = document.createElement("input");
    check.type = "checkbox";
    check.className = "search-check";
    check.title = "收藏这篇文献";
    check.addEventListener("change", function () {
      if (check.checked) saveFavorite(item); else removeFavorite(item);
    });
    article.appendChild(check);

    // 封面占位（没有封面图时用期刊名缩写）
    var cover = el("div", "search-cover");
    var coverText = (item.journal || item.platform || "文献").replace(/[^A-Za-z\u4e00-\u9fa5]/g, "").slice(0, 4) || "文献";
    cover.appendChild(el("span", "", coverText));
    article.appendChild(cover);

    var body = el("div", "search-body");

    // 标题行：[期刊] + 高亮标题 + 标签
    var titleLine = el("div", "search-title-line");
    titleLine.appendChild(el("span", "search-kind", item.type === "preprint" ? "[预印本]" : "[期刊]"));
    var title = el("a", "search-title");
    title.innerHTML = highlight(item.title, query);
    title.href = (item.links[0] && item.links[0].url) || "#";
    title.target = "_blank";
    title.rel = "noopener noreferrer";
    titleLine.appendChild(title);
    item.platforms.forEach(function (p) { titleLine.appendChild(el("span", "search-tag", p)); });
    if (item.oa) titleLine.appendChild(el("span", "search-tag oa", "开放获取"));
    body.appendChild(titleLine);

    // 作者行（最多显示 8 位，其余折叠）
    var authors = item.authors && item.authors.length ? item.authors : (item.authorString ? item.authorString.split(/[,;]/).map(function (s) { return s.trim(); }) : []);
    if (authors.length) {
      var authorLine = el("div", "search-line");
      authorLine.appendChild(el("span", "search-label", "作者："));
      var shown = authors.slice(0, 8).join("; ");
      authorLine.appendChild(el("span", "", shown));
      if (authors.length > 8) {
        var more = el("button", "search-more", "（更多）");
        more.type = "button";
        more.addEventListener("click", function () {
          if (more.textContent === "（更多）") {
            authorLine.querySelector("span:nth-of-type(2)").textContent = authors.join("; ");
            more.textContent = "（收起）";
          } else {
            authorLine.querySelector("span:nth-of-type(2)").textContent = shown;
            more.textContent = "（更多）";
          }
        });
        authorLine.appendChild(more);
      }
      body.appendChild(authorLine);
    }

    // 出处行
    var src = [];
    if (item.journal) src.push(item.journal);
    if (item.year) src.push(item.year);
    if (item.volume) src.push("Vol." + item.volume);
    if (item.issue) src.push("No." + item.issue);
    if (item.pages) src.push("pp." + item.pages);
    if (item.issn) src.push(item.issn);
    if (src.length) body.appendChild(el("div", "search-line", "出处：" + src.join(" ")));

    // 摘要行（截断 + 高亮）
    if (item.abstract) {
      var abs = item.abstract.length > 320 ? item.abstract.slice(0, 320) + "……" : item.abstract;
      var absLine = el("div", "search-line search-abstract");
      absLine.appendChild(el("span", "search-label", "摘要："));
      var absText = el("span");
      absText.innerHTML = highlight(abs, query);
      absLine.appendChild(absText);
      body.appendChild(absLine);
    }

    // 获取行
    if (item.links.length) {
      var getLine = el("div", "search-line search-get");
      getLine.appendChild(el("span", "search-label", "获取："));
      item.links.forEach(function (l, i) {
        if (i) getLine.appendChild(document.createTextNode("  "));
        var a = el("a", "search-get-link", l.label);
        a.href = l.url;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        getLine.appendChild(a);
      });
      body.appendChild(getLine);
    }

    article.appendChild(body);
    check.checked = !!loadFavorites()[item.uid];
    return article;
  }

  var FAV_KEY = "virtual-cell-favorites";
  function loadFavorites() {
    try { return JSON.parse(localStorage.getItem(FAV_KEY) || "{}") || {}; } catch (e) { return {}; }
  }
  function saveFavorite(item) {
    var favs = loadFavorites();
    favs[item.uid] = {
      title: item.title, url: (item.links[0] && item.links[0].url) || "",
      reason: "", date: "", saved_at: new Date().toISOString()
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

  function run(query) {
    query = (query || "").trim();
    if (!query) { setStatus("请输入 DOI 或文章名称", true); return; }
    input.value = query;
    setStatus("正在检索 " + (isDoi(query) ? "DOI " + query : "「" + query + "」") + " …");
    resultsBox.innerHTML = "";

    var tasks = [searchEuropePmc(query), searchOpenAlex(query), searchCrossref(query)];
    Promise.all(tasks.map(function (p) { return p.catch(function () { return []; }); }))
      .then(function (groups) {
        var merged = mergeResults(groups);
        if (!merged.length) {
          setStatus("没有找到匹配的文献，换个关键词或 DOI 试试", true);
          return;
        }
        setStatus("找到 " + merged.length + " 篇文献（已按 DOI / 标题去重）");
        var frag = document.createDocumentFragment();
        merged.forEach(function (item) { frag.appendChild(renderItem(item, query)); });
        resultsBox.appendChild(frag);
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
})();
