(() => {
  "use strict";

  const STORAGE_KEY = "yxyjobreview_state_v1";
  const THEME_KEY = "yxyjobreview_theme";

  const STATUS_META = {
    new: { label: "未开始", cls: "status-new" },
    review: { label: "待重练", cls: "status-review" },
    learning: { label: "练习中", cls: "status-learning" },
    mastered: { label: "已掌握", cls: "status-mastered" },
  };

  const DIFF_CLASS = {
    基础: "pill-diff-basic",
    进阶: "pill-diff-mid",
    深挖: "pill-diff-deep",
  };

  const appState = {
    data: {
      profile: { candidate: {}, repositories: [], pendingInputs: [], categories: [] },
      sessions: [],
      questions: [],
    },
    progress: loadProgress(),
    view: "overview",
    timelineMode: "sessions", // "sessions" | "activity"
    openCardIds: new Set(),
    filters: {
      timeline: { search: "", repo: "all", difficulty: "all", status: "all", starredOnly: false },
      category: { selected: "all", search: "", repo: "all", difficulty: "all", status: "all", starredOnly: false },
    },
    practice: {
      scope: "all", // all | weak | starred | session:<id> | category:<id> | repo:<name>
      shuffle: false,
      queue: [],
      index: 0,
      revealedFollowUps: 0,
      answerRevealed: false,
      timerMode: 300, // seconds countdown; 0 = stopwatch
      elapsedSeconds: 0,
      running: false,
      intervalId: null,
    },
  };

  function defaultProgress() {
    return {
      records: {}, // { [qId]: { status, starred, draft, note, practiceCount, lastPracticedAt, lastElapsedSeconds } }
      history: [], // [{ qId, at, action, status, elapsedSeconds }]
    };
  }

  function loadProgress() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultProgress();
      const parsed = JSON.parse(raw);
      return {
        records: parsed.records && typeof parsed.records === "object" ? parsed.records : {},
        history: Array.isArray(parsed.history) ? parsed.history : [],
      };
    } catch {
      return defaultProgress();
    }
  }

  function saveProgress() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(appState.progress));
    } catch {
      showToast("本地存储空间不足，建议先导出备份");
    }
  }

  function getRecord(qId) {
    return (
      appState.progress.records[qId] || {
        status: "new",
        starred: false,
        draft: "",
        note: "",
        practiceCount: 0,
        lastPracticedAt: null,
        lastElapsedSeconds: 0,
      }
    );
  }

  function updateRecord(qId, patch, logAction) {
    const prev = getRecord(qId);
    const now = new Date().toISOString();
    const next = { ...prev, ...patch };
    if (logAction) {
      next.lastPracticedAt = now;
      if (logAction === "status" || logAction === "draft") {
        next.practiceCount = (prev.practiceCount || 0) + (logAction === "status" ? 1 : 0);
      }
      appState.progress.history.unshift({
        qId,
        at: now,
        action: logAction,
        status: next.status,
        elapsedSeconds: next.lastElapsedSeconds || 0,
      });
      if (appState.progress.history.length > 500) {
        appState.progress.history = appState.progress.history.slice(0, 500);
      }
    }
    appState.progress.records[qId] = next;
    saveProgress();
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatDateShort(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function formatTimeHHMM(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }

  function formatDuration(totalSeconds) {
    const abs = Math.max(0, Math.floor(totalSeconds));
    const m = Math.floor(abs / 60);
    const s = abs % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }

  function getCategoryMap() {
    const map = {};
    for (const c of appState.data.profile.categories || []) {
      map[c.id] = c;
    }
    return map;
  }

  function getCategoryLabel(catId) {
    const map = getCategoryMap();
    return map[catId]?.label || catId;
  }

  function getSessionById(sessionId) {
    return appState.data.sessions.find((s) => s.id === sessionId);
  }

  function getUniqueRepos() {
    return [...new Set(appState.data.questions.map((q) => q.repo))];
  }

  function getSourceBucketCount() {
    const buckets = new Set();
    for (const q of appState.data.questions) {
      const r = q.repo || "";
      if (r.includes("imageArtBE")) buckets.add("imageArtBE");
      else if (r.includes("imageFE-wx")) buckets.add("imageFE-wx");
      else if (r.includes("stockJanus")) buckets.add("stockJanus");
      else if (r.includes("简历")) buckets.add("resume");
      else buckets.add("general");
    }
    return buckets.size;
  }

  function computeStats(questions = appState.data.questions) {
    const stats = { total: questions.length, mastered: 0, learning: 0, review: 0, fresh: 0, starred: 0, noted: 0 };
    for (const q of questions) {
      const r = getRecord(q.id);
      if (r.status === "mastered") stats.mastered++;
      else if (r.status === "learning") stats.learning++;
      else if (r.status === "review") stats.review++;
      else stats.fresh++;
      if (r.starred) stats.starred++;
      if ((r.note && r.note.trim()) || (r.draft && r.draft.trim())) stats.noted++;
    }
    stats.masteredPct = stats.total ? Math.round((stats.mastered / stats.total) * 100) : 0;
    stats.touchedPct = stats.total
      ? Math.round(((stats.mastered + stats.learning + stats.review) / stats.total) * 100)
      : 0;
    return stats;
  }

  function matchesFilters(q, f, includeCategory = false) {
    const r = getRecord(q.id);
    if (includeCategory && f.selected !== "all" && q.category !== f.selected) return false;
    if (f.repo !== "all" && q.repo !== f.repo) return false;
    if (f.difficulty !== "all" && q.difficulty !== f.difficulty) return false;
    if (f.status !== "all" && r.status !== f.status) return false;
    if (f.starredOnly && !r.starred) return false;
    if (f.search && f.search.trim()) {
      const kw = f.search.trim().toLowerCase();
      const hay = [
        q.id,
        q.question,
        q.codeRef,
        q.repo,
        q.codeFindings,
        (q.tags || []).join(" "),
        (q.followUps || []).join(" "),
        (q.answerPoints || []).join(" "),
        r.draft,
        r.note,
      ]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  }

  function showToast(msg) {
    const region = document.getElementById("toast-region");
    const el = document.createElement("div");
    el.className = "toast";
    el.textContent = msg;
    region.appendChild(el);
    setTimeout(() => {
      el.style.opacity = "0";
      el.style.transition = "opacity 220ms ease";
      setTimeout(() => el.remove(), 240);
    }, 2200);
  }

  function starIcon(filled) {
    return filled
      ? `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.8"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`
      : `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`;
  }

  function chevronIcon() {
    return `<svg class="chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>`;
  }

  function extIcon() {
    return `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>`;
  }

  /* Data Loading: try live JSON when served via HTTP, fallback to bundle.js for file:// */
  async function loadData() {
    const canFetch = location.protocol === "http:" || location.protocol === "https:";
    if (canFetch) {
      try {
        const [profile, sessions, questions] = await Promise.all([
          fetch("./data/profile.json", { cache: "no-store" }).then((r) => (r.ok ? r.json() : Promise.reject())),
          fetch("./data/sessions.json", { cache: "no-store" }).then((r) => (r.ok ? r.json() : Promise.reject())),
          fetch("./data/questions.json", { cache: "no-store" }).then((r) => (r.ok ? r.json() : Promise.reject())),
        ]);
        appState.data = { profile, sessions, questions };
        return;
      } catch {
        // fallback below
      }
    }
    if (window.__INTERVIEW_DATA__) {
      appState.data = {
        profile: window.__INTERVIEW_DATA__.profile,
        sessions: window.__INTERVIEW_DATA__.sessions,
        questions: window.__INTERVIEW_DATA__.questions,
      };
    }
  }

  /* View Navigation */
  function setView(viewName, options = {}) {
    appState.view = viewName;
    document.querySelectorAll(".nav-tab").forEach((btn) => {
      btn.classList.toggle("is-active", btn.dataset.view === viewName);
    });
    document.querySelectorAll(".view").forEach((sec) => {
      sec.classList.toggle("is-active", sec.id === `view-${viewName}`);
    });

    if (viewName === "practice" && options.scope) {
      startPracticeScope(options.scope, options.focusQuestionId || null);
    } else if (viewName === "category" && options.category) {
      appState.filters.category.selected = options.category;
    } else if (viewName === "timeline" && options.mode) {
      appState.timelineMode = options.mode;
    }

    renderCurrentView();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function renderCurrentView() {
    updateHeaderFooter();
    if (appState.view === "overview") renderOverview();
    else if (appState.view === "timeline") renderTimeline();
    else if (appState.view === "category") renderCategory();
    else if (appState.view === "practice") renderPractice();
  }

  function updateHeaderFooter() {
    const c = appState.data.profile.candidate || {};
    const sub = document.getElementById("brand-subtitle");
    sub.textContent =
      c.jdStatus === "ready" && c.targetRole ? c.targetRole : "JobReview · 代码深挖版";
    const footerStatus = document.getElementById("footer-data-status");
    const stats = computeStats();
    footerStatus.textContent = `当前题库 ${stats.total} 题 · ${appState.data.sessions.length} 场次 · 已掌握 ${stats.mastered} 题`;
  }

  /* -------- OVERVIEW VIEW -------- */
  function renderOverview() {
    const el = document.getElementById("view-overview");
    const { profile, sessions, questions } = appState.data;
    const stats = computeStats(questions);
    const catMap = getCategoryMap();

    const mPct = stats.total ? (stats.mastered / stats.total) * 100 : 0;
    const lPct = stats.total ? (stats.learning / stats.total) * 100 : 0;
    const rPct = stats.total ? (stats.review / stats.total) * 100 : 0;

    // Weak queue: review -> learning -> starred -> deep-dive starter picks
    const prioritized = [...questions].sort((a, b) => {
      const ra = getRecord(a.id);
      const rb = getRecord(b.id);
      const score = (q, r) => {
        if (r.status === "review") return 0;
        if (r.status === "learning") return 1;
        if (r.starred && r.status !== "mastered") return 2;
        if (r.status === "new" && q.difficulty === "深挖") return 3;
        if (r.status === "new") return 4;
        return 5;
      };
      return score(a, ra) - score(b, rb);
    });
    const queueItems = prioritized.filter((q) => getRecord(q.id).status !== "mastered").slice(0, 5);
    const hasWeak = questions.some((q) => ["review", "learning"].includes(getRecord(q.id).status));

    const practicedDays = new Set(appState.progress.history.map((h) => formatDateShort(h.at))).size;
    const candidate = profile.candidate || {};
    const heroEyebrow =
      candidate.resumeStatus === "ready"
        ? `TARGET ROLE · ${escapeHtml(candidate.targetRole || "")}`
        : `INITIALIZED · 已基于 2 个自研仓库生成首轮题库`;

    const reposHtml = (profile.repositories || [])
      .map(
        (repo) => `
      <div class="repo-card">
        <div class="repo-head">
          <a class="repo-name" href="${escapeHtml(repo.url)}" target="_blank" rel="noopener noreferrer">
            ${escapeHtml(repo.name)} ${extIcon()}
          </a>
          <span class="pill pill-accent">${escapeHtml(repo.role)}</span>
        </div>
        <p class="repo-desc">${escapeHtml(repo.summary)}</p>
        <div class="repo-tags">
          ${(repo.stack || []).slice(0, 6).map((t) => `<span class="tag-chip">${escapeHtml(t)}</span>`).join("")}
        </div>
      </div>`
      )
      .join("");

    const catTilesHtml = (profile.categories || [])
      .map((cat) => {
        const qs = questions.filter((q) => q.category === cat.id);
        const cs = computeStats(qs);
        return `
        <button class="cat-tile" type="button" data-goto-cat="${escapeHtml(cat.id)}">
          <div class="cat-tile-top">
            <span class="cat-tile-name">${escapeHtml(cat.label)}</span>
            <span class="cat-tile-count">${cs.mastered}/${cs.total}</span>
          </div>
          <div class="cat-tile-desc">${escapeHtml(cat.description)}</div>
          <div class="cat-mini-bar">
            <div class="cat-mini-fill" style="width:${cs.masteredPct}%"></div>
          </div>
        </button>`;
      })
      .join("");

    el.innerHTML = `
      <div class="hero">
        <div class="hero-main">
          <div class="hero-eyebrow">${heroEyebrow}</div>
          <h1 class="hero-title">围绕你的真实代码与目标岗位，<br/>沉淀每一轮模拟面试与复盘。</h1>
          <p class="hero-desc">
            已结合 <code>imageArtBE</code>、<code>imageFE-wx</code>、<code>stockJanus</code> 源码分析与${candidate.resumeStatus === "ready" ? "脱敏简历经历" : "核心项目架构"}，累计沉淀 ${sessions.length} 场次、${stats.total} 道高信号追问题目。补充<strong>目标岗位 JD</strong> 后，即可继续生成定向冲刺场次。
          </p>
        </div>
        <div class="hero-actions">
          <button class="btn btn-primary" id="btn-hero-start" type="button">
            ${hasWeak ? "继续攻克薄弱点" : "开始模拟面试"}
          </button>
          <button class="btn btn-secondary" id="btn-hero-timeline" type="button">按时间线回顾</button>
        </div>
      </div>

      <div class="metrics-strip">
        <div class="metric-item">
          <div class="metric-label">题库总量</div>
          <div class="metric-value">${stats.total}</div>
          <div class="metric-sub">${sessions.length} 场次 · ${getSourceBucketCount()} 类来源</div>
        </div>
        <div class="metric-item">
          <div class="metric-label">已掌握</div>
          <div class="metric-value">${stats.mastered}<span style="font-size:15px;font-weight:500;color:var(--ink-muted);margin-left:6px">${stats.masteredPct}%</span></div>
          <div class="metric-sub">已接触进度 ${stats.touchedPct}%</div>
        </div>
        <div class="metric-item">
          <div class="metric-label">待重练 / 练习中</div>
          <div class="metric-value">${stats.review + stats.learning}</div>
          <div class="metric-sub">待重练 ${stats.review} · 收藏 ${stats.starred}</div>
        </div>
        <div class="metric-item">
          <div class="metric-label">笔记与练习天数</div>
          <div class="metric-value">${stats.noted}</div>
          <div class="metric-sub">累计练习 ${practicedDays} 天</div>
        </div>
      </div>

      <div class="mastery-bar-wrap">
        <div class="mastery-bar" aria-label="掌握度分布">
          <div class="mastery-seg is-mastered" style="width:${mPct}%"></div>
          <div class="mastery-seg is-learning" style="width:${lPct}%"></div>
          <div class="mastery-seg is-review" style="width:${rPct}%"></div>
        </div>
        <div class="mastery-legend">
          <span class="legend-item"><span class="legend-dot" style="background:var(--status-mastered)"></span>已掌握 ${stats.mastered}</span>
          <span class="legend-item"><span class="legend-dot" style="background:var(--status-learning)"></span>练习中 ${stats.learning}</span>
          <span class="legend-item"><span class="legend-dot" style="background:var(--status-review)"></span>待重练 ${stats.review}</span>
          <span class="legend-item"><span class="legend-dot" style="background:var(--status-new)"></span>未开始 ${stats.fresh}</span>
        </div>
      </div>

      <div class="overview-grid">
        <div>
          <div class="section-heading">
            <h2 class="section-title">${hasWeak ? "薄弱点与待复习队列" : "推荐首轮深挖题目"}</h2>
            <button class="section-link" id="btn-overview-weak-all" type="button">全部进入练习 →</button>
          </div>
          <div class="surface-panel">
            ${
              queueItems.length
                ? queueItems
                    .map((q) => {
                      const r = getRecord(q.id);
                      const sm = STATUS_META[r.status];
                      return `
                    <button class="queue-row" type="button" data-practice-qid="${escapeHtml(q.id)}">
                      <div class="queue-row-main">
                        <div class="queue-row-meta">
                          <span class="qid">${escapeHtml(q.id)}</span>
                          <span class="pill ${DIFF_CLASS[q.difficulty] || "pill-neutral"}">${escapeHtml(q.difficulty)}</span>
                          <span class="pill pill-neutral">${escapeHtml(catMap[q.category]?.short || q.category)}</span>
                          <span class="status-pill ${sm.cls}">${sm.label}</span>
                        </div>
                        <div class="queue-row-title">${escapeHtml(q.question)}</div>
                      </div>
                      <span class="queue-row-arrow">→</span>
                    </button>`;
                    })
                    .join("")
                : `<div class="empty-state" style="border:none"><h3>全部题目已掌握</h3><p>可以把简历和目标 JD 发到对话里，解锁新一轮更高难度的追问。</p></div>`
            }
          </div>
        </div>

        <div>
          <div class="section-heading">
            <h2 class="section-title">已分析自研仓库</h2>
            <span class="qid">${(profile.repositories || []).length} connected</span>
          </div>
          <div class="surface-panel">${reposHtml}</div>

          ${
            (profile.pendingInputs || []).length
              ? `
            <div class="pending-card">
              <h3 class="pending-title">等待你在对话中补充以开启定制出题</h3>
              <ul class="pending-list">
                ${profile.pendingInputs.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}
              </ul>
            </div>`
              : ""
          }
        </div>
      </div>

      <div class="overview-cats">
        <div class="section-heading">
          <h2 class="section-title">按技术类别快速进入</h2>
          <button class="section-link" id="btn-overview-cats" type="button">查看全部类别 →</button>
        </div>
        <div class="cat-tiles">${catTilesHtml}</div>
      </div>
    `;

    el.querySelector("#btn-hero-start").addEventListener("click", () => {
      setView("practice", { scope: hasWeak ? "weak" : "all" });
    });
    el.querySelector("#btn-hero-timeline").addEventListener("click", () => {
      setView("timeline");
    });
    el.querySelector("#btn-overview-weak-all").addEventListener("click", () => {
      setView("practice", { scope: hasWeak ? "weak" : "all" });
    });
    el.querySelector("#btn-overview-cats").addEventListener("click", () => {
      setView("category", { category: "all" });
    });
    el.querySelectorAll("[data-goto-cat]").forEach((btn) => {
      btn.addEventListener("click", () => setView("category", { category: btn.dataset.gotoCat }));
    });
    el.querySelectorAll("[data-practice-qid]").forEach((btn) => {
      btn.addEventListener("click", () => {
        setView("practice", { scope: "all", focusQuestionId: btn.dataset.practiceQid });
      });
    });
  }

  /* -------- SHARED QUESTION CARD HTML -------- */
  function buildQuestionCardHtml(q) {
    const r = getRecord(q.id);
    const sm = STATUS_META[r.status];
    const isOpen = appState.openCardIds.has(q.id);
    const catShort = getCategoryMap()[q.category]?.short || q.category;

    return `
      <article class="q-card ${isOpen ? "is-open" : ""}" data-qid="${escapeHtml(q.id)}">
        <button class="q-card-trigger" type="button" data-action="toggle-card" data-qid="${escapeHtml(q.id)}" aria-expanded="${isOpen}">
          <div class="q-card-head-main">
            <div class="q-meta-row">
              <span class="qid">${escapeHtml(q.id)}</span>
              <span class="pill pill-neutral">${escapeHtml(catShort)}</span>
              <span class="pill ${DIFF_CLASS[q.difficulty] || "pill-neutral"}">${escapeHtml(q.difficulty)}</span>
              <span class="pill pill-neutral">${escapeHtml(q.estimatedMinutes || 4)} min</span>
              <span class="status-pill ${sm.cls}">${sm.label}</span>
              ${r.note && r.note.trim() ? `<span class="pill pill-accent">有笔记</span>` : ""}
            </div>
            <h3 class="q-text">${escapeHtml(q.question)}</h3>
          </div>
          <div class="q-head-right">
            <span class="star-btn ${r.starred ? "is-starred" : ""}" role="button" tabindex="0" data-action="toggle-star" data-qid="${escapeHtml(q.id)}" title="收藏题目" aria-label="收藏题目">
              ${starIcon(r.starred)}
            </span>
            ${chevronIcon()}
          </div>
        </button>

        <div class="q-card-body">
          <div class="q-code-bar">
            <a class="code-link" href="${escapeHtml(q.githubUrl || "#")}" target="_blank" rel="noopener noreferrer">
              <code>${escapeHtml(q.repo)}</code> · ${escapeHtml(q.codeRef)} ${extIcon()}
            </a>
            <div class="q-tags-row">
              ${(q.tags || []).map((t) => `<span class="tag-chip">${escapeHtml(t)}</span>`).join("")}
            </div>
          </div>

          ${
            q.codeFindings
              ? `
            <div class="detail-block">
              <div class="detail-block-title">真实代码观察 / 避坑提示</div>
              <div class="finding-callout">${escapeHtml(q.codeFindings)}</div>
            </div>`
              : ""
          }

          <div class="detail-block">
            <div class="detail-block-title">面试官追问链</div>
            <ol class="detail-list is-followup">
              ${(q.followUps || []).map((f) => `<li>${escapeHtml(f)}</li>`).join("")}
            </ol>
          </div>

          <div class="detail-block">
            <div class="detail-block-title">参考答题要点</div>
            <ul class="detail-list">
              ${(q.answerPoints || []).map((p) => `<li>${escapeHtml(p)}</li>`).join("")}
            </ul>
          </div>

          ${
            (q.bonusPoints || []).length
              ? `
            <div class="detail-block">
              <div class="detail-block-title">加分亮点</div>
              <ul class="detail-list">
                ${q.bonusPoints.map((p) => `<li>${escapeHtml(p)}</li>`).join("")}
              </ul>
            </div>`
              : ""
          }

          <div class="q-controls-row">
            <div class="status-group" role="group" aria-label="掌握度标记">
              <span style="font-size:12px;color:var(--ink-muted);margin-right:4px">掌握度：</span>
              <button class="status-btn ${r.status === "review" ? "is-active" : ""}" type="button" data-action="set-status" data-qid="${escapeHtml(q.id)}" data-status="review">待重练</button>
              <button class="status-btn ${r.status === "learning" ? "is-active" : ""}" type="button" data-action="set-status" data-qid="${escapeHtml(q.id)}" data-status="learning">练习中</button>
              <button class="status-btn ${r.status === "mastered" ? "is-active" : ""}" type="button" data-action="set-status" data-qid="${escapeHtml(q.id)}" data-status="mastered">已掌握</button>
            </div>
            <button class="btn btn-soft btn-sm" type="button" data-action="practice-one" data-qid="${escapeHtml(q.id)}">进入模拟面试练习 →</button>
          </div>

          <div class="note-box">
            <textarea class="note-textarea" data-action="edit-note" data-qid="${escapeHtml(q.id)}" placeholder="写下你的复盘笔记、卡壳点或更好的回答话术（自动保存）...">${escapeHtml(r.note || "")}</textarea>
          </div>
        </div>
      </article>
    `;
  }

  function bindCardInteractions(container, rerender) {
    container.querySelectorAll('[data-action="toggle-card"]').forEach((btn) => {
      btn.addEventListener("click", (e) => {
        if (e.target.closest('[data-action="toggle-star"]')) return;
        const qid = btn.dataset.qid;
        if (appState.openCardIds.has(qid)) appState.openCardIds.delete(qid);
        else appState.openCardIds.add(qid);
        rerender();
      });
    });

    container.querySelectorAll('[data-action="toggle-star"]').forEach((btn) => {
      const handle = (e) => {
        e.stopPropagation();
        const qid = btn.dataset.qid;
        const cur = getRecord(qid).starred;
        updateRecord(qid, { starred: !cur }, null);
        showToast(!cur ? "已收藏该题" : "已取消收藏");
        rerender();
      };
      btn.addEventListener("click", handle);
      btn.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          handle(e);
        }
      });
    });

    container.querySelectorAll('[data-action="set-status"]').forEach((btn) => {
      btn.addEventListener("click", () => {
        const qid = btn.dataset.qid;
        const target = btn.dataset.status;
        const cur = getRecord(qid).status;
        const nextStatus = cur === target ? "new" : target;
        updateRecord(qid, { status: nextStatus }, "status");
        showToast(`已标记为「${STATUS_META[nextStatus].label}」`);
        updateHeaderFooter();
        rerender();
      });
    });

    container.querySelectorAll('[data-action="practice-one"]').forEach((btn) => {
      btn.addEventListener("click", () => {
        setView("practice", { scope: "all", focusQuestionId: btn.dataset.qid });
      });
    });

    container.querySelectorAll('[data-action="edit-note"]').forEach((ta) => {
      let t;
      ta.addEventListener("input", () => {
        clearTimeout(t);
        t = setTimeout(() => {
          updateRecord(ta.dataset.qid, { note: ta.value }, "note");
        }, 350);
      });
    });
  }

  function buildFilterBarHtml(prefix, f, totalMatched) {
    const repos = getUniqueRepos();
    return `
      <div class="filter-bar">
        <input type="text" class="filter-input" id="${prefix}-search" value="${escapeHtml(f.search)}" placeholder="筛选关键词、代码文件、标签或笔记..." />
        <select class="filter-select" id="${prefix}-repo" aria-label="来源仓库">
          <option value="all" ${f.repo === "all" ? "selected" : ""}>全部来源</option>
          ${repos.map((rp) => `<option value="${escapeHtml(rp)}" ${f.repo === rp ? "selected" : ""}>${escapeHtml(rp)}</option>`).join("")}
        </select>
        <select class="filter-select" id="${prefix}-difficulty" aria-label="难度">
          <option value="all" ${f.difficulty === "all" ? "selected" : ""}>全部难度</option>
          <option value="基础" ${f.difficulty === "基础" ? "selected" : ""}>基础</option>
          <option value="进阶" ${f.difficulty === "进阶" ? "selected" : ""}>进阶</option>
          <option value="深挖" ${f.difficulty === "深挖" ? "selected" : ""}>深挖</option>
        </select>
        <select class="filter-select" id="${prefix}-status" aria-label="掌握状态">
          <option value="all" ${f.status === "all" ? "selected" : ""}>全部状态</option>
          <option value="new" ${f.status === "new" ? "selected" : ""}>未开始</option>
          <option value="review" ${f.status === "review" ? "selected" : ""}>待重练</option>
          <option value="learning" ${f.status === "learning" ? "selected" : ""}>练习中</option>
          <option value="mastered" ${f.status === "mastered" ? "selected" : ""}>已掌握</option>
        </select>
        <button class="filter-toggle ${f.starredOnly ? "is-active" : ""}" id="${prefix}-starred" type="button">
          ★ 仅收藏
        </button>
        <span class="filter-count">${totalMatched} 题</span>
      </div>
    `;
  }

  function bindFilterBar(prefix, f, rerender) {
    const searchEl = document.getElementById(`${prefix}-search`);
    let timer;
    searchEl.addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        f.search = searchEl.value;
        rerender();
        const nextEl = document.getElementById(`${prefix}-search`);
        if (nextEl) {
          nextEl.focus();
          nextEl.setSelectionRange(nextEl.value.length, nextEl.value.length);
        }
      }, 150);
    });
    document.getElementById(`${prefix}-repo`).addEventListener("change", (e) => {
      f.repo = e.target.value;
      rerender();
    });
    document.getElementById(`${prefix}-difficulty`).addEventListener("change", (e) => {
      f.difficulty = e.target.value;
      rerender();
    });
    document.getElementById(`${prefix}-status`).addEventListener("change", (e) => {
      f.status = e.target.value;
      rerender();
    });
    document.getElementById(`${prefix}-starred`).addEventListener("click", () => {
      f.starredOnly = !f.starredOnly;
      rerender();
    });
  }

  /* -------- TIMELINE VIEW -------- */
  function renderTimeline() {
    const el = document.getElementById("view-timeline");
    const f = appState.filters.timeline;
    const { sessions, questions } = appState.data;
    const qMap = Object.fromEntries(questions.map((q) => [q.id, q]));

    let bodyHtml = "";
    let matchedTotal = 0;

    if (appState.timelineMode === "sessions") {
      const sortedSessions = [...sessions].sort((a, b) => (b.date || "").localeCompare(a.date || ""));
      const groups = sortedSessions
        .map((s) => {
          const sQs = (s.questionIds || [])
            .map((id) => qMap[id])
            .filter(Boolean)
            .filter((q) => matchesFilters(q, f, false));
          matchedTotal += sQs.length;
          return { session: s, questions: sQs };
        })
        .filter((g) => g.questions.length > 0);

      bodyHtml = groups.length
        ? `<div class="timeline">
            ${groups
              .map(({ session, questions: sQs }) => {
                const fullStats = computeStats((session.questionIds || []).map((id) => qMap[id]).filter(Boolean));
                return `
                <div class="timeline-group">
                  <span class="timeline-dot" aria-hidden="true"></span>
                  <div class="session-head">
                    <div>
                      <div class="session-date-row">
                        <span class="session-date">${escapeHtml(session.date)}</span>
                        <span class="pill pill-accent">${escapeHtml(session.phase)}</span>
                        <span class="pill pill-neutral">${escapeHtml(session.source)}</span>
                      </div>
                      <h2 class="session-title">${escapeHtml(session.title)}</h2>
                      <p class="session-summary">${escapeHtml(session.summary)}</p>
                      <div class="session-meta-bar">
                        <span>预计 ${escapeHtml(session.estimatedMinutes || 30)} min</span>
                        <span>已掌握 ${fullStats.mastered}/${fullStats.total}</span>
                        <div class="session-progress"><div class="session-progress-fill" style="width:${fullStats.masteredPct}%"></div></div>
                      </div>
                    </div>
                    <button class="btn btn-soft btn-sm" type="button" data-practice-session="${escapeHtml(session.id)}">模拟本场 →</button>
                  </div>
                  <div class="q-list">
                    ${sQs.map(buildQuestionCardHtml).join("")}
                  </div>
                </div>`;
              })
              .join("")}
          </div>`
        : `<div class="empty-state"><h3>没有匹配的题目</h3><p>试试调整筛选条件或清空搜索关键词。</p><button class="btn btn-secondary btn-sm" type="button" id="btn-tl-clear">重置筛选</button></div>`;
    } else {
      // Activity mode: grouped by actual practice date
      const practiced = questions
        .filter((q) => getRecord(q.id).lastPracticedAt && matchesFilters(q, f, false))
        .sort((a, b) => (getRecord(b.id).lastPracticedAt || "").localeCompare(getRecord(a.id).lastPracticedAt || ""));
      matchedTotal = practiced.length;

      const byDay = {};
      for (const q of practiced) {
        const day = formatDateShort(getRecord(q.id).lastPracticedAt);
        if (!byDay[day]) byDay[day] = [];
        byDay[day].push(q);
      }
      const days = Object.keys(byDay).sort((a, b) => b.localeCompare(a));

      bodyHtml = days.length
        ? `<div class="timeline">
            ${days
              .map(
                (day) => `
              <div class="timeline-group">
                <span class="timeline-dot" aria-hidden="true"></span>
                <div class="session-head">
                  <div>
                    <div class="session-date-row">
                      <span class="session-date">${escapeHtml(day)}</span>
                      <span class="pill pill-neutral">练习 ${byDay[day].length} 题</span>
                    </div>
                    <h2 class="session-title">我的复盘与作答记录</h2>
                  </div>
                </div>
                <div class="q-list">
                  ${byDay[day]
                    .map((q) => {
                      const r = getRecord(q.id);
                      const timeStr = formatTimeHHMM(r.lastPracticedAt);
                      return `
                      <div>
                        <div style="font-size:11.5px;font-family:var(--font-mono);color:var(--ink-muted);margin:0 0 5px 4px">
                          更新于 ${timeStr}${r.lastElapsedSeconds ? ` · 用时 ${formatDuration(r.lastElapsedSeconds)}` : ""}
                        </div>
                        ${buildQuestionCardHtml(q)}
                        ${
                          !appState.openCardIds.has(q.id) && (r.note || r.draft)
                            ? `<div class="activity-snippet">${escapeHtml(r.note || r.draft).slice(0, 180)}</div>`
                            : ""
                        }
                      </div>`;
                    })
                    .join("")}
                </div>
              </div>`
              )
              .join("")}
          </div>`
        : `<div class="empty-state"><h3>还没有练习记录</h3><p>去「模拟面试」作答、标记掌握度或写下复盘笔记后，这里会自动按日期归档。</p><button class="btn btn-primary btn-sm" type="button" id="btn-tl-go-practice">去模拟面试</button></div>`;
    }

    el.innerHTML = `
      <div class="view-header">
        <div>
          <h1 class="view-title">时间线回顾</h1>
          <p class="view-subtitle">按出题场次或你的实际练习日期，回看每一轮复盘轨迹。</p>
        </div>
        <div class="mode-switch" role="tablist">
          <button class="mode-btn ${appState.timelineMode === "sessions" ? "is-active" : ""}" type="button" data-tl-mode="sessions">按出题场次</button>
          <button class="mode-btn ${appState.timelineMode === "activity" ? "is-active" : ""}" type="button" data-tl-mode="activity">按练习日期</button>
        </div>
      </div>
      ${buildFilterBarHtml("tl", f, matchedTotal)}
      ${bodyHtml}
    `;

    el.querySelectorAll("[data-tl-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        appState.timelineMode = btn.dataset.tlMode;
        renderTimeline();
      });
    });
    el.querySelectorAll("[data-practice-session]").forEach((btn) => {
      btn.addEventListener("click", () => {
        setView("practice", { scope: `session:${btn.dataset.practiceSession}` });
      });
    });
    const clearBtn = el.querySelector("#btn-tl-clear");
    if (clearBtn) {
      clearBtn.addEventListener("click", () => {
        appState.filters.timeline = { search: "", repo: "all", difficulty: "all", status: "all", starredOnly: false };
        renderTimeline();
      });
    }
    const goPractice = el.querySelector("#btn-tl-go-practice");
    if (goPractice) {
      goPractice.addEventListener("click", () => setView("practice", { scope: "all" }));
    }
    bindFilterBar("tl", f, renderTimeline);
    bindCardInteractions(el, renderTimeline);
  }

  /* -------- CATEGORY VIEW -------- */
  function renderCategory() {
    const el = document.getElementById("view-category");
    const f = appState.filters.category;
    const { categories } = appState.data.profile;
    const { questions } = appState.data;
    const filtered = questions.filter((q) => matchesFilters(q, f, true));
    const activeCat = categories.find((c) => c.id === f.selected);

    const tabsHtml = [
      `<button class="cat-tab ${f.selected === "all" ? "is-active" : ""}" type="button" data-cat="all">
        全部 <span class="cat-tab-num">${questions.length}</span>
      </button>`,
      ...categories.map((c) => {
        const count = questions.filter((q) => q.category === c.id).length;
        return `<button class="cat-tab ${f.selected === c.id ? "is-active" : ""}" type="button" data-cat="${escapeHtml(c.id)}">
          ${escapeHtml(c.short)} <span class="cat-tab-num">${count}</span>
        </button>`;
      }),
    ].join("");

    const bannerStats = computeStats(
      f.selected === "all" ? questions : questions.filter((q) => q.category === f.selected)
    );

    el.innerHTML = `
      <div class="view-header">
        <div>
          <h1 class="view-title">技术类别</h1>
          <p class="view-subtitle">按技术域聚焦薄弱环节，随时发起专项模拟面试。</p>
        </div>
      </div>

      <div class="category-tabs">${tabsHtml}</div>

      <div class="category-banner">
        <div>
          <h2 class="category-banner-title">${activeCat ? escapeHtml(activeCat.label) : "全部技术域"}</h2>
          <p class="category-banner-desc">
            ${activeCat ? escapeHtml(activeCat.description) : "覆盖后端 Node.js、MongoDB 一致性、支付安全、异步存储、微信小程序、前端体验、系统设计与项目复盘。"}
            · 已掌握 ${bannerStats.mastered}/${bannerStats.total}（${bannerStats.masteredPct}%）
          </p>
        </div>
        <button class="btn btn-primary btn-sm" type="button" id="btn-cat-practice">
          ${activeCat ? "专项模拟本类 →" : "开始全部练习 →"}
        </button>
      </div>

      ${buildFilterBarHtml("cat", f, filtered.length)}

      ${
        filtered.length
          ? `<div class="q-list">${filtered.map(buildQuestionCardHtml).join("")}</div>`
          : `<div class="empty-state"><h3>当前筛选下没有题目</h3><p>换一个技术类别或重置筛选条件试试。</p><button class="btn btn-secondary btn-sm" type="button" id="btn-cat-clear">重置筛选</button></div>`
      }
    `;

    el.querySelectorAll("[data-cat]").forEach((btn) => {
      btn.addEventListener("click", () => {
        f.selected = btn.dataset.cat;
        renderCategory();
      });
    });
    el.querySelector("#btn-cat-practice").addEventListener("click", () => {
      setView("practice", { scope: f.selected === "all" ? "all" : `category:${f.selected}` });
    });
    const clearBtn = el.querySelector("#btn-cat-clear");
    if (clearBtn) {
      clearBtn.addEventListener("click", () => {
        const keep = f.selected;
        appState.filters.category = { selected: keep, search: "", repo: "all", difficulty: "all", status: "all", starredOnly: false };
        renderCategory();
      });
    }
    bindFilterBar("cat", f, renderCategory);
    bindCardInteractions(el, renderCategory);
  }

  /* -------- PRACTICE / MOCK INTERVIEW VIEW -------- */
  function stopTimer() {
    if (appState.practice.intervalId) {
      clearInterval(appState.practice.intervalId);
      appState.practice.intervalId = null;
    }
    appState.practice.running = false;
  }

  function resetTimer() {
    stopTimer();
    appState.practice.elapsedSeconds = 0;
    updateTimerDisplay();
  }

  function toggleTimer() {
    if (appState.practice.running) {
      stopTimer();
    } else {
      appState.practice.running = true;
      appState.practice.intervalId = setInterval(() => {
        appState.practice.elapsedSeconds += 1;
        updateTimerDisplay();
      }, 1000);
    }
    const btn = document.getElementById("btn-timer-toggle");
    if (btn) btn.textContent = appState.practice.running ? "暂停" : "开始";
  }

  function updateTimerDisplay() {
    const readout = document.getElementById("timer-readout");
    if (!readout) return;
    const { timerMode, elapsedSeconds } = appState.practice;
    readout.classList.remove("is-warning", "is-over");
    if (timerMode > 0) {
      const remain = timerMode - elapsedSeconds;
      if (remain >= 0) {
        readout.textContent = formatDuration(remain);
        if (remain <= 60) readout.classList.add("is-warning");
      } else {
        readout.textContent = `-${formatDuration(Math.abs(remain))}`;
        readout.classList.add("is-over");
      }
    } else {
      readout.textContent = formatDuration(elapsedSeconds);
    }
  }

  function buildScopeQueue(scope, shuffle) {
    const { questions, sessions } = appState.data;
    let list = [...questions];

    if (scope === "weak") {
      list = questions.filter((q) => ["review", "learning"].includes(getRecord(q.id).status));
      if (!list.length) list = questions.filter((q) => getRecord(q.id).status !== "mastered");
    } else if (scope === "starred") {
      list = questions.filter((q) => getRecord(q.id).starred);
    } else if (scope.startsWith("session:")) {
      const sid = scope.slice("session:".length);
      const s = sessions.find((item) => item.id === sid);
      const qMap = Object.fromEntries(questions.map((q) => [q.id, q]));
      list = s ? (s.questionIds || []).map((id) => qMap[id]).filter(Boolean) : [];
    } else if (scope.startsWith("category:")) {
      const cid = scope.slice("category:".length);
      list = questions.filter((q) => q.category === cid);
    } else if (scope.startsWith("repo:")) {
      const rname = scope.slice("repo:".length);
      list = questions.filter((q) => q.repo === rname);
    }

    const ids = list.map((q) => q.id);
    if (shuffle) {
      for (let i = ids.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [ids[i], ids[j]] = [ids[j], ids[i]];
      }
    }
    return ids;
  }

  function startPracticeScope(scope, focusQuestionId = null) {
    appState.practice.scope = scope;
    appState.practice.queue = buildScopeQueue(scope, appState.practice.shuffle);
    if (focusQuestionId) {
      const idx = appState.practice.queue.indexOf(focusQuestionId);
      appState.practice.index = idx >= 0 ? idx : 0;
    } else {
      appState.practice.index = 0;
    }
    appState.practice.revealedFollowUps = 0;
    appState.practice.answerRevealed = false;
    resetTimer();
  }

  function renderPractice() {
    const el = document.getElementById("view-practice");
    if (!appState.practice.queue.length && appState.practice.scope === "all") {
      appState.practice.queue = buildScopeQueue("all", false);
    }

    const { sessions, questions, profile } = appState.data;
    const repos = getUniqueRepos();
    const scopeOptions = `
      <option value="all" ${appState.practice.scope === "all" ? "selected" : ""}>全部题目（${questions.length}）</option>
      <option value="weak" ${appState.practice.scope === "weak" ? "selected" : ""}>薄弱点 / 未掌握</option>
      <option value="starred" ${appState.practice.scope === "starred" ? "selected" : ""}>仅已收藏</option>
      <optgroup label="按出题场次">
        ${sessions
          .map(
            (s) =>
              `<option value="session:${escapeHtml(s.id)}" ${appState.practice.scope === `session:${s.id}` ? "selected" : ""}>${escapeHtml(s.date)} · ${escapeHtml(s.phase)}</option>`
          )
          .join("")}
      </optgroup>
      <optgroup label="按技术类别">
        ${(profile.categories || [])
          .map(
            (c) =>
              `<option value="category:${escapeHtml(c.id)}" ${appState.practice.scope === `category:${c.id}` ? "selected" : ""}>${escapeHtml(c.label)}</option>`
          )
          .join("")}
      </optgroup>
      <optgroup label="按代码仓库">
        ${repos
          .map(
            (rp) =>
              `<option value="repo:${escapeHtml(rp)}" ${appState.practice.scope === `repo:${rp}` ? "selected" : ""}>${escapeHtml(rp)}</option>`
          )
          .join("")}
      </optgroup>
    `;

    const toolbarHtml = `
      <div class="practice-toolbar">
        <div class="practice-scope">
          <select class="filter-select" id="practice-scope-select" aria-label="练习范围">${scopeOptions}</select>
          <button class="filter-toggle ${appState.practice.shuffle ? "is-active" : ""}" id="btn-practice-shuffle" type="button">
            随机顺序
          </button>
        </div>
        <div class="timer-box">
          <select class="filter-select" id="timer-mode-select" aria-label="计时模式">
            <option value="180" ${appState.practice.timerMode === 180 ? "selected" : ""}>3 分钟</option>
            <option value="300" ${appState.practice.timerMode === 300 ? "selected" : ""}>5 分钟</option>
            <option value="480" ${appState.practice.timerMode === 480 ? "selected" : ""}>8 分钟</option>
            <option value="0" ${appState.practice.timerMode === 0 ? "selected" : ""}>正计时</option>
          </select>
          <span class="timer-readout" id="timer-readout">05:00</span>
          <button class="btn btn-soft btn-sm" id="btn-timer-toggle" type="button">${appState.practice.running ? "暂停" : "开始"}</button>
          <button class="btn btn-ghost btn-sm" id="btn-timer-reset" type="button">重置</button>
        </div>
      </div>
    `;

    const qId = appState.practice.queue[appState.practice.index];
    const q = questions.find((item) => item.id === qId);

    if (!q) {
      el.innerHTML = `${toolbarHtml}
        <div class="empty-state">
          <h3>当前练习范围内暂无题目</h3>
          <p>请切换为「全部题目」或先收藏一些题目。</p>
          <button class="btn btn-primary btn-sm" id="btn-practice-fallback" type="button">切换为全部题目</button>
        </div>`;
      bindPracticeToolbar(el);
      const fb = el.querySelector("#btn-practice-fallback");
      if (fb) fb.addEventListener("click", () => { startPracticeScope("all"); renderPractice(); });
      return;
    }

    const r = getRecord(q.id);
    const sm = STATUS_META[r.status];
    const totalFollowUps = (q.followUps || []).length;
    const shownFollowUps = (q.followUps || []).slice(0, appState.practice.revealedFollowUps);

    el.innerHTML = `
      ${toolbarHtml}
      <div class="practice-layout">
        <div class="practice-stage">
          <div class="stage-top">
            <div class="stage-meta">
              <span class="qid">${escapeHtml(q.id)}</span>
              <span class="pill pill-accent">${escapeHtml(getCategoryLabel(q.category))}</span>
              <span class="pill ${DIFF_CLASS[q.difficulty] || "pill-neutral"}">${escapeHtml(q.difficulty)}</span>
              <span class="status-pill ${sm.cls}">${sm.label}</span>
            </div>
            <div style="display:flex;align-items:center;gap:8px">
              <span class="stage-counter">${appState.practice.index + 1} / ${appState.practice.queue.length}</span>
              <button class="star-btn ${r.starred ? "is-starred" : ""}" id="btn-stage-star" type="button" title="收藏" aria-label="收藏">
                ${starIcon(r.starred)}
              </button>
            </div>
          </div>

          <h1 class="stage-question">${escapeHtml(q.question)}</h1>

          <div class="stage-ref-row">
            <a class="code-link" href="${escapeHtml(q.githubUrl || "#")}" target="_blank" rel="noopener noreferrer">
              <code>${escapeHtml(q.repo)}</code> · ${escapeHtml(q.codeRef)} ${extIcon()}
            </a>
            ${(q.tags || []).map((t) => `<span class="tag-chip">${escapeHtml(t)}</span>`).join("")}
          </div>

          <div>
            <div class="stage-answer-label">
              <span>我的回答草稿（建议先口头说一遍，再写下核心要点）</span>
              <span class="stage-answer-meta" id="draft-char-count">${(r.draft || "").length} 字 · 自动保存</span>
            </div>
            <textarea class="stage-textarea" id="stage-draft" placeholder="例如：1. 先定位问题根因...  2. 修复方案与权衡...  3. 上线兜底与监控...">${escapeHtml(r.draft || "")}</textarea>
          </div>

          <div class="reveal-actions">
            ${
              appState.practice.revealedFollowUps < totalFollowUps
                ? `<button class="btn btn-secondary" id="btn-next-followup" type="button">模拟面试官追问（${appState.practice.revealedFollowUps}/${totalFollowUps}）</button>`
                : `<span class="pill pill-neutral">已展示全部 ${totalFollowUps} 个追问</span>`
            }
            <button class="btn ${appState.practice.answerRevealed ? "btn-soft" : "btn-primary"}" id="btn-toggle-answer" type="button">
              ${appState.practice.answerRevealed ? "隐藏参考要点" : "查看代码发现 & 参考要点"}
            </button>
          </div>

          ${
            shownFollowUps.length
              ? `
            <div class="revealed-panel">
              <div class="detail-block-title">面试官追问</div>
              <ol class="detail-list is-followup">
                ${shownFollowUps.map((f) => `<li>${escapeHtml(f)}</li>`).join("")}
              </ol>
            </div>`
              : ""
          }

          ${
            appState.practice.answerRevealed
              ? `
            <div class="revealed-panel">
              ${
                q.codeFindings
                  ? `<div style="margin-bottom:14px">
                      <div class="detail-block-title">真实代码发现 / 避坑提示</div>
                      <div class="finding-callout">${escapeHtml(q.codeFindings)}</div>
                    </div>`
                  : ""
              }
              <div class="detail-block-title">参考答题要点</div>
              <ul class="detail-list">
                ${(q.answerPoints || []).map((p) => `<li>${escapeHtml(p)}</li>`).join("")}
              </ul>
              ${
                (q.bonusPoints || []).length
                  ? `<div style="margin-top:14px">
                      <div class="detail-block-title">加分亮点</div>
                      <ul class="detail-list">
                        ${q.bonusPoints.map((p) => `<li>${escapeHtml(p)}</li>`).join("")}
                      </ul>
                    </div>`
                  : ""
              }
              <div class="note-box" style="margin-top:14px">
                <div class="detail-block-title">我的复盘笔记</div>
                <textarea class="note-textarea" id="stage-note" placeholder="对照参考要点，记下漏掉的知识点或需要补课的方向...">${escapeHtml(r.note || "")}</textarea>
              </div>
            </div>`
              : ""
          }

          <div class="stage-footer">
            <div class="status-group">
              <span style="font-size:12px;color:var(--ink-muted);margin-right:4px">自评：</span>
              <button class="status-btn ${r.status === "review" ? "is-active" : ""}" type="button" data-stage-status="review">待重练</button>
              <button class="status-btn ${r.status === "learning" ? "is-active" : ""}" type="button" data-stage-status="learning">练习中</button>
              <button class="status-btn ${r.status === "mastered" ? "is-active" : ""}" type="button" data-stage-status="mastered">已掌握</button>
            </div>
            <div class="stage-nav-btns">
              <button class="btn btn-secondary btn-sm" id="btn-prev-q" type="button" ${appState.practice.index === 0 ? "disabled style='opacity:0.45'" : ""}>← 上一题</button>
              <button class="btn btn-primary btn-sm" id="btn-next-q" type="button" ${appState.practice.index >= appState.practice.queue.length - 1 ? "disabled style='opacity:0.45'" : ""}>下一题 →</button>
            </div>
          </div>
        </div>

        <aside class="practice-queue" aria-label="题号队列">
          <div class="queue-panel-title">
            <span>本轮队列</span>
            <span class="qid">${appState.practice.queue.length}</span>
          </div>
          <div class="queue-grid">
            ${appState.practice.queue
              .map((id, idx) => {
                const st = getRecord(id).status;
                return `<button class="q-num-btn ${idx === appState.practice.index ? "is-current" : ""}" data-status="${st}" data-jump-idx="${idx}" type="button" title="${escapeHtml(id)}">${idx + 1}</button>`;
              })
              .join("")}
          </div>
          <div class="kbd-hint">
            快捷键：<br/>
            <span class="kbd">←</span> <span class="kbd">→</span> 切换题目<br/>
            <span class="kbd">Space</span> 展开/隐藏要点<br/>
            <span class="kbd">/</span> 全局搜索
          </div>
        </aside>
      </div>
    `;

    updateTimerDisplay();
    bindPracticeToolbar(el);

    el.querySelector("#btn-stage-star").addEventListener("click", () => {
      updateRecord(q.id, { starred: !r.starred }, null);
      showToast(!r.starred ? "已收藏该题" : "已取消收藏");
      renderPractice();
    });

    const draftEl = el.querySelector("#stage-draft");
    let draftTimer;
    draftEl.addEventListener("input", () => {
      document.getElementById("draft-char-count").textContent = `${draftEl.value.length} 字 · 保存中...`;
      clearTimeout(draftTimer);
      draftTimer = setTimeout(() => {
        updateRecord(
          q.id,
          { draft: draftEl.value, lastElapsedSeconds: appState.practice.elapsedSeconds },
          "draft"
        );
        const meta = document.getElementById("draft-char-count");
        if (meta) meta.textContent = `${draftEl.value.length} 字 · 已保存`;
      }, 400);
    });

    const noteEl = el.querySelector("#stage-note");
    if (noteEl) {
      let noteTimer;
      noteEl.addEventListener("input", () => {
        clearTimeout(noteTimer);
        noteTimer = setTimeout(() => {
          updateRecord(q.id, { note: noteEl.value }, "note");
        }, 350);
      });
    }

    const followBtn = el.querySelector("#btn-next-followup");
    if (followBtn) {
      followBtn.addEventListener("click", () => {
        appState.practice.revealedFollowUps += 1;
        renderPractice();
      });
    }

    el.querySelector("#btn-toggle-answer").addEventListener("click", () => {
      appState.practice.answerRevealed = !appState.practice.answerRevealed;
      renderPractice();
    });

    el.querySelectorAll("[data-stage-status]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.dataset.stageStatus;
        const nextStatus = getRecord(q.id).status === target ? "new" : target;
        updateRecord(
          q.id,
          { status: nextStatus, lastElapsedSeconds: appState.practice.elapsedSeconds },
          "status"
        );
        showToast(`已标记为「${STATUS_META[nextStatus].label}」`);
        updateHeaderFooter();
        renderPractice();
      });
    });

    el.querySelector("#btn-prev-q").addEventListener("click", () => jumpPracticeIndex(appState.practice.index - 1));
    el.querySelector("#btn-next-q").addEventListener("click", () => jumpPracticeIndex(appState.practice.index + 1));
    el.querySelectorAll("[data-jump-idx]").forEach((btn) => {
      btn.addEventListener("click", () => jumpPracticeIndex(Number(btn.dataset.jumpIdx)));
    });
  }

  function bindPracticeToolbar(el) {
    el.querySelector("#practice-scope-select").addEventListener("change", (e) => {
      startPracticeScope(e.target.value);
      renderPractice();
    });
    el.querySelector("#btn-practice-shuffle").addEventListener("click", () => {
      appState.practice.shuffle = !appState.practice.shuffle;
      startPracticeScope(appState.practice.scope);
      renderPractice();
    });
    el.querySelector("#timer-mode-select").addEventListener("change", (e) => {
      appState.practice.timerMode = Number(e.target.value);
      resetTimer();
    });
    el.querySelector("#btn-timer-toggle").addEventListener("click", toggleTimer);
    el.querySelector("#btn-timer-reset").addEventListener("click", () => {
      resetTimer();
      const btn = document.getElementById("btn-timer-toggle");
      if (btn) btn.textContent = "开始";
    });
  }

  function jumpPracticeIndex(idx) {
    if (idx < 0 || idx >= appState.practice.queue.length) return;
    appState.practice.index = idx;
    appState.practice.revealedFollowUps = 0;
    appState.practice.answerRevealed = false;
    resetTimer();
    renderPractice();
  }

  /* -------- SEARCH MODAL -------- */
  function openSearchModal() {
    const modal = document.getElementById("modal-search");
    modal.hidden = false;
    const input = document.getElementById("input-global-search");
    input.value = "";
    renderSearchResults("");
    setTimeout(() => input.focus(), 20);
  }

  function closeSearchModal() {
    document.getElementById("modal-search").hidden = true;
  }

  function renderSearchResults(query) {
    const container = document.getElementById("search-modal-results");
    const hits = appState.data.questions.filter((q) =>
      matchesFilters(q, { search: query, repo: "all", difficulty: "all", status: "all", starredOnly: false }, false)
    );
    if (!hits.length) {
      container.innerHTML = `<div style="padding:28px;text-align:center;color:var(--ink-muted);font-size:13.5px">没有找到与「${escapeHtml(query)}」相关的题目</div>`;
      return;
    }
    container.innerHTML = hits
      .slice(0, 12)
      .map((q) => {
        const sm = STATUS_META[getRecord(q.id).status];
        return `
        <button class="search-hit" type="button" data-hit-qid="${escapeHtml(q.id)}">
          <div class="q-meta-row" style="margin-bottom:4px">
            <span class="qid">${escapeHtml(q.id)}</span>
            <span class="pill pill-neutral">${escapeHtml(getCategoryLabel(q.category))}</span>
            <span class="pill ${DIFF_CLASS[q.difficulty] || "pill-neutral"}">${escapeHtml(q.difficulty)}</span>
            <span class="status-pill ${sm.cls}">${sm.label}</span>
          </div>
          <div style="font-size:13.5px;color:var(--ink-primary);font-weight:500">${escapeHtml(q.question)}</div>
          <div style="font-size:12px;font-family:var(--font-mono);color:var(--ink-muted);margin-top:3px">${escapeHtml(q.repo)} · ${escapeHtml(q.codeRef)}</div>
        </button>`;
      })
      .join("");

    container.querySelectorAll("[data-hit-qid]").forEach((btn) => {
      btn.addEventListener("click", () => {
        closeSearchModal();
        setView("practice", { scope: "all", focusQuestionId: btn.dataset.hitQid });
      });
    });
  }

  /* -------- BACKUP MODAL -------- */
  function openBackupModal() {
    const stats = computeStats();
    document.getElementById("backup-summary").innerHTML = `
      <div class="backup-stat"><strong>${stats.mastered + stats.learning + stats.review}</strong><span>已评价题目</span></div>
      <div class="backup-stat"><strong>${stats.noted}</strong><span>草稿 / 笔记数</span></div>
      <div class="backup-stat"><strong>${appState.progress.history.length}</strong><span>累计练习动作</span></div>
    `;
    document.getElementById("modal-backup").hidden = false;
  }

  function closeBackupModal() {
    document.getElementById("modal-backup").hidden = true;
  }

  function exportProgressJson() {
    const payload = {
      exportedAt: new Date().toISOString(),
      schemaVersion: 1,
      progress: appState.progress,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `jobreview-progress-${formatDateShort(new Date().toISOString())}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast("已导出 JSON 备份文件");
  }

  function importProgressJson(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        const incoming = parsed.progress || parsed;
        if (!incoming || typeof incoming.records !== "object") {
          throw new Error("Invalid format");
        }
        appState.progress = {
          records: { ...appState.progress.records, ...incoming.records },
          history: Array.isArray(incoming.history) ? incoming.history : appState.progress.history,
        };
        saveProgress();
        closeBackupModal();
        renderCurrentView();
        showToast("进度与笔记已恢复");
      } catch {
        showToast("导入失败：JSON 格式不正确");
      }
    };
    reader.readAsText(file);
  }

  /* -------- THEME -------- */
  function initTheme() {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "dark" || saved === "light") {
      document.documentElement.setAttribute("data-theme", saved);
    } else if (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches) {
      document.documentElement.setAttribute("data-theme", "dark");
    }
  }

  function toggleTheme() {
    const cur = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
    const next = cur === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem(THEME_KEY, next);
  }

  /* -------- BOOTSTRAP -------- */
  function bindGlobalEvents() {
    document.getElementById("btn-brand-home").addEventListener("click", () => setView("overview"));
    document.querySelectorAll(".nav-tab").forEach((tab) => {
      tab.addEventListener("click", () => setView(tab.dataset.view));
    });
    document.getElementById("btn-theme-toggle").addEventListener("click", toggleTheme);

    // Search modal
    document.getElementById("btn-search-open").addEventListener("click", openSearchModal);
    document.getElementById("btn-search-close").addEventListener("click", closeSearchModal);
    document.getElementById("modal-search").addEventListener("click", (e) => {
      if (e.target.id === "modal-search") closeSearchModal();
    });
    document.getElementById("input-global-search").addEventListener("input", (e) => {
      renderSearchResults(e.target.value);
    });

    // Backup modal
    document.getElementById("btn-backup-open").addEventListener("click", openBackupModal);
    document.getElementById("btn-backup-close").addEventListener("click", closeBackupModal);
    document.getElementById("modal-backup").addEventListener("click", (e) => {
      if (e.target.id === "modal-backup") closeBackupModal();
    });
    document.getElementById("btn-export-json").addEventListener("click", exportProgressJson);
    document.getElementById("input-import-json").addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (file) importProgressJson(file);
      e.target.value = "";
    });
    document.getElementById("btn-reset-progress").addEventListener("click", () => {
      if (!confirm("确定要清空当前浏览器中的所有练习进度、笔记和收藏吗？（题库本身不会被删除）")) return;
      appState.progress = defaultProgress();
      saveProgress();
      closeBackupModal();
      renderCurrentView();
      showToast("已清空本地进度");
    });

    // Keyboard shortcuts
    document.addEventListener("keydown", (e) => {
      const tag = (e.target.tagName || "").toLowerCase();
      const isTyping = tag === "input" || tag === "textarea" || tag === "select";

      if (e.key === "Escape") {
        closeSearchModal();
        closeBackupModal();
        return;
      }
      if (e.key === "/" && !isTyping) {
        e.preventDefault();
        openSearchModal();
        return;
      }
      if (appState.view === "practice" && !isTyping) {
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          jumpPracticeIndex(appState.practice.index - 1);
        } else if (e.key === "ArrowRight") {
          e.preventDefault();
          jumpPracticeIndex(appState.practice.index + 1);
        } else if (e.key === " ") {
          e.preventDefault();
          appState.practice.answerRevealed = !appState.practice.answerRevealed;
          renderPractice();
        }
      }
    });
  }

  async function init() {
    initTheme();
    await loadData();
    bindGlobalEvents();
    renderCurrentView();
  }

  init();
})();
