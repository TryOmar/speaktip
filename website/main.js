(() => {
  const root = document.documentElement;
  const mqReduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const canVp9 = (() => {
    const v = document.createElement('video');
    return v.canPlayType('video/webm; codecs="vp9"') !== '';
  })();
  const EXT = canVp9 ? 'webm' : 'mp4';

  document.addEventListener('DOMContentLoaded', () => {
    requestAnimationFrame(() => document.body.classList.add('theme-ready'));
  });

  /* ---------------- 1. DOUBLE-BUFFERED MOTION STAGES ---------------- */
  const stages = [...document.querySelectorAll('[data-motion-clip]')].map((el) => {
    const clip = el.dataset.motionClip;
    const fixedTheme = clip === 'desktop-stealth-hud' ? 'dark' : null;
    const poster = el.querySelector('.motion-poster');
    const slotA = el.querySelector('[data-slot="a"]');
    const slotB = el.querySelector('[data-slot="b"]');
    const playBtn = el.querySelector('.motion-play-btn');
    if (mqReduced.matches) el.classList.add('is-reduced');
    return { el, clip, fixedTheme, poster, slots: [slotA, slotB], activeSlot: 0, loadedTheme: null, visible: false, manualPlay: false };
  });

  const currentTheme = () => (root.dataset.theme === 'dark' ? 'dark' : 'light');
  const stageTheme = (s) => s.fixedTheme || currentTheme();

  const updatePoster = (s, theme) => {
    const resolved = s.fixedTheme || theme;
    if (!s.poster) return;
    const url = `/assets/motion/${s.clip}-${resolved}-poster.webp`;
    if (!s.poster.src.endsWith(url)) s.poster.src = url;
  };

  const loadIntoStage = (s, theme, preserveTime = false) => {
    const resolved = s.fixedTheme || theme;
    updatePoster(s, resolved);
    if (mqReduced.matches && !s.manualPlay) return;
    if (s.loadedTheme === resolved) return;

    const prev = s.slots[s.activeSlot];
    const nextIdx = s.activeSlot === 0 ? 1 : 0;
    const next = s.slots[nextIdx];
    if (!next) return;

    const targetTime = preserveTime && prev && Number.isFinite(prev.currentTime) ? prev.currentTime : 0;
    next.src = `/assets/motion/${s.clip}-${resolved}.${EXT}`;
    next.load();

    const commit = () => {
      if (targetTime > 0.1) {
        try { next.currentTime = Math.floor(targetTime); } catch (_) {}
      }
      next.play().catch(() => {});
      next.classList.add('is-active');
      prev?.classList.remove('is-active');
      prev?.pause();
      s.activeSlot = nextIdx;
      s.loadedTheme = resolved;
    };
    next.addEventListener('canplay', commit, { once: true });
  };

  let activeDecoder = null;
  const syncActiveDecoder = () => {
    let best = null;
    let bestDist = Infinity;
    const mid = window.innerHeight / 2;
    stages.forEach((s) => {
      const r = s.el.getBoundingClientRect();
      const vis = r.bottom > 80 && r.top < window.innerHeight - 80;
      s.visible = vis;
      if (vis) {
        const d = Math.abs((r.top + r.bottom) / 2 - mid);
        if (d < bestDist) { bestDist = d; best = s; }
      }
    });
    if (best && best !== activeDecoder) {
      if (activeDecoder) activeDecoder.slots[activeDecoder.activeSlot]?.pause();
      activeDecoder = best;
      if (!mqReduced.matches || best.manualPlay) {
        if (best.loadedTheme !== currentTheme()) {
          loadIntoStage(best, currentTheme(), false);
        } else {
          best.slots[best.activeSlot]?.play().catch(() => {});
        }
      }
    } else if (!best && activeDecoder) {
      activeDecoder.slots[activeDecoder.activeSlot]?.pause();
      activeDecoder = null;
    }
  };

  stages.forEach((s) => {
    s.el.querySelector('.motion-play-btn')?.addEventListener('click', () => {
      s.manualPlay = true;
      s.el.classList.remove('is-reduced');
      loadIntoStage(s, currentTheme(), false);
    });
  });

  const bootMotion = () => {
    stages.forEach((s) => updatePoster(s, currentTheme()));
    syncActiveDecoder();
    window.addEventListener('scroll', () => requestAnimationFrame(syncActiveDecoder), { passive: true });
    window.addEventListener('resize', () => requestAnimationFrame(syncActiveDecoder), { passive: true });
  };
  if ('requestIdleCallback' in window) {
    requestIdleCallback(bootMotion, { timeout: 600 });
  } else {
    setTimeout(bootMotion, 250);
  }

  /* ---------------- 2. THEME ROCKER ---------------- */
  const applyTheme = (next, ev) => {
    const update = () => {
      root.dataset.theme = next;
      try { localStorage.setItem('st-theme', next); } catch (_) {}
      document.getElementById('themeToggle')?.setAttribute('aria-pressed', String(next === 'dark'));
      stages.forEach((s) => {
        updatePoster(s, next);
        if (s === activeDecoder && (!mqReduced.matches || s.manualPlay)) {
          loadIntoStage(s, next, true);
        } else {
          s.loadedTheme = null;
        }
      });
    };
    if (document.startViewTransition && !mqReduced.matches && ev) {
      const vt = document.startViewTransition(update);
      vt.ready.then(() => {
        const x = ev.clientX || window.innerWidth - 80;
        const y = ev.clientY || 44;
        const r = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
        root.animate(
          { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
          { duration: 320, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', pseudoElement: '::view-transition-new(root)' }
        );
      }).catch(() => {});
    } else {
      update();
    }
  };
  document.getElementById('themeToggle')?.addEventListener('click', (ev) => {
    applyTheme(currentTheme() === 'dark' ? 'light' : 'dark', ev);
  });

  /* ---------------- 3. INTERACTIVE LISTENING WORKBENCH ---------------- */
  const SCENARIOS = [
    {
      spokenBefore: 'I ',
      slip: 'am working',
      spokenMid: ' here ',
      slip2: 'since',
      spokenAfter: ' three years.',
      why: 'Use "have been working" with "for" when talking about an action that started in the past and continues now.',
      wpm: '128 WPM',
      pace: 'Calm pace',
      fillers: '1 filler word',
      wave: 'M0,28 Q45,12 90,26 T180,22 T270,30 T360,18 T450,26 T540,20 T630,28',
      registers: {
        casual: "I've been working here for three years.",
        workplace: 'I have been with the team for three years now.',
        native: "I've been here going on three years.",
      },
    },
    {
      spokenBefore: 'We should ',
      slip: 'discuss about',
      spokenMid: ' the timeline ',
      slip2: 'on',
      spokenAfter: ' tomorrow.',
      why: '"Discuss" connects directly to the topic without "about", and "tomorrow" needs no preposition.',
      wpm: '134 WPM',
      pace: 'Steady pace',
      fillers: '0 filler words',
      wave: 'M0,26 Q45,38 90,20 T180,28 T270,16 T360,30 T450,22 T540,26 T630,24',
      registers: {
        casual: 'We should talk through the timeline tomorrow.',
        workplace: "Let's review the timeline together tomorrow.",
        native: 'Let us circle back on the timeline tomorrow.',
      },
    },
    {
      spokenBefore: 'I ',
      slip: 'have went',
      spokenMid: ' to the office ',
      slip2: 'in',
      spokenAfter: ' yesterday morning.',
      why: 'Use simple past ("went") for a finished time in the past, and drop "in" before "yesterday".',
      wpm: '119 WPM',
      pace: 'Relaxed pace',
      fillers: '2 filler words',
      wave: 'M0,30 Q45,20 90,32 T180,18 T270,26 T360,14 T450,30 T540,22 T630,26',
      registers: {
        casual: 'I went to the office yesterday morning.',
        workplace: 'I stopped by the office yesterday morning.',
        native: 'I swung by the office yesterday morning.',
      },
    },
  ];

  let scIdx = 0;
  let regKey = 'workplace';
  let activeTip = true;

  const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const renderWorkbench = () => {
    const s = SCENARIOS[scIdx];
    const line = document.getElementById('wbLine');
    if (line) {
      line.innerHTML =
        `${esc(s.spokenBefore)}<button type="button" class="err-chip" data-chip="1">${esc(s.slip)}</button>` +
        `${esc(s.spokenMid)}<button type="button" class="err-chip" data-chip="2">${esc(s.slip2)}</button>${esc(s.spokenAfter)}`;
      line.querySelectorAll('.err-chip').forEach((btn) => {
        btn.addEventListener('click', () => {
          activeTip = true;
          const d = document.getElementById('tipDrawer');
          if (d) d.hidden = false;
        });
      });
    }
    const whyEl = document.getElementById('tipText');
    if (whyEl) whyEl.textContent = s.why;
    const fEl = document.getElementById('fluentText');
    if (fEl) fEl.textContent = s.registers[regKey];
    const pEl = document.getElementById('wavePath');
    if (pEl) pEl.setAttribute('d', s.wave);
    const tEl = document.getElementById('ribbonStats');
    if (tEl) tEl.textContent = `${s.wpm}  ·  ${s.pace}  ·  ${s.fillers}`;
    const d = document.getElementById('tipDrawer');
    if (d) d.hidden = !activeTip;

    document.querySelectorAll('[data-scenario]').forEach((b) => {
      const on = Number(b.dataset.scenario) === scIdx;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', String(on));
    });
    document.querySelectorAll('[data-register]').forEach((b) => {
      const on = b.dataset.register === regKey;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', String(on));
    });
  };

  document.querySelectorAll('[data-scenario]').forEach((b) => {
    b.addEventListener('click', () => {
      scIdx = Number(b.dataset.scenario);
      activeTip = true;
      renderWorkbench();
    });
  });
  document.querySelectorAll('[data-register]').forEach((b) => {
    b.addEventListener('click', () => {
      regKey = b.dataset.register;
      renderWorkbench();
    });
  });
  document.getElementById('speakSampleBtn')?.addEventListener('click', () => {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(SCENARIOS[scIdx].registers[regKey]);
    u.lang = 'en-US';
    u.rate = 0.96;
    window.speechSynthesis.speak(u);
  });
  document.querySelectorAll('[data-shadow-tip]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const el = document.getElementById('shadowHint');
      if (el) el.textContent = btn.dataset.shadowTip;
    });
  });

  renderWorkbench();
})();
