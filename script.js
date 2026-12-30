/*
 * Mystery Word — logique du jeu (vanilla JavaScript, sans dépendance)
 * Écrans : accueil → partie (10 manches) → récapitulatif
 * Modes : partie rapide (mots aléatoires) · défi du jour (mots identiques pour tous, tirés par la date)
 */
(function () {
  'use strict';

  /* ========================================================================
   * 1. Configuration
   * ===================================================================== */
  const WORDS = Array.isArray(window.MYSTERY_WORDS) ? window.MYSTERY_WORDS : [];
  const STORAGE_KEY = 'mystery-word:v1';

  const ROUNDS_PER_GAME = 10;
  const ROUND_TIME = 45; // secondes par manche
  const BASE_POINTS = 100;
  const TIME_BONUS_PER_SECOND = 2;
  const STREAK_BONUS = 20;
  const STREAK_BONUS_CAP = 5;
  const HINT_COST = 25;
  const LETTER_COST = 15;
  const MAX_LETTER_REVEALS = 3;
  const WRONG_TIME_PENALTY = 5; // secondes retirées en cas d'erreur
  const MIN_ROUND_POINTS = 10;
  const KEYBOARD_ROWS = ['AZERTYUIOP', 'QSDFGHJKLM', 'WXCVBN'];
  const CONFETTI_COLORS = ['#58e1ff', '#a98bff', '#b8ff6a', '#ffc857', '#ff7ab8', '#5df2a5'];

  /* ========================================================================
   * 2. Raccourcis DOM & état
   * ===================================================================== */
  const $ = (id) => document.getElementById(id);

  const els = {
    screenHome: $('screen-home'),
    screenGame: $('screen-game'),
    screenSummary: $('screen-summary'),

    btnQuick: $('btn-quick'),
    btnDaily: $('btn-daily'),
    quickMeta: $('quick-meta'),
    dailyMeta: $('daily-meta'),
    statBest: $('stat-best'),
    statStreak: $('stat-streak'),
    statGames: $('stat-games'),
    statRate: $('stat-rate'),

    btnHome: $('btn-home'),
    gameMode: $('game-mode'),
    gameScore: $('game-score'),
    roundLabel: $('round-label'),
    streakLabel: $('streak-label'),
    timeLabel: $('time-label'),
    timer: $('timer'),
    timerFill: $('timer-fill'),
    card: $('play-card'),
    clues: $('clues'),
    hint: $('hint'),
    slots: $('slots'),
    input: $('answer-input'),
    feedback: $('feedback'),
    btnHint: $('btn-hint'),
    btnReveal: $('btn-reveal'),
    btnPass: $('btn-pass'),
    btnVk: $('btn-vk'),
    btnVkLabel: $('btn-vk-label'),
    keyboardWrap: $('keyboard-wrap'),
    keyboard: $('keyboard'),

    summaryEyebrow: $('summary-eyebrow'),
    summaryTitle: $('summary-title'),
    summaryScore: $('summary-score'),
    summaryRecord: $('summary-record'),
    summaryCorrect: $('summary-correct'),
    summaryStreak: $('summary-streak'),
    summaryBest: $('summary-best'),
    summaryRecap: $('summary-recap'),
    btnReplay: $('btn-replay'),
    btnSummaryHome: $('btn-summary-home'),

    confettiLayer: $('confetti-layer')
  };

  const state = {
    screen: 'home',
    mode: 'quick',
    deck: [],
    roundIndex: 0,
    round: null,
    score: 0,
    streak: 0,
    bestStreak: 0,
    correctCount: 0,
    history: [],
    deadline: 0,
    timerId: null,
    advanceId: null,
    lastTickSecond: ROUND_TIME,
    vkVisible: false,
    isCoarse: false,
    reducedMotion: false
  };

  /* ========================================================================
   * 3. Sauvegarde locale (statistiques, réglages, défi du jour)
   * ===================================================================== */
  function defaultSave() {
    return {
      bestScore: 0,
      bestStreak: 0,
      gamesPlayed: 0,
      totalCorrect: 0,
      totalRounds: 0,
      daily: {},
      sound: true
    };
  }

  function loadSave() {
    const base = defaultSave();
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return base;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return base;
      return {
        bestScore: Math.max(0, Number(parsed.bestScore) || 0),
        bestStreak: Math.max(0, Number(parsed.bestStreak) || 0),
        gamesPlayed: Math.max(0, Number(parsed.gamesPlayed) || 0),
        totalCorrect: Math.max(0, Number(parsed.totalCorrect) || 0),
        totalRounds: Math.max(0, Number(parsed.totalRounds) || 0),
        daily: parsed.daily && typeof parsed.daily === 'object' ? parsed.daily : {},
        sound: parsed.sound !== false
      };
    } catch (err) {
      return base;
    }
  }

  let save = loadSave();

  function persist() {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(save));
    } catch (err) {
      /* Stockage indisponible (navigation privée, iframe…) : le jeu reste jouable. */
    }
  }

  /* ========================================================================
   * 4. Utilitaires
   * ===================================================================== */
  const numberFormatter = new Intl.NumberFormat('fr-FR');

  function formatNumber(n) {
    return numberFormatter.format(Number(n) || 0);
  }

  /** Majuscules sans accents, uniquement A→Z (ex. « Éléphant » → « ELEPHANT »). */
  function normalize(str) {
    return String(str || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toUpperCase()
      .replace(/[^A-Z]/g, '');
  }

  /** Clé locale de la date au format AAAA-MM-JJ (le défi change à minuit, heure locale). */
  function dateKey(date) {
    const d = date || new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + day;
  }

  function formatLongDate(date) {
    try {
      return new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }).format(date);
    } catch (err) {
      return dateKey(date);
    }
  }

  /* Générateur pseudo-aléatoire déterministe pour le défi du jour */
  function hashString(str) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < str.length; i += 1) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** Tire les mots de la partie : aléatoires en rapide, identiques pour tous en défi du jour. */
  function buildDeck(mode) {
    const indices = WORDS.map((_, i) => i);
    const rand = mode === 'daily' ? mulberry32(hashString('mystery-word:' + dateKey())) : Math.random;
    for (let i = indices.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = indices[i];
      indices[i] = indices[j];
      indices[j] = tmp;
    }
    const count = Math.min(ROUNDS_PER_GAME, indices.length);
    return indices.slice(0, count).map((i) => WORDS[i]);
  }

  /** Exécute une action puis retire le focus (uniquement pour les clics souris/tactile). */
  function onActivate(el, handler) {
    el.addEventListener('click', (e) => {
      handler(e);
      if (e.detail > 0 && typeof el.blur === 'function') el.blur();
    });
  }

  /* ========================================================================
   * 5. Sons (Web Audio API, générés à la volée — aucun fichier externe)
   * ===================================================================== */
  let audioCtx = null;

  function getAudio() {
    if (!save.sound) return null;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return null;
      if (!audioCtx) audioCtx = new Ctx();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      return audioCtx;
    } catch (err) {
      return null;
    }
  }

  function tone(freq, startOffset, duration, type, volume, slideTo) {
    const ctx = getAudio();
    if (!ctx) return;
    try {
      const t0 = ctx.currentTime + startOffset;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type || 'sine';
      osc.frequency.setValueAtTime(freq, t0);
      if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + duration);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(volume || 0.06, t0 + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + duration + 0.03);
    } catch (err) {
      /* Le son est un bonus : on ignore les erreurs. */
    }
  }

  const sfx = {
    tap() {
      tone(520, 0, 0.06, 'triangle', 0.04);
    },
    key() {
      tone(360, 0, 0.04, 'square', 0.02);
    },
    correct() {
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(f, i * 0.075, 0.22, 'triangle', 0.08));
    },
    wrong() {
      tone(190, 0, 0.2, 'sawtooth', 0.05, 110);
    },
    hint() {
      tone(660, 0, 0.12, 'sine', 0.06);
      tone(880, 0.09, 0.16, 'sine', 0.06);
    },
    letter() {
      tone(740, 0, 0.1, 'triangle', 0.055);
    },
    pass() {
      tone(300, 0, 0.16, 'sine', 0.055, 180);
    },
    tick() {
      tone(880, 0, 0.05, 'square', 0.028);
    },
    finish() {
      [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => tone(f, i * 0.1, 0.3, 'triangle', 0.08));
    }
  };

  /* ========================================================================
   * 6. Navigation entre écrans & accueil
   * ===================================================================== */
  function showScreen(name) {
    state.screen = name;
    els.screenHome.hidden = name !== 'home';
    els.screenGame.hidden = name !== 'game';
    els.screenSummary.hidden = name !== 'summary';
    window.scrollTo(0, 0);
  }

  function renderHome() {
    const today = save.daily[dateKey()];
    els.statBest.textContent = formatNumber(save.bestScore);
    els.statStreak.textContent = formatNumber(save.bestStreak);
    els.statGames.textContent = formatNumber(save.gamesPlayed);
    els.statRate.textContent =
      save.totalRounds > 0 ? Math.round((save.totalCorrect / save.totalRounds) * 100) + ' %' : '—';
    els.quickMeta.textContent =
      save.bestScore > 0 ? 'Meilleur score : ' + formatNumber(save.bestScore) + ' pts' : 'Meilleur score : —';
    els.dailyMeta.textContent = today
      ? "Aujourd'hui : " + formatNumber(today.score) + ' pts · ' + today.correct + '/' + ROUNDS_PER_GAME
      : "Pas encore joué aujourd'hui";
  }

  function syncSoundUI() {
    const muted = !save.sound;
    document.querySelectorAll('[data-sound-toggle]').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(muted));
      btn.setAttribute('aria-label', muted ? 'Activer le son' : 'Couper le son');
      if (btn.classList.contains('icon-btn')) {
        btn.textContent = muted ? '🔇' : '🔊';
        return;
      }
      const icon = btn.querySelector('span[aria-hidden]');
      const label = btn.querySelector('[data-sound-label]');
      if (icon) icon.textContent = muted ? '🔇' : '🔊';
      if (label) label.textContent = muted ? 'Son coupé' : 'Son activé';
    });
  }

  function toggleSound() {
    save.sound = !save.sound;
    persist();
    syncSoundUI();
    if (save.sound) sfx.tap();
  }

  /* ========================================================================
   * 7. Clavier visuel AZERTY
   * ===================================================================== */
  function buildKeyboard() {
    els.keyboard.innerHTML = '';

    KEYBOARD_ROWS.forEach((row, rowIndex) => {
      const rowEl = document.createElement('div');
      rowEl.className = 'keyboard__row';

      row.split('').forEach((letter) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'key';
        btn.textContent = letter;
        btn.dataset.key = letter;
        btn.setAttribute('aria-label', 'Lettre ' + letter);
        rowEl.appendChild(btn);
      });

      if (rowIndex === KEYBOARD_ROWS.length - 1) {
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'key key--delete';
        del.dataset.action = 'backspace';
        del.textContent = '⌫';
        del.setAttribute('aria-label', 'Effacer la dernière lettre');
        rowEl.appendChild(del);
      }

      els.keyboard.appendChild(rowEl);
    });

    const submitRow = document.createElement('div');
    submitRow.className = 'keyboard__row';
    const submit = document.createElement('button');
    submit.type = 'button';
    submit.className = 'key key--submit';
    submit.dataset.action = 'submit';
    submit.textContent = 'Valider ✓';
    submitRow.appendChild(submit);
    els.keyboard.appendChild(submitRow);

    els.keyboard.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      if (state.screen !== 'game' || !state.round || state.round.status !== 'playing') return;

      if (btn.dataset.key) {
        inputLetter(btn.dataset.key);
      } else if (btn.dataset.action === 'backspace') {
        inputBackspace();
      } else if (btn.dataset.action === 'submit') {
        submitAnswer();
      }

      if (e.detail > 0) btn.blur();
    });
  }

  function applyVirtualKeyboard(visible) {
    state.vkVisible = visible;
    els.keyboardWrap.hidden = !visible;
    els.btnVk.setAttribute('aria-pressed', String(visible));
    els.btnVkLabel.textContent = visible ? 'Masquer le clavier' : 'Clavier visuel';
    // inputmode="none" empêche le clavier natif de s'ouvrir en même temps que le clavier visuel.
    els.input.inputMode = visible ? 'none' : 'text';
  }

  function toggleVirtualKeyboard() {
    const next = !state.vkVisible;
    applyVirtualKeyboard(next);
    if (next) {
      els.input.blur();
    } else {
      focusInput();
    }
  }

  function focusInput() {
    if (state.screen !== 'game') return;
    try {
      els.input.focus({ preventScroll: true });
    } catch (err) {
      els.input.focus();
    }
  }

  /** Sur ordinateur, on focus le champ pour taper immédiatement ; sur mobile on évite d'ouvrir le clavier natif. */
  function shouldAutoFocus() {
    return !state.isCoarse || state.vkVisible;
  }

  /* ========================================================================
   * 8. Déroulement d'une partie
   * ===================================================================== */
  function clearTimer() {
    if (state.timerId !== null) {
      window.clearInterval(state.timerId);
      state.timerId = null;
    }
  }

  function clearAdvance() {
    if (state.advanceId !== null) {
      window.clearTimeout(state.advanceId);
      state.advanceId = null;
    }
  }

  function startGame(mode) {
    if (!WORDS.length) return;

    clearTimer();
    clearAdvance();

    state.mode = mode === 'daily' ? 'daily' : 'quick';
    state.deck = buildDeck(state.mode);
    state.roundIndex = 0;
    state.score = 0;
    state.streak = 0;
    state.bestStreak = 0;
    state.correctCount = 0;
    state.history = [];
    state.round = null;

    els.gameMode.textContent = state.mode === 'daily' ? 'Défi du jour' : 'Partie rapide';
    els.gameMode.classList.toggle('is-daily', state.mode === 'daily');

    showScreen('game');
    startRound();
  }

  function abandonGame() {
    clearTimer();
    clearAdvance();
    state.round = null;
    state.deck = [];
    renderHome();
    showScreen('home');
  }

  function startRound() {
    clearTimer();
    const entry = state.deck[state.roundIndex];
    if (!entry) {
      finishGame();
      return;
    }

    state.round = {
      entry,
      normWord: normalize(entry.word),
      typed: '',
      revealed: new Set(),
      status: 'playing',
      hintUsed: false,
      lettersUsed: 0,
      wrongMarks: null
    };
    state.lastTickSecond = ROUND_TIME;

    els.input.value = '';
    els.input.disabled = false;
    els.hint.hidden = true;
    els.hint.textContent = '';
    els.card.classList.remove('is-wrong', 'is-correct');
    els.roundLabel.textContent = 'Manche ' + (state.roundIndex + 1) + '/' + state.deck.length;
    els.gameScore.textContent = formatNumber(state.score);
    els.feedback.textContent = '';
    els.feedback.className = 'feedback';

    renderClues(entry);
    renderSlots();
    updateStreakHud();
    updateActionButtons();
    updateTimerUI(ROUND_TIME);

    state.deadline = performance.now() + ROUND_TIME * 1000;
    state.timerId = window.setInterval(tick, 100);

    if (shouldAutoFocus()) focusInput();
  }

  function nextRound() {
    state.advanceId = null;
    if (state.screen !== 'game') return;
    state.roundIndex += 1;
    if (state.roundIndex >= state.deck.length) finishGame();
    else startRound();
  }

  function tick() {
    const r = state.round;
    if (!r || r.status !== 'playing') return;

    const remainingMs = state.deadline - performance.now();
    const timeLeft = Math.max(0, remainingMs / 1000);
    updateTimerUI(timeLeft);

    const second = Math.ceil(timeLeft);
    if (second !== state.lastTickSecond) {
      state.lastTickSecond = second;
      if (second > 0 && second <= 5) sfx.tick();
    }

    if (remainingMs <= 0) endRound('timeout');
  }

  /* ========================================================================
   * 9. Rendu de la manche
   * ===================================================================== */
  function renderClues(entry) {
    els.clues.innerHTML = '';
    entry.clues.forEach((clue, i) => {
      const tile = document.createElement('div');
      tile.className = 'clue';
      tile.style.setProperty('--i', String(i));

      const num = document.createElement('span');
      num.className = 'clue__num';
      num.setAttribute('aria-hidden', 'true');
      num.textContent = '0' + (i + 1);

      const word = document.createElement('span');
      word.className = 'clue__word';
      word.textContent = clue;

      tile.appendChild(num);
      tile.appendChild(word);
      els.clues.appendChild(tile);
    });
  }

  function updateStreakHud() {
    if (state.streak >= 2) {
      els.streakLabel.hidden = false;
      els.streakLabel.textContent = '🔥 Série x' + state.streak;
    } else {
      els.streakLabel.hidden = true;
    }
  }

  function updateActionButtons() {
    const r = state.round;
    const playing = !!r && r.status === 'playing';
    els.btnHint.disabled = !playing || r.hintUsed;
    els.btnReveal.disabled =
      !playing || r.lettersUsed >= MAX_LETTER_REVEALS || r.revealed.size >= r.normWord.length - 1;
    els.btnPass.disabled = !playing;
  }

  function setFeedback(text, tone) {
    els.feedback.textContent = text || '';
    els.feedback.className = 'feedback' + (tone ? ' is-' + tone : '');
    if (text) {
      void els.feedback.offsetWidth; // force le navigateur à rejouer l'animation
      els.feedback.classList.add('is-pop');
    }
  }

  function updateTimerUI(timeLeft) {
    const clamped = Math.max(0, Math.min(ROUND_TIME, timeLeft));
    const ratio = clamped / ROUND_TIME;
    const seconds = Math.max(0, Math.ceil(clamped));
    els.timerFill.style.width = (ratio * 100).toFixed(2) + '%';
    els.timeLabel.textContent = seconds + ' s';
    els.timer.setAttribute('aria-valuenow', String(seconds));
    const low = clamped <= 10 && !!state.round && state.round.status === 'playing';
    els.timer.classList.toggle('is-low', low);
    els.timeLabel.classList.toggle('is-low', low);
  }

  /* ========================================================================
   * 10. Saisie de la réponse (clavier physique, natif ou visuel)
   *     r.typed contient les lettres tapées, sans les lettres révélées.
   *     mapRawToCells répartit ces lettres dans les cases encore inconnues ;
   *     si le joueur retape une lettre déjà révélée, elle est consommée.
   * ===================================================================== */
  function mapRawToCells(r, raw) {
    const word = r.normWord;
    const len = word.length;
    let best = null;

    function explore(i, j, cells, correct, consumed) {
      if (i === len) {
        if (!best || correct > best.correct || (correct === best.correct && consumed > best.consumed)) {
          best = { cells: cells.slice(), correct: correct, consumed: consumed };
        }
        return;
      }

      if (r.revealed.has(i)) {
        // A : le joueur tape uniquement les lettres manquantes.
        cells.push({ ch: word[i], revealed: true });
        explore(i + 1, j, cells, correct + 1, consumed);
        cells.pop();

        // B : le joueur retape le mot complet, lettre révélée comprise.
        if (j < raw.length && raw[j] === word[i]) {
          cells.push({ ch: word[i], revealed: true });
          explore(i + 1, j + 1, cells, correct + 1, consumed + 1);
          cells.pop();
        }
      } else if (j < raw.length) {
        const ch = raw[j];
        cells.push({ ch: ch, revealed: false });
        explore(i + 1, j + 1, cells, correct + (ch === word[i] ? 1 : 0), consumed);
        cells.pop();
      } else {
        cells.push({ ch: '', revealed: false });
        explore(i + 1, j, cells, correct, consumed);
        cells.pop();
      }
    }

    explore(0, 0, [], 0, 0);
    return best.cells;
  }

  function computeCells(r) {
    return mapRawToCells(r, r.typed);
  }

  function canonicalFromCells(cells) {
    return cells
      .filter((c) => !c.revealed && c.ch)
      .map((c) => c.ch)
      .join('');
  }

  function applyRawTyping(raw, source) {
    const r = state.round;
    if (!r || r.status !== 'playing') return;

    const previous = r.typed;
    const cells = mapRawToCells(r, raw);
    const canonical = canonicalFromCells(cells);

    r.typed = canonical;
    if (els.input.value !== canonical) els.input.value = canonical;
    if (canonical === previous) return;

    r.wrongMarks = null;
    renderSlots();
    if (source === 'key' && canonical.length > previous.length) sfx.key();
  }

  function handleInput() {
    const r = state.round;
    if (!r) {
      els.input.value = '';
      return;
    }
    if (r.status !== 'playing') {
      els.input.value = r.typed;
      return;
    }
    const raw = normalize(els.input.value).slice(0, r.normWord.length);
    applyRawTyping(raw, 'native');
  }

  function inputLetter(letter) {
    const r = state.round;
    if (!r || r.status !== 'playing') return;
    const cells = computeCells(r);
    const hasFreeCell = cells.some((c) => !c.revealed && !c.ch);
    if (!hasFreeCell) return;
    applyRawTyping(r.typed + letter, 'key');
  }

  function inputBackspace() {
    const r = state.round;
    if (!r || r.status !== 'playing' || !r.typed) return;
    applyRawTyping(r.typed.slice(0, -1), 'delete');
  }

  function renderSlots() {
    const r = state.round;
    if (!r) return;

    const cells = computeCells(r);
    const len = cells.length;
    const playing = r.status === 'playing';
    const activeIndex = playing ? cells.findIndex((c) => !c.revealed && !c.ch) : -1;

    els.input.maxLength = Math.max(1, len);
    els.slots.style.setProperty('--len', String(len));
    els.slots.innerHTML = '';

    for (let i = 0; i < len; i += 1) {
      const slot = document.createElement('div');
      slot.className = 'slot';
      slot.style.setProperty('--k', String(i));

      let ch = cells[i].ch;
      const revealed = cells[i].revealed;

      // En fin de manche ratée, on dévoile le mot attendu dans les cases.
      if (r.status === 'timeout' || r.status === 'passed') ch = r.normWord[i];
      if (ch) slot.textContent = ch;

      if (r.status === 'correct') {
        slot.classList.add('is-correct');
      } else if (r.status === 'timeout') {
        slot.classList.add('is-wrong');
      } else if (r.status === 'passed') {
        slot.classList.add('is-revealed');
      } else if (revealed) {
        slot.classList.add('is-revealed');
      } else if (ch) {
        slot.classList.add('is-filled');
        if (r.wrongMarks && r.wrongMarks[i]) slot.classList.add('is-wrong');
      }

      if (i === activeIndex) slot.classList.add('is-active');
      els.slots.appendChild(slot);
    }
  }

  /* ========================================================================
   * 11. Actions du joueur : indice, lettre, passer, valider
   * ===================================================================== */
  function shakeCard() {
    els.card.classList.remove('is-wrong');
    void els.card.offsetWidth;
    els.card.classList.add('is-wrong');
  }

  function bumpScore() {
    els.gameScore.classList.remove('is-bump');
    void els.gameScore.offsetWidth;
    els.gameScore.classList.add('is-bump');
  }

  function useHint() {
    const r = state.round;
    if (!r || r.status !== 'playing' || r.hintUsed) return;

    r.hintUsed = true;
    els.hint.textContent = '💡 ' + r.entry.hint;
    els.hint.hidden = false;
    setFeedback('Indice bonus dévoilé : -' + HINT_COST + ' pts sur cette manche.', 'info');
    updateActionButtons();
    sfx.hint();
    focusInput();
  }

  function revealLetter() {
    const r = state.round;
    if (!r || r.status !== 'playing') return;
    if (r.lettersUsed >= MAX_LETTER_REVEALS) return;

    // On révèle toujours la première lettre encore cachée.
    let index = -1;
    for (let i = 0; i < r.normWord.length; i += 1) {
      if (!r.revealed.has(i)) {
        index = i;
        break;
      }
    }
    if (index === -1 || r.revealed.size >= r.normWord.length - 1) return;

    r.revealed.add(index);
    r.lettersUsed += 1;
    r.wrongMarks = null;

    // On recompose la saisie à partir des cases pour rester aligné avec la nouvelle lettre révélée.
    r.typed = canonicalFromCells(computeCells(r));
    els.input.value = r.typed;

    renderSlots();
    updateActionButtons();
    setFeedback(
      'Lettre révélée : -' + LETTER_COST + ' pts (' + r.lettersUsed + '/' + MAX_LETTER_REVEALS + ').',
      'info'
    );
    sfx.letter();
    focusInput();
  }

  function submitAnswer() {
    const r = state.round;
    if (!r || r.status !== 'playing') return;

    const cells = computeCells(r);
    if (cells.some((c) => !c.ch)) {
      setFeedback('Complète le mot avant de valider.', 'info');
      return;
    }

    const candidate = cells.map((c) => c.ch).join('');
    if (candidate === r.normWord) {
      endRound('correct');
      return;
    }

    // Mauvaise réponse : on signale les lettres mal placées et on retire du temps.
    r.wrongMarks = cells.map((c, i) => !c.revealed && c.ch !== r.normWord[i]);
    state.deadline -= WRONG_TIME_PENALTY * 1000;
    const remainingMs = state.deadline - performance.now();

    shakeCard();
    sfx.wrong();

    if (remainingMs <= 0) {
      endRound('timeout');
      return;
    }

    renderSlots();
    updateTimerUI(remainingMs / 1000);
    setFeedback('Raté ! -' + WRONG_TIME_PENALTY + ' s — corrige ta réponse.', 'bad');
  }

  /* ========================================================================
   * 12. Fin de manche & fin de partie
   * ===================================================================== */
  function endRound(result) {
    const r = state.round;
    if (!r || r.status !== 'playing') return;

    clearTimer();
    r.status = result;

    const remainingMs = Math.max(0, state.deadline - performance.now());
    let points = 0;

    if (result === 'correct') {
      const timeBonus = Math.floor(remainingMs / 1000) * TIME_BONUS_PER_SECOND;
      const streakBonus = Math.min(state.streak, STREAK_BONUS_CAP) * STREAK_BONUS;
      const penalties = (r.hintUsed ? HINT_COST : 0) + r.lettersUsed * LETTER_COST;
      points = Math.max(MIN_ROUND_POINTS, BASE_POINTS + timeBonus + streakBonus - penalties);

      state.score += points;
      state.streak += 1;
      state.bestStreak = Math.max(state.bestStreak, state.streak);
      state.correctCount += 1;

      els.gameScore.textContent = formatNumber(state.score);
      bumpScore();
      updateStreakHud();
      renderSlots();
      els.card.classList.add('is-correct');

      const parts = ['+' + points + ' pts'];
      if (streakBonus > 0) parts.push('série x' + state.streak);
      if (penalties > 0) parts.push('-' + penalties + ' pts d’aides');
      setFeedback('Bravo ! ' + parts.join(' · '), 'good');
      updateTimerUI(remainingMs / 1000);
      sfx.correct();
      launchConfetti(34);
    } else if (result === 'passed') {
      state.streak = 0;
      updateStreakHud();
      renderSlots();
      setFeedback('Passé ! Le mot était ' + r.entry.word + '.', 'info');
      updateTimerUI(0);
      sfx.pass();
    } else {
      state.streak = 0;
      updateStreakHud();
      renderSlots();
      setFeedback('Temps écoulé ! Le mot était ' + r.entry.word + '.', 'bad');
      updateTimerUI(0);
      sfx.wrong();
    }

    r.points = points;
    state.history.push({ word: r.entry.word, status: result, points: points });
    updateActionButtons();

    const delay = result === 'correct' ? 1150 : 1750;
    state.advanceId = window.setTimeout(nextRound, delay);
  }

  function summaryTitleFor(ratio, correct) {
    if (ratio === 1) return 'Sans faute, bravo !';
    if (ratio >= 0.7) return 'Excellent !';
    if (ratio >= 0.4) return 'Bien joué !';
    if (correct > 0) return 'Pas mal, continue !';
    return 'La prochaine sera la bonne !';
  }

  function renderSummary(total, recordText) {
    const ratio = total > 0 ? state.correctCount / total : 0;

    els.summaryEyebrow.textContent =
      state.mode === 'daily' ? 'Défi du jour · ' + formatLongDate(new Date()) : 'Partie rapide terminée';
    els.summaryTitle.textContent = summaryTitleFor(ratio, state.correctCount);
    els.summaryScore.textContent = formatNumber(state.score);
    els.summaryCorrect.textContent = state.correctCount + '/' + total;
    els.summaryStreak.textContent = 'x' + state.bestStreak;
    els.summaryBest.textContent = formatNumber(save.bestScore);

    els.summaryRecord.hidden = !recordText;
    els.summaryRecord.textContent = recordText || '';

    els.summaryRecap.innerHTML = '';
    state.history.forEach((item) => {
      const li = document.createElement('li');
      const statusClass =
        item.status === 'correct' ? 'is-correct' : item.status === 'passed' ? 'is-passed' : 'is-wrong';
      li.className = 'recap__item ' + statusClass;

      const icon = document.createElement('span');
      icon.className = 'recap__icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.textContent = item.status === 'correct' ? '✓' : item.status === 'passed' ? '⏭' : '✕';

      const word = document.createElement('span');
      word.className = 'recap__word';
      word.textContent = item.word;

      const pts = document.createElement('span');
      pts.className = 'recap__pts';
      pts.textContent =
        item.status === 'correct' ? '+' + item.points + ' pts' : item.status === 'passed' ? 'passé' : '0 pt';

      const sr = document.createElement('span');
      sr.className = 'sr-only';
      sr.textContent = item.status === 'correct' ? 'réussi' : item.status === 'passed' ? 'passé' : 'manqué';

      li.appendChild(icon);
      li.appendChild(word);
      li.appendChild(pts);
      li.appendChild(sr);
      els.summaryRecap.appendChild(li);
    });
  }

  function finishGame() {
    clearTimer();
    clearAdvance();

    const mode = state.mode;
    const total = state.deck.length;
    const todayKey = dateKey();
    const previousBest = save.bestScore;
    const previousDaily = mode === 'daily' ? save.daily[todayKey] : null;

    const personalRecord = state.score > previousBest && state.score > 0;
    const dailyRecord =
      mode === 'daily' && state.score > 0 && (!previousDaily || state.score > previousDaily.score);

    save.gamesPlayed += 1;
    save.totalCorrect += state.correctCount;
    save.totalRounds += total;
    if (state.score > save.bestScore) save.bestScore = state.score;
    if (state.bestStreak > save.bestStreak) save.bestStreak = state.bestStreak;
    // Défi du jour : on conserve le meilleur score de la journée.
    if (mode === 'daily' && (!previousDaily || state.score > previousDaily.score)) {
      save.daily[todayKey] = { score: state.score, correct: state.correctCount };
    }
    persist();

    let recordText = '';
    if (personalRecord) recordText = '🏆 Nouveau record personnel !';
    else if (dailyRecord) recordText = '📅 Meilleur score du jour !';

    renderSummary(total, recordText);
    showScreen('summary');
    sfx.finish();
    if (personalRecord) window.setTimeout(() => launchConfetti(70), 280);
  }

  /* ========================================================================
   * 13. Confettis
   * ===================================================================== */
  function launchConfetti(count) {
    if (state.reducedMotion || !els.confettiLayer) return;
    const layer = els.confettiLayer;
    const total = count || 36;

    for (let i = 0; i < total; i += 1) {
      const piece = document.createElement('span');
      piece.className = 'confetti';

      const angle = (Math.PI * 2 * i) / total + Math.random() * 0.6;
      const distance = 24 + Math.random() * 34;
      const dx = Math.cos(angle) * distance * 0.85;
      const dy = Math.sin(angle) * distance * 0.65 + 20;

      piece.style.setProperty('--dx', dx.toFixed(1) + 'vw');
      piece.style.setProperty('--dy', dy.toFixed(1) + 'vh');
      piece.style.setProperty('--rot', Math.round((Math.random() - 0.5) * 900) + 'deg');
      piece.style.setProperty('--c', CONFETTI_COLORS[i % CONFETTI_COLORS.length]);
      piece.style.setProperty('--dur', (0.85 + Math.random() * 0.6).toFixed(2) + 's');
      piece.style.setProperty('--delay', (Math.random() * 0.1).toFixed(2) + 's');
      piece.style.width = 6 + Math.round(Math.random() * 6) + 'px';
      piece.style.height = 8 + Math.round(Math.random() * 8) + 'px';
      if (Math.random() > 0.6) piece.style.borderRadius = '50%';

      layer.appendChild(piece);
      window.setTimeout(() => piece.remove(), 1900);
    }
  }

  /* ========================================================================
   * 14. Clavier physique (AZERTY, QWERTY… peu importe : on lit e.key)
   * ===================================================================== */
  function handleKeydown(e) {
    if (state.screen !== 'game' || !state.round) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    const r = state.round;
    const target = e.target;
    const key = e.key;

    if (target === els.input) {
      // Les lettres et l'effacement passent par l'événement "input" du champ.
      if (key === 'Enter') {
        e.preventDefault();
        if (r.status === 'playing') submitAnswer();
      }
      return;
    }

    if (r.status !== 'playing') return;

    const onControl = !!(
      target &&
      typeof target.closest === 'function' &&
      target.closest('button, a, input, select, textarea')
    );

    if (key === 'Enter') {
      // Si un bouton a le focus (navigation clavier), Entrée l'active ; sinon on valide la réponse.
      if (onControl) return;
      e.preventDefault();
      submitAnswer();
      return;
    }

    if (key === 'Backspace') {
      e.preventDefault();
      inputBackspace();
      return;
    }

    if (key === ' ' || key === 'Spacebar') {
      if (!onControl) e.preventDefault();
      return;
    }

    if (key.length === 1) {
      const letter = normalize(key);
      if (letter) {
        e.preventDefault();
        inputLetter(letter);
      }
    }
  }

  /* ========================================================================
   * 15. Événements & démarrage
   * ===================================================================== */
  function bindEvents() {
    onActivate(els.btnQuick, () => {
      sfx.tap();
      startGame('quick');
    });
    onActivate(els.btnDaily, () => {
      sfx.tap();
      startGame('daily');
    });
    onActivate(els.btnHome, () => {
      sfx.tap();
      abandonGame();
    });
    onActivate(els.btnHint, useHint);
    onActivate(els.btnReveal, revealLetter);
    onActivate(els.btnPass, () => endRound('passed'));
    onActivate(els.btnVk, toggleVirtualKeyboard);
    onActivate(els.btnReplay, () => {
      sfx.tap();
      startGame(state.mode);
    });
    onActivate(els.btnSummaryHome, () => {
      sfx.tap();
      renderHome();
      showScreen('home');
    });

    document.querySelectorAll('[data-sound-toggle]').forEach((btn) => onActivate(btn, toggleSound));

    els.input.addEventListener('input', handleInput);
    document.addEventListener('keydown', handleKeydown);

    // Le clavier physique reste actif si le joueur clique dans la page : on suit aussi e.key sur document.
    // (géré par handleKeydown ci-dessus)
  }

  function init() {
    state.isCoarse = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
    state.reducedMotion = !!(
      window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );

    buildKeyboard();
    bindEvents();
    applyVirtualKeyboard(state.isCoarse);
    renderHome();
    syncSoundUI();
    showScreen('home');
  }

  init();
})();
