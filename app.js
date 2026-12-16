(function () {
  'use strict';
  const DATA = window.REVIEW_DATA;
  if (!DATA) { console.error('REVIEW_DATA 未加载'); return; }
  document.documentElement.classList.add('js');

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const LETTERS = 'ABCDEFGH';
  const TOPIC_MAP = Object.fromEntries(DATA.topics.map(t => [t.id, t]));
  const OUTLINE_MAP = Object.fromEntries(DATA.outlines.map(o => [o.id, o]));
  const ESC = {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'};
  const esc = v => String(v ?? '').replace(/[&<>"']/g, ch => ESC[ch]);
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const shuffle = arr => { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const pad2 = n => String(n).padStart(2, '0');
  const sameSet = (a, b) => a.length === b.length && a.slice().sort((x,y)=>x-y).every((v,i)=>v === b.slice().sort((x,y)=>x-y)[i]);

  const store = {
    get(key, fallback) { try { const raw = localStorage.getItem('infectiousReview.' + key); return raw === null ? fallback : JSON.parse(raw); } catch (e) { return fallback; } },
    set(key, value) { try { localStorage.setItem('infectiousReview.' + key, JSON.stringify(value)); } catch (e) { /* file:// 或隐私模式下降级为内存态 */ } }
  };
  let qrVisited = new Set(store.get('qrVisited', []));
  let wrongIds = new Set(store.get('wrongIds', []));
  let attempts = store.get('attempts', []);
  let reviewedOutlines = new Set(store.get('reviewedOutlines', []));

  let toastTimer = null;
  function toast(message) {
    const box = $('#toast');
    if (!box) return;
    box.textContent = message;
    box.classList.add('is-show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => box.classList.remove('is-show'), 2200);
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; }
    } catch (e) {}
    try {
      const ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.left = '-9999px';
      document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); return true;
    } catch (e) { return false; }
  }

  /* ---------- scroll, header, reveal ---------- */
  const sections = ['home', 'qr', 'quiz', 'outline', 'schedule'];
  const navLinks = $$('.nav-link');
  const scrollProgress = $('#scrollProgress');
  function updateScrollUi() {
    const doc = document.documentElement;
    const total = doc.scrollHeight - window.innerHeight;
    const ratio = total > 0 ? Math.min(1, Math.max(0, window.scrollY / total)) : 0;
    if (scrollProgress) scrollProgress.style.width = (ratio * 100).toFixed(2) + '%';
    let active = 'home';
    for (const id of sections) {
      const node = document.getElementById(id);
      if (node && node.getBoundingClientRect().top <= 150) active = id;
    }
    navLinks.forEach(a => a.classList.toggle('active', a.getAttribute('href') === '#' + active));
  }
  let scrollTick = false;
  window.addEventListener('scroll', () => { if (!scrollTick) { requestAnimationFrame(() => { updateScrollUi(); scrollTick = false; }); scrollTick = true; } }, {passive:true});
  window.addEventListener('resize', updateScrollUi);

  const menuToggle = $('#menuToggle');
  const mainNav = $('#mainNav');
  if (menuToggle && mainNav) {
    const closeMenu = () => { mainNav.classList.remove('is-open'); menuToggle.setAttribute('aria-expanded', 'false'); menuToggle.setAttribute('aria-label', '打开导航菜单'); };
    menuToggle.addEventListener('click', () => {
      const open = !mainNav.classList.contains('is-open');
      mainNav.classList.toggle('is-open', open); menuToggle.setAttribute('aria-expanded', String(open)); menuToggle.setAttribute('aria-label', open ? '关闭导航菜单' : '打开导航菜单');
    });
    mainNav.addEventListener('click', e => { if (e.target.closest('a')) closeMenu(); });
    document.addEventListener('click', e => { if (!mainNav.contains(e.target) && !menuToggle.contains(e.target)) closeMenu(); });
  }

  let revealObserver = null;
  function observeReveals(root = document) {
    const nodes = $$('.reveal:not(.is-visible)', root);
    if (!('IntersectionObserver' in window)) { nodes.forEach(n => n.classList.add('is-visible')); return; }
    if (!revealObserver) {
      revealObserver = new IntersectionObserver(entries => {
        entries.forEach(entry => { if (entry.isIntersecting) { entry.target.classList.add('is-visible'); revealObserver.unobserve(entry.target); } });
      }, {threshold:0.08, rootMargin:'0px 0px -35px 0px'});
    }
    nodes.forEach(n => revealObserver.observe(n));
  }

  /* ---------- QR exercise centre ---------- */
  const qrGrid = $('#qrGrid');
  const qrSummary = $('#qrSummary');
  const qrModal = $('#qrModal');
  const qrModalContent = $('#qrModalContent');
  let lastFocusedBeforeModal = null;
  let activeModal = null;

  function renderQr() {
    if (!qrGrid) return;
    const total = DATA.qrQuizzes.reduce((a,q) => a + q.total, 0);
    const single = DATA.qrQuizzes.reduce((a,q) => a + q.single, 0);
    const multi = DATA.qrQuizzes.reduce((a,q) => a + q.multi, 0);
    if (qrSummary) {
      qrSummary.innerHTML = `<div><strong>${DATA.qrQuizzes.length} 份原卷 · ${total} 道题</strong>　按课程重点排序，建议先完成与本周授课同步的练习。</div><div class="qr-summary-chips"><span class="qr-summary-chip">单选题 ${single}</span><span class="qr-summary-chip">多选题 ${multi}</span><span class="qr-summary-chip">含病案串题</span></div>`;
    }
    qrGrid.innerHTML = DATA.qrQuizzes.map((q, idx) => {
      const visited = qrVisited.has(q.id);
      return `<article class="qr-card ${visited ? 'is-visited' : ''}" data-id="${q.id}" style="--accent:${q.accent};--soft:${q.soft}">
        <div class="qr-card-head"><span class="qr-card-badge">${esc(q.badge)}</span><span class="qr-card-week">${esc(q.week)}</span></div>
        <button class="qr-code-button" type="button" data-action="zoom-qr" data-id="${q.id}" aria-label="放大查看${esc(q.title)}二维码">
          <span class="qr-code-box"><img src="${esc(q.qr)}" alt="${esc(q.title)}二维码" loading="${idx < 2 ? 'eager' : 'lazy'}"></span>
        </button>
        <div class="qr-card-main">
          <h3 class="qr-card-title">${esc(q.title)}</h3>
          <p class="qr-card-tagline">${esc(q.tagline)}</p>
          <p class="qr-card-desc">${esc(q.desc)}</p>
          <div class="qr-meta"><span>${q.total} 题</span><span>单选 ${q.single}</span>${q.multi ? `<span>多选 ${q.multi}</span>` : '<span>全单选</span>'}</div>
          <div class="qr-card-actions">
            <a class="btn qr-open" href="${esc(q.url)}" target="_blank" rel="noopener noreferrer" data-action="open-qr" data-id="${q.id}">打开原卷 <span aria-hidden="true">↗</span></a>
            <button class="btn qr-zoom" type="button" data-action="zoom-qr" data-id="${q.id}">放大二维码</button>
          </div>
        </div>
        <span class="qr-visited-mark">✓ 已打开</span>
      </article>`;
    }).join('');
  }

  function markQrVisited(id) {
    if (!id) return;
    qrVisited.add(id); store.set('qrVisited', Array.from(qrVisited));
    const card = qrGrid && qrGrid.querySelector(`.qr-card[data-id="${id}"]`); if (card) card.classList.add('is-visited');
  }

  function openQrModal(id) {
    const q = DATA.qrQuizzes.find(item => item.id === id); if (!q) return;
    lastFocusedBeforeModal = document.activeElement;
    const visited = qrVisited.has(q.id);
    qrModalContent.innerHTML = `<div class="qr-modal-grid" style="--accent:${q.accent};--soft:${q.soft}">
      <div class="qr-modal-code"><img src="${esc(q.qr)}" alt="${esc(q.title)}二维码"></div>
      <div class="qr-modal-info">
        <span class="pill" style="background:${q.soft};color:${q.accent}">${esc(q.badge)} · ${esc(q.week)}</span>
        <h3 id="qrModalTitle">${esc(q.title)}</h3>
        <p class="modal-tagline">${esc(q.tagline)}</p>
        <p class="modal-desc">${esc(q.desc)}</p>
        <div class="modal-meta"><span>${q.total} 题</span><span>单选 ${q.single}</span><span>多选 ${q.multi}</span><span>${visited ? '已打开原卷' : '尚未打开'}</span></div>
        <div class="modal-actions">
          <a class="btn btn-primary" href="${esc(q.url)}" target="_blank" rel="noopener noreferrer" data-action="open-qr" data-id="${q.id}">打开原卷 <span aria-hidden="true">↗</span></a>
          <button class="btn btn-ghost" type="button" data-action="copy-qr" data-id="${q.id}">复制链接</button>
        </div>
        <details class="poster-details"><summary>查看原始海报</summary><img src="${esc(q.poster)}" alt="${esc(q.title)}原始海报" loading="lazy"></details>
      </div></div>`;
    activeModal = qrModal; qrModal.classList.add('is-open'); qrModal.setAttribute('aria-hidden', 'false'); document.body.classList.add('modal-open');
    setTimeout(() => { const closeBtn = qrModal.querySelector('.modal-close'); if (closeBtn) closeBtn.focus(); }, 20);
  }

  function closeModal(modal) {
    if (!modal) return;
    modal.classList.remove('is-open'); modal.setAttribute('aria-hidden', 'true');
    if (!document.querySelector('.modal.is-open')) document.body.classList.remove('modal-open');
    if (activeModal === modal) activeModal = null;
    if (lastFocusedBeforeModal && typeof lastFocusedBeforeModal.focus === 'function') lastFocusedBeforeModal.focus();
  }

  if (qrGrid) {
    qrGrid.addEventListener('click', e => {
      const zoom = e.target.closest('[data-action="zoom-qr"]'); if (zoom) { openQrModal(zoom.dataset.id); return; }
      const open = e.target.closest('[data-action="open-qr"]'); if (open) markQrVisited(open.dataset.id);
    });
  }
  if (qrModal) {
    qrModal.addEventListener('click', async e => {
      if (e.target.closest('[data-close-modal]')) { closeModal(qrModal); return; }
      const copy = e.target.closest('[data-action="copy-qr"]');
      if (copy) { const q = DATA.qrQuizzes.find(x => x.id === copy.dataset.id); if (q) { const ok = await copyText(q.url); toast(ok ? '原卷链接已复制' : '复制失败，请手动复制'); } }
      const open = e.target.closest('[data-action="open-qr"]'); if (open) markQrVisited(open.dataset.id);
    });
  }
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { const open = document.querySelector('.modal.is-open'); if (open) closeModal(open); } });

  /* ---------- course map ---------- */
  const scheduleTimeline = $('#scheduleTimeline');
  const scheduleFilter = $('#scheduleFilter');
  const courseFacts = $('#courseFacts');
  let scheduleKind = 'all';
  function renderCourseFacts() {
    if (!courseFacts) return;
    const facts = [
      ['课程名称','传染病学'], ['学年学期','2026—2027-1'], ['授课对象','2023级医学影像学本科1—2班'], ['学时 / 学分','35 学时 / 2 学分'], ['考核方式','考查']
    ];
    courseFacts.innerHTML = facts.map(([k,v]) => `<div class="course-fact"><small>${esc(k)}</small><strong>${esc(v)}</strong></div>`).join('');
  }
  function renderScheduleFilter() {
    if (!scheduleFilter) return;
    const opts = [['all','全部安排'],['theory','理论课堂'],['practice','CBL · 见习 · 实践']];
    scheduleFilter.innerHTML = opts.map(([id,label]) => `<button type="button" class="filter-btn ${scheduleKind===id?'is-active':''}" data-action="filter-schedule" data-kind="${id}" aria-pressed="${scheduleKind===id}">${esc(label)}</button>`).join('');
  }
  function renderSchedule() {
    if (!scheduleTimeline) return;
    const rows = DATA.schedule.filter(item => scheduleKind === 'all' || (scheduleKind === 'theory' ? item.type === '理论' : item.type !== '理论'));
    scheduleTimeline.innerHTML = rows.map((item, idx) => {
      const o = OUTLINE_MAP[item.outline] || {tone:'#0f766e', soft:'#e9f6f3', title:item.topic};
      return `<article class="schedule-item" style="--tone:${o.tone};--soft:${o.soft}">
        <div class="schedule-when"><strong>${esc(item.week)}</strong><span>${esc(item.day)} ${esc(item.period)}</span></div>
        <div class="schedule-rail"><span class="schedule-node"></span></div>
        <div class="schedule-card">
          <div>
            <div class="schedule-head"><span class="schedule-seq">课次 ${pad2(item.seq)}</span><span class="schedule-type">${esc(item.type)} · ${item.hours}学时</span></div>
            <h3 class="schedule-topic">${esc(item.topic)}</h3>
            <div class="schedule-meta"><span><i></i>${esc(item.teacher)}</span><span><i></i>${esc(item.venue)}</span></div>
          </div>
          <button type="button" class="schedule-jump" data-action="jump-outline" data-outline="${item.outline}">看提纲 →</button>
        </div>
      </article>`;
    }).join('');
  }
  if (scheduleFilter) scheduleFilter.addEventListener('click', e => { const b = e.target.closest('[data-kind]'); if (!b) return; scheduleKind = b.dataset.kind; renderScheduleFilter(); renderSchedule(); });
  if (scheduleTimeline) scheduleTimeline.addEventListener('click', e => { const b = e.target.closest('[data-action="jump-outline"]'); if (b) { activateOutline(b.dataset.outline, true); } });

  /* ---------- review atlas ---------- */
  const outlineNav = $('#outlineNav');
  const outlineDetail = $('#outlineDetail');
  const outlineSearch = $('#outlineSearch');
  const outlineProgressBar = $('#outlineProgressBar');
  const outlineProgressText = $('#outlineProgressText');
  let activeOutlineId = DATA.outlines[0].id;
  let outlineQuery = '';

  function outlineMatches(o, query) {
    if (!query) return true;
    const hay = [o.num,o.title,o.subtitle,o.week,o.summary,...o.keywords,...o.points.flatMap(p=>[p.k,p.v]),o.pearl,...o.traps].join(' ').toLowerCase();
    return query.toLowerCase().split(/\s+/).filter(Boolean).every(term => hay.includes(term));
  }
  function filteredOutlines() { return DATA.outlines.filter(o => outlineMatches(o, outlineQuery)); }
  function updateOutlineProgress() {
    const n = DATA.outlines.filter(o => reviewedOutlines.has(o.id)).length;
    if (outlineProgressBar) outlineProgressBar.style.width = (DATA.outlines.length ? n / DATA.outlines.length * 100 : 0) + '%';
    if (outlineProgressText) outlineProgressText.textContent = `${n} / ${DATA.outlines.length}`;
  }
  function renderOutlineNav() {
    if (!outlineNav) return;
    const list = filteredOutlines();
    if (!list.length) { outlineNav.innerHTML = '<div class="outline-empty">没有找到匹配的专题，换个关键词试试。</div>'; return; }
    outlineNav.innerHTML = list.map(o => `<button type="button" class="outline-nav-item ${o.id===activeOutlineId?'is-active':''} ${reviewedOutlines.has(o.id)?'is-reviewed':''}" style="--tone:${o.tone}" data-action="select-outline" data-id="${o.id}" aria-current="${o.id===activeOutlineId?'true':'false'}">
      <span class="outline-nav-num">${esc(o.num)}</span>
      <span class="outline-nav-text"><strong>${esc(o.title)}</strong><small>${esc(o.week)} · ${esc(o.subtitle)}</small></span>
      <span class="outline-nav-check" aria-label="${reviewedOutlines.has(o.id)?'已复习':'未复习'}">✓</span>
    </button>`).join('');
  }
  function renderOutlineDetail() {
    if (!outlineDetail) return;
    const list = filteredOutlines();
    const o = DATA.outlines.find(item => item.id === activeOutlineId);
    if (!o || !list.some(item => item.id === o.id)) {
      outlineDetail.innerHTML = '<div class="outline-empty">当前筛选下没有可显示的专题。</div>'; return;
    }
    const all = DATA.outlines; const idx = all.findIndex(item => item.id === o.id); const prev = all[(idx - 1 + all.length) % all.length]; const next = all[(idx + 1) % all.length];
    const isReviewed = reviewedOutlines.has(o.id);
    outlineDetail.style.setProperty('--tone', o.tone);
    outlineDetail.style.setProperty('--soft', colorMixSoft(o.tone));
    outlineDetail.innerHTML = `<div class="detail-head">
        <div class="detail-title-wrap"><div class="detail-num">${esc(o.num)}</div><div><h3>${esc(o.title)}</h3><p class="detail-sub">${esc(o.subtitle)}</p></div></div>
        <span class="detail-week">${esc(o.week)}</span>
      </div>
      <div class="detail-keywords">${o.keywords.map(k=>`<span># ${esc(k)}</span>`).join('')}</div>
      <p class="detail-summary">${esc(o.summary)}</p>
      <div class="outline-points">${o.points.map((p,i)=>`<article class="outline-point"><span class="point-index">${pad2(i+1)}</span><div><h4>${esc(p.k)}</h4><p>${esc(p.v)}</p></div></article>`).join('')}</div>
      <div class="detail-notes"><div class="note-box pearl"><h4>◎ 记忆锚点</h4><p>${esc(o.pearl)}</p></div><div class="note-box traps"><h4>！易错提醒</h4>${o.traps.map(t=>`<p>· ${esc(t)}</p>`).join('')}</div></div>
      <div class="detail-footer"><button type="button" class="btn btn-ghost reviewed-btn ${isReviewed?'is-reviewed':''}" data-action="toggle-reviewed" data-id="${o.id}">${isReviewed?'✓ 已复习':'○ 标记为已复习'}</button><div class="detail-nav"><button type="button" class="btn btn-ghost" data-action="prev-outline">← ${esc(prev.title)}</button><button type="button" class="btn btn-ghost" data-action="next-outline">${esc(next.title)} →</button></div></div>`;
  }
  function colorMixSoft(hex) {
    const fallback = {'#0f766e':'#e4f2ef','#b45309':'#fff1de','#be123c':'#ffe8ee','#15803d':'#e7f6ee','#0369a1':'#e6f3fb','#c2410c':'#ffefe6','#7c3aed':'#efe9ff','#a16207':'#f9f0d8','#0e7490':'#e3f5f9','#6d28d9':'#eeeaff','#1d4ed8':'#e8efff','#0891b2':'#e4f7fb','#dc2626':'#ffe8e8','#e11d48':'#ffe7ec','#475569':'#e9edf2'};
    return fallback[hex] || '#edf4f2';
  }
  function renderOutline() {
    const list = filteredOutlines();
    if (list.length && !list.some(o => o.id === activeOutlineId)) activeOutlineId = list[0].id;
    renderOutlineNav(); renderOutlineDetail(); updateOutlineProgress();
  }
  function activateOutline(id, shouldScroll) {
    if (!OUTLINE_MAP[id]) return;
    activeOutlineId = id; outlineQuery = ''; if (outlineSearch) outlineSearch.value = '';
    renderOutline();
    if (shouldScroll) { const section = document.getElementById('outline'); if (section) section.scrollIntoView({behavior:'smooth', block:'start'}); }
  }
  if (outlineSearch) outlineSearch.addEventListener('input', () => { outlineQuery = outlineSearch.value.trim(); renderOutline(); });
  if (outlineNav) outlineNav.addEventListener('click', e => { const b = e.target.closest('[data-action="select-outline"]'); if (!b) return; activeOutlineId = b.dataset.id; renderOutline(); });
  if (outlineDetail) outlineDetail.addEventListener('click', e => {
    const b = e.target.closest('[data-action]'); if (!b) return;
    if (b.dataset.action === 'toggle-reviewed') {
      const id = b.dataset.id;
      if (reviewedOutlines.has(id)) reviewedOutlines.delete(id); else reviewedOutlines.add(id);
      store.set('reviewedOutlines', Array.from(reviewedOutlines)); renderOutline(); toast(reviewedOutlines.has(id) ? '已标记为复习完成' : '已取消复习标记');
    } else if (b.dataset.action === 'prev-outline' || b.dataset.action === 'next-outline') {
      const idx = DATA.outlines.findIndex(o => o.id === activeOutlineId);
      activeOutlineId = DATA.outlines[(idx + (b.dataset.action === 'next-outline' ? 1 : -1) + DATA.outlines.length) % DATA.outlines.length].id;
      renderOutline(); const card = $('.outline-detail'); if (card) card.scrollIntoView({behavior:'smooth', block:'nearest'});
    }
  });

  /* ---------- self-test: setup ---------- */
  const quizApp = $('#quizApp');
  const quizTopicList = DATA.topics.map(t => ({...t, count: DATA.questions.filter(q => q.topic === t.id).length})).filter(t => t.count > 0);
  const quizCounts = Object.fromEntries(quizTopicList.map(t => [t.id, t.count]));
  const savedSetup = store.get('quizSetup', {});
  const quizState = {
    phase: 'setup',
    setup: { topic: (savedSetup.topic && (savedSetup.topic === 'all' || quizCounts[savedSetup.topic])) ? savedSetup.topic : 'all', count: String(savedSetup.count || '10'), mode: savedSetup.mode === 'exam' ? 'exam' : 'practice' },
    items: [], index: 0, answers: {}, submitted: {}, flagged: new Set(), startedAt: 0, timerId: null, result: null, config: null, practiceFinished: false
  };
  const topicTitle = id => id === 'all' ? '全部专题' : (TOPIC_MAP[id]?.name || '错题');
  const topicColor = id => id === 'all' ? '#0f766e' : (TOPIC_MAP[id]?.color || '#e46752');
  const selectedModeLabel = mode => mode === 'exam' ? '模拟考试' : '练习模式';
  const poolForTopic = id => id === 'all' ? DATA.questions.slice() : DATA.questions.filter(q => q.topic === id);
  const effectiveCount = () => { const pool = poolForTopic(quizState.setup.topic); return quizState.setup.count === 'all' ? pool.length : Math.min(Number(quizState.setup.count) || 10, pool.length); };
  const formatTime = sec => { sec = Math.max(0, Math.floor(sec || 0)); const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60; return h ? `${h}:${pad2(m)}:${pad2(s)}` : `${pad2(m)}:${pad2(s)}`; };
  const formatDate = iso => { try { const d = new Date(iso); return `${d.getMonth()+1}/${d.getDate()} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`; } catch (e) { return ''; } };
  const answerLetters = arr => (arr && arr.length ? arr.slice().sort((a,b)=>a-b).map(i => LETTERS[i]).join('') : '未作答');

  function renderSetup() {
    const pool = poolForTopic(quizState.setup.topic);
    const n = effectiveCount();
    const topicChips = [{id:'all',name:'全部专题',color:'#0f766e',count:DATA.questions.length}, ...quizTopicList].map(t => `<button type="button" class="topic-chip ${quizState.setup.topic===t.id?'is-active':''}" style="--dot:${t.color}" data-action="select-topic" data-value="${t.id}" aria-pressed="${quizState.setup.topic===t.id}"><span class="topic-dot"></span>${esc(t.name)}<span class="topic-count">${t.count}</span></button>`).join('');
    const countButtons = [['10','10 题'],['20','20 题'],['50','50 题'],['all','全部']].map(([val,label]) => `<button type="button" class="segment ${quizState.setup.count===val?'is-active':''}" data-action="select-count" data-value="${val}" aria-pressed="${quizState.setup.count===val}">${label}</button>`).join('');
    const modes = [
      {id:'practice', title:'练习模式', desc:'提交本题立即看答案与解析，适合边做边记。', icon:'<path d="M5 19l3.2-.7L19 7.5a2.2 2.2 0 0 0-3.1-3.1L5.1 15.2 5 19Z"/><path d="m14.5 6 3.5 3.5"/>'},
      {id:'exam', title:'模拟考试', desc:'先完成整卷，交卷后统一评分并生成薄弱专题报告。', icon:'<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>'}
    ].map(m => `<button type="button" class="mode-card ${quizState.setup.mode===m.id?'is-active':''}" data-action="select-mode" data-value="${m.id}" aria-pressed="${quizState.setup.mode===m.id}"><span class="mode-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${m.icon}</svg></span><span><strong>${m.title}</strong><small>${m.desc}</small></span></button>`).join('');
    const recent = attempts.slice(0,3);
    const attemptsHtml = recent.length ? recent.map(a => `<div class="attempt-item"><span>${esc(formatDate(a.date))} · ${esc(a.topicLabel || '自测')} · ${esc(a.mode==='exam'?'模拟':'练习')}</span><strong>${a.score}%</strong></div>`).join('') : '<div class="side-empty">还没有自测记录。先做一组 10 题，看看自己的起点。</div>';
    quizApp.innerHTML = `<div class="quiz-shell">
      <section class="panel setup-panel">
        <div class="setup-head"><div><h3>组一套自己的自测卷</h3><p>从专题题库中随机抽题，每次顺序都不同。</p></div><span class="setup-step">STEP 01 · 组卷</span></div>
        <div class="setup-block"><div class="setup-label"><span>选择题库专题</span><small>当前专题共 ${pool.length} 题</small></div><div class="topic-chips">${topicChips}</div></div>
        <div class="setup-block"><div class="setup-label"><span>选择测试模式</span><small>${quizState.setup.mode==='exam'?'交卷后统一评分':'逐题反馈与解析'}</small></div><div class="mode-cards">${modes}</div></div>
        <div class="setup-grid">
          <div class="setup-block" style="margin-bottom:0"><div class="setup-label"><span>本次题量</span><small>将随机抽取 ${n} 题</small></div><div class="segmented">${countButtons}</div></div>
          <div class="setup-block" style="margin-bottom:0"><div class="setup-label"><span>作答提示</span><small>多选题少选、错选均不得分</small></div><div class="side-empty" style="padding:11px 13px">练习模式适合记忆与纠错；模拟考试适合检验时间分配和综合得分。</div></div>
        </div>
        <div class="setup-footer"><div class="setup-summary">已选 <strong>${esc(topicTitle(quizState.setup.topic))}</strong> · 随机 <strong>${n}</strong> 题 · <strong>${selectedModeLabel(quizState.setup.mode)}</strong></div><button type="button" class="btn btn-primary btn-lg" data-action="start-quiz">开始自测 <span aria-hidden="true">→</span></button></div>
      </section>
      <aside class="quiz-side-card quiz-side-setup">
        <div class="side-card-title"><h3>我的进度</h3><span>本地保存</span></div>
        <div class="mini-stat-grid"><div class="mini-stat"><strong>${DATA.questions.length}</strong><span>自测题总量</span></div><div class="mini-stat"><strong>${wrongIds.size}</strong><span>待巩固错题</span></div><div class="mini-stat"><strong>${attempts.length}</strong><span>历史自测次数</span></div><div class="mini-stat"><strong>${Math.round((new Set(attempts.flatMap(a => a.wrong || [])).size || 0))}</strong><span>近期错题覆盖</span></div></div>
        <div class="side-section"><h4>最近成绩</h4><div class="attempt-list">${attemptsHtml}</div></div>
        <div class="side-actions"><button type="button" class="btn btn-coral btn-block" data-action="start-wrong" ${wrongIds.size?'':'disabled'}>只练错题（${wrongIds.size}）</button><button type="button" class="btn btn-ghost btn-block" data-action="start-quick">来一组 10 题热身</button></div>
        <p class="side-tip">做题记录只保存在当前浏览器，不会上传。切换浏览器或清除站点数据后记录会重置。</p>
      </aside>
    </div>`;
  }

  function startSession({ topic = quizState.setup.topic, mode = quizState.setup.mode, count = quizState.setup.count, wrongOnly = false } = {}) {
    let pool = wrongOnly ? DATA.questions.filter(q => wrongIds.has(q.id)) : poolForTopic(topic);
    if (!pool.length) { toast(wrongOnly ? '目前没有错题，先做一组自测吧' : '这个专题暂时没有题目'); return; }
    let n = wrongOnly ? pool.length : (count === 'all' ? pool.length : Math.min(Number(count) || 10, pool.length));
    const items = shuffle(pool).slice(0, n);
    quizState.items = items; quizState.index = 0; quizState.answers = {}; quizState.submitted = {}; quizState.flagged = new Set(); quizState.startedAt = Date.now(); quizState.result = null; quizState.practiceFinished = false;
    quizState.config = {topic: wrongOnly ? 'wrong' : topic, mode, count: wrongOnly ? 'all' : count, wrongOnly, label: wrongOnly ? '错题重练' : topicTitle(topic)};
    quizState.phase = 'play';
    startTimer(); renderQuiz();
    requestAnimationFrame(() => { const sec = document.getElementById('quiz'); if (sec) sec.scrollIntoView({behavior:'smooth', block:'start'}); });
  }

  function startTimer() {
    stopTimer();
    quizState.timerId = setInterval(() => { const el = $('#quizTimer'); if (el) el.textContent = formatTime((Date.now() - quizState.startedAt) / 1000); }, 500);
  }
  function stopTimer() { if (quizState.timerId) { clearInterval(quizState.timerId); quizState.timerId = null; } }

  /* ---------- self-test: playing ---------- */
  function currentQuestion() { return quizState.items[quizState.index]; }
  function answeredCount() { return quizState.items.filter(q => (quizState.answers[q.id] || []).length).length; }
  function recordQuestionOutcome(q, correct) {
    if (correct) wrongIds.delete(q.id); else wrongIds.add(q.id);
    store.set('wrongIds', Array.from(wrongIds));
  }
  function renderPlay() {
    const q = currentQuestion(); if (!q) return;
    const idx = quizState.index, total = quizState.items.length;
    const selected = quizState.answers[q.id] || [];
    const submitted = quizState.config.mode === 'practice' && !!quizState.submitted[q.id];
    const isCorrect = submitted && sameSet(selected, q.answer);
    const topic = TOPIC_MAP[q.topic] || {name:'自测题', color:'#0f766e'};
    const answered = answeredCount();
    const optionHtml = q.options.map((opt,i) => {
      const chosen = selected.includes(i); const correct = q.answer.includes(i);
      let cls = 'q-option' + (q.type === 'multi' ? ' is-multi' : '');
      if (submitted) { if (correct) cls += ' is-correct'; if (chosen && correct) cls += ' is-selected'; if (chosen && !correct) cls += ' is-wrong'; }
      else if (chosen) cls += ' is-selected';
      let mark = '';
      if (submitted) { if (correct) mark = chosen ? '✓ 回答正确' : '正确答案'; else if (chosen) mark = '你的选择'; }
      else if (chosen) mark = q.type === 'multi' ? '已选' : '已选';
      return `<button type="button" class="${cls}" data-action="choose-option" data-index="${i}" aria-pressed="${chosen}" ${submitted ? 'disabled' : ''}><span class="option-letter">${LETTERS[i]}</span><span class="option-text">${esc(opt)}</span>${mark ? `<span class="option-mark">${mark}</span>` : ''}</button>`;
    }).join('');
    let feedbackHtml = '';
    if (submitted) {
      const correctLetters = q.answer.map(i => LETTERS[i]).join('、');
      const answerLine = q.type === 'multi' ? `正确答案：<b>${correctLetters}</b>　你的选择：<b>${answerLetters(selected)}</b>` : `正确答案：<b>${correctLetters}</b>${isCorrect ? '　你的选择正确' : `　你的选择：<b>${answerLetters(selected)}</b>`}`;
      const correctText = q.answer.map(i => q.options[i]).join('；');
      const explain = q.explain || `正确答案是 ${correctLetters}：${correctText}。${q.hint || ''}`;
      feedbackHtml = `<div class="q-feedback ${isCorrect?'correct':'wrong'}"><div class="feedback-head"><span class="feedback-icon">${isCorrect?'✓':'!'}</span><strong>${isCorrect?'回答正确，漂亮！':'这题还差一点'}</strong></div><p class="feedback-answer">${answerLine}</p><p class="feedback-explain">${esc(explain)}</p></div>`;
    }
    const isLast = idx === total - 1;
    let footerHtml = '';
    if (quizState.config.mode === 'practice') {
      if (submitted) footerHtml = `<div class="q-footer-right"><span class="q-shortcut">正确答案与解析已显示</span><button type="button" class="btn btn-primary" data-action="${isLast?'finish':'next'}">${isLast?'查看结果':'下一题'} <span aria-hidden="true">${isLast?'→':'→'}</span></button></div>`;
      else footerHtml = `<div class="q-footer-right"><button type="button" class="btn btn-ghost" data-action="skip">${isLast?'跳过并交卷':'跳过本题'}</button><button type="button" class="btn btn-primary" data-action="submit-current" ${selected.length?'':'disabled'}>提交本题</button></div>`;
    } else {
      footerHtml = `<div class="q-footer-right"><span class="q-shortcut">${isLast?'检查无误后交卷':'选择自动保存，交卷后统一评分'}</span><button type="button" class="btn btn-primary" data-action="${isLast?'finish':'next'}">${isLast?'交卷':'下一题'} <span aria-hidden="true">→</span></button></div>`;
    }
    const sheetHtml = quizState.items.map((item,i) => {
      const ans = quizState.answers[item.id] || []; let cls = 'sheet-btn'; let stateText = ans.length ? '已答' : '未答';
      if (i === idx) cls += ' is-current';
      if (quizState.config.mode === 'practice' && quizState.submitted[item.id]) { const ok = sameSet(ans, item.answer); cls += ok ? ' is-correct' : ' is-wrong'; stateText = ok ? '正确' : '错误'; }
      else if (ans.length) cls += ' is-answered';
      if (quizState.flagged.has(item.id)) cls += ' is-flagged';
      return `<button type="button" class="${cls}" data-action="jump" data-index="${i}" aria-label="第${i+1}题，${stateText}${quizState.flagged.has(item.id)?'，已标记':''}">${i+1}</button>`;
    }).join('');
    const pct = total ? Math.round(answered / total * 100) : 0;
    const elapsed = (Date.now() - quizState.startedAt) / 1000;
    quizApp.innerHTML = `<div class="quiz-shell">
      <section class="quiz-play-main">
        <div class="quiz-topbar"><span class="quiz-mode-label"><i></i>${selectedModeLabel(quizState.config.mode)} · ${esc(quizState.config.label || topicTitle(quizState.config.topic))}</span><div class="quiz-progress-line"><span>进度 ${answered}/${total}</span><div class="progress-track"><span style="width:${pct}%"></span></div></div></div>
        <article class="panel quiz-question-card">
          <div class="q-meta"><div class="q-meta-left"><span class="q-topic-chip" style="--tone:${topic.color}">${esc(topic.name)}</span><span class="q-type ${q.type==='multi'?'multi':''}">${q.type==='multi'?'多选题 · 少选错选不得分':'单选题'}</span></div><span class="q-source">${esc(q.source)}</span></div>
          ${q.material ? `<div class="q-material"><span class="q-material-label">共用题干 · CASE</span>${esc(q.material)}</div>` : ''}
          <h2 class="q-stem">${esc(q.stem)}</h2>
          <div class="q-options">${optionHtml}</div>
          ${feedbackHtml}
          <div class="q-footer"><button type="button" class="btn btn-ghost" data-action="prev" ${idx===0?'disabled':''}>← 上一题</button>${footerHtml}</div>
        </article>
      </section>
      <aside class="quiz-side-card quiz-side-play">
        <div class="side-session-head"><h3>答题卡</h3><span class="timer-box"><i></i><span id="quizTimer">${formatTime(elapsed)}</span></span></div>
        <div class="side-progress-row"><span>已答 ${answered}/${total}</span><div class="progress-track"><span style="width:${pct}%"></span></div></div>
        <div class="answer-grid">${sheetHtml}</div>
        <div class="side-legend">${quizState.config.mode==='practice'?'<span><i class="legend-dot answered"></i>已作答</span><span><i class="legend-dot correct"></i>答对</span><span><i class="legend-dot wrong"></i>答错</span>':'<span><i class="legend-dot answered"></i>已作答</span>'}<span><i class="legend-dot flagged"></i>已标记</span></div>
        <div class="quiz-side-actions"><button type="button" class="btn btn-ghost btn-block" data-action="toggle-flag">${quizState.flagged.has(q.id)?'◆ 取消标记本题':'◇ 标记本题，稍后回看'}</button><button type="button" class="btn ${quizState.config.mode==='exam'?'btn-coral':'btn-primary'} btn-block" data-action="finish">${quizState.config.mode==='exam'?'交卷并查看成绩':'结束练习并结算'}</button></div>
        <p class="side-tip">${quizState.config.mode==='exam'?'点击答题卡可跳题；修改答案会即时保存。':'答完提交后会立刻显示答案与解析；错题会自动加入“只练错题”。'}</p>
      </aside>
    </div>`;
  }

  function requestFinish() {
    if (quizState.phase !== 'play') return;
    const unanswered = quizState.items.length - answeredCount();
    const exam = quizState.config.mode === 'exam';
    const title = exam ? '确认交卷？' : '结束本次练习？';
    const message = unanswered ? `还有 ${unanswered} 道题未作答，未作答将按错误计入成绩。确认${exam?'交卷':'结算'}吗？` : `共 ${quizState.items.length} 题已全部作答，确认${exam?'交卷并查看成绩':'结束练习并查看结果'}吗？`;
    openConfirm(title, message, exam ? '确认交卷' : '查看结果', finishQuiz);
  }

  function finishQuiz() {
    if (quizState.phase !== 'play') return;
    const elapsed = Math.max(1, Math.round((Date.now() - quizState.startedAt) / 1000));
    stopTimer();
    const details = quizState.items.map(q => { const selected = (quizState.answers[q.id] || []).slice().sort((a,b)=>a-b); const correct = sameSet(selected, q.answer); recordQuestionOutcome(q, correct); return {id:q.id, topic:q.topic, selected, correct}; });
    const correctCount = details.filter(d => d.correct).length;
    const score = Math.round(correctCount / details.length * 100);
    const attempt = {date:new Date().toISOString(), score, correct:correctCount, total:details.length, mode:quizState.config.mode, topicLabel:quizState.config.label || topicTitle(quizState.config.topic), elapsed, wrong:details.filter(d=>!d.correct).map(d=>d.id)};
    attempts.unshift(attempt); attempts = attempts.slice(0, 8); store.set('attempts', attempts);
    quizState.result = {score, correct:correctCount, total:details.length, wrong:details.length-correctCount, unanswered:details.filter(d=>!d.selected.length).length, elapsed, details, attempt};
    quizState.phase = 'result'; renderResult();
    requestAnimationFrame(() => { const sec = document.getElementById('quiz'); if (sec) sec.scrollIntoView({behavior:'smooth', block:'start'}); });
  }

  function renderResult() {
    const r = quizState.result; if (!r) return;
    const ring = r.score >= 80 ? '#16845c' : r.score >= 60 ? '#0f766e' : '#d54a59';
    const title = r.score >= 90 ? '状态很稳，继续保持。' : r.score >= 80 ? '掌握不错，再补最后几个洞。' : r.score >= 60 ? '基础在线，薄弱点已经很清楚了。' : '别急着背，先把错题背后的机制弄懂。';
    const msg = r.score >= 80 ? '把本次错题回看一遍，再换一个专题做小测，记忆会更牢。' : r.score >= 60 ? '建议先回看错题解析，再打开对应复习提纲把易混点串起来。' : '先不用追求刷题量：按错题专题阅读提纲，再用“只练错题”二次巩固。';
    const wrongDetails = r.details.filter(d => !d.correct).map(d => ({...d, q: DATA.questions.find(q => q.id === d.id)}));
    const groupMap = {}; r.details.forEach(d => { if (!groupMap[d.topic]) groupMap[d.topic] = {total:0, correct:0}; groupMap[d.topic].total++; if (d.correct) groupMap[d.topic].correct++; });
    const bars = DATA.topics.filter(t => groupMap[t.id]).map(t => { const g = groupMap[t.id]; const p = Math.round(g.correct / g.total * 100); return `<div class="topic-bar-row"><span>${esc(t.name)}</span><div class="bar-track"><span class="bar-fill" style="width:${p}%;--tone:${t.color}"></span></div><strong>${g.correct}/${g.total}</strong></div>`; }).join('');
    const wrongHtml = wrongDetails.length ? wrongDetails.map((d,idx) => { const q = d.q; const topic = TOPIC_MAP[q.topic] || {name:'自测题'}; const correctLetters = q.answer.map(i => LETTERS[i]).join('、'); return `<details class="wrong-review"><summary><span>${idx+1}. ${esc(q.stem)}</span></summary><div class="wrong-review-body"><p><b>${esc(topic.name)}</b> · ${esc(q.source)}</p><p>你的答案：<b class="ans-bad">${answerLetters(d.selected)}</b>　正确答案：<b class="ans-good">${correctLetters}</b></p><p>${esc(q.explain || `正确选项为 ${q.answer.map(i => q.options[i]).join('；')}。${q.hint || ''}`)}</p></div></details>`; }).join('') : '<div class="side-empty">这一组全部答对，没有错题。可以换一个专题继续挑战。</div>';
    quizApp.innerHTML = `<div class="quiz-shell">
      <section class="panel result-panel">
        <div class="result-top"><div class="score-ring" style="--deg:${r.score*3.6}deg;--ring:${ring}"><div class="score-ring-inner"><strong>${r.score}</strong><span>综合得分</span></div></div><div class="result-copy"><h3>${title}</h3><p>${msg}</p><div class="result-badges"><span class="pill pill-teal">${selectedModeLabel(quizState.config.mode)}</span><span class="pill pill-neutral">${esc(quizState.config.label || topicTitle(quizState.config.topic))}</span><span class="pill pill-neutral">${r.total} 题</span><span class="pill pill-coral">用时 ${formatTime(r.elapsed)}</span></div></div></div>
        <div class="result-stats"><div class="result-stat"><strong style="color:var(--green)">${r.correct}</strong><span>答对题数</span></div><div class="result-stat"><strong style="color:var(--red)">${r.wrong}</strong><span>答错 / 未答</span></div><div class="result-stat"><strong>${r.score}%</strong><span>正确率</span></div><div class="result-stat"><strong>${formatTime(r.elapsed)}</strong><span>本次用时</span></div></div>
        <div class="result-section-title"><h4>专题表现</h4><span>正确题数 / 本组题数</span></div><div class="topic-bars">${bars}</div>
        <div class="result-section-title"><h4>错题回看</h4><span>${wrongDetails.length ? '点击题目展开解析' : '全对'}</span></div><div class="wrong-list">${wrongHtml}</div>
        <div class="result-actions">${r.wrong ? `<button type="button" class="btn btn-coral" data-action="retry-wrong">只练本次错题（${wrongIds.size}）</button>` : ''}<button type="button" class="btn btn-primary" data-action="retry-same">按原设置再测一组</button><button type="button" class="btn btn-ghost" data-action="back-setup">重新组卷</button></div>
      </section>
      <aside class="quiz-side-card quiz-side-setup">
        <div class="side-card-title"><h3>成绩单</h3><span>已保存到本机</span></div>
        <div class="mini-stat-grid"><div class="mini-stat"><strong>${r.score}%</strong><span>本次正确率</span></div><div class="mini-stat"><strong>${attempts.length}</strong><span>累计自测</span></div><div class="mini-stat"><strong>${r.correct}</strong><span>本次答对</span></div><div class="mini-stat"><strong>${wrongIds.size}</strong><span>当前错题本</span></div></div>
        <div class="side-section"><h4>下一步建议</h4><div class="side-empty">${r.score >= 80 ? '基础较稳，建议挑战“全部专题 · 50题”或模拟考试模式。' : r.score >= 60 ? '先回看错题对应提纲，再只练错题，把正确率推到80%以上。' : '把本次错题按专题归类，先读提纲再做10题小测，不要连续盲刷。'}</div>
        <div class="side-actions"><button type="button" class="btn btn-ghost btn-block" data-action="jump-outline-review">去复习提纲补漏</button></div></div>
        <p class="side-tip">错题本会自动移除已答对的题，并保留仍答错的题。练习模式答对一题即可从错题本移除。</p>
      </aside>
    </div>`;
  }

  /* ---------- confirm modal ---------- */
  const confirmModal = $('#confirmModal');
  const confirmTitle = $('#confirmTitle');
  const confirmMessage = $('#confirmMessage');
  const confirmOk = $('#confirmOk');
  let confirmCallback = null;
  function openConfirm(title, message, okText, callback) {
    lastFocusedBeforeModal = document.activeElement;
    confirmTitle.textContent = title; confirmMessage.textContent = message; confirmOk.textContent = okText || '确认'; confirmCallback = callback;
    activeModal = confirmModal; confirmModal.classList.add('is-open'); confirmModal.setAttribute('aria-hidden', 'false'); document.body.classList.add('modal-open');
    setTimeout(() => confirmOk.focus(), 20);
  }
  if (confirmOk) confirmOk.addEventListener('click', () => { const cb = confirmCallback; confirmCallback = null; closeModal(confirmModal); if (cb) cb(); });
  $$('[data-close-confirm]').forEach(el => el.addEventListener('click', () => { confirmCallback = null; closeModal(confirmModal); }));

  /* ---------- self-test events ---------- */
  function renderQuiz() {
    if (!quizApp) return;
    if (quizState.phase === 'setup') renderSetup();
    else if (quizState.phase === 'play') renderPlay();
    else renderResult();
  }

  if (quizApp) quizApp.addEventListener('click', e => {
    const btn = e.target.closest('[data-action]'); if (!btn || !quizApp.contains(btn)) return;
    const action = btn.dataset.action;
    if (action === 'select-topic') { quizState.setup.topic = btn.dataset.value; store.set('quizSetup', quizState.setup); renderSetup(); return; }
    if (action === 'select-count') { quizState.setup.count = btn.dataset.value; store.set('quizSetup', quizState.setup); renderSetup(); return; }
    if (action === 'select-mode') { quizState.setup.mode = btn.dataset.value; store.set('quizSetup', quizState.setup); renderSetup(); return; }
    if (action === 'start-quiz') { startSession(); return; }
    if (action === 'start-wrong') { startSession({wrongOnly:true, mode:'practice', count:'all'}); return; }
    if (action === 'start-quick') { quizState.setup.topic = 'all'; quizState.setup.count = '10'; quizState.setup.mode = 'practice'; store.set('quizSetup', quizState.setup); startSession(); return; }
    if (action === 'choose-option') {
      if (quizState.config.mode === 'practice' && quizState.submitted[currentQuestion().id]) return;
      const q = currentQuestion(), i = Number(btn.dataset.index); let selected = (quizState.answers[q.id] || []).slice();
      if (q.type === 'single') selected = [i]; else { if (selected.includes(i)) selected = selected.filter(x => x !== i); else selected.push(i); selected.sort((a,b)=>a-b); }
      quizState.answers[q.id] = selected; renderPlay(); return;
    }
    if (action === 'submit-current') {
      const q = currentQuestion(); const selected = quizState.answers[q.id] || []; if (!selected.length) return;
      quizState.submitted[q.id] = true; recordQuestionOutcome(q, sameSet(selected, q.answer)); renderPlay(); return;
    }
    if (action === 'prev') { if (quizState.index > 0) { quizState.index--; renderPlay(); } return; }
    if (action === 'next') { if (quizState.index < quizState.items.length - 1) { quizState.index++; renderPlay(); } else requestFinish(); return; }
    if (action === 'skip') { if (quizState.index < quizState.items.length - 1) { quizState.index++; renderPlay(); } else requestFinish(); return; }
    if (action === 'jump') { quizState.index = Number(btn.dataset.index); renderPlay(); return; }
    if (action === 'toggle-flag') { const id = currentQuestion().id; if (quizState.flagged.has(id)) quizState.flagged.delete(id); else quizState.flagged.add(id); renderPlay(); return; }
    if (action === 'finish') { requestFinish(); return; }
    if (action === 'retry-wrong') { if (!wrongIds.size) { toast('错题本为空，先做一组自测吧'); return; } startSession({wrongOnly:true, mode:'practice', count:'all'}); return; }
    if (action === 'retry-same') { const c = quizState.config || {}; if (c.wrongOnly) startSession({wrongOnly:true, mode:'practice', count:'all'}); else startSession({topic:c.topic || 'all', mode:c.mode || 'practice', count:c.count || '10'}); return; }
    if (action === 'back-setup') { stopTimer(); quizState.phase = 'setup'; renderSetup(); requestAnimationFrame(() => { const sec = document.getElementById('quiz'); if (sec) sec.scrollIntoView({behavior:'smooth', block:'start'}); }); return; }
    if (action === 'jump-outline-review') { const counts = {}; quizState.result.details.filter(d=>!d.correct).forEach(d=>counts[d.topic]=(counts[d.topic]||0)+1); const weak = Object.entries(counts).sort((a,b)=>b[1]-a[1])[0]; activateOutline(weak ? weak[0] : 'general', true); return; }
  });

  /* ---------- boot ---------- */
  function init() {
    renderQr();
    renderCourseFacts();
    renderScheduleFilter();
    renderSchedule();
    renderOutline();
    renderQuiz();
    updateScrollUi();
    observeReveals();
  }
  init();
})();
