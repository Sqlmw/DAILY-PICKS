(function () {
  var digest = window.__DIGEST__ || null;
  var history = window.__HISTORY__ || [];
  var issueUrl = window.__ISSUE_URL__ || "#";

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

    var head = el("div", "reason-head", "▸ 看完整推荐理由");
    var reason = el("div", "reason", item.reason || "");
    head.addEventListener("click", function () {
      var open = card.classList.toggle("open");
      head.textContent = open ? "▾ 收起推荐理由" : "▸ 看完整推荐理由";
    });
    card.appendChild(head);
    card.appendChild(reason);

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
