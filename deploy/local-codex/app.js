"use strict";

const $ = (id) => document.getElementById(id);
const LOCAL_CODEX_PATH = "/auth/local-codex/";
const main = document.querySelector("main");
const stamp = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
});
const date = (t) => t ? stamp.format(t) : "";
let projects = new Map();
let threads = [];
let project = "all";
let tab = "active";
let selected = null;
let transcript = [];
let matches = null;
let searchId = 0;
let loadId = 0;
let indexId = 0;
const term = () => $("query").value.trim().toLowerCase();
const pane = (name) => { document.body.dataset.pane = name; };
const projectName = (id) => id === "all" ? "全部项目" : projects.get(id)?.name || "未归类";
const subject = (t) => t.title || "未命名会话";
const visible = (t) => tab === "all" || t.archived === (tab === "archived");

function el(tag, cls, value) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (value != null) node.textContent = value;
  return node;
}

function notice(reason, message) {
  main.hidden = true;
  $("notice").hidden = false;
  $("reason").textContent = reason;
  $("explain").textContent = message;
  projects.clear();
  threads = [];
  clearThread();
  $("project-list").replaceChildren();
  $("thread-list").replaceChildren();
  resetSearch();
}

async function api(route, body = {}) {
  const response = await fetch(LOCAL_CODEX_PATH + route, {
    method: "POST", cache: "no-store", redirect: "error",
    headers: { "Content-Type": "application/json", "X-Multica-Local": "1" },
    body: JSON.stringify(body),
  });
  if (response.status === 401) {
    location.replace("/login?local-codex=1");
    throw new Error("请重新登录");
  }
  if (response.status === 403) {
    notice("请先授权此浏览器",
      "在这台电脑上运行对应平台的本地 Codex 授权程序。默认浏览器会自动打开，仅此浏览器可读取会话，有效期 30 天。");
    return null;
  }
  if (response.status === 429) throw new Error("上一次检索仍在进行，请稍后重试");
  if (response.status === 404) throw new Error("未找到这条会话，请刷新列表");
  if (!response.ok) throw new Error("本地 Codex 数据暂时不可用，请检查 Codex 和读取服务");
  return response.json();
}

function renderProjects() {
  const needle = $("filter").value.trim().toLowerCase();
  const counts = new Map();
  let total = 0;
  for (const t of threads) {
    if (visible(t)) {
      total++;
      counts.set(t.project, (counts.get(t.project) || 0) + 1);
    }
  }
  const list = $("project-list");
  list.replaceChildren();
  function row(id, name, paths = []) {
    const button = el("button", "project-row");
    button.title = [name, ...paths].join("\n");
    button.setAttribute("aria-current", String(id === project));
    button.append(
      el("span", "folder project-folder"),
      el("span", "name project-name", name),
      el("small", "project-count", id === "all" ? total : counts.get(id) || 0),
    );
    button.onclick = () => {
      project = id;
      pane("sessions");
      renderProjects();
      renderThreads();
      $("thread-list").scrollTop = 0;
    };
    list.append(button);
  }
  row("all", "全部项目");
  row(null, "未归类");
  list.append(el("hr"));
  let count = 0;
  for (const p of projects.values()) {
    if (![p.name, ...p.paths].some((s) => s.toLowerCase().includes(needle))) continue;
    row(p.id, p.name, p.paths);
    count++;
  }
  $("project-count").textContent = count;
  if (!count) list.append(el("p", "empty", needle ? "未找到匹配的项目" : "暂无本地项目"));
}

function renderThreads() {
  const list = $("thread-list");
  const query = term();
  const items = threads.filter((t) => (project === "all" || t.project === project) &&
    visible(t) && (t.title.toLowerCase().includes(query) || matches?.has(t.id)));
  if (selected && !items.some((t) => t.id === selected.id)) clearThread();
  $("project-title").textContent = projectName(project);
  $("project-title").title = projects.get(project)?.paths.join("\n") || "";
  $("total").textContent = items.length + " 条";
  list.replaceChildren();
  for (const thread of items) {
    const button = el("button", "thread-row");
    button.setAttribute("aria-current", String(thread.id === selected?.id));
    button.title = subject(thread);
    const meta = el("small", "summary");
    meta.append(
      el("span", "thread-project", (thread.archived ? "已归档 · " : "") + projectName(thread.project)),
      el("span", "thread-date", date(thread.updated)),
    );
    button.append(el("span", "thread-marker"), el("span", "subject", subject(thread)), meta);
    button.onclick = () => {
      pane("detail");
      list.querySelector('[aria-current="true"]')?.setAttribute("aria-current", "false");
      button.setAttribute("aria-current", "true");
      openThread(thread);
    };
    list.append(button);
  }
  if (!items.length) list.append(el("p", "empty", query ? "未找到匹配的会话" : "该范围内暂无会话"));
}

function clearThread() {
  loadId++;
  selected = null;
  transcript = [];
  $("title").textContent = "会话记录";
  $("title").title = "";
  $("meta").textContent = "";
  $("meta").title = "";
  $("messages").replaceChildren(el("p", "empty", "选择一条会话，查看你和 Codex 的对话"));
  $("bottom").disabled = true;
}

async function openThread(thread) {
  const id = ++loadId;
  selected = thread;
  transcript = [];
  $("title").textContent = $("title").title = subject(thread);
  $("meta").textContent = $("meta").title = [projectName(thread.project), thread.model, thread.branch].filter(Boolean).join(" · ");
  $("messages").replaceChildren(el("p", "empty", "正在读取会话…"));
  try {
    const data = await api("thread", { id: thread.id });
    if (!data || id !== loadId) return;
    transcript = data.messages;
    renderMessages();
  } catch (e) {
    if (id === loadId) $("messages").replaceChildren(el("p", "empty", e.message));
  }
}

// Render stored text as text nodes. Never fetch embedded URLs, images or filesystem attachments.
function appendText(container, text) {
  const needle = term();
  const pieces = text.split(/^\x60{3}[\w+.#-]*[ \t]*\r?\n([\s\S]*?)^\x60{3}[ \t]*\r?$/gm);
  for (let i = 0; i < pieces.length; i++) {
    const part = pieces[i];
    if (!part) continue;
    const block = i % 2 ? el("pre") : el("div", "text");
    container.append(block);
    if (!needle) {
      block.textContent = part;
      continue;
    }
    const lower = part.toLowerCase();
    let start = 0;
    for (let n = 0; n < 100; n++) {
      const pos = lower.indexOf(needle, start);
      if (pos < 0) break;
      block.append(part.slice(start, pos), el("mark", "", part.slice(pos, pos + needle.length)));
      start = pos + needle.length;
    }
    block.append(part.slice(start));
  }
}

function renderMessages() {
  const list = $("messages");
  list.replaceChildren();
  const labels = { user: "你", assistant: "Codex", progress: "进度" };
  for (const m of transcript) {
    if (m.role === "progress" && !$("progress").checked) continue;
    const article = el("article", m.role);
    const by = el("div", "by");
    by.append(el("b", "", labels[m.role]), el("time", "", date(m.time)));
    if (m.text) {
      const copy = el("button", "", "复制");
      copy.onclick = async () => {
        try {
          await navigator.clipboard.writeText(m.text);
          copy.textContent = "已复制";
        } catch {
          copy.textContent = "请选中文字复制";
        }
        setTimeout(() => { copy.textContent = "复制"; }, 1800);
      };
      by.append(copy);
    }
    article.append(by);
    appendText(article, m.text || "（附件或非文本消息）");
    list.append(article);
  }
  $("bottom").disabled = !list.childElementCount;
  if (!list.childElementCount) list.append(el("p", "empty", "暂无可显示的文字记录"));
  list.scrollTop = 0;
  list.querySelector("mark")?.scrollIntoView({ block: "center" });
}

function resetSearch() {
  searchId++;
  matches = null;
  $("search-status").hidden = true;
  $("submit").disabled = false;
}

async function fullSearch() {
  resetSearch();
  const query = term();
  if (!query) return renderThreads();
  const id = searchId;
  $("submit").disabled = true;
  $("search-status").hidden = false;
  $("search-status").textContent = "正在本机检索正文…";
  try {
    const data = await api("search", { query, progress: $("progress").checked });
    if (!data || id !== searchId) return;
    matches = new Set(data.ids);
    $("search-status").textContent = "已搜索标题和正文";
    renderThreads();
    if (selected) renderMessages();
  } catch (e) {
    if (id === searchId) $("search-status").textContent = e.message;
  } finally {
    if (id === searchId) $("submit").disabled = false;
  }
}

async function refresh() {
  const id = ++indexId;
  $("refresh").disabled = $("retry").disabled = true;
  $("time").textContent = "正在刷新…";
  try {
    const data = await api("index");
    if (!data || id !== indexId) return;
    projects = new Map(data.projects.map((p) => [p.id, p]));
    threads = data.threads;
    const deepLink = new URLSearchParams(location.hash.slice(1));
    const requestedProject = deepLink.get("project");
    const requestedThread = deepLink.get("thread");
    if (requestedProject && projects.has(requestedProject)) project = requestedProject;
    if (project && !projects.has(project)) project = "all";
    $("notice").hidden = true;
    main.hidden = false;
    $("time").textContent = "更新于 " + new Date().toLocaleTimeString("zh-CN", { hour12: false });
    renderProjects();
    if (matches) await fullSearch();
    renderThreads();
    const item = threads.find((t) => t.id === selected?.id || t.id === requestedThread);
    if (item) {
      if (item.project && projects.has(item.project)) project = item.project;
      renderProjects();
      renderThreads();
      pane("detail");
      await openThread(item);
    } else clearThread();
  } catch (e) {
    if (id === indexId) notice("无法读取本机记录", e.message);
  } finally {
    if (id === indexId) {
      $("refresh").disabled = $("retry").disabled = false;
      if (main.hidden) $("time").textContent = "";
    }
  }
}

$("filter").oninput = renderProjects;
$("query").oninput = () => {
  resetSearch();
  renderThreads();
  if (selected) renderMessages();
};
$("search").onsubmit = (event) => { event.preventDefault(); fullSearch(); };
$("progress").onchange = () => {
  if (selected) renderMessages();
  if (matches) fullSearch();
};
$("refresh").onclick = $("retry").onclick = refresh;
$("bottom").onclick = () => { $("messages").scrollTop = $("messages").scrollHeight; };
$("back").onclick = $("cancel").onclick = () => pane("sessions");
$("choose").onclick = () => pane("projects");
for (const button of document.querySelectorAll("[data-tab]")) {
  button.onclick = () => {
    tab = button.dataset.tab;
    for (const b of document.querySelectorAll("[data-tab]")) b.setAttribute("aria-pressed", String(b === button));
    renderProjects();
    renderThreads();
    $("thread-list").scrollTop = 0;
  };
}
window.addEventListener("pageshow", (event) => { if (event.persisted) location.reload(); });
window.addEventListener("pagehide", () => { main.hidden = true; });
refresh();
