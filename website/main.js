(() => {
  const root = document.documentElement;
  const mqReduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const EXT = document.createElement('video').canPlayType('video/webm; codecs="vp9"') ? 'webm' : 'mp4';

  const getTheme = () => (root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light');

  document.addEventListener('DOMContentLoaded', () => {
    requestAnimationFrame(() => document.body.classList.add('theme-ready'));
  });

  /* ---------------- 1. SCROLL REVEALS ---------------- */
  const revealEls = document.querySelectorAll('.scroll-reveal');
  if ('IntersectionObserver' in window && !mqReduced.matches) {
    const revIO = new IntersectionObserver(
      (entries) => {
        entries.forEach((e) => {
          if (e.isIntersecting) {
            e.target.classList.add('is-visible');
            revIO.unobserve(e.target);
          }
        });
      },
      { threshold: 0.14 }
    );
    revealEls.forEach((el) => revIO.observe(el));
  } else {
    revealEls.forEach((el) => el.classList.add('is-visible'));
  }

  /* ---------------- 2. DEBOUNCED DOUBLE-BUFFERED MEDIA ---------------- */
  const stages = [...document.querySelectorAll('[data-clip]')].map((el) => ({
    el,
    clip: el.dataset.clip,
    video: el.querySelector('video.stage-video'),
    activeTheme: null,
    inView: false,
    swapTimer: null,
  }));

  const ensureClipLoaded = (s, theme) => {
    if (mqReduced.matches || !s.video) return;
    if (s.activeTheme === theme) {
      if (s.inView) s.video.play().catch(() => {});
      return;
    }
    const targetSrc = `/assets/motion/${s.clip}-${theme}.${EXT}?v=2`;
    s.video.classList.remove('is-ready');
    const prevTime = s.activeTheme && Number.isFinite(s.video.currentTime) ? Math.floor(s.video.currentTime) : 0;
    s.video.src = targetSrc;
    s.activeTheme = theme;

    const onReady = () => {
      if (prevTime > 0 && prevTime < s.video.duration) {
        try { s.video.currentTime = prevTime; } catch (_) {}
      }
      s.video.classList.add('is-ready');
      if (s.inView) s.video.play().catch(() => {});
    };
    s.video.addEventListener('canplay', onReady, { once: true });
    s.video.load();
  };

  if ('IntersectionObserver' in window && !mqReduced.matches) {
    const mediaIO = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          const s = stages.find((item) => item.el === entry.target);
          if (!s || !s.video) return;
          s.inView = entry.isIntersecting;
          if (s.inView) {
            ensureClipLoaded(s, getTheme());
          } else {
            // Pause without clearing src so re-entering resumes instantaneously
            s.video.pause();
          }
        });
      },
      { rootMargin: '250px 0px', threshold: 0.05 }
    );
    stages.forEach((s) => mediaIO.observe(s.el));
  }

  const scheduleThemeSwap = (theme) => {
    stages.forEach((s) => {
      if (s.swapTimer) clearTimeout(s.swapTimer);
      if (!s.inView && s.activeTheme === null) return;
      s.swapTimer = window.setTimeout(() => {
        s.swapTimer = null;
        if (s.inView || s.activeTheme !== null) ensureClipLoaded(s, theme);
      }, 150);
    });
  };

  /* ---------------- 3. THEME TOGGLE ---------------- */
  const applyTheme = (next) => {
    root.setAttribute('data-theme', next);
    root.style.colorScheme = next;
    try { localStorage.setItem('speaktip-theme', next); } catch (_) {}
    document.getElementById('themeToggle')?.setAttribute('aria-pressed', String(next === 'dark'));
    scheduleThemeSwap(next);
  };

  const toggleBtn = document.getElementById('themeToggle');
  toggleBtn?.setAttribute('aria-pressed', String(getTheme() === 'dark'));
  toggleBtn?.addEventListener('click', () => {
    applyTheme(getTheme() === 'dark' ? 'light' : 'dark');
  });

  /* ---------------- 4. INTERACTIVE PRACTICE PREVIEW ---------------- */
  const SCENARIOS = [
    {
      before: 'I ',
      slip1: 'am working',
      mid: ' here ',
      slip2: 'since',
      after: ' three years.',
      why: 'Use "have been working" with "for" when something started in the past and is still true today.',
      tones: {
        casual: "I've been working here for three years.",
        workplace: 'I have been with the team for three years now.',
        native: "I've been here going on three years.",
      },
    },
    {
      before: 'We should ',
      slip1: 'discuss about',
      mid: ' the plan ',
      slip2: 'on',
      after: ' tomorrow.',
      why: 'Drop "about" after "discuss", and skip "on" right before "tomorrow".',
      tones: {
        casual: 'We should talk through the plan tomorrow.',
        workplace: "Let's review the plan together tomorrow.",
        native: "Let's circle back on the plan tomorrow.",
      },
    },
    {
      before: 'I ',
      slip1: 'have went',
      mid: ' there ',
      slip2: 'in',
      after: ' yesterday morning.',
      why: 'Use simple past ("went") with a finished time, and drop "in" before "yesterday".',
      tones: {
        casual: 'I went there yesterday morning.',
        workplace: 'I stopped by there yesterday morning.',
        native: 'I swung by yesterday morning.',
      },
    },
  ];

  let idx = 0;
  let tone = 'workplace';
  const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const renderPreview = () => {
    const sc = SCENARIOS[idx];
    const line = document.getElementById('wbLine');
    if (line) {
      line.innerHTML =
        `${esc(sc.before)}<button type="button" class="err-chip">${esc(sc.slip1)}</button>` +
        `${esc(sc.mid)}<button type="button" class="err-chip">${esc(sc.slip2)}</button>${esc(sc.after)}`;
    }
    const why = document.getElementById('wbWhy');
    if (why) why.textContent = sc.why;
    const out = document.getElementById('wbOut');
    if (out) out.textContent = sc.tones[tone];

    document.querySelectorAll('[data-scenario]').forEach((b) => {
      const on = Number(b.dataset.scenario) === idx;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', String(on));
    });
    document.querySelectorAll('[data-tone]').forEach((b) => {
      const on = b.dataset.tone === tone;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', String(on));
    });
  };

  document.querySelectorAll('[data-scenario]').forEach((b) => {
    b.addEventListener('click', () => {
      idx = Number(b.dataset.scenario);
      renderPreview();
    });
  });
  document.querySelectorAll('[data-tone]').forEach((b) => {
    b.addEventListener('click', () => {
      tone = b.dataset.tone;
      renderPreview();
    });
  });
  document.getElementById('listenBtn')?.addEventListener('click', () => {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(SCENARIOS[idx].tones[tone]);
    u.lang = 'en-US';
    u.rate = 0.96;
    window.speechSynthesis.speak(u);
  });

  renderPreview();
})();
