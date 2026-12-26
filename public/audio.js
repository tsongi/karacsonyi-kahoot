/* =========================================================
   Karácsonyi Nagy Kvíz — Pure Web Audio API Festive Synth
   Zero external audio files; works offline on party Wi-Fi.
   ========================================================= */
(function (global) {
  'use strict';

  const STORAGE_KEY = 'karacsony_kahoot_muted';

  // Frequency helper (MIDI note number -> Hz)
  function midi(n) {
    return 440 * Math.pow(2, (n - 69) / 12);
  }

  class HolidayAudioEngine {
    constructor() {
      this.ctx = null;
      this.masterGain = null;
      this.musicGain = null;
      this.sfxGain = null;
      this.noiseBuffer = null;

      this.muted = false;
      try {
        this.muted = localStorage.getItem(STORAGE_KEY) === '1';
      } catch (_) {}

      this.unlocked = false;
      this.activeLoop = null; // 'lobby' | 'question' | null
      this.loopTimer = null;
      this.stepIndex = 0;
      this.questionUrgent = false;
      this.questionTickMs = 500;
      this.pendingTimers = [];
    }

    ensureContext() {
      if (this.ctx) return this.ctx;
      const AC = global.AudioContext || global.webkitAudioContext;
      if (!AC) return null;
      const ctx = new AC();
      const master = ctx.createGain();
      const music = ctx.createGain();
      const sfx = ctx.createGain();

      master.gain.value = this.muted ? 0 : 0.72;
      music.gain.value = 0.42;
      sfx.gain.value = 0.9;

      music.connect(master);
      sfx.connect(master);
      master.connect(ctx.destination);

      // Reusable noise buffer for sleigh bells / drumroll / confetti shimmer
      const len = Math.floor(ctx.sampleRate * 1.2);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = Math.random() * 2 - 1;
      }

      this.ctx = ctx;
      this.masterGain = master;
      this.musicGain = music;
      this.sfxGain = sfx;
      this.noiseBuffer = buf;
      return ctx;
    }

    unlock() {
      const ctx = this.ensureContext();
      if (!ctx) return false;
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      this.unlocked = true;
      return true;
    }

    isMuted() {
      return this.muted;
    }

    setMuted(muted) {
      this.muted = Boolean(muted);
      try {
        localStorage.setItem(STORAGE_KEY, this.muted ? '1' : '0');
      } catch (_) {}
      if (this.masterGain && this.ctx) {
        const now = this.ctx.currentTime;
        this.masterGain.gain.cancelScheduledValues(now);
        this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.72, now, 0.03);
      }
    }

    toggleMute() {
      this.unlock();
      this.setMuted(!this.muted);
      return this.muted;
    }

    clearPendingTimers() {
      while (this.pendingTimers.length > 0) {
        clearTimeout(this.pendingTimers.pop());
      }
    }

    scheduleCallback(fn, ms) {
      const id = setTimeout(() => {
        const idx = this.pendingTimers.indexOf(id);
        if (idx >= 0) this.pendingTimers.splice(idx, 1);
        fn();
      }, ms);
      this.pendingTimers.push(id);
      return id;
    }

    // --- Primitive voices ---

    playBell(freq, duration, gainLevel, targetBus, whenOffset = 0) {
      if (!this.ctx || !this.unlocked || this.muted) return;
      const now = this.ctx.currentTime + whenOffset;
      const bus = targetBus || this.sfxGain;

      const osc1 = this.ctx.createOscillator();
      const osc2 = this.ctx.createOscillator();
      const env = this.ctx.createGain();

      osc1.type = 'sine';
      osc1.frequency.setValueAtTime(freq, now);
      osc2.type = 'triangle';
      osc2.frequency.setValueAtTime(freq * 2, now);

      const g2 = this.ctx.createGain();
      g2.gain.value = 0.22;

      env.gain.setValueAtTime(0.0001, now);
      env.gain.linearRampToValueAtTime(gainLevel, now + 0.01);
      env.gain.exponentialRampToValueAtTime(0.0001, now + duration);

      osc1.connect(env);
      osc2.connect(g2);
      g2.connect(env);
      env.connect(bus);

      osc1.start(now);
      osc2.start(now);
      osc1.stop(now + duration + 0.03);
      osc2.stop(now + duration + 0.03);
    }

    playTone(type, freq, duration, gainLevel, targetBus, whenOffset = 0, freqEnd = null) {
      if (!this.ctx || !this.unlocked || this.muted) return;
      const now = this.ctx.currentTime + whenOffset;
      const bus = targetBus || this.sfxGain;

      const osc = this.ctx.createOscillator();
      const env = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      if (freqEnd !== null) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + duration);
      }

      env.gain.setValueAtTime(0.0001, now);
      env.gain.linearRampToValueAtTime(gainLevel, now + 0.012);
      env.gain.exponentialRampToValueAtTime(0.0001, now + duration);

      osc.connect(env);
      env.connect(bus);

      osc.start(now);
      osc.stop(now + duration + 0.03);
    }

    playSleighBell(gainLevel = 0.16, whenOffset = 0, duration = 0.085) {
      if (!this.ctx || !this.noiseBuffer || !this.unlocked || this.muted) return;
      const now = this.ctx.currentTime + whenOffset;

      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(5200 + Math.random() * 1400, now);
      bp.Q.setValueAtTime(4.2, now);

      const hp = this.ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(3600, now);

      const env = this.ctx.createGain();
      env.gain.setValueAtTime(0.0001, now);
      env.gain.linearRampToValueAtTime(gainLevel, now + 0.006);
      env.gain.exponentialRampToValueAtTime(0.0001, now + duration);

      src.connect(bp);
      bp.connect(hp);
      hp.connect(env);
      env.connect(this.sfxGain);

      src.start(now);
      src.stop(now + duration + 0.02);
    }

    playSnareHit(gainLevel = 0.14, whenOffset = 0) {
      if (!this.ctx || !this.noiseBuffer || !this.unlocked || this.muted) return;
      const now = this.ctx.currentTime + whenOffset;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1600, now);
      filter.Q.setValueAtTime(1.1, now);

      const env = this.ctx.createGain();
      env.gain.setValueAtTime(0.0001, now);
      env.gain.linearRampToValueAtTime(gainLevel, now + 0.005);
      env.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);

      src.connect(filter);
      filter.connect(env);
      env.connect(this.sfxGain);

      src.start(now);
      src.stop(now + 0.11);
      // Warm body
      this.playTone('triangle', 170, 0.06, gainLevel * 0.6, this.sfxGain, whenOffset, 105);
    }

    // --- Music Loops ---

    stopMusic() {
      this.activeLoop = null;
      if (this.loopTimer) {
        clearTimeout(this.loopTimer);
        this.loopTimer = null;
      }
      this.questionUrgent = false;
    }

    startLobbyMusic() {
      if (this.activeLoop === 'lobby') return;
      this.stopMusic();
      this.activeLoop = 'lobby';
      this.stepIndex = 0;

      // Cheerful Jingle Bells + festive turnaround in F major (MIDI notes, 0 = rest)
      const melody = [
        // Jingle bells, jingle bells, jingle all the way
        69, 69, 69, 0,  69, 69, 69, 0,
        69, 72, 65, 67, 69, 0, 0, 0,
        // Oh what fun it is to ride
        70, 70, 70, 70, 70, 69, 69, 69,
        69, 67, 67, 69, 67, 0, 72, 0,
        // Jingle bells, jingle bells, jingle all the way
        69, 69, 69, 0,  69, 69, 69, 0,
        69, 72, 65, 67, 69, 0, 0, 0,
        // In a one-horse open sleigh!
        70, 70, 70, 70, 70, 69, 69, 69,
        72, 72, 70, 67, 65, 0, 0, 0,
      ];

      // Bass root every 4 steps (bar)
      const bassBars = [
        41, 41, 41, 48,
        46, 41, 43, 48,
        41, 41, 41, 48,
        46, 41, 48, 41,
      ];

      const tick = () => {
        if (this.activeLoop !== 'lobby') return;
        const i = this.stepIndex % melody.length;
        const note = melody[i];

        if (this.unlocked && !this.muted) {
          if (note > 0) {
            this.playBell(midi(note), 0.34, 0.24, this.musicGain);
          }
          if (i % 4 === 0) {
            const bass = bassBars[Math.floor(i / 4) % bassBars.length];
            this.playTone('triangle', midi(bass), 0.42, 0.22, this.musicGain);
            this.playSleighBell(0.06, 0, 0.06);
          } else if (i % 4 === 2) {
            this.playSleighBell(0.09, 0, 0.075);
          }
        }

        this.stepIndex += 1;
        this.loopTimer = setTimeout(tick, 225);
      };

      tick();
    }

    startQuestionMusic() {
      if (this.activeLoop === 'question') return;
      this.stopMusic();
      this.activeLoop = 'question';
      this.stepIndex = 0;
      this.questionUrgent = false;
      this.questionTickMs = 460;

      // Playful suspenseful holiday ostinato (C major / A minor feel)
      const ostinato = [60, 67, 64, 67, 62, 69, 65, 69, 64, 71, 67, 71, 62, 69, 67, 72];
      const urgentPattern = [69, 72, 76, 72, 71, 74, 79, 74];

      const tick = () => {
        if (this.activeLoop !== 'question') return;
        if (this.unlocked && !this.muted) {
          if (this.questionUrgent) {
            const note = urgentPattern[this.stepIndex % urgentPattern.length];
            this.playTone('triangle', midi(note), 0.14, 0.24, this.musicGain);
            this.playTone('sine', midi(note - 24), 0.12, 0.22, this.musicGain);
            this.playSleighBell(0.11, 0, 0.06);
            if (this.stepIndex % 2 === 0) {
              this.playTone('sine', 1180, 0.045, 0.11, this.musicGain, 0, 740);
            }
          } else {
            const note = ostinato[this.stepIndex % ostinato.length];
            this.playTone('triangle', midi(note), 0.22, 0.18, this.musicGain);
            if (this.stepIndex % 2 === 0) {
              this.playTone('sine', midi(note - 24), 0.2, 0.14, this.musicGain);
            }
            if (this.stepIndex % 4 === 0) {
              this.playTone('sine', 960, 0.04, 0.09, this.musicGain, 0, 560);
            }
            if (this.stepIndex % 4 === 2) {
              this.playSleighBell(0.055, 0, 0.055);
            }
          }
        }
        this.stepIndex += 1;
        this.loopTimer = setTimeout(tick, this.questionTickMs);
      };

      tick();
    }

    updateCountdownPace(remainingSec) {
      if (this.activeLoop !== 'question') return;
      if (remainingSec <= 5 && remainingSec > 0) {
        this.questionUrgent = true;
        // Accelerates smoothly from 300ms down to 160ms in final 5 seconds
        const clamped = Math.max(0.5, Math.min(5, remainingSec));
        this.questionTickMs = Math.round(160 + ((clamped - 0.5) / 4.5) * 145);
      } else {
        this.questionUrgent = false;
        this.questionTickMs = 460;
      }
    }

    // --- One-shot Festive Sound Effects ---

    playClick() {
      this.unlock();
      this.playTone('sine', 780, 0.06, 0.12, this.sfxGain, 0, 520);
    }

    playJoinChime() {
      if (!this.unlocked || this.muted) return;
      this.playBell(midi(72), 0.22, 0.2, this.sfxGain, 0);
      this.playBell(midi(76), 0.28, 0.22, this.sfxGain, 0.075);
      this.playSleighBell(0.08, 0.06, 0.07);
    }

    playRevealGong() {
      this.stopMusic();
      if (!this.unlocked || this.muted) return;
      // Rich gong fundamental + shimmer overtones
      const freqs = [110, 165, 234, 311, 440];
      freqs.forEach((f, idx) => {
        this.playTone(idx === 0 ? 'triangle' : 'sine', f, 1.5 - idx * 0.15, 0.22 / (idx + 1), this.sfxGain, 0);
      });
      this.playBell(midi(72), 0.7, 0.22, this.sfxGain, 0.04);
      this.playBell(midi(79), 0.85, 0.2, this.sfxGain, 0.1);
    }

    playPrizeFanfare() {
      if (!this.unlocked || this.muted) return;
      // Sleigh-bell shimmer + bright ascending gold arpeggio
      const notes = [65, 69, 72, 77, 81, 84];
      notes.forEach((n, idx) => {
        const t = idx * 0.085;
        this.playBell(midi(n), 0.55, 0.26, this.sfxGain, t);
        this.playTone('triangle', midi(n - 12), 0.3, 0.12, this.sfxGain, t);
        this.playSleighBell(0.15, t, 0.085);
      });
      // Sparkle finish
      this.playBell(midi(89), 0.9, 0.24, this.sfxGain, 0.56);
      this.playSleighBell(0.2, 0.56, 0.16);
      this.playSleighBell(0.14, 0.72, 0.18);
    }

    playCeremonyDrumroll() {
      this.stopMusic();
      this.clearPendingTimers();
      if (!this.unlocked || this.muted) return;
      const hits = 14;
      for (let i = 0; i < hits; i++) {
        // Accelerating crescendo drumroll over ~1.05s
        const progress = i / (hits - 1);
        const when = progress * 0.95;
        const level = 0.06 + progress * 0.18;
        this.playSnareHit(level, when);
      }
      this.scheduleCallback(() => {
        this.playCeremonyAward();
      }, 1050);
    }

    playCeremonyAward() {
      if (!this.unlocked || this.muted) return;
      const chord = [67, 71, 74, 79, 83];
      chord.forEach((n, idx) => {
        this.playBell(midi(n), 0.95, 0.22, this.sfxGain, idx * 0.045);
        this.playTone('triangle', midi(n - 12), 0.7, 0.11, this.sfxGain, idx * 0.045);
      });
      this.playSleighBell(0.22, 0.02, 0.14);
      this.playSleighBell(0.16, 0.22, 0.16);
    }

    playPodiumFanfare() {
      this.stopMusic();
      this.clearPendingTimers();
      if (!this.unlocked || this.muted) return;
      // Triumphant holiday brass + bell victory phrase
      const seq = [
        { notes: [60, 64, 67], t: 0.0, d: 0.22 },
        { notes: [60, 64, 67], t: 0.24, d: 0.22 },
        { notes: [62, 67, 71], t: 0.48, d: 0.26 },
        { notes: [60, 64, 67, 72], t: 0.78, d: 0.5 },
        { notes: [65, 69, 72, 77], t: 1.32, d: 0.42 },
        { notes: [67, 71, 74, 79], t: 1.78, d: 0.46 },
        { notes: [72, 76, 79, 84], t: 2.28, d: 1.35 },
      ];
      seq.forEach((step) => {
        step.notes.forEach((n) => {
          this.playTone('sawtooth', midi(n - 12), step.d, 0.055, this.sfxGain, step.t);
          this.playBell(midi(n), step.d + 0.15, 0.16, this.sfxGain, step.t);
        });
        this.playSleighBell(0.16, step.t, 0.11);
      });
      this.playSleighBell(0.22, 2.32, 0.25);
      this.playSleighBell(0.16, 2.6, 0.28);
    }
  }

  global.HolidayAudio = new HolidayAudioEngine();
})(window);
