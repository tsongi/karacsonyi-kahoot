(function () {
  "use strict";

  const SESSION_KEY = "karacsony_kahoot_session";
  const AVATARS = ["🎄", "🎅", "🦌", "⛄", "🔔", "⭐", "🎁", "🍪", "🕯️", "❄️", "👼", "🥂"];
  const SHAPES = [
    { symbol: "▲", label: "Piros", className: "opt-0", color: "#e21b3c" },
    { symbol: "◆", label: "Kék",   className: "opt-1", color: "#1368ce" },
    { symbol: "●", label: "Sárga", className: "opt-2", color: "#d89e00" },
    { symbol: "■", label: "Zöld",  className: "opt-3", color: "#26890c" }
  ];

  // Runtime state
  let session = null; // { playerId, token, name, avatar }
  let selectedAvatar = AVATARS[0];
  let currentState = null;
  let eventSource = null;
  let isSubmittingAnswer = false;
  let optimisticChoice = null;
  let optimisticQuestionNumber = null;
  let timerRafId = null;
  let stateServerNow = 0;
  let stateReceivedPerf = 0;
  let lastQuestionRenderedKey = null;
  let celebratedRevealKey = null;
  let celebratedCeremonyKey = null;
  let toastTimeout = null;
  let urlPin = "";
  let reconnectInFlight = false;

  // DOM helper
  const $ = (id) => document.getElementById(id);

  function safeReadStorage() {
    try {
      const raw = localStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") return parsed;
    } catch (_) {
      // ignore storage errors (e.g. restricted private mode)
    }
    return null;
  }

  function safeWriteStorage(data) {
    try {
      localStorage.setItem(SESSION_KEY, JSON.stringify(data));
    } catch (_) {
      // ignore storage errors
    }
  }

  function safeClearStorage() {
    try {
      localStorage.removeItem(SESSION_KEY);
    } catch (_) {
      // ignore storage errors
    }
  }

  function readUrlPin() {
    try {
      const params = new URLSearchParams(window.location.search);
      return (params.get("pin") || "").trim();
    } catch (_) {
      return "";
    }
  }

  function vibratePattern(pattern) {
    try {
      if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
        navigator.vibrate(pattern);
      }
    } catch (_) {
      // ignore unsupported vibrate calls
    }
  }

  function showToast(message, durationMs) {
    const el = $("status-toast");
    if (!el) return;
    if (toastTimeout) {
      clearTimeout(toastTimeout);
      toastTimeout = null;
    }
    el.textContent = message;
    el.classList.remove("hidden");
    if (durationMs && durationMs > 0) {
      toastTimeout = setTimeout(() => {
        el.classList.add("hidden");
      }, durationMs);
    }
  }

  function hideToast() {
    const el = $("status-toast");
    if (el) el.classList.add("hidden");
    if (toastTimeout) {
      clearTimeout(toastTimeout);
      toastTimeout = null;
    }
  }

  function setConnectionStatus(status) {
    const dot = $("conn-dot");
    if (!dot) return;
    dot.classList.remove("is-connected", "is-reconnecting", "is-offline");
    if (status === "connected") {
      dot.classList.add("is-connected");
      dot.title = "Kapcsolódva";
    } else if (status === "reconnecting") {
      dot.classList.add("is-reconnecting");
      dot.title = "Újracsatlakozás...";
    } else {
      dot.classList.add("is-offline");
      dot.title = "Nincs kapcsolat";
    }
  }

  function showView(viewId) {
    const ids = [
      "view-boot",
      "view-join",
      "view-lobby",
      "view-question",
      "view-reveal",
      "view-leaderboard",
      "view-ceremony",
      "view-podium"
    ];
    for (const id of ids) {
      const el = $(id);
      if (el) el.classList.toggle("hidden", id !== viewId);
    }
    const hud = $("player-hud");
    if (hud) {
      const showHud = viewId !== "view-join" && viewId !== "view-boot" && !!currentState && !!currentState.me;
      hud.classList.toggle("hidden", !showHud);
    }
  }

  function hideCelebrationOverlay() {
    const el = $("celebration-overlay");
    if (el) el.classList.add("hidden");
  }

  function showCelebrationOverlay(opts) {
    $("celeb-emoji").textContent = opts.emoji || "🎁";
    $("celeb-title").textContent = opts.title || "🎉🎁 AJÁNDÉKOT NYERTÉL!";
    $("celeb-subtitle").textContent = opts.subtitle || "";
    const detailEl = $("celeb-detail");
    if (opts.detail) {
      detailEl.textContent = opts.detail;
      detailEl.classList.remove("hidden");
    } else {
      detailEl.textContent = "";
      detailEl.classList.add("hidden");
    }
    $("celebration-overlay").classList.remove("hidden");
  }

  function stopTimerLoop() {
    if (timerRafId !== null) {
      cancelAnimationFrame(timerRafId);
      timerRafId = null;
    }
  }

  function closeEventStream() {
    if (eventSource) {
      try {
        eventSource.close();
      } catch (_) {
        // ignore
      }
      eventSource = null;
    }
  }

  function renderAvatarGrid() {
    const grid = $("avatar-grid");
    grid.innerHTML = "";
    AVATARS.forEach((emoji) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "avatar-btn" + (emoji === selectedAvatar ? " is-selected" : "");
      btn.setAttribute("role", "radio");
      btn.setAttribute("aria-checked", emoji === selectedAvatar ? "true" : "false");
      btn.setAttribute("aria-label", "Avatar " + emoji);
      btn.textContent = emoji;
      btn.addEventListener("click", () => {
        selectedAvatar = emoji;
        vibratePattern(15);
        grid.querySelectorAll(".avatar-btn").forEach((node) => {
          const active = node === btn;
          node.classList.toggle("is-selected", active);
          node.setAttribute("aria-checked", active ? "true" : "false");
        });
      });
      grid.appendChild(btn);
    });
  }

  function showJoinScreen(opts) {
    const options = opts || {};
    stopTimerLoop();
    closeEventStream();
    hideCelebrationOverlay();
    hideToast();
    currentState = null;
    isSubmittingAnswer = false;
    optimisticChoice = null;
    optimisticQuestionNumber = null;
    lastQuestionRenderedKey = null;
    celebratedRevealKey = null;
    celebratedCeremonyKey = null;

    if (options.prefillName !== undefined) {
      $("input-name").value = options.prefillName;
    }
    if (options.prefillAvatar && AVATARS.includes(options.prefillAvatar)) {
      selectedAvatar = options.prefillAvatar;
    }
    renderAvatarGrid();

    if (urlPin && !$("input-pin").value) {
      $("input-pin").value = urlPin;
    }

    const errEl = $("join-error");
    if (options.error) {
      errEl.textContent = options.error;
      errEl.classList.remove("hidden");
    } else {
      errEl.textContent = "";
      errEl.classList.add("hidden");
    }

    const noticeEl = $("join-notice");
    if (options.notice) {
      noticeEl.textContent = options.notice;
      noticeEl.classList.remove("hidden");
    } else {
      noticeEl.textContent = "";
      noticeEl.classList.add("hidden");
    }

    $("btn-join").disabled = false;
    $("btn-join").textContent = "🎄 Csatlakozás!";
    showView("view-join");
  }

  function getTargetPrizes(state) {
    const val = Number(state && state.config && state.config.prizesPerPlayer);
    return Number.isFinite(val) && val > 0 ? Math.floor(val) : 3;
  }

  function renderGiftSlots(container, earned, target) {
    container.innerHTML = "";
    const count = Math.max(target, earned, 1);
    for (let i = 0; i < count; i += 1) {
      const span = document.createElement("span");
      if (i < earned) {
        span.textContent = "🎁";
        span.setAttribute("aria-label", "Megszerzett ajándék");
      } else {
        span.textContent = "⚪";
        span.className = "gift-slot-empty";
        span.setAttribute("aria-label", "Még megszerezhető ajándék");
      }
      container.appendChild(span);
    }
  }

  function renderHud(state) {
    const me = state && state.me;
    if (!me) return;
    const target = getTargetPrizes(state);
    const prizes = Number(me.prizes || 0);
    const score = Number(me.score || 0);
    const streak = Number(me.streak || 0);
    const rank = me.rank ? "#" + me.rank : "#–";

    $("hud-avatar").textContent = me.avatar || "🎄";
    $("hud-name").textContent = me.name || "Játékos";
    $("hud-rank").textContent = rank;
    $("hud-score").textContent = score + " pt";

    const streakEl = $("hud-streak");
    if (streak > 0) {
      streakEl.textContent = "🔥 " + streak;
      streakEl.classList.remove("hidden");
    } else {
      streakEl.classList.add("hidden");
    }

    $("hud-prize-text").textContent = prizes + " / " + target;
    $("hud-prizes").classList.toggle("is-complete", prizes >= target);
  }

  function renderLobby(state) {
    stopTimerLoop();
    hideCelebrationOverlay();
    const me = state.me;
    const target = getTargetPrizes(state);
    $("lobby-avatar").textContent = me.avatar || "🎄";
    $("lobby-name").textContent = me.name || "Játékos";
    $("lobby-goal").textContent = "Cél: " + target + " garantált ajándék";
    showView("view-lobby");
  }

  function startTimerLoop(question) {
    stopTimerLoop();
    if (!question || !question.endsAt) return;

    const fillEl = $("q-timer-fill");
    const textEl = $("q-timer-text");
    const trackEl = fillEl ? fillEl.parentElement : null;
    const totalMs = Math.max(
      1000,
      question.startedAt && question.endsAt > question.startedAt
        ? question.endsAt - question.startedAt
        : Number(question.timeLimit || 20) * 1000
    );

    function tick() {
      if (!currentState || currentState.phase !== "QUESTION" || !currentState.question) {
        stopTimerLoop();
        return;
      }
      const clientElapsed = performance.now() - stateReceivedPerf;
      const estimatedNow = stateServerNow + clientElapsed;
      const remainingMs = Math.max(0, question.endsAt - estimatedNow);
      const pct = Math.max(0, Math.min(100, (remainingMs / totalMs) * 100));
      const secs = Math.ceil(remainingMs / 1000);

      if (fillEl) {
        fillEl.style.width = pct.toFixed(2) + "%";
        fillEl.classList.toggle("is-warn", remainingMs <= totalMs * 0.45 && remainingMs > 5000);
        fillEl.classList.toggle("is-urgent", remainingMs <= 5000);
      }
      if (trackEl) {
        trackEl.setAttribute("aria-valuenow", String(Math.round(pct)));
      }
      if (textEl) {
        textEl.textContent = secs + " mp";
        textEl.classList.toggle("is-urgent", remainingMs <= 5000);
      }

      if (remainingMs > 0) {
        timerRafId = requestAnimationFrame(tick);
      } else {
        stopTimerLoop();
      }
    }

    timerRafId = requestAnimationFrame(tick);
  }

  function renderQuestion(state) {
    hideCelebrationOverlay();
    const q = state.question;
    const me = state.me;
    if (!q) {
      showView("view-lobby");
      return;
    }

    // Reset optimistic choice when moving to a new question
    if (optimisticQuestionNumber !== q.number) {
      optimisticChoice = null;
      optimisticQuestionNumber = q.number;
      isSubmittingAnswer = false;
    }

    $("q-counter").textContent = (q.number || 1) + " / " + (q.total || 33);
    $("q-act").textContent = q.actTitle || "";
    $("q-emoji").textContent = q.emoji || "🎄";
    $("q-text").textContent = q.text || "";

    const options = Array.isArray(q.options) ? q.options : [];
    const effectiveChoice =
      me.currentChoice !== null && me.currentChoice !== undefined
        ? me.currentChoice
        : optimisticChoice;
    const hasAnswered = effectiveChoice !== null && effectiveChoice !== undefined;

    const optionsEl = $("q-options");
    const lockedEl = $("q-locked");

    if (hasAnswered) {
      optionsEl.classList.add("hidden");
      lockedEl.classList.remove("hidden");
      $("q-locked-title").textContent =
        isSubmittingAnswer && me.currentChoice === null
          ? "Válasz küldése..."
          : "Válasz elküldve!";

      const chosenEl = $("q-locked-choice");
      const idx = Number(effectiveChoice);
      const shape = SHAPES[idx] || SHAPES[0];
      const chosenText = options[idx];
      if (Number.isInteger(idx) && idx >= 0 && chosenText !== undefined) {
        chosenEl.style.background = shape.color;
        chosenEl.textContent = shape.symbol + " " + chosenText;
        chosenEl.classList.remove("hidden");
      } else {
        chosenEl.classList.add("hidden");
      }

      const answeredCount = Number(q.answeredCount || 0);
      const totalPlayers = Number(q.totalPlayers || 0);
      $("q-answered-progress").textContent =
        totalPlayers > 0
          ? answeredCount + " / " + totalPlayers + " válasz érkezett"
          : "";
    } else {
      lockedEl.classList.add("hidden");
      optionsEl.classList.remove("hidden");

      const qKey = q.number + "|" + (q.text || "") + "|" + options.join("||");
      if (lastQuestionRenderedKey !== qKey) {
        lastQuestionRenderedKey = qKey;
        optionsEl.innerHTML = "";
        options.forEach((optText, idx) => {
          const shape = SHAPES[idx] || SHAPES[idx % SHAPES.length];
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "opt-btn " + shape.className;
          btn.setAttribute("aria-label", shape.label + ": " + optText);

          const shapeSpan = document.createElement("span");
          shapeSpan.className = "opt-shape";
          shapeSpan.setAttribute("aria-hidden", "true");
          shapeSpan.textContent = shape.symbol;

          const textSpan = document.createElement("span");
          textSpan.className = "opt-text";
          textSpan.textContent = optText;

          btn.appendChild(shapeSpan);
          btn.appendChild(textSpan);
          btn.addEventListener("click", () => submitAnswer(idx));
          optionsEl.appendChild(btn);
        });
      }
      optionsEl.querySelectorAll(".opt-btn").forEach((b) => {
        b.disabled = isSubmittingAnswer;
      });
    }

    showView("view-question");
    startTimerLoop(q);
  }

  function renderReveal(state) {
    stopTimerLoop();
    const q = state.question || {};
    const me = state.me;
    const target = getTargetPrizes(state);
    const card = $("reveal-card");
    const isCorrect = !!me.lastCorrect;
    const gained = Number(me.lastPointsGained || 0);
    const noAnswer = me.currentChoice === null || me.currentChoice === undefined;

    card.classList.toggle("is-correct", isCorrect);
    card.classList.toggle("is-wrong", !isCorrect);

    if (isCorrect) {
      $("reveal-icon").textContent = "✅";
      $("reveal-headline").textContent = "Helyes! +" + gained + " pont ✅";
    } else if (noAnswer) {
      $("reveal-icon").textContent = "⏰";
      $("reveal-headline").textContent = "Lejárt az idő! 0 pont";
    } else {
      $("reveal-icon").textContent = "❌";
      $("reveal-headline").textContent = "Majdnem! 0 pont";
    }

    const streakEl = $("reveal-streak");
    if (isCorrect && Number(me.streak || 0) >= 2) {
      streakEl.textContent = "🔥 " + me.streak + "-es sorozat!";
      streakEl.classList.remove("hidden");
    } else {
      streakEl.classList.add("hidden");
    }

    // Correct answer display
    const correctBox = $("reveal-correct-box");
    const options = Array.isArray(q.options) ? q.options : [];
    if (typeof q.correctIndex === "number" && options[q.correctIndex] !== undefined) {
      const shape = SHAPES[q.correctIndex] || SHAPES[0];
      const contentEl = $("reveal-correct-content");
      contentEl.innerHTML = "";
      const chip = document.createElement("span");
      chip.className = "shape-chip";
      chip.style.background = shape.color;
      chip.textContent = shape.symbol;
      const text = document.createElement("span");
      text.textContent = options[q.correctIndex];
      contentEl.appendChild(chip);
      contentEl.appendChild(text);
      correctBox.classList.remove("hidden");
    } else {
      correctBox.classList.add("hidden");
    }

    // Fun fact
    const factBox = $("reveal-fact-box");
    if (q.funFact) {
      $("reveal-fact-text").textContent = q.funFact;
      factBox.classList.remove("hidden");
    } else {
      factBox.classList.add("hidden");
    }

    // Prize banner & golden overlay
    const bannerEl = $("reveal-prize-banner");
    if (me.wonPrizeThisRound) {
      const prizesNow = Number(me.prizes || 0);
      $("reveal-prize-banner-count").textContent = "(" + prizesNow + "/" + target + ")";
      bannerEl.classList.remove("hidden");

      const revealKey = "Q" + (q.number || 0) + "-P" + prizesNow;
      if (celebratedRevealKey !== revealKey) {
        celebratedRevealKey = revealKey;
        vibratePattern([120, 60, 200]);
        const reasonText = (q.roundPrize && q.roundPrize.reasonTextHu) || "";
        showCelebrationOverlay({
          emoji: "🎁",
          title: "🎉🎁 AJÁNDÉKOT NYERTÉL! (" + prizesNow + "/" + target + ")",
          subtitle: reasonText || "Gratula, megérdemelted ezt a karácsonyi ajándékot!",
          detail: prizesNow >= target
            ? "Megvan mind a(z) " + target + " ajándékod! Most már a pontversenyért játszol! 🏆"
            : "Még " + (target - prizesNow) + " ajándék vár rád a célodig!"
        });
      }
    } else {
      bannerEl.classList.add("hidden");
      hideCelebrationOverlay();
    }

    showView("view-reveal");
  }

  function renderLeaderboard(state) {
    stopTimerLoop();
    hideCelebrationOverlay();
    const me = state.me;
    const target = getTargetPrizes(state);
    const rank = Number(me.rank || 0);
    const prizes = Number(me.prizes || 0);

    $("lb-medal").textContent =
      rank === 1 ? "🥇" : rank === 2 ? "🥈" : rank === 3 ? "🥉" : "🎄";
    $("lb-rank").textContent = rank > 0 ? "#" + rank + ". hely" : "Helyezés";
    $("lb-score").textContent = Number(me.score || 0) + " pont";

    const gainEl = $("lb-gain");
    const gained = Number(me.lastPointsGained || 0);
    if (gained > 0) {
      gainEl.textContent = "+" + gained + " pt";
      gainEl.classList.remove("hidden");
    } else {
      gainEl.classList.add("hidden");
    }

    const streakEl = $("lb-streak");
    if (Number(me.streak || 0) >= 2) {
      streakEl.textContent = "🔥 " + me.streak + "-es sorozat";
      streakEl.classList.remove("hidden");
    } else {
      streakEl.classList.add("hidden");
    }

    renderGiftSlots($("lb-gifts"), prizes, target);
    const giftBadge = $("lb-gift-badge");
    if (prizes >= target) {
      giftBadge.textContent = "✅ " + prizes + "/" + target + " AJÁNDÉK MEGVAN!";
      giftBadge.classList.add("is-complete");
    } else {
      giftBadge.textContent = prizes + " / " + target + " ajándék";
      giftBadge.classList.remove("is-complete");
    }

    const rem = state.prizeStats ? Number(state.prizeStats.remainingPrizes || 0) : null;
    $("lb-remaining").textContent =
      rem === null
        ? ""
        : rem === 0
          ? "Mindenki begyűjtötte az ajándékait! 🎉"
          : "Még " + rem + " ajándék vár gazdára a játékban 🎁";

    showView("view-leaderboard");
  }

  function renderCeremony(state) {
    stopTimerLoop();
    const me = state.me;
    const target = getTargetPrizes(state);
    const prizes = Number(me.prizes || 0);
    const ceremony = state.ceremony || {};
    const award = ceremony.currentAward || null;
    const iWon = !!(award && award.winnerId === me.id);

    const card = $("ceremony-card");
    card.classList.toggle("is-winner", iWon);

    if (award) {
      $("ceremony-badge").textContent = iWon ? "🌟 A te különdíjad!" : "🎁 Különdíj-osztás";
      $("ceremony-emoji").textContent = award.emoji || "🏆";
      $("ceremony-title").textContent = award.title || "Különdíj";
      $("ceremony-desc").textContent = award.description || "";

      const winnerEl = $("ceremony-winner");
      winnerEl.textContent = iWon
        ? "🎉 Te nyerted! (" + (award.winnerPrizesAfter || prizes) + "/" + target + " 🎁)"
        : "Nyertes: " + (award.winnerAvatar || "🎄") + " " + (award.winnerName || "Játékos");
      winnerEl.classList.remove("hidden");

      if (iWon) {
        const key = (award.awardId || award.title || "award") + "|" + award.winnerId + "|" + (award.winnerPrizesAfter || prizes);
        if (celebratedCeremonyKey !== key) {
          celebratedCeremonyKey = key;
          vibratePattern([120, 60, 200]);
          showCelebrationOverlay({
            emoji: award.emoji || "🏆",
            title: "🎉🎁 KÜLÖNDÍJAT NYERTÉL!",
            subtitle: award.title || "Karácsonyi Különdíj",
            detail:
              (award.description ? award.description + " • " : "") +
              "(" + (award.winnerPrizesAfter || prizes) + "/" + target + " ajándék)"
          });
        }
      } else {
        hideCelebrationOverlay();
      }
    } else {
      $("ceremony-badge").textContent = "🎁 Különdíj-osztás";
      $("ceremony-emoji").textContent = "🎅";
      $("ceremony-title").textContent = "Különdíj-osztás zajlik!";
      $("ceremony-desc").textContent = "Szurkolj a többieknek, nézd a nagy képernyőt!";
      $("ceremony-winner").classList.add("hidden");
      hideCelebrationOverlay();
    }

    renderGiftSlots($("ceremony-gifts"), prizes, target);
    const giftBadge = $("ceremony-gift-badge");
    if (prizes >= target) {
      giftBadge.textContent = "✅ " + prizes + "/" + target + " AJÁNDÉK MEGVAN!";
      giftBadge.classList.add("is-complete");
    } else {
      giftBadge.textContent = prizes + " / " + target + " ajándék";
      giftBadge.classList.remove("is-complete");
    }

    const needed = Number(ceremony.remainingNeeded || 0);
    $("ceremony-remaining").textContent =
      needed > 0
        ? "Még " + needed + " különdíj van hátra 🎁"
        : "Minden ajándék gazdára talált! ✨";

    showView("view-ceremony");
  }

  function renderPodium(state) {
    stopTimerLoop();
    hideCelebrationOverlay();
    const me = state.me;
    const target = getTargetPrizes(state);
    const rank = Number(me.rank || 0);
    const score = Number(me.score || 0);
    const prizes = Number(me.prizes || 0);

    $("podium-avatar").textContent = me.avatar || "🎄";
    $("podium-badge").textContent =
      "#" + (rank || "–") + ". hely • " + score + " pont • 🎁 " + prizes + "/" + target + " AJÁNDÉK";

    renderGiftSlots($("podium-gifts"), prizes, target);

    const top3El = $("podium-top3");
    const topPoints =
      state.podium && Array.isArray(state.podium.topPoints)
        ? state.podium.topPoints.slice(0, 3)
        : [];
    if (topPoints.length > 0) {
      top3El.innerHTML = "";
      const medals = ["🥇", "🥈", "🥉"];
      topPoints.forEach((p, idx) => {
        const row = document.createElement("div");
        row.className = "top3-row" + (p.id === me.id ? " is-me" : "");

        const left = document.createElement("span");
        left.textContent = (medals[idx] || "#" + (idx + 1)) + " " + (p.avatar || "🎄") + " " + (p.name || "Játékos");

        const right = document.createElement("span");
        right.textContent = Number(p.score || 0) + " pt";

        row.appendChild(left);
        row.appendChild(right);
        top3El.appendChild(row);
      });
      top3El.classList.remove("hidden");
    } else {
      top3El.classList.add("hidden");
    }

    showView("view-podium");
  }

  function applyState(nextState) {
    if (!nextState || typeof nextState !== "object") return;

    // If player was removed or session invalidated on server
    if (!nextState.me) {
      const savedName = (session && session.name) || "";
      const savedAvatar = (session && session.avatar) || selectedAvatar;
      session = null;
      safeClearStorage();
      showJoinScreen({
        prefillName: savedName,
        prefillAvatar: savedAvatar,
        notice: "A játék-munkameneted véget ért — csatlakozz újra!"
      });
      return;
    }

    currentState = nextState;
    stateServerNow = Number(nextState.serverNow || Date.now());
    stateReceivedPerf = performance.now();

    // Reset celebration trackers if game went back to lobby
    if (nextState.phase === "LOBBY") {
      celebratedRevealKey = null;
      celebratedCeremonyKey = null;
      optimisticChoice = null;
      optimisticQuestionNumber = null;
      lastQuestionRenderedKey = null;
    }

    // Keep local session name/avatar fresh
    if (session) {
      session.name = nextState.me.name || session.name;
      session.avatar = nextState.me.avatar || session.avatar;
      safeWriteStorage(session);
    }

    renderHud(nextState);

    switch (nextState.phase) {
      case "QUESTION":
        renderQuestion(nextState);
        break;
      case "REVEAL":
        renderReveal(nextState);
        break;
      case "LEADERBOARD":
        renderLeaderboard(nextState);
        break;
      case "CEREMONY":
        renderCeremony(nextState);
        break;
      case "PODIUM":
        renderPodium(nextState);
        break;
      case "LOBBY":
      default:
        renderLobby(nextState);
        break;
    }
  }

  function openEventStream() {
    if (!session || !session.playerId || !session.token) return;
    closeEventStream();

    const url =
      "/api/events?role=player&playerId=" +
      encodeURIComponent(session.playerId) +
      "&token=" +
      encodeURIComponent(session.token);

    setConnectionStatus("reconnecting");
    const es = new EventSource(url);
    eventSource = es;

    es.onopen = () => {
      if (eventSource !== es) return;
      setConnectionStatus("connected");
      hideToast();
    };

    es.addEventListener("state", (event) => {
      if (eventSource !== es) return;
      setConnectionStatus("connected");
      hideToast();
      try {
        const parsed = JSON.parse(event.data);
        applyState(parsed);
      } catch (_) {
        // ignore malformed event payload
      }
    });

    es.onerror = () => {
      if (eventSource !== es) return;
      setConnectionStatus("reconnecting");
      showToast("Újracsatlakozás a játékhoz...", 0);
    };
  }

  async function submitAnswer(choiceIndex) {
    if (!session || !currentState || currentState.phase !== "QUESTION") return;
    if (isSubmittingAnswer) return;
    if (currentState.me && currentState.me.currentChoice !== null && currentState.me.currentChoice !== undefined) return;
    if (optimisticChoice !== null) return;

    isSubmittingAnswer = true;
    optimisticChoice = choiceIndex;
    optimisticQuestionNumber = currentState.question ? currentState.question.number : null;
    vibratePattern(35);
    renderQuestion(currentState);

    try {
      const res = await fetch("/api/answer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          playerId: session.playerId,
          token: session.token,
          choiceIndex: choiceIndex
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.ok === false) {
        // Revert optimistic choice only if still on same question and not already recorded
        if (currentState && currentState.phase === "QUESTION") {
          optimisticChoice = null;
          isSubmittingAnswer = false;
          renderQuestion(currentState);
        }
        showToast(data.error || "Nem sikerült elküldeni a választ.", 3000);
        return;
      }
      isSubmittingAnswer = false;
      if (data.state) {
        applyState(data.state);
      }
    } catch (_) {
      isSubmittingAnswer = false;
      optimisticChoice = null;
      if (currentState && currentState.phase === "QUESTION") {
        renderQuestion(currentState);
      }
      showToast("Hálózati hiba — próbáld újra!", 3000);
    }
  }

  async function performJoin(payload, isAutoReconnect) {
    const res = await fetch("/api/join", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok || !data.playerId || !data.token) {
      const err = new Error(data.error || "Nem sikerült csatlakozni.");
      err.isAuthOrReset = isAutoReconnect;
      throw err;
    }
    return data;
  }

  async function handleJoinSubmit(event) {
    event.preventDefault();
    const errEl = $("join-error");
    const noticeEl = $("join-notice");
    errEl.classList.add("hidden");
    noticeEl.classList.add("hidden");

    const name = $("input-name").value.trim();
    const pin = $("input-pin").value.trim();
    if (!name) {
      errEl.textContent = "Kérlek, add meg a beceneved! 🎄";
      errEl.classList.remove("hidden");
      $("input-name").focus();
      return;
    }

    const btn = $("btn-join");
    btn.disabled = true;
    btn.textContent = "Csatlakozás...";

    try {
      const data = await performJoin(
        {
          name: name,
          avatar: selectedAvatar,
          pin: pin || undefined
        },
        false
      );

      session = {
        playerId: data.playerId,
        token: data.token,
        name: (data.state && data.state.me && data.state.me.name) || name,
        avatar: (data.state && data.state.me && data.state.me.avatar) || selectedAvatar
      };
      safeWriteStorage(session);
      vibratePattern(30);

      if (data.state) {
        applyState(data.state);
      }
      openEventStream();
    } catch (err) {
      btn.disabled = false;
      btn.textContent = "🎄 Csatlakozás!";
      errEl.textContent = err.message || "Hiba történt a csatlakozáskor. Próbáld újra!";
      errEl.classList.remove("hidden");
    }
  }

  async function attemptReconnect(saved) {
    if (reconnectInFlight) return;
    reconnectInFlight = true;
    showView("view-boot");

    try {
      const data = await performJoin(
        {
          name: saved.name || "Játékos",
          avatar: saved.avatar || AVATARS[0],
          pin: urlPin || undefined,
          token: saved.token
        },
        true
      );

      session = {
        playerId: data.playerId,
        token: data.token,
        name: (data.state && data.state.me && data.state.me.name) || saved.name || "Játékos",
        avatar: (data.state && data.state.me && data.state.me.avatar) || saved.avatar || AVATARS[0]
      };
      safeWriteStorage(session);

      if (data.state) {
        applyState(data.state);
      }
      openEventStream();
    } catch (_) {
      // Smoothly clear stale token while keeping name & avatar prefilled
      session = null;
      safeClearStorage();
      showJoinScreen({
        prefillName: saved.name || "",
        prefillAvatar: saved.avatar || AVATARS[0],
        notice: "Új játék indult vagy lejárt a munkameneted — lépj be újra! 🎄"
      });
    } finally {
      reconnectInFlight = false;
    }
  }

  function handleLeave(keepPrefill) {
    const prevName = (session && session.name) || (currentState && currentState.me && currentState.me.name) || "";
    const prevAvatar = (session && session.avatar) || (currentState && currentState.me && currentState.me.avatar) || selectedAvatar;
    session = null;
    safeClearStorage();
    showJoinScreen({
      prefillName: keepPrefill ? prevName : "",
      prefillAvatar: prevAvatar
    });
  }

  function handleVisibilityChange() {
    if (document.visibilityState !== "visible") return;
    if (!session || !session.playerId || !session.token) return;

    // Re-sync clock/timer & SSE after mobile screen unlock
    if (currentState && currentState.phase === "QUESTION" && currentState.question) {
      startTimerLoop(currentState.question);
    }
    if (!eventSource || eventSource.readyState === EventSource.CLOSED) {
      openEventStream();
    }
  }

  function init() {
    urlPin = readUrlPin();
    if (urlPin) {
      $("input-pin").value = urlPin;
    }

    $("join-form").addEventListener("submit", handleJoinSubmit);
    $("btn-leave").addEventListener("click", () => handleLeave(false));
    $("btn-new-game").addEventListener("click", () => handleLeave(true));
    $("btn-celeb-close").addEventListener("click", hideCelebrationOverlay);
    $("celebration-overlay").addEventListener("click", (e) => {
      if (e.target === $("celebration-overlay")) {
        hideCelebrationOverlay();
      }
    });
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("online", () => {
      if (session && session.playerId && session.token) {
        openEventStream();
      }
    });
    window.addEventListener("offline", () => {
      if (session) {
        setConnectionStatus("offline");
        showToast("Megszakadt a Wi-Fi kapcsolat...", 0);
      }
    });

    const saved = safeReadStorage();
    if (saved && saved.playerId && saved.token && saved.name) {
      selectedAvatar = AVATARS.includes(saved.avatar) ? saved.avatar : AVATARS[0];
      renderAvatarGrid();
      attemptReconnect(saved);
    } else {
      showJoinScreen({
        prefillName: saved && saved.name ? saved.name : "",
        prefillAvatar: saved && saved.avatar ? saved.avatar : AVATARS[0]
      });
    }
  }

  init();
})();
