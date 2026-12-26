/* =========================================================
   Karácsonyi Nagy Kvíz — TV Host Screen Controller
   Connects to /api/events?role=host and calls /api/host/*
   ========================================================= */
(function () {
  'use strict';

  const SHAPES = ['▲', '◆', '●', '■'];
  const SHAPE_NAMES = ['Piros', 'Kék', 'Sárga', 'Zöld'];
  const QUICK_FILL_NAMES = [
    'Anya', 'Apa', 'Anna', 'Peti', 'Bence', 'Eszter',
    'Dóra', 'Gábor', 'Kata', 'Laci', 'Zsuzsi',
    'Márk', 'Nóri', 'Tamás', 'Réka', 'Bálint', 'Luca',
    'Viktor', 'Csilla', 'Dávid', 'Klára', 'Sanyi', 'Ádám',
    'Zsófi', 'Gergő', 'Hanna', 'Misi', 'Lili', 'Marci', 'Viki'
  ];
  const TIMER_CIRCUMFERENCE = 2 * Math.PI * 52; // ~326.73

  const state = {
    data: null,
    eventSource: null,
    clockOffsetMs: 0,
    rafId: null,
    lastPhase: null,
    lastQuestionNumber: null,
    lastRoundPrizeKey: null,
    lastCeremonyKey: null,
    lastPlayerCount: 0,
    lastQrSvg: '',
    manualDrawerOpen: false,
    manualUserToggled: false,
    confettiBuilt: false,
    configDirty: false,
    busy: false,
  };

  const audio = window.HolidayAudio;

  // --- DOM Helpers ---
  function $(id) {
    return document.getElementById(id);
  }

  function escapeHtml(value) {
    if (value === null || value === undefined) return '';
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeRenderQr(container, svgMarkup) {
    if (!container || !svgMarkup || svgMarkup === state.lastQrSvg) return;
    const trimmed = String(svgMarkup).trim();
    if (!trimmed.startsWith('<svg')) return;
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(trimmed, 'image/svg+xml');
      const svg = doc.documentElement;
      if (!svg || svg.tagName.toLowerCase() !== 'svg') return;
      // Strip any unexpected script/foreignObject elements or on* attributes
      svg.querySelectorAll('script, foreignObject').forEach((el) => el.remove());
      svg.querySelectorAll('*').forEach((el) => {
        Array.from(el.attributes).forEach((attr) => {
          if (attr.name.toLowerCase().startsWith('on')) el.removeAttribute(attr.name);
        });
      });
      container.replaceChildren(document.importNode(svg, true));
      state.lastQrSvg = svgMarkup;
    } catch (_) {
      container.textContent = 'QR hiba';
    }
  }

  function toast(message, isError = false) {
    const wrap = $('toast-container');
    if (!wrap) return;
    const el = document.createElement('div');
    el.className = 'toast' + (isError ? ' error' : '');
    el.textContent = message;
    wrap.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.25s ease';
      setTimeout(() => el.remove(), 260);
    }, 2800);
  }

  async function apiPost(url, payload) {
    if (audio) audio.unlock();
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload !== undefined ? JSON.stringify(payload) : '{}',
      });
      let json = {};
      try {
        json = await res.json();
      } catch (_) {}
      if (!res.ok || json.ok === false) {
        throw new Error(json.error || `Hiba (${res.status})`);
      }
      return json;
    } catch (err) {
      toast(err.message || 'Hálózati hiba történt.', true);
      throw err;
    }
  }

  function renderGiftSlots(prizes, target, compact = false) {
    const p = Math.max(0, Number(prizes) || 0);
    const t = Math.max(1, Number(target) || 3);
    if (p >= t) {
      return `<span class="gift-goal-badge">✅ ${p}/${t} AJÁNDÉK${compact ? '' : ' MEGVAN!'}</span>`;
    }
    let html = '';
    const displayMax = Math.min(t, 6);
    for (let i = 0; i < displayMax; i++) {
      if (i < p) {
        html += '<span title="Megszerzett ajándék">🎁</span>';
      } else {
        html += '<span class="gift-slot-empty" title="Még hiányzik">⚪</span>';
      }
    }
    if (t > displayMax) {
      html += `<span class="slot-count-extra"> ${p}/${t}</span>`;
    }
    return html;
  }

  // --- Audio Mute UI ---
  function updateMuteButton() {
    const muted = audio ? audio.isMuted() : true;
    $('mute-icon').textContent = muted ? '🔇' : '🔊';
    $('mute-label').textContent = muted ? 'Némítva' : 'Hang be';
  }

  // --- SSE Connection ---
  function connectEvents() {
    if (state.eventSource) {
      try { state.eventSource.close(); } catch (_) {}
    }
    const connPill = $('conn-pill');
    const connText = $('conn-text');
    const es = new EventSource('/api/events?role=host');
    state.eventSource = es;

    es.onopen = () => {
      connPill.hidden = true;
    };

    es.addEventListener('state', (evt) => {
      connPill.hidden = true;
      try {
        const hostState = JSON.parse(evt.data);
        applyState(hostState);
      } catch (err) {
        console.error('State parse error', err);
      }
    });

    es.onerror = () => {
      connPill.hidden = false;
      connText.textContent = 'Újracsatlakozás…';
    };
  }

  // --- Apply State & Trigger Transitions ---
  function applyState(s) {
    if (!s || typeof s !== 'object') return;
    if (typeof s.serverNow === 'number') {
      state.clockOffsetMs = s.serverNow - Date.now();
    }

    const prevPhase = state.lastPhase;
    const prevQNum = state.lastQuestionNumber;
    const prevPrizeKey = state.lastRoundPrizeKey;
    const prevCerKey = state.lastCeremonyKey;
    const prevPlayerCount = state.lastPlayerCount;

    state.data = s;

    // Audio transitions
    const players = Array.isArray(s.players) ? s.players : [];
    const q = s.question || null;
    const roundPrize = q && q.roundPrize ? q.roundPrize : null;
    const roundPrizeKey = roundPrize ? `${roundPrize.questionNumber}:${roundPrize.winnerId}` : null;
    const cerAward = s.ceremony && s.ceremony.currentAward ? s.ceremony.currentAward : null;
    const cerKey = cerAward ? `${cerAward.awardId}:${cerAward.winnerId}:${(s.ceremony.history || []).length}` : null;

    if (audio && s.phase === 'LOBBY') {
      if (prevPhase !== 'LOBBY') {
        audio.clearPendingTimers();
        audio.startLobbyMusic();
      } else if (players.length > prevPlayerCount && prevPlayerCount > 0) {
        audio.playJoinChime();
      }
    }

    if (audio && s.phase === 'QUESTION') {
      const qNum = q ? q.number : null;
      if (prevPhase !== 'QUESTION' || qNum !== prevQNum) {
        audio.clearPendingTimers();
        audio.startQuestionMusic();
      }
    }

    if (audio && s.phase === 'REVEAL') {
      if (prevPhase !== 'REVEAL') {
        audio.playRevealGong();
        if (roundPrize) {
          audio.scheduleCallback(() => audio.playPrizeFanfare(), 550);
        }
      } else if (roundPrizeKey && roundPrizeKey !== prevPrizeKey) {
        // Prize reassigned!
        audio.playPrizeFanfare();
      }
    }

    if (audio && s.phase === 'LEADERBOARD' && prevPhase !== 'LEADERBOARD') {
      audio.stopMusic();
      audio.playClick();
    }

    if (audio && s.phase === 'CEREMONY') {
      if (prevPhase !== 'CEREMONY' || (cerKey && cerKey !== prevCerKey)) {
        audio.playCeremonyDrumroll();
      }
    }

    if (audio && s.phase === 'PODIUM' && prevPhase !== 'PODIUM') {
      audio.playPodiumFanfare();
    }

    // Reset manual drawer auto-state on new question
    if (s.phase === 'QUESTION' && (prevPhase !== 'QUESTION' || (q && q.number !== prevQNum))) {
      state.manualUserToggled = false;
      const hasManual = players.some((p) => p.isManual);
      state.manualDrawerOpen = hasManual;
    }

    // Update topbar & active view
    updateTopbar(s);
    switchView(s.phase);

    switch (s.phase) {
      case 'LOBBY': renderLobby(s); break;
      case 'QUESTION': renderQuestion(s); break;
      case 'REVEAL': renderReveal(s); break;
      case 'LEADERBOARD': renderLeaderboard(s); break;
      case 'CEREMONY': renderCeremony(s); break;
      case 'PODIUM': renderPodium(s); break;
      default: renderLobby(s); break;
    }

    // Manage timer RAF loop
    if (s.phase === 'QUESTION' && q && q.endsAt) {
      startTimerLoop();
    } else {
      stopTimerLoop();
    }

    state.lastPhase = s.phase;
    state.lastQuestionNumber = q ? q.number : null;
    state.lastRoundPrizeKey = roundPrizeKey;
    state.lastCeremonyKey = cerKey;
    state.lastPlayerCount = players.length;
  }

  function updateTopbar(s) {
    if (s.quizTitle) $('brand-title').textContent = s.quizTitle;
    if (s.quizSubtitle) $('brand-sub').textContent = s.quizSubtitle;

    const pinPill = $('topbar-pin-pill');
    if (s.phase === 'LOBBY') {
      pinPill.hidden = true;
    } else {
      pinPill.hidden = false;
      $('topbar-pin-value').textContent = s.pin || '----';
    }

    const ps = s.prizeStats || {};
    const awarded = Number(ps.awardedPrizes || 0);
    const total = Number(ps.totalTargetPrizes || 0);
    $('topbar-prize-text').textContent = `${awarded} / ${total} ajándék kiosztva`;
  }

  function switchView(phase) {
    document.body.dataset.phase = phase;
    const map = {
      LOBBY: 'view-lobby',
      QUESTION: 'view-question',
      REVEAL: 'view-reveal',
      LEADERBOARD: 'view-leaderboard',
      CEREMONY: 'view-ceremony',
      PODIUM: 'view-podium',
    };
    const activeId = map[phase] || 'view-lobby';
    document.querySelectorAll('.view').forEach((v) => {
      v.classList.toggle('active', v.id === activeId);
    });
  }

  // --- 1. LOBBY ---
  function renderLobby(s) {
    $('lobby-pin').textContent = s.pin || '----';
    const urlEl = $('lobby-join-url');
    const joinUrl = s.joinUrl || `${window.location.origin}/play?pin=${s.pin || ''}`;
    urlEl.href = joinUrl;
    urlEl.textContent = joinUrl;
    safeRenderQr($('lobby-qr-frame'), s.qrSvg);

    const cfg = s.config || {};
    const targetPlayers = Number(cfg.targetPlayers || 11);
    const prizesPerPlayer = Number(cfg.prizesPerPlayer || 3);
    const questionCount = Number(cfg.questionCount || 33);
    const avail = Number(s.totalAvailableQuestions || 40);

    $('lobby-avail-questions').textContent = `${avail} kérdés elérhető`;

    // Sync config inputs only if user isn't actively editing them
    if (!state.configDirty) {
      if (document.activeElement !== $('cfg-target-players')) $('cfg-target-players').value = targetPlayers;
      if (document.activeElement !== $('cfg-prizes-per-player')) $('cfg-prizes-per-player').value = prizesPerPlayer;
      if (document.activeElement !== $('cfg-question-count')) {
        $('cfg-question-count').max = Math.max(avail, 1);
        $('cfg-question-count').value = questionCount;
      }
      if (document.activeElement !== $('cfg-prize-mode')) $('cfg-prize-mode').value = cfg.prizeMode || 'smart';
    }
    updateTargetMathPreview();

    const players = Array.isArray(s.players) ? s.players : [];
    $('lobby-player-count').textContent = `${players.length} / ${targetPlayers} csatlakozva`;

    const grid = $('lobby-players-grid');
    const totalSlots = Math.max(targetPlayers, players.length);
    let html = '';
    for (let i = 0; i < totalSlots; i++) {
      const p = players[i];
      if (p) {
        let badgeCls = 'manual';
        let badgeTxt = '🖥️ Kézi / TV';
        if (!p.isManual) {
          badgeCls = p.connected ? 'online' : 'offline';
          badgeTxt = p.connected ? '● Online' : '○ Nincs jel';
        }
        html += `
          <div class="player-slot filled">
            <span class="slot-avatar" aria-hidden="true">${escapeHtml(p.avatar || '🎅')}</span>
            <div class="slot-info">
              <div class="slot-name" title="${escapeHtml(p.name)}">${escapeHtml(p.name)}</div>
              <div class="slot-badge ${badgeCls}">${badgeTxt}</div>
            </div>
            <button type="button" class="slot-remove" data-remove-id="${escapeHtml(p.id)}" title="Eltávolítás">×</button>
          </div>
        `;
      } else {
        html += `<div class="player-slot empty">Szabad hely #${i + 1}</div>`;
      }
    }
    grid.innerHTML = html;

    // Quick fill button state
    const needed = Math.max(0, targetPlayers - players.length);
    const qfBtn = $('btn-quick-fill');
    qfBtn.textContent = needed > 0
      ? `✨ ${targetPlayers} játékos gyors kitöltése (+${needed} fő)`
      : `✅ Mind a ${targetPlayers} hely betelt!`;
    qfBtn.disabled = needed === 0;

    // Start button
    const startBtn = $('btn-start-game');
    startBtn.disabled = players.length === 0;
    $('lobby-start-hint').textContent = players.length === 0
      ? 'Legalább 1 játékos szükséges az induláshoz.'
      : players.length < targetPlayers
        ? `${players.length} játékossal indul (cél: ${targetPlayers} fő) — garantált ${players.length * prizesPerPlayer} ajándék!`
        : `Minden készen áll! ${players.length} × ${prizesPerPlayer} = ${players.length * prizesPerPlayer} garantált ajándék 🎁`;
  }

  function updateTargetMathPreview() {
    const tp = Math.max(1, Number($('cfg-target-players').value) || 11);
    const pp = Math.max(1, Number($('cfg-prizes-per-player').value) || 3);
    $('lobby-target-math').innerHTML = `${tp} × ${pp} = <strong>${tp * pp} garantált ajándék</strong>`;
  }

  // --- 2. QUESTION ---
  function renderQuestion(s) {
    const q = s.question;
    if (!q) return;

    $('q-act-badge').textContent = q.actTitle || `${q.act || 1}. Felvonás`;
    $('q-counter-pill').textContent = `${q.number} / ${q.total}. kérdés`;
    $('q-category-pill').textContent = q.category || 'Karácsony';

    const ps = s.prizeStats || {};
    $('q-remaining-prizes').textContent = `🎁 Még ${ps.remainingPrizes ?? 0} / ${ps.totalTargetPrizes ?? 0} ajándék`;

    $('q-emoji').textContent = q.emoji || '🎄';
    $('q-text').textContent = q.text || '';

    const answered = Number(q.answeredCount || 0);
    const totalP = Math.max(0, Number(q.totalPlayers ?? (s.players || []).length));
    $('q-answered-count').textContent = `${answered} / ${totalP}`;
    const pct = totalP > 0 ? Math.min(100, (answered / totalP) * 100) : 0;
    $('q-answer-progress-fill').style.width = `${pct}%`;

    const opts = Array.isArray(q.options) ? q.options : [];
    $('q-options-grid').innerHTML = opts.map((opt, idx) => `
      <div class="option-card opt-${idx}">
        <div class="option-shape" aria-hidden="true">${SHAPES[idx] || '●'}</div>
        <div class="option-text">${escapeHtml(opt)}</div>
      </div>
    `).join('');

    // Collapsible manual-answer drawer (show whenever any player isManual OR hasn't answered)
    const players = Array.isArray(s.players) ? s.players : [];
    const unansweredPlayers = players.filter((p) => p.currentChoice === null || p.currentChoice === undefined);
    const hasManual = players.some((p) => p.isManual);
    const showDrawer = hasManual || unansweredPlayers.length > 0;
    const drawer = $('manual-drawer');
    drawer.hidden = !showDrawer;

    if (showDrawer) {
      $('manual-drawer-title').textContent = hasManual
        ? '✍️ Kézi válaszadás (TV mód / telefon nélküli játékosok)'
        : '✍️ Gyors válaszadás (ha valakinek elakadt a telefonja)';
      $('manual-pending-badge').textContent = unansweredPlayers.length > 0
        ? `${unansweredPlayers.length} várakozik`
        : 'Mindenki válaszolt ✅';

      const toggleBtn = $('btn-toggle-manual');
      toggleBtn.setAttribute('aria-expanded', state.manualDrawerOpen ? 'true' : 'false');
      $('manual-drawer-body').hidden = !state.manualDrawerOpen;

      // Sort manual & unanswered first for super fast TV clicking
      const sorted = [...players].sort((a, b) => {
        const aUn = a.currentChoice === null || a.currentChoice === undefined ? 0 : 1;
        const bUn = b.currentChoice === null || b.currentChoice === undefined ? 0 : 1;
        if (aUn !== bUn) return aUn - bUn;
        if (a.isManual !== b.isManual) return a.isManual ? -1 : 1;
        return a.name.localeCompare(b.name, 'hu');
      });

      $('manual-player-grid').innerHTML = sorted.map((p) => {
        const hasChoice = p.currentChoice !== null && p.currentChoice !== undefined;
        return `
          <div class="manual-player-row ${hasChoice ? 'answered' : ''}">
            <div class="manual-p-info" title="${escapeHtml(p.name)}">
              <span>${escapeHtml(p.avatar || '🎅')}</span>
              <span class="manual-p-name">${escapeHtml(p.name)}</span>
              ${p.isManual ? '' : '<span title="Telefonos">📱</span>'}
            </div>
            <div class="manual-choice-btns">
              ${[0, 1, 2, 3].map((idx) => `
                <button
                  type="button"
                  class="m-btn opt-${idx} ${p.currentChoice === idx ? 'selected' : ''}"
                  data-manual-player="${escapeHtml(p.id)}"
                  data-manual-choice="${idx}"
                  title="${SHAPE_NAMES[idx]}: ${escapeHtml(opts[idx] || '')}"
                >${SHAPES[idx]}</button>
              `).join('')}
            </div>
          </div>
        `;
      }).join('');
    }
  }

  function startTimerLoop() {
    if (state.rafId) return;
    const tick = () => {
      state.rafId = null;
      const s = state.data;
      if (!s || s.phase !== 'QUESTION' || !s.question || !s.question.endsAt) return;

      const totalMs = Math.max(1000, Number(s.question.timeLimit || 20) * 1000);
      const nowServerEst = Date.now() + state.clockOffsetMs;
      const remainingMs = Math.max(0, s.question.endsAt - nowServerEst);
      const remainingSec = remainingMs / 1000;
      const ratio = Math.max(0, Math.min(1, remainingMs / totalMs));

      const circle = $('q-timer-circle');
      circle.style.strokeDashoffset = String(TIMER_CIRCUMFERENCE * (1 - ratio));
      $('q-timer-number').textContent = String(Math.ceil(remainingSec));

      const wrap = $('q-timer-wrap');
      wrap.classList.toggle('urgent', remainingSec <= 5 && remainingSec > 0);

      if (audio) audio.updateCountdownPace(remainingSec);

      state.rafId = requestAnimationFrame(tick);
    };
    state.rafId = requestAnimationFrame(tick);
  }

  function stopTimerLoop() {
    if (state.rafId) {
      cancelAnimationFrame(state.rafId);
      state.rafId = null;
    }
  }

  // --- 3. REVEAL ---
  function renderReveal(s) {
    const q = s.question;
    if (!q) return;

    $('rev-act-badge').textContent = q.actTitle || `${q.act || 1}. Felvonás`;
    $('rev-counter-pill').textContent = `${q.number} / ${q.total}. kérdés`;
    $('rev-question-text').textContent = `${q.emoji || '🎄'} ${q.text || ''}`;

    const dist = Array.isArray(q.distribution) ? q.distribution : [0, 0, 0, 0];
    const maxCount = Math.max(1, ...dist.map((n) => Number(n) || 0));
    const correctIdx = typeof q.correctIndex === 'number' ? q.correctIndex : -1;

    // Distribution chart
    const chartEl = $('rev-dist-chart');
    chartEl.innerHTML = [0, 1, 2, 3].map((idx) => {
      const count = Number(dist[idx] || 0);
      const isCorrect = idx === correctIdx;
      const heightPct = count > 0 ? Math.max(12, Math.round((count / maxCount) * 100)) : 6;
      return `
        <div class="dist-col ${isCorrect ? 'correct' : 'dimmed'}">
          <div class="dist-count">${count}${isCorrect ? ' ✅' : ''}</div>
          <div class="dist-bar-track">
            <div class="dist-bar-fill opt-${idx}" data-target-h="${heightPct}%"></div>
          </div>
          <div class="dist-shape-label opt-${idx}">${SHAPES[idx]}</div>
        </div>
      `;
    }).join('');

    // Trigger smooth bar rise on next frame
    requestAnimationFrame(() => {
      chartEl.querySelectorAll('.dist-bar-fill').forEach((bar) => {
        bar.style.height = bar.dataset.targetH || '6%';
      });
    });

    // Options strip
    const opts = Array.isArray(q.options) ? q.options : [];
    $('rev-options-strip').innerHTML = opts.map((opt, idx) => {
      const isCorrect = idx === correctIdx;
      return `
        <div class="rev-opt-chip opt-${idx} ${isCorrect ? 'correct' : 'dimmed'}">
          <span aria-hidden="true">${SHAPES[idx]}</span>
          <span>${escapeHtml(opt)}</span>
          ${isCorrect ? '<span class="rev-check" aria-hidden="true">✅</span>' : ''}
        </div>
      `;
    }).join('');

    // Fun fact
    const ffBox = $('rev-funfact-box');
    if (q.funFact) {
      ffBox.hidden = false;
      $('rev-funfact-text').textContent = q.funFact;
    } else {
      ffBox.hidden = true;
    }

    // Round prize spotlight
    const rp = q.roundPrize;
    const targetPrizes = Number((s.config && s.config.prizesPerPlayer) || 3);
    const reassignBox = $('rev-reassign-box');

    if (rp) {
      $('rev-prize-kicker').textContent = 'E KÖR AJÁNDÉKÁT NYERTE';
      $('rev-winner-avatar').textContent = rp.winnerAvatar || '🎁';
      $('rev-winner-name').textContent = rp.winnerName || '—';
      $('rev-winner-gifts').textContent = `${rp.winnerPrizesAfter ?? 1} / ${targetPrizes} 🎁`;
      $('rev-prize-reason').textContent = rp.reasonTextHu || 'Ügyes válasz!';

      const players = Array.isArray(s.players) ? s.players : [];
      const eligible = players.filter((p) => p.id !== rp.winnerId && (p.prizes || 0) < targetPrizes);

      if (eligible.length > 0) {
        reassignBox.hidden = false;
        const select = $('select-reassign-player');
        const currentVal = select.value;
        select.innerHTML = '<option value="">🎲 Véletlen újrasorsolás</option>' +
          eligible.map((p) => (
            `<option value="${escapeHtml(p.id)}">${escapeHtml(p.avatar || '🎅')} ${escapeHtml(p.name)} (${p.prizes || 0}/${targetPrizes} 🎁)</option>`
          )).join('');
        if (currentVal && eligible.some((p) => p.id === currentVal)) {
          select.value = currentVal;
        }
      } else {
        reassignBox.hidden = true;
      }
    } else {
      $('rev-prize-kicker').textContent = 'MINDEN AJÁNDÉK KIOSZTVA';
      $('rev-winner-avatar').textContent = '🎉';
      $('rev-winner-name').textContent = 'Kész!';
      $('rev-winner-gifts').textContent = `${(s.prizeStats && s.prizeStats.awardedPrizes) || 0} / ${(s.prizeStats && s.prizeStats.totalTargetPrizes) || 0} 🎁`;
      $('rev-prize-reason').textContent = 'Minden játékos elérte a garantált ajándékcélt!';
      reassignBox.hidden = true;
    }
  }

  // --- 4. LEADERBOARD ---
  function renderLeaderboard(s) {
    const cfg = s.config || {};
    const targetPrizes = Number(cfg.prizesPerPlayer || 3);
    const ps = s.prizeStats || {};
    const q = s.question || null;

    $('lb-eyebrow').textContent = q ? `${q.number} / ${q.total}. KÉRDÉS UTÁN` : 'ÖSSZESÍTETT ÁLLÁS';
    $('lb-balance-pill').textContent = `🎁 ${ps.awardedPrizes || 0} / ${ps.totalTargetPrizes || 0} ajándék • ${ps.playersAtGoal || 0} / ${(s.players || []).length} fő kész`;

    const players = [...(s.players || [])].sort((a, b) => {
      if ((b.score || 0) !== (a.score || 0)) return (b.score || 0) - (a.score || 0);
      if ((b.correctCount || 0) !== (a.correctCount || 0)) return (b.correctCount || 0) - (a.correctCount || 0);
      return (a.name || '').localeCompare(b.name || '', 'hu');
    });

    const medals = ['🥇', '🥈', '🥉'];
    $('lb-board').innerHTML = players.map((p, idx) => {
      const rank = idx + 1;
      const topCls = rank <= 3 ? `top-${rank}` : '';
      const wonCls = p.wonPrizeThisRound ? 'won-round' : '';
      const gained = Number(p.lastPointsGained || 0);
      const streak = Number(p.streak || 0);
      return `
        <div class="lb-row ${topCls} ${wonCls}">
          <div class="lb-rank">${medals[idx] || `#${rank}`}</div>
          <div class="lb-avatar">${escapeHtml(p.avatar || '🎅')}</div>
          <div class="lb-name-wrap">
            <span class="lb-name">${escapeHtml(p.name)}${p.wonPrizeThisRound ? ' ✨' : ''}</span>
            ${streak >= 2 ? `<span class="lb-streak">🔥 ${streak}</span>` : ''}
          </div>
          <div class="lb-delta ${gained > 0 ? '' : 'zero'}">${gained > 0 ? `+${gained} pt` : '—'}</div>
          <div class="lb-score">${Number(p.score || 0).toLocaleString('hu-HU')} pt</div>
          <div class="lb-gifts">${renderGiftSlots(p.prizes || 0, targetPrizes)}</div>
        </div>
      `;
    }).join('');

    const isFinalQ = q && q.number >= q.total;
    $('btn-lb-next').textContent = isFinalQ
      ? (ps.allComplete ? 'Végső Dobogó! 🏆' : 'Ajándékosztás / Eredmény →')
      : 'Következő kérdés →';
  }

  // --- 5. CEREMONY ---
  function renderCeremony(s) {
    const cer = s.ceremony || {};
    const award = cer.currentAward || null;
    const rem = Number(cer.remainingNeeded || 0);
    const targetPrizes = Number((s.config && s.config.prizesPerPlayer) || 3);

    $('cer-remaining-pill').textContent = rem > 0
      ? `Még ${rem} ajándék kiosztásra vár`
      : '🎉 Minden ajándék gazdára talált!';

    if (award) {
      $('cer-emoji').textContent = award.emoji || '🏅';
      $('cer-title').textContent = award.title || 'Karácsonyi Különdíj';
      $('cer-desc').textContent = award.description || '';
      $('cer-winner-avatar').textContent = award.winnerAvatar || '🎁';
      $('cer-winner-name').textContent = award.winnerName || '—';
      $('cer-winner-gifts').textContent = `${award.winnerPrizesAfter ?? 1} / ${targetPrizes} 🎁`;
    } else {
      $('cer-emoji').textContent = '🎉';
      $('cer-title').textContent = 'Minden különdíj kiosztva!';
      $('cer-desc').textContent = 'Lépjünk a végső dobogóra és az ajándék-igazolásra!';
      $('cer-winner-avatar').textContent = '🎄';
      $('cer-winner-name').textContent = 'Boldog Karácsonyt!';
      $('cer-winner-gifts').textContent = `${(s.prizeStats && s.prizeStats.awardedPrizes) || 0} / ${(s.prizeStats && s.prizeStats.totalTargetPrizes) || 0} 🎁`;
    }

    const players = [...(s.players || [])].sort((a, b) => (a.prizes || 0) - (b.prizes || 0));
    $('cer-progress-list').innerHTML = players.map((p) => {
      const done = (p.prizes || 0) >= targetPrizes;
      const isCur = award && award.winnerId === p.id;
      return `
        <div class="cer-prog-row ${done ? 'done' : ''} ${isCur ? 'current' : ''}">
          <span>${escapeHtml(p.avatar || '🎅')}</span>
          <span class="cer-prog-name">${escapeHtml(p.name)}</span>
          <span>${p.prizes || 0}/${targetPrizes} ${done ? '✅' : '🎁'}</span>
        </div>
      `;
    }).join('');

    $('btn-cer-next').textContent = rem > 0
      ? 'Következő különdíj →'
      : 'Végső Dobogó! 🏆';
  }

  // --- 6. PODIUM ---
  function buildConfetti() {
    if (state.confettiBuilt) return;
    state.confettiBuilt = true;
    const layer = $('confetti-layer');
    const colors = ['#f5c542', '#e21b3c', '#26c97f', '#ffe28a', '#ffffff', '#ff6b81'];
    let html = '';
    for (let i = 0; i < 48; i++) {
      const left = (i * 2.13 + (i % 7) * 3) % 100;
      const delay = (i * 0.19) % 5;
      const dur = 4.2 + (i % 5) * 0.8;
      const color = colors[i % colors.length];
      html += `<span class="confetti-piece" style="left:${left}%;background:${color};animation-delay:${delay}s;animation-duration:${dur}s"></span>`;
    }
    layer.innerHTML = html;
  }

  function renderPodium(s) {
    buildConfetti();
    const cfg = s.config || {};
    const targetPrizes = Number(cfg.prizesPerPlayer || 3);
    const pod = s.podium || {};
    const allPlayers = Array.isArray(pod.allPlayers) && pod.allPlayers.length > 0
      ? pod.allPlayers
      : [...(s.players || [])].sort((a, b) => (b.score || 0) - (a.score || 0));
    const top = Array.isArray(pod.topPoints) && pod.topPoints.length > 0
      ? pod.topPoints
      : allPlayers.slice(0, 3);

    // Visual order: 2nd (left), 1st (center), 3rd (right)
    const visualSlots = [
      { place: 2, medal: '🥈', player: top[1] },
      { place: 1, medal: '🥇', player: top[0] },
      { place: 3, medal: '🥉', player: top[2] },
    ].filter((slot) => Boolean(slot.player));

    $('podium-stage').innerHTML = visualSlots.map((slot) => {
      const p = slot.player;
      return `
        <div class="podium-pillar-wrap place-${slot.place}">
          <div class="podium-champ">
            <div class="podium-champ-avatar">${escapeHtml(p.avatar || '🎅')}</div>
            <div class="podium-champ-name">${escapeHtml(p.name)}</div>
            <div class="podium-champ-pts">${Number(p.score || 0).toLocaleString('hu-HU')} pt • ${p.prizes || 0}/${targetPrizes} 🎁</div>
          </div>
          <div class="podium-pillar">
            <div class="pillar-medal">${slot.medal}</div>
            <div class="pillar-num">${slot.place}.</div>
          </div>
        </div>
      `;
    }).join('');

    const ps = s.prizeStats || {};
    const badge = $('podium-verify-badge');
    badge.textContent = `${ps.awardedPrizes || 0} / ${ps.totalTargetPrizes || 0} ${ps.allComplete ? 'KÉSZ! ✅' : '🎁'}`;

    $('podium-verify-grid').innerHTML = allPlayers.map((p) => {
      const done = (p.prizes || 0) >= targetPrizes;
      return `
        <div class="verify-tile ${done ? 'complete' : ''}">
          <span class="verify-avatar">${escapeHtml(p.avatar || '🎅')}</span>
          <div class="verify-info">
            <div class="verify-name">${escapeHtml(p.name)}</div>
            <div class="verify-sub">${Number(p.score || 0).toLocaleString('hu-HU')} pt • ${p.prizes || 0}/${targetPrizes} ${done ? '🎁✅' : '🎁'}</div>
          </div>
        </div>
      `;
    }).join('');
  }

  // --- Wire Event Handlers ---
  function bindEvents() {
    // Unlock Web Audio on first user interaction anywhere
    const unlockOnce = () => {
      if (audio) {
        audio.unlock();
        if (state.data && state.data.phase === 'LOBBY') {
          audio.startLobbyMusic();
        }
      }
      document.removeEventListener('pointerdown', unlockOnce);
      document.removeEventListener('keydown', unlockOnce);
    };
    document.addEventListener('pointerdown', unlockOnce);
    document.addEventListener('keydown', unlockOnce);

    // Topbar buttons
    $('btn-mute').addEventListener('click', () => {
      if (!audio) return;
      audio.toggleMute();
      updateMuteButton();
    });

    $('btn-fullscreen').addEventListener('click', () => {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen?.().catch(() => {});
      } else {
        document.exitFullscreen?.().catch(() => {});
      }
    });

    // Reset modal
    $('btn-open-reset').addEventListener('click', () => {
      $('reset-modal').hidden = false;
    });
    $('modal-reset-cancel').addEventListener('click', () => {
      $('reset-modal').hidden = true;
    });
    $('reset-modal').addEventListener('click', (e) => {
      if (e.target === $('reset-modal')) $('reset-modal').hidden = true;
    });
    $('modal-reset-keep').addEventListener('click', async () => {
      $('reset-modal').hidden = true;
      await apiPost('/api/host/reset', { keepPlayers: true });
      toast('Új játék indult — játékosok megtartva!');
    });
    $('modal-reset-clear').addEventListener('click', async () => {
      $('reset-modal').hidden = true;
      await apiPost('/api/host/reset', { keepPlayers: false });
      toast('Új játék & új PIN kész!');
    });

    // Config inputs dirty tracking
    ['cfg-target-players', 'cfg-prizes-per-player', 'cfg-question-count', 'cfg-prize-mode'].forEach((id) => {
      $(id).addEventListener('input', () => {
        state.configDirty = true;
        updateTargetMathPreview();
      });
      $(id).addEventListener('change', () => {
        state.configDirty = true;
        updateTargetMathPreview();
      });
    });

    $('btn-save-config').addEventListener('click', async () => {
      const payload = {
        targetPlayers: Number($('cfg-target-players').value) || 11,
        prizesPerPlayer: Number($('cfg-prizes-per-player').value) || 3,
        questionCount: Number($('cfg-question-count').value) || 33,
        prizeMode: $('cfg-prize-mode').value || 'smart',
      };
      try {
        await apiPost('/api/host/config', payload);
        state.configDirty = false;
        toast('Beállítások mentve!');
      } catch (_) {}
    });

    // Add player form
    $('form-add-player').addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = $('input-player-name');
      const name = input.value.trim();
      if (!name) return;
      input.disabled = true;
      try {
        await apiPost('/api/host/add-player', { name });
        input.value = '';
        if (audio) audio.playJoinChime();
      } catch (_) {} finally {
        input.disabled = false;
        input.focus();
      }
    });

    // Remove player delegated click
    $('lobby-players-grid').addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-remove-id]');
      if (!btn) return;
      const playerId = btn.dataset.removeId;
      btn.disabled = true;
      try {
        await apiPost('/api/host/remove-player', { playerId });
      } catch (_) {
        btn.disabled = false;
      }
    });

    // Quick fill players
    $('btn-quick-fill').addEventListener('click', async () => {
      const s = state.data;
      if (!s) return;
      const target = Number((s.config && s.config.targetPlayers) || 11);
      const existing = new Set((s.players || []).map((p) => String(p.name || '').trim().toLowerCase()));
      const needed = Math.max(0, target - (s.players || []).length);
      if (needed === 0) return;

      const names = [];
      for (const candidate of QUICK_FILL_NAMES) {
        if (names.length >= needed) break;
        if (!existing.has(candidate.toLowerCase())) {
          names.push(candidate);
          existing.add(candidate.toLowerCase());
        }
      }
      let extra = 1;
      while (names.length < needed) {
        const fallback = `Vendég ${extra++}`;
        if (!existing.has(fallback.toLowerCase())) {
          names.push(fallback);
        }
      }

      const btn = $('btn-quick-fill');
      btn.disabled = true;
      try {
        await apiPost('/api/host/add-player', { names });
        toast(`${names.length} játékos hozzáadva!`);
      } catch (_) {
        btn.disabled = false;
      }
    });

    // Start game
    $('btn-start-game').addEventListener('click', async () => {
      if (state.busy) return;
      state.busy = true;
      try {
        await apiPost('/api/host/start');
      } finally {
        state.busy = false;
      }
    });

    // Question controls
    $('btn-toggle-manual').addEventListener('click', () => {
      state.manualDrawerOpen = !state.manualDrawerOpen;
      state.manualUserToggled = true;
      $('btn-toggle-manual').setAttribute('aria-expanded', state.manualDrawerOpen ? 'true' : 'false');
      $('manual-drawer-body').hidden = !state.manualDrawerOpen;
    });

    $('manual-player-grid').addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-manual-player]');
      if (!btn) return;
      const playerId = btn.dataset.manualPlayer;
      const choiceIndex = Number(btn.dataset.manualChoice);
      try {
        await apiPost('/api/host/manual-answer', { playerId, choiceIndex });
        if (audio) audio.playClick();
      } catch (_) {}
    });

    $('btn-reveal-answer').addEventListener('click', async () => {
      if (state.busy) return;
      state.busy = true;
      try {
        await apiPost('/api/host/reveal');
      } finally {
        state.busy = false;
      }
    });

    $('btn-finish-early-q').addEventListener('click', async () => {
      if (state.busy) return;
      state.busy = true;
      try {
        await apiPost('/api/host/finish-early');
      } finally {
        state.busy = false;
      }
    });

    // Reveal controls
    $('btn-reassign-prize').addEventListener('click', async () => {
      const toPlayerId = $('select-reassign-player').value || undefined;
      const btn = $('btn-reassign-prize');
      btn.disabled = true;
      try {
        await apiPost('/api/host/reassign-prize', toPlayerId ? { toPlayerId } : {});
        toast('Ajándék átadva / újrasorsolva! 🎁');
      } catch (_) {} finally {
        btn.disabled = false;
      }
    });

    $('btn-reveal-next').addEventListener('click', async () => {
      if (state.busy) return;
      state.busy = true;
      try {
        await apiPost('/api/host/next');
      } finally {
        state.busy = false;
      }
    });

    // Leaderboard controls
    $('btn-lb-next').addEventListener('click', async () => {
      if (state.busy) return;
      state.busy = true;
      try {
        await apiPost('/api/host/next');
      } finally {
        state.busy = false;
      }
    });

    $('btn-finish-early-lb').addEventListener('click', async () => {
      if (state.busy) return;
      state.busy = true;
      try {
        await apiPost('/api/host/finish-early');
      } finally {
        state.busy = false;
      }
    });

    // Ceremony controls
    $('btn-cer-next').addEventListener('click', async () => {
      if (state.busy) return;
      state.busy = true;
      try {
        await apiPost('/api/host/next');
      } finally {
        state.busy = false;
      }
    });

    // Podium controls
    $('btn-podium-new-keep').addEventListener('click', async () => {
      await apiPost('/api/host/reset', { keepPlayers: true });
      toast('Új játék indult — játékosok megtartva!');
    });
    $('btn-podium-new-clear').addEventListener('click', async () => {
      await apiPost('/api/host/reset', { keepPlayers: false });
      toast('Új játék & új PIN kész!');
    });

    // Keyboard shortcuts for party hosting (when not typing in form controls)
    document.addEventListener('keydown', (e) => {
      const tag = (e.target && e.target.tagName) ? e.target.tagName.toLowerCase() : '';
      if (tag === 'input' || tag === 'select' || tag === 'textarea') return;
      if (!$('reset-modal').hidden) {
        if (e.key === 'Escape') $('reset-modal').hidden = true;
        return;
      }
      const key = e.key.toLowerCase();
      if (key === 'm') {
        $('btn-mute').click();
        return;
      }
      if (key === 'f') {
        $('btn-fullscreen').click();
        return;
      }
      const phase = state.data ? state.data.phase : null;
      if (key === 'r' && phase === 'QUESTION') {
        $('btn-reveal-answer').click();
      } else if ((e.key === ' ' || e.key === 'Enter') && (phase === 'REVEAL' || phase === 'LEADERBOARD' || phase === 'CEREMONY')) {
        e.preventDefault();
        if (phase === 'REVEAL') $('btn-reveal-next').click();
        if (phase === 'LEADERBOARD') $('btn-lb-next').click();
        if (phase === 'CEREMONY') $('btn-cer-next').click();
      }
    });
  }

  // --- Boot ---
  updateMuteButton();
  bindEvents();
  connectEvents();
})();
