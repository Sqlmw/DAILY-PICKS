(function () {
  var digest = window.__DIGEST__ || null;
  var history = window.__HISTORY__ || [];
  var issueUrl = window.__ISSUE_URL__ || "#";
  var competitions = window.__COMPETITIONS__ || [];

  var bucketLabel = { focus: "当前关注", adjacent: "邻近探索", serendipity: "发散推荐" };

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function renderCard(item) {
    var card = el("article", "card " + (item.bucket || "focus"));

    var top = el("div", "card-top");
    top.appendChild(el("span", "badge", bucketLabel[item.bucket] || "推荐"));
    top.appendChild(el("span", "meta", (item.journal || "") + " · " + (item.published || "")));
    card.appendChild(top);

    card.appendChild(el("h2", "", item.title || ""));
    card.appendChild(el("div", "one-line", item.one_line || ""));

    // 推荐理由：默认展开，可点击收起
    var reason = el("div", "reason", item.reason || "");
    reason.classList.add("visible");
    var reasonHead = el("div", "toggle-head", "▾ 收起推荐理由");
    reasonHead.addEventListener("click", function () {
      var visible = reason.classList.toggle("visible");
      reasonHead.textContent = visible ? "▾ 收起推荐理由" : "▸ 展开推荐理由";
    });
    card.appendChild(reasonHead);
    card.appendChild(reason);

    // 原文摘要：默认折叠，点击展开
    if (item.abstract) {
      var abstract = el("div", "abstract", item.abstract);
      var abstractHead = el("div", "toggle-head abstract-head", "▸ 看原文摘要");
      abstractHead.addEventListener("click", function () {
        var visible = abstract.classList.toggle("visible");
        abstractHead.textContent = visible ? "▾ 收起原文摘要" : "▸ 看原文摘要";
      });
      card.appendChild(abstractHead);
      card.appendChild(abstract);
    }

    var tags = el("div", "tags");
    (item.matched_terms || []).slice(0, 4).forEach(function (term) {
      tags.appendChild(el("span", "tag", term));
    });
    card.appendChild(tags);

    var link = el("a", "source-link", "查看原文 →");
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
      "每天 10:07 更新 · " + (target.items || []).length + " 篇推荐";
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

  var select = document.getElementById("dateSelect");
  var dates = history.map(function (d) { return d.date; }).sort().reverse();
  dates.forEach(function (date) {
    var option = document.createElement("option");
    option.value = date;
    option.textContent = date;
    if (digest && date === digest.date) option.selected = true;
    select.appendChild(option);
  });
  select.addEventListener("change", function () { render(select.value); });

  render(digest && digest.date);
})();
