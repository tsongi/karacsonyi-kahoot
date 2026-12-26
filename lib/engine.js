'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const QUESTIONS_PATH = path.join(__dirname, '..', 'data', 'questions.json');

const DEFAULT_AVATARS = ['🎄', '🎅', '🦌', '⛄', '🔔', '⭐', '🎁', '🍪', '🕯️', '❄️', '👼', '🥂'];

const FALLBACK_DATA = {
  title: 'Karácsonyi Nagy Kvíz 🎄',
  subtitle: '11 játékos × 3 ajándék = Garantált 33 ajándék!',
  questions: [
    {
      id: 1,
      act: 1,
      actTitle: '1. Felvonás: Karácsonyi Klasszikusok',
      category: 'Hagyomány',
      emoji: '🍬',
      question: 'Melyik édesség a legjellegzetesebb magyar karácsonyfadísz?',
      options: ['Szaloncukor', 'Marcipángolyó', 'Túró Rudi', 'Zserbószelet'],
      correctIndex: 0,
      timeLimit: 20,
      funFact: 'A szaloncukor hagyománya a 19. század végén vált igazán elterjedtté Magyarországon.'
    },
    {
      id: 2,
      act: 2,
      actTitle: '2. Felvonás: Ünnepi Filmek & Zenék',
      category: 'Film',
      emoji: '🎬',
      question: 'Mi a kisfiú neve a Reszkessetek, betörők! című filmben?',
      options: ['Brian', 'Kevin', 'Tommy', 'Peter'],
      correctIndex: 1,
      timeLimit: 20,
      funFact: 'Kevin McCallister története 1990 óta sok magyar családban kötelező karácsonyi program.'
    },
    {
      id: 3,
      act: 3,
      actTitle: '3. Felvonás: Karácsonyi Finálé',
      category: 'Ünnep',
      emoji: '🥧',
      question: 'Melyik a két legklasszikusabb magyar bejgli-töltelék?',
      options: ['Diós és mákos', 'Almás és meggyes', 'Túrós és barackos', 'Kakaós és fahéjas'],
      correctIndex: 0,
      timeLimit: 20,
      funFact: 'A hagyomány szerint a dió rontás ellen, a mák pedig bőségre jó!'
    }
  ],
  bonusAwards: [
    {
      id: 'fb1',
      title: 'A Karácsonyfa Legfényesebb Csillaga',
      emoji: '⭐',
      description: 'Mert nélküled nem lenne teljes az ünnepi hangulat!'
    },
    {
      id: 'fb2',
      title: 'Bejgli-szakértő Különdíj',
      emoji: '🥧',
      description: 'Bátor tippek, hatalmas karácsonyi lelkesedés!'
    },
    {
      id: 'fb3',
      title: 'Mikulás Titkos Segítője',
      emoji: '🎅',
      description: 'Mindig készen állsz egy jó nevetésre és egy ajándékra!'
    }
  ]
};

function generatePin() {
  return String(Math.floor(1000 + Math.random() * 9000));
}

function makeId(prefix = 'p') {
  return `${prefix}_${crypto.randomBytes(5).toString('hex')}`;
}

function makeToken() {
  return crypto.randomBytes(12).toString('hex');
}

function sanitizeAvatar(avatar, index = 0) {
  const s = typeof avatar === 'string' ? avatar.trim() : '';
  if (s && s.length <= 16) return s;
  return DEFAULT_AVATARS[index % DEFAULT_AVATARS.length];
}

function sanitizeName(name) {
  if (typeof name !== 'string') return '';
  return name.replace(/\s+/g, ' ').trim().slice(0, 24);
}

class GameEngine {
  constructor(options = {}) {
    this.questionsPath = options.questionsPath || QUESTIONS_PATH;
    this.onChange = typeof options.onChange === 'function' ? options.onChange : () => {};
    this.pin = options.pin || generatePin();
    this.joinUrl = options.joinUrl || '';
    this.qrSvg = options.qrSvg || '';

    this.config = {
      targetPlayers: 11,
      prizesPerPlayer: 3,
      questionCount: 33,
      prizeMode: 'smart'
    };

    this.phase = 'LOBBY';
    this.players = [];
    this.quizTitle = FALLBACK_DATA.title;
    this.quizSubtitle = FALLBACK_DATA.subtitle;
    this.allQuestions = [];
    this.bonusAwards = [];
    this.activeQuestions = [];

    this.questionIndex = -1;
    this.questionStartedAt = null;
    this.questionEndsAt = null;
    this.roundPrize = null;

    this.ceremonyIndex = 0;
    this.currentAward = null;
    this.ceremonyHistory = [];

    this._timer = null;
    this._usedFallback = false;

    this.reloadQuestions();
  }

  setJoinInfo({ joinUrl, qrSvg, pin }) {
    if (pin) this.pin = String(pin);
    if (typeof joinUrl === 'string') this.joinUrl = joinUrl;
    if (typeof qrSvg === 'string') this.qrSvg = qrSvg;
  }

  reloadQuestions() {
    try {
      const raw = fs.readFileSync(this.questionsPath, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.questions) && parsed.questions.length > 0) {
        this.quizTitle = parsed.title || FALLBACK_DATA.title;
        this.quizSubtitle = parsed.subtitle || FALLBACK_DATA.subtitle;
        this.allQuestions = parsed.questions
          .filter(q => q && (q.question || q.text) && Array.isArray(q.options) && q.options.length === 4)
          .map((q, idx) => ({
            id: q.id != null ? q.id : idx + 1,
            act: q.act != null ? q.act : Math.min(4, Math.floor(idx / 11) + 1),
            actTitle: q.actTitle || `${Math.min(4, Math.floor(idx / 11) + 1)}. Felvonás`,
            category: q.category || 'Karácsony',
            emoji: q.emoji || '🎄',
            text: String(q.question || q.text),
            options: q.options.map(o => String(o)),
            correctIndex: Number.isInteger(q.correctIndex) && q.correctIndex >= 0 && q.correctIndex <= 3
              ? q.correctIndex
              : 0,
            timeLimit: Number(q.timeLimit) > 0 ? Number(q.timeLimit) : 20,
            funFact: q.funFact ? String(q.funFact) : ''
          }));
        this.bonusAwards = Array.isArray(parsed.bonusAwards) && parsed.bonusAwards.length > 0
          ? parsed.bonusAwards.map((a, idx) => ({
            id: a.id || `b${idx + 1}`,
            title: String(a.title || 'Karácsonyi Különdíj'),
            emoji: String(a.emoji || '🎁'),
            description: String(a.description || 'Ünnepi elismerés!')
          }))
          : FALLBACK_DATA.bonusAwards.slice();
        this._usedFallback = false;
        return;
      }
    } catch (_) {
      // Fall through to built-in minimal fallback
    }
    this.quizTitle = FALLBACK_DATA.title;
    this.quizSubtitle = FALLBACK_DATA.subtitle;
    this.allQuestions = FALLBACK_DATA.questions.map(q => ({
      id: q.id,
      act: q.act,
      actTitle: q.actTitle,
      category: q.category,
      emoji: q.emoji,
      text: q.question,
      options: q.options.slice(),
      correctIndex: q.correctIndex,
      timeLimit: q.timeLimit,
      funFact: q.funFact
    }));
    this.bonusAwards = FALLBACK_DATA.bonusAwards.slice();
    this._usedFallback = true;
  }

  _clearTimer() {
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }
  }

  destroy() {
    this._clearTimer();
  }

  _emit() {
    this.onChange();
  }

  _getPlayer(playerId) {
    return this.players.find(p => p.id === playerId) || null;
  }

  _getPlayerByToken(token) {
    if (!token || typeof token !== 'string') return null;
    return this.players.find(p => p.token === token) || null;
  }

  _currentQuestion() {
    if (this.questionIndex < 0 || this.questionIndex >= this.activeQuestions.length) {
      return null;
    }
    return this.activeQuestions[this.questionIndex];
  }

  _buildRankedPlayers() {
    const sorted = this.players.slice().sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (b.correctCount !== a.correctCount) return b.correctCount - a.correctCount;
      if (b.bestStreak !== a.bestStreak) return b.bestStreak - a.bestStreak;
      if (b.prizes !== a.prizes) return b.prizes - a.prizes;
      return a.name.localeCompare(b.name, 'hu');
    });
    const rankMap = new Map();
    sorted.forEach((p, idx) => {
      rankMap.set(p.id, idx + 1);
    });
    return { sorted, rankMap };
  }

  _publicPlayer(p, rank) {
    return {
      id: p.id,
      name: p.name,
      avatar: p.avatar,
      score: p.score,
      streak: p.streak,
      bestStreak: p.bestStreak,
      correctCount: p.correctCount,
      answeredCount: p.answeredCount,
      prizes: p.prizes,
      isManual: p.isManual,
      connected: p.connected,
      currentChoice: p.currentChoice,
      currentResponseMs: p.currentResponseMs,
      lastPointsGained: p.lastPointsGained,
      lastCorrect: p.lastCorrect,
      wonPrizeThisRound: p.wonPrizeThisRound,
      prizeHistory: p.prizeHistory.slice(),
      rank
    };
  }

  _computePrizeStats() {
    const targetCount = this.phase === 'LOBBY'
      ? Math.max(this.players.length, this.config.targetPlayers)
      : this.players.length;
    const totalTargetPrizes = targetCount * this.config.prizesPerPlayer;
    const awardedPrizes = this.players.reduce((sum, p) => sum + p.prizes, 0);
    const remainingPrizes = Math.max(0, totalTargetPrizes - awardedPrizes);
    const playersAtGoal = this.players.filter(p => p.prizes >= this.config.prizesPerPlayer).length;
    const allComplete = this.players.length > 0 && playersAtGoal === this.players.length;
    return {
      totalTargetPrizes,
      awardedPrizes,
      remainingPrizes,
      allComplete,
      playersAtGoal
    };
  }

  _createPlayerObject(name, avatar, { isManual = false, connected = false, token = null } = {}) {
    return {
      id: makeId('p'),
      name,
      avatar: sanitizeAvatar(avatar, this.players.length),
      score: 0,
      streak: 0,
      bestStreak: 0,
      correctCount: 0,
      answeredCount: 0,
      prizes: 0,
      isManual,
      connected,
      token: token || makeToken(),
      currentChoice: null,
      currentResponseMs: null,
      lastPointsGained: 0,
      lastCorrect: null,
      wonPrizeThisRound: false,
      prizeHistory: []
    };
  }

  updateConfig(partial = {}) {
    if (this.phase !== 'LOBBY') {
      return { ok: false, error: 'A beállításokat csak a váróban (LOBBY) lehet módosítani.' };
    }
    if (partial.targetPlayers !== undefined) {
      const n = Number(partial.targetPlayers);
      if (Number.isInteger(n) && n >= 1 && n <= 30) {
        this.config.targetPlayers = n;
      }
    }
    if (partial.prizesPerPlayer !== undefined) {
      const n = Number(partial.prizesPerPlayer);
      if (Number.isInteger(n) && n >= 1 && n <= 10) {
        this.config.prizesPerPlayer = n;
      }
    }
    if (partial.questionCount !== undefined) {
      const n = Number(partial.questionCount);
      const maxQ = Math.max(1, this.allQuestions.length);
      if (Number.isInteger(n) && n >= 1) {
        this.config.questionCount = Math.min(n, maxQ);
      }
    }
    if (partial.prizeMode === 'smart' || partial.prizeMode === 'speed') {
      this.config.prizeMode = partial.prizeMode;
    }
    this._emit();
    return { ok: true, config: { ...this.config } };
  }

  addPlayer(name, avatar) {
    const clean = sanitizeName(name);
    if (!clean) {
      return { ok: false, error: 'Add meg a játékos nevét!' };
    }
    const existing = this.players.find(p => p.name.toLowerCase() === clean.toLowerCase());
    if (existing) {
      return { ok: false, error: `„${clean}” már szerepel a játékosok között.` };
    }
    const p = this._createPlayerObject(clean, avatar, { isManual: true, connected: false });
    this.players.push(p);
    this._emit();
    return { ok: true, player: this._publicPlayer(p, this.players.length) };
  }

  addPlayers(names) {
    if (!Array.isArray(names) || names.length === 0) {
      return { ok: false, error: 'Adj meg legalább egy nevet!' };
    }
    const added = [];
    const skipped = [];
    for (const entry of names) {
      const rawName = typeof entry === 'string' ? entry : entry && entry.name;
      const rawAvatar = typeof entry === 'object' && entry ? entry.avatar : undefined;
      const clean = sanitizeName(rawName);
      if (!clean) continue;
      if (this.players.some(p => p.name.toLowerCase() === clean.toLowerCase())) {
        skipped.push(clean);
        continue;
      }
      const p = this._createPlayerObject(clean, rawAvatar, { isManual: true, connected: false });
      this.players.push(p);
      added.push(p.name);
    }
    if (added.length > 0) this._emit();
    return { ok: true, added, skipped, total: this.players.length };
  }

  removePlayer(playerId) {
    const idx = this.players.findIndex(p => p.id === playerId);
    if (idx === -1) {
      return { ok: false, error: 'Nem található ilyen játékos.' };
    }
    const [removed] = this.players.splice(idx, 1);
    if (this.phase === 'QUESTION') {
      this._checkAllAnswered();
    }
    this._emit();
    return { ok: true, removedName: removed.name };
  }

  joinPlayer({ name, avatar, pin, token } = {}) {
    // 1. Reconnect via existing valid token
    if (token) {
      const byToken = this._getPlayerByToken(token);
      if (byToken) {
        byToken.connected = true;
        byToken.isManual = false;
        this._emit();
        return {
          ok: true,
          playerId: byToken.id,
          token: byToken.token,
          reconnected: true,
          state: this.getPlayerState(byToken.id)
        };
      }
    }

    // 2. Validate PIN if supplied
    if (pin !== undefined && pin !== null && String(pin).trim() !== '') {
      if (String(pin).trim() !== this.pin) {
        return { ok: false, error: 'Hibás játékPIN! Nézd meg a nagy képernyőt.' };
      }
    }

    const clean = sanitizeName(name);
    if (!clean) {
      return { ok: false, error: 'Írd be a beceneved!' };
    }

    // 3. Check existing player by case-insensitive name (claim manual or disconnected slot)
    const match = this.players.find(p => p.name.toLowerCase() === clean.toLowerCase());
    if (match) {
      if (match.isManual || !match.connected) {
        match.isManual = false;
        match.connected = true;
        if (avatar) match.avatar = sanitizeAvatar(avatar, this.players.indexOf(match));
        if (!match.token) match.token = makeToken();
        this._emit();
        return {
          ok: true,
          playerId: match.id,
          token: match.token,
          claimed: true,
          state: this.getPlayerState(match.id)
        };
      }
      return { ok: false, error: 'Ez a becenév már foglalt! Válassz másikat.' };
    }

    // 4. New player join
    if (this.phase !== 'LOBBY') {
      return {
        ok: false,
        error: 'A játék már elindult. Írd be egy meglévő kézi játékos nevét az átvételhez!'
      };
    }

    if (this.players.length >= this.config.targetPlayers) {
      return {
        ok: false,
        error: `A szoba megtelt (${this.players.length}/${this.config.targetPlayers}). Írd be egy meglévő játékos nevét az átvételhez!`
      };
    }

    const p = this._createPlayerObject(clean, avatar, { isManual: false, connected: true });
    this.players.push(p);
    this._emit();
    return {
      ok: true,
      playerId: p.id,
      token: p.token,
      state: this.getPlayerState(p.id)
    };
  }

  verifyPlayerAuth(playerId, token) {
    const p = this._getPlayer(playerId);
    if (!p) return null;
    if (!token || p.token !== token) return null;
    return p;
  }

  setPlayerConnected(playerId, connected) {
    const p = this._getPlayer(playerId);
    if (!p) return;
    if (p.connected !== connected) {
      p.connected = connected;
      this._emit();
    }
  }

  startGame() {
    if (this.phase !== 'LOBBY') {
      return { ok: false, error: 'A játék már folyamatban van.' };
    }
    if (this.players.length === 0) {
      return { ok: false, error: 'Legalább 1 játékos kell az indításhoz!' };
    }

    this._clearTimer();
    this.reloadQuestions();

    const desiredCount = Math.min(this.config.questionCount, this.allQuestions.length);
    this.activeQuestions = this.allQuestions.slice(0, desiredCount);

    for (const p of this.players) {
      p.score = 0;
      p.streak = 0;
      p.bestStreak = 0;
      p.correctCount = 0;
      p.answeredCount = 0;
      p.prizes = 0;
      p.currentChoice = null;
      p.currentResponseMs = null;
      p.lastPointsGained = 0;
      p.lastCorrect = null;
      p.wonPrizeThisRound = false;
      p.prizeHistory = [];
    }

    this.questionIndex = -1;
    this.roundPrize = null;
    this.ceremonyIndex = 0;
    this.currentAward = null;
    this.ceremonyHistory = [];

    this._startNextQuestion();
    return { ok: true };
  }

  _startNextQuestion() {
    this._clearTimer();
    this.questionIndex += 1;
    const q = this._currentQuestion();
    if (!q) {
      this._enterCeremonyOrPodium();
      return;
    }

    for (const p of this.players) {
      p.currentChoice = null;
      p.currentResponseMs = null;
      p.lastPointsGained = 0;
      p.lastCorrect = null;
      p.wonPrizeThisRound = false;
    }

    this.roundPrize = null;
    this.phase = 'QUESTION';
    this.questionStartedAt = Date.now();
    this.questionEndsAt = this.questionStartedAt + q.timeLimit * 1000;

    // Slight 80ms grace buffer before server auto-reveal
    this._timer = setTimeout(() => {
      this._timer = null;
      if (this.phase === 'QUESTION') {
        this.reveal();
      }
    }, q.timeLimit * 1000 + 80);

    this._emit();
  }

  _recordChoice(player, choiceIndex, responseMsOverride = null) {
    if (this.phase !== 'QUESTION') {
      return { ok: false, error: 'Jelenleg nem lehet válaszolni.' };
    }
    const choice = Number(choiceIndex);
    if (!Number.isInteger(choice) || choice < 0 || choice > 3) {
      return { ok: false, error: 'Érvénytelen válaszlehetőség.' };
    }
    if (player.currentChoice !== null) {
      return { ok: false, error: 'Már leadtad a válaszodat erre a kérdésre.' };
    }

    const q = this._currentQuestion();
    const totalMs = q ? q.timeLimit * 1000 : 20000;
    const rawElapsed = responseMsOverride !== null
      ? Number(responseMsOverride)
      : Date.now() - this.questionStartedAt;
    const clampedMs = Math.max(0, Math.min(totalMs, Math.round(rawElapsed)));

    player.currentChoice = choice;
    player.currentResponseMs = clampedMs;

    this._checkAllAnswered();
    this._emit();
    return { ok: true, choiceIndex: choice, responseMs: clampedMs };
  }

  _checkAllAnswered() {
    if (this.phase !== 'QUESTION') return;
    if (this.players.length === 0) return;
    const allDone = this.players.every(p => p.currentChoice !== null);
    if (allDone) {
      this._clearTimer();
      this._timer = setTimeout(() => {
        this._timer = null;
        if (this.phase === 'QUESTION') {
          this.reveal();
        }
      }, 350);
    }
  }

  submitAnswer(playerId, token, choiceIndex, responseMsOverride = null) {
    const player = this.verifyPlayerAuth(playerId, token);
    if (!player) {
      return { ok: false, error: 'Érvénytelen játékos munkamenet.' };
    }
    return this._recordChoice(player, choiceIndex, responseMsOverride);
  }

  submitManualAnswer(playerId, choiceIndex, responseMsOverride = null) {
    const player = this._getPlayer(playerId);
    if (!player) {
      return { ok: false, error: 'Nem található ilyen játékos.' };
    }
    return this._recordChoice(player, choiceIndex, responseMsOverride);
  }

  reveal() {
    if (this.phase !== 'QUESTION') {
      return { ok: false, error: 'Nincs aktív kérdés a leleplezéshez.' };
    }
    this._clearTimer();

    const q = this._currentQuestion();
    const totalMs = q.timeLimit * 1000;
    const questionNumber = this.questionIndex + 1;

    // 1. Score every player now (no leakage during QUESTION)
    for (const p of this.players) {
      p.wonPrizeThisRound = false;
      if (p.currentChoice !== null) {
        p.answeredCount += 1;
        if (p.currentChoice === q.correctIndex) {
          p.correctCount += 1;
          p.streak += 1;
          if (p.streak > p.bestStreak) p.bestStreak = p.streak;
          const remainingMs = totalMs - (p.currentResponseMs != null ? p.currentResponseMs : totalMs);
          const ratio = Math.max(0, Math.min(1, remainingMs / totalMs));
          const speedPoints = Math.round(500 + 500 * ratio);
          const streakBonus = Math.min(300, Math.max(0, (p.streak - 1) * 100));
          const gained = speedPoints + streakBonus;
          p.score += gained;
          p.lastPointsGained = gained;
          p.lastCorrect = true;
        } else {
          p.streak = 0;
          p.lastPointsGained = 0;
          p.lastCorrect = false;
        }
      } else {
        p.streak = 0;
        p.lastPointsGained = 0;
        p.lastCorrect = false;
      }
    }

    // 2. Guaranteed 1-Prize-Per-Round Algorithm
    const eligible = this.players.filter(p => p.prizes < this.config.prizesPerPlayer);
    this.roundPrize = null;

    if (eligible.length > 0) {
      const correctEligible = eligible.filter(p => p.currentChoice === q.correctIndex);
      let winner = null;
      let reason = '';
      let reasonTextHu = '';

      if (correctEligible.length > 0) {
        const bySpeed = correctEligible.slice().sort((a, b) => {
          const ta = a.currentResponseMs != null ? a.currentResponseMs : Infinity;
          const tb = b.currentResponseMs != null ? b.currentResponseMs : Infinity;
          if (ta !== tb) return ta - tb;
          return a.id.localeCompare(b.id);
        });
        const fastestOverall = bySpeed[0];

        if (this.config.prizeMode === 'speed' || questionNumber <= this.config.targetPlayers) {
          winner = fastestOverall;
          reason = 'fastest_correct';
          reasonTextHu = 'Leggyorsabb helyes válasz! ⚡';
        } else {
          const bySmart = correctEligible.slice().sort((a, b) => {
            if (a.prizes !== b.prizes) return a.prizes - b.prizes;
            const ta = a.currentResponseMs != null ? a.currentResponseMs : Infinity;
            const tb = b.currentResponseMs != null ? b.currentResponseMs : Infinity;
            if (ta !== tb) return ta - tb;
            return a.id.localeCompare(b.id);
          });
          winner = bySmart[0];
          if (winner.id !== fastestOverall.id) {
            reason = 'smart_catchup_correct';
            reasonTextHu = 'Pontos válasz + Felzárkózó bónusz! 🌟';
          } else {
            reason = 'fastest_correct';
            reasonTextHu = 'Leggyorsabb helyes válasz! ⚡';
          }
        }
      } else {
        // Mikulás Vigasz-Sorsolás
        const answeredEligible = eligible.filter(p => p.currentChoice !== null);
        const pool = answeredEligible.length > 0 ? answeredEligible : eligible;
        const minPrizes = Math.min(...pool.map(p => p.prizes));
        const tied = pool.filter(p => p.prizes === minPrizes);
        winner = tied[Math.floor(Math.random() * tied.length)];
        reason = 'lucky_draw';
        reasonTextHu = '🎅 Mikulás Vigasz-Sorsolás!';
      }

      winner.prizes += 1;
      winner.wonPrizeThisRound = true;
      winner.prizeHistory.push({
        type: 'round',
        questionNumber,
        reason,
        reasonTextHu,
        title: `${questionNumber}. kör ajándéka`,
        emoji: '🎁',
        awardedAt: Date.now()
      });

      this.roundPrize = {
        winnerId: winner.id,
        winnerName: winner.name,
        winnerAvatar: winner.avatar,
        winnerPrizesAfter: winner.prizes,
        reason,
        reasonTextHu,
        questionNumber
      };
    }

    this.phase = 'REVEAL';
    this._emit();
    return { ok: true, roundPrize: this.roundPrize };
  }

  reassignPrize(toPlayerId = null) {
    if (this.phase !== 'REVEAL' && this.phase !== 'LEADERBOARD') {
      return { ok: false, error: 'Környeremény csak a válasz leleplezése után adható át.' };
    }
    if (!this.roundPrize) {
      return { ok: false, error: 'Ebben a körben nem osztottunk ki ajándékot.' };
    }

    const prev = this._getPlayer(this.roundPrize.winnerId);
    if (!prev) {
      return { ok: false, error: 'Az előző nyertes nem található.' };
    }

    let target = null;
    if (toPlayerId) {
      target = this._getPlayer(toPlayerId);
      if (!target) {
        return { ok: false, error: 'A kiválasztott játékos nem található.' };
      }
      if (target.id === prev.id) {
        return { ok: false, error: 'Válassz egy másik játékost!' };
      }
      if (target.prizes >= this.config.prizesPerPlayer) {
        return { ok: false, error: `${target.name} már elérte a(z) ${this.config.prizesPerPlayer} ajándékot.` };
      }
    } else {
      const candidates = this.players.filter(
        p => p.id !== prev.id && p.prizes < this.config.prizesPerPlayer
      );
      if (candidates.length === 0) {
        return { ok: false, error: 'Nincs másik játékos, aki még ajándékot kaphat.' };
      }
      target = candidates[Math.floor(Math.random() * candidates.length)];
    }

    const qNum = this.roundPrize.questionNumber;

    // Remove prize from previous winner
    prev.prizes = Math.max(0, prev.prizes - 1);
    prev.wonPrizeThisRound = false;
    const histIdx = prev.prizeHistory.findLastIndex
      ? prev.prizeHistory.findLastIndex(h => h.questionNumber === qNum)
      : (() => {
        for (let i = prev.prizeHistory.length - 1; i >= 0; i--) {
          if (prev.prizeHistory[i].questionNumber === qNum) return i;
        }
        return -1;
      })();
    if (histIdx !== -1) prev.prizeHistory.splice(histIdx, 1);

    // Give prize to new winner
    target.prizes += 1;
    target.wonPrizeThisRound = true;
    const reasonTextHu = toPlayerId
      ? '🔄 Játékvezető által átadott ajándék!'
      : '🎲 Újrasorsolt környeremény!';
    target.prizeHistory.push({
      type: 'round_reassign',
      questionNumber: qNum,
      reason: 'host_reassign',
      reasonTextHu,
      title: `${qNum}. kör ajándéka`,
      emoji: '🎁',
      awardedAt: Date.now()
    });

    this.roundPrize = {
      winnerId: target.id,
      winnerName: target.name,
      winnerAvatar: target.avatar,
      winnerPrizesAfter: target.prizes,
      reason: 'host_reassign',
      reasonTextHu,
      questionNumber: qNum
    };

    this._emit();
    return { ok: true, roundPrize: this.roundPrize };
  }

  _awardNextBonusPrize() {
    const eligible = this.players.filter(p => p.prizes < this.config.prizesPerPlayer);
    if (eligible.length === 0) {
      this.currentAward = null;
      this.phase = 'PODIUM';
      return false;
    }

    const minPrizes = Math.min(...eligible.map(p => p.prizes));
    const tied = eligible.filter(p => p.prizes === minPrizes);
    const winner = tied[Math.floor(Math.random() * tied.length)];

    const awardDef = this.bonusAwards[this.ceremonyIndex % this.bonusAwards.length];
    this.ceremonyIndex += 1;

    winner.prizes += 1;
    const record = {
      awardId: awardDef.id,
      title: awardDef.title,
      emoji: awardDef.emoji,
      description: awardDef.description,
      winnerId: winner.id,
      winnerName: winner.name,
      winnerAvatar: winner.avatar,
      winnerPrizesAfter: winner.prizes
    };
    winner.prizeHistory.push({
      type: 'ceremony',
      awardId: awardDef.id,
      reason: 'bonus_award',
      reasonTextHu: `${awardDef.emoji} ${awardDef.title}`,
      title: awardDef.title,
      emoji: awardDef.emoji,
      awardedAt: Date.now()
    });

    this.currentAward = record;
    this.ceremonyHistory.push(record);
    this.phase = 'CEREMONY';
    return true;
  }

  _enterCeremonyOrPodium() {
    const needsPrizes = this.players.some(p => p.prizes < this.config.prizesPerPlayer);
    if (needsPrizes) {
      this._awardNextBonusPrize();
    } else {
      this.currentAward = null;
      this.phase = 'PODIUM';
    }
    this._emit();
  }

  next() {
    if (this.phase === 'REVEAL') {
      this.phase = 'LEADERBOARD';
      this._emit();
      return { ok: true, phase: this.phase };
    }
    if (this.phase === 'LEADERBOARD') {
      if (this.questionIndex + 1 < this.activeQuestions.length) {
        this._startNextQuestion();
      } else {
        this._enterCeremonyOrPodium();
      }
      return { ok: true, phase: this.phase };
    }
    if (this.phase === 'CEREMONY') {
      this._awardNextBonusPrize();
      this._emit();
      return { ok: true, phase: this.phase };
    }
    return { ok: false, error: `A „Következő” művelet nem elérhető ebben a fázisban (${this.phase}).` };
  }

  finishEarly() {
    this._clearTimer();
    if (this.phase === 'LOBBY') {
      if (this.players.length === 0) {
        return { ok: false, error: 'Nincsenek játékosok!' };
      }
      this.activeQuestions = this.allQuestions.slice(0, Math.min(this.config.questionCount, this.allQuestions.length));
    }
    this._enterCeremonyOrPodium();
    return { ok: true, phase: this.phase };
  }

  reset({ keepPlayers = false } = {}) {
    this._clearTimer();
    this.reloadQuestions();

    this.phase = 'LOBBY';
    this.activeQuestions = [];
    this.questionIndex = -1;
    this.questionStartedAt = null;
    this.questionEndsAt = null;
    this.roundPrize = null;
    this.ceremonyIndex = 0;
    this.currentAward = null;
    this.ceremonyHistory = [];

    if (keepPlayers) {
      for (const p of this.players) {
        p.score = 0;
        p.streak = 0;
        p.bestStreak = 0;
        p.correctCount = 0;
        p.answeredCount = 0;
        p.prizes = 0;
        p.currentChoice = null;
        p.currentResponseMs = null;
        p.lastPointsGained = 0;
        p.lastCorrect = null;
        p.wonPrizeThisRound = false;
        p.prizeHistory = [];
      }
    } else {
      this.players = [];
    }

    this._emit();
    return { ok: true, phase: this.phase, playerCount: this.players.length };
  }

  _buildQuestionSnapshot() {
    if (!['QUESTION', 'REVEAL', 'LEADERBOARD'].includes(this.phase)) {
      return null;
    }
    const q = this._currentQuestion();
    if (!q) return null;

    const answeredCount = this.players.filter(p => p.currentChoice !== null).length;
    const distribution = [0, 0, 0, 0];
    if (this.phase !== 'QUESTION') {
      for (const p of this.players) {
        if (p.currentChoice !== null && p.currentChoice >= 0 && p.currentChoice <= 3) {
          distribution[p.currentChoice] += 1;
        }
      }
    }

    const snap = {
      number: this.questionIndex + 1,
      total: this.activeQuestions.length,
      act: q.act,
      actTitle: q.actTitle,
      category: q.category,
      emoji: q.emoji,
      text: q.text,
      options: q.options.slice(),
      timeLimit: q.timeLimit,
      startedAt: this.questionStartedAt,
      endsAt: this.questionEndsAt,
      answeredCount,
      totalPlayers: this.players.length,
      distribution
    };

    // Never leak correctIndex or funFact during QUESTION phase
    if (this.phase !== 'QUESTION') {
      snap.correctIndex = q.correctIndex;
      snap.funFact = q.funFact;
      snap.roundPrize = this.roundPrize ? { ...this.roundPrize } : null;
    }

    return snap;
  }

  _buildCeremonySnapshot() {
    const remainingNeeded = this.players.reduce(
      (sum, p) => sum + Math.max(0, this.config.prizesPerPlayer - p.prizes),
      0
    );
    return {
      currentAward: this.currentAward ? { ...this.currentAward } : null,
      history: this.ceremonyHistory.map(h => ({ ...h })),
      remainingNeeded
    };
  }

  _buildBaseState() {
    const { sorted, rankMap } = this._buildRankedPlayers();
    const publicPlayers = this.players.map(p => this._publicPlayer(p, rankMap.get(p.id)));
    const rankedPublic = sorted.map(p => this._publicPlayer(p, rankMap.get(p.id)));

    return {
      pin: this.pin,
      phase: this.phase,
      serverNow: Date.now(),
      config: { ...this.config },
      joinUrl: this.joinUrl,
      qrSvg: this.qrSvg,
      quizTitle: this.quizTitle,
      quizSubtitle: this.quizSubtitle,
      totalAvailableQuestions: this.allQuestions.length,
      players: publicPlayers,
      prizeStats: this._computePrizeStats(),
      question: this._buildQuestionSnapshot(),
      ceremony: this._buildCeremonySnapshot(),
      podium: {
        topPoints: rankedPublic.slice(0, 3),
        allPlayers: rankedPublic
      }
    };
  }

  getHostState() {
    return this._buildBaseState();
  }

  getPlayerState(playerId) {
    const base = this._buildBaseState();
    const player = this._getPlayer(playerId);
    let me = null;
    if (player) {
      const found = base.players.find(p => p.id === player.id);
      if (found) me = { ...found };
    }
    return {
      ...base,
      me
    };
  }
}

module.exports = { GameEngine };
