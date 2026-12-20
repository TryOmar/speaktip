(() => {
  const root = document.documentElement;
  const mqDesktop = window.matchMedia('(min-width: 1024px)');
  const mqReduced = window.matchMedia('(prefers-reduced-motion: reduce)');

  document.addEventListener('DOMContentLoaded', () => {
    requestAnimationFrame(() => document.body.classList.add('theme-ready'));
  });

  /* ---------------- 1. THEME TOGGLE ---------------- */
  const heroImg = document.getElementById('heroShot');
  const syncHeroTheme = () => {
    const t = root.dataset.theme === 'light' ? 'light' : 'dark';
    if (heroImg) heroImg.src = `/assets/cards-${t}.webp`;
    if (studioImg && !studioImg.dataset.manual) {
      updateStudioImage(activeStudioIdx);
    }
  };

  const applyTheme = (next, ev) => {
    const update = () => {
      root.dataset.theme = next;
      try { localStorage.setItem('vc-theme', next); } catch (_) {}
      document.getElementById('themeToggle')?.setAttribute('aria-pressed', String(next === 'dark'));
      syncHeroTheme();
    };
    if (document.startViewTransition && !mqReduced.matches && ev) {
      const vt = document.startViewTransition(update);
      vt.ready.then(() => {
        const x = ev.clientX || window.innerWidth - 60;
        const y = ev.clientY || 28;
        const r = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
        root.animate(
          { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
          { duration: 300, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', pseudoElement: '::view-transition-new(root)' }
        );
      }).catch(() => {});
    } else {
      update();
    }
  };

  document.getElementById('themeToggle')?.addEventListener('click', (ev) => {
    applyTheme(root.dataset.theme === 'light' ? 'dark' : 'light', ev);
  });

  /* ---------------- 2. INTERACTIVE COACHING PREVIEW ---------------- */
  const SAMPLES = [
    {
      label: 'Verb Tense',
      latency: '210ms',
      spoken: 'I have went to the store yesterday.',
      err: 'have went',
      registers: {
        conversational: {
          fix: 'went',
          full: 'I went to the store yesterday.',
          native: 'I stopped by the store yesterday.',
          note: 'Use simple past for a finished action tied to a specific past time.',
        },
        professional: {
          fix: 'visited',
          full: 'I visited the client office yesterday.',
          native: 'I met with the client on-site yesterday.',
          note: 'Choose a clear action verb for work updates and summaries.',
        },
        ielts: {
          fix: 'went',
          full: 'I went to the store yesterday to pick up a few essentials.',
          native: 'Yesterday, I dropped by a local shop to pick up several essentials.',
          note: 'Simple past paired with a purpose clause improves grammatical range.',
        },
      },
    },
    {
      label: 'Preposition',
      latency: '195ms',
      spoken: 'We need to discuss about the launch date.',
      err: 'discuss about',
      registers: {
        conversational: {
          fix: 'discuss',
          full: 'We need to discuss the launch date.',
          native: 'We should talk through the launch date.',
          note: '"Discuss" takes a direct object with no "about" after it.',
        },
        professional: {
          fix: 'discuss',
          full: 'Let us discuss the launch timeline in tomorrow’s sync.',
          native: 'Let us align on the launch timeline during tomorrow’s sync.',
          note: 'Remove redundant prepositions to keep meeting speech crisp.',
        },
        ielts: {
          fix: 'discuss',
          full: 'We need to carefully discuss the proposed launch schedule.',
          native: 'It is essential to examine the proposed launch schedule in detail.',
          note: 'Precision with transitive verbs raises lexical accuracy.',
        },
      },
    },
    {
      label: 'Daily Routine',
      latency: '225ms',
      spoken: 'Every day I am going to work at 8 AM.',
      err: 'am going',
      registers: {
        conversational: {
          fix: 'go',
          full: 'Every day I go to work at 8 AM.',
          native: 'I usually head to work around eight.',
          note: 'Use present simple ("go") for habits and recurring routines.',
        },
        professional: {
          fix: 'start',
          full: 'Every day I start work at 8 AM.',
          native: 'My workday typically begins at 8 AM.',
          note: 'Present simple states regular schedules clearly and naturally.',
        },
        ielts: {
          fix: 'go',
          full: 'Every day I go to work at 8 AM before rush hour peaks.',
          native: 'On weekdays, I generally commute to the office around 8 AM.',
          note: 'Pairs present simple consistency with natural phrasing.',
        },
      },
    },
  ];

  let activeSample = 0;
  let activeRegister = 'conversational';

  const escapeHtml = (s) =>
    s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const renderLab = () => {
    const s = SAMPLES[activeSample];
    const r = s.registers[activeRegister];

    const spokenEl = document.getElementById('labSpoken');
    const fixEl = document.getElementById('labFix');
    const nativeEl = document.getElementById('labNative');
    const noteEl = document.getElementById('labNote');
    const metaEl = document.getElementById('labMeta');

    const safeSpoken = escapeHtml(s.spoken);
    const safeErr = escapeHtml(s.err);
    if (spokenEl) {
      spokenEl.innerHTML = safeSpoken.replace(safeErr, `<span class="mark-err">${safeErr}</span>`);
    }
    const safeFull = escapeHtml(r.full);
    const safeFix = escapeHtml(r.fix);
    if (fixEl) {
      fixEl.innerHTML = safeFull.replace(safeFix, `<span class="mark-ok">${safeFix}</span>`);
    }
    if (nativeEl) nativeEl.textContent = r.native;
    if (noteEl) noteEl.textContent = r.note;
    if (metaEl) metaEl.textContent = `${s.label} · ${s.latency}`;

    document.querySelectorAll('.sample-btn').forEach((btn, i) => {
      btn.classList.toggle('is-active', i === activeSample);
      btn.setAttribute('aria-pressed', String(i === activeSample));
    });
    document.querySelectorAll('[data-register]').forEach((btn) => {
      const on = btn.dataset.register === activeRegister;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', String(on));
    });
  };

  document.querySelectorAll('.sample-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeSample = Number(btn.dataset.sample);
      renderLab();
    });
  });
  document.querySelectorAll('[data-register]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeRegister = btn.dataset.register;
      renderLab();
    });
  });

  document.getElementById('speakBtn')?.addEventListener('click', () => {
    const r = SAMPLES[activeSample].registers[activeRegister];
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utt = new SpeechSynthesisUtterance(r.native);
    utt.lang = 'en-US';
    utt.rate = 0.96;
    window.speechSynthesis.speak(utt);
  });

  renderLab();

  /* ---------------- 3. STICKY STUDIO RUNWAY ---------------- */
  const STUDIO_ITEMS = [
    { key: 'cards', label: '01 / Live Sentence Review & Visual Diffs' },
    { key: 'practice', label: '02 / Practice Room, Teleprompter & Replay' },
    { key: 'journal', label: '03 / Daily Learning Journal & Analytics' },
    { key: 'settings', label: '04 / Local Ollama Offline or Groq Cloud' },
  ];
  const runway = document.querySelector('.studio-runway');
  const sticky = document.querySelector('.studio-sticky');
  const rows = [...document.querySelectorAll('.studio-row')];
  const studioImg = document.getElementById('studioStageImg');
  const studioCaption = document.getElementById('studioCaption');
  let activeStudioIdx = 0;

  function updateStudioImage(idx) {
    const t = root.dataset.theme === 'light' ? 'light' : 'dark';
    const item = STUDIO_ITEMS[idx];
    if (studioImg && item) {
      const target = `/assets/${item.key}-${t}.webp`;
      if (!studioImg.src.endsWith(target)) studioImg.src = target;
      studioImg.alt = item.label;
    }
    if (studioCaption && item) studioCaption.textContent = item.label;
  }

  function applyStudioIndex(idx, segProgress) {
    rows.forEach((row, i) => {
      const active = i === idx;
      row.classList.toggle('is-active', active);
      row.querySelector('.studio-trigger')?.setAttribute('aria-expanded', String(active));
      const rail = i < idx ? 1 : active ? segProgress : 0;
      row.style.setProperty('--seg-progress', rail.toFixed(4));
    });
    if (idx !== activeStudioIdx || !studioImg?.src) {
      activeStudioIdx = idx;
      updateStudioImage(idx);
    }
  }

  rows.forEach((row, i) => {
    row.querySelector('.studio-trigger')?.addEventListener('click', () => {
      if (mqDesktop.matches && runway && sticky) {
        const headerH = 58;
        const travel = Math.max(1, runway.offsetHeight - sticky.offsetHeight);
        const top = runway.getBoundingClientRect().top + window.scrollY;
        window.scrollTo({
          top: top + ((i + 0.12) / rows.length) * travel - headerH,
          behavior: mqReduced.matches ? 'auto' : 'smooth',
        });
      } else {
        applyStudioIndex(i, 1);
      }
    });
  });

  /* ---------------- 4. DARK / LIGHT SPLIT CURTAIN ---------------- */
  const splitStage = document.getElementById('splitStage');
  const splitDark = document.getElementById('splitDark');
  const splitLight = document.getElementById('splitLight');
  const splitRange = document.getElementById('splitRange');
  const splitReadout = document.getElementById('splitReadout');
  let manualSplit = false;

  const setSplit = (pct) => {
    const clamped = Math.min(95, Math.max(5, Math.round(pct)));
    if (splitStage) splitStage.style.setProperty('--split', `${clamped}%`);
    if (splitRange) splitRange.value = String(clamped);
    if (splitReadout) splitReadout.textContent = `DARK ${clamped}% / LIGHT ${100 - clamped}%`;
  };

  splitRange?.addEventListener('input', (e) => {
    manualSplit = true;
    setSplit(Number(e.target.value));
  });
  document.getElementById('resetSplit')?.addEventListener('click', () => {
    manualSplit = false;
    setSplit(50);
  });

  document.querySelectorAll('[data-pair]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.pair;
      if (splitDark) splitDark.src = `/assets/${key}-dark.webp`;
      if (splitLight) splitLight.src = `/assets/${key}-light.webp`;
      document.querySelectorAll('[data-pair]').forEach((b) => {
        const on = b === btn;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-pressed', String(on));
      });
    });
  });

  /* ---------------- 5. UNIFIED SCROLL LOOP ---------------- */
  let rafPending = false;
  const onScroll = () => {
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(() => {
      rafPending = false;
      if (mqDesktop.matches && runway && sticky) {
        const headerH = 58;
        const rect = runway.getBoundingClientRect();
        const travel = Math.max(1, runway.offsetHeight - sticky.offsetHeight);
        const progress = Math.min(1, Math.max(0, (headerH - rect.top) / travel));
        const scaled = progress * rows.length;
        const idx = Math.min(rows.length - 1, Math.floor(scaled));
        const seg = idx === rows.length - 1 && progress >= 1 ? 1 : Math.min(1, Math.max(0, scaled - idx));
        applyStudioIndex(idx, seg);
      }
      if (splitStage && !manualSplit && !mqReduced.matches) {
        const r = splitStage.getBoundingClientRect();
        const vh = window.innerHeight || 800;
        if (r.bottom > 0 && r.top < vh) {
          const p = Math.min(1, Math.max(0, (vh * 0.8 - r.top) / (vh * 0.7)));
          setSplit(74 - p * 48);
        }
      }
    });
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll, { passive: true });
  syncHeroTheme();
  applyStudioIndex(0, 0.25);
  setSplit(50);

  /* ---------------- 6. LIGHTBOX ---------------- */
  const lb = document.getElementById('lightbox');
  const lbImg = document.getElementById('lightboxImg');
  const openLb = (src, alt) => {
    if (!lb || !lbImg) return;
    lbImg.src = src;
    lbImg.alt = alt || 'Voice Coach screenshot';
    lb.classList.add('is-open');
  };
  const closeLb = () => lb?.classList.remove('is-open');

  document.querySelectorAll('[data-zoom]').forEach((el) => {
    el.addEventListener('click', () => {
      const img = el.querySelector('img');
      if (img) openLb(img.currentSrc || img.src, img.alt);
    });
  });
  lb?.addEventListener('click', (e) => { if (e.target === lb) closeLb(); });
  document.getElementById('lightboxClose')?.addEventListener('click', closeLb);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeLb(); });
})();
