/* ============================================================================
   NEON SNAKE — Game Engine & Web Audio Synthesizer
   Pure Vanilla JavaScript (zero external libraries or API keys required)
   ============================================================================ */

"use strict";

// ---------------------------------------------------------------------------
// 1. Game Configuration & Constants
// ---------------------------------------------------------------------------

const GRID_SIZE = 20; // 20 x 20 grid cells
const TOTAL_CELLS = GRID_SIZE * GRID_SIZE;
const INITIAL_SNAKE_LENGTH = 3;

// Difficulty presets: base speed (cells/sec), speed ramp per food, max speed, points per orb
const DIFFICULTIES = {
  easy: {
    key: "easy",
    label: "Easy",
    shortLabel: "EASY",
    baseSpeed: 6.2,
    speedStep: 0.2,
    maxSpeed: 11.2,
    points: 10,
  },
  medium: {
    key: "medium",
    label: "Medium",
    shortLabel: "MED",
    baseSpeed: 8.8,
    speedStep: 0.3,
    maxSpeed: 15.2,
    points: 15,
  },
  hard: {
    key: "hard",
    label: "Hard",
    shortLabel: "HARD",
    baseSpeed: 12.2,
    speedStep: 0.4,
    maxSpeed: 19.6,
    points: 25,
  },
};

// Direction vectors mapped by name
const DIRECTIONS = {
  up:    { x: 0,  y: -1, angle: -Math.PI / 2 },
  down:  { x: 0,  y:  1, angle:  Math.PI / 2 },
  left:  { x: -1, y:  0, angle:  Math.PI },
  right: { x:  1, y:  0, angle:  0 },
};

// Opposite direction lookup to prevent instant 180-degree self-reversal
const OPPOSITE_DIR = {
  up: "down",
  down: "up",
  left: "right",
  right: "left",
};

// localStorage keys
const STORAGE_KEYS = {
  highScores: "neonSnake_highScores_v1",
  difficulty: "neonSnake_difficulty_v1",
  muted: "neonSnake_muted_v1",
};

// ---------------------------------------------------------------------------
// 2. Safe localStorage Helpers
// ---------------------------------------------------------------------------

function loadHighScores() {
  const defaults = { easy: 0, medium: 0, hard: 0 };
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.highScores);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    return {
      easy: Number.isFinite(parsed.easy) && parsed.easy >= 0 ? Math.floor(parsed.easy) : 0,
      medium: Number.isFinite(parsed.medium) && parsed.medium >= 0 ? Math.floor(parsed.medium) : 0,
      hard: Number.isFinite(parsed.hard) && parsed.hard >= 0 ? Math.floor(parsed.hard) : 0,
    };
  } catch {
    return defaults;
  }
}

function saveHighScores(scores) {
  try {
    localStorage.setItem(STORAGE_KEYS.highScores, JSON.stringify(scores));
  } catch {
    // Ignore storage quota or privacy-mode errors gracefully
  }
}

function loadSavedDifficulty() {
  try {
    const saved = localStorage.getItem(STORAGE_KEYS.difficulty);
    return saved && DIFFICULTIES[saved] ? saved : "medium";
  } catch {
    return "medium";
  }
}

function saveDifficulty(diffKey) {
  try {
    localStorage.setItem(STORAGE_KEYS.difficulty, diffKey);
  } catch {
    // Ignore storage errors
  }
}

function loadMutedPreference() {
  try {
    return localStorage.getItem(STORAGE_KEYS.muted) === "true";
  } catch {
    return false;
  }
}

function saveMutedPreference(muted) {
  try {
    localStorage.setItem(STORAGE_KEYS.muted, String(muted));
  } catch {
    // Ignore storage errors
  }
}

// ---------------------------------------------------------------------------
// 3. Procedural Web Audio API Sound Engine
// ---------------------------------------------------------------------------

class ArcadeAudio {
  constructor(initialMuted = false) {
    this.ctx = null;
    this.muted = initialMuted;
  }

  /**
   * Lazily create or resume the AudioContext on first user gesture
   * so modern browsers allow audio playback cleanly without errors.
   */
  unlock() {
    if (this.muted) return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;

    if (!this.ctx) {
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    saveMutedPreference(this.muted);
  }

  /** Helper: play a single tone with smooth attack/decay envelope. */
  playTone({
    freqStart,
    freqEnd = freqStart,
    duration = 0.12,
    type = "sine",
    volume = 0.12,
    delay = 0,
  }) {
    const ctx = this.unlock();
    if (!ctx) return;

    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + duration);
    }

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(volume, now + Math.min(0.015, duration * 0.25));
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  /** Helper: short filtered noise burst for arcade impact punch. */
  playNoiseBurst(duration = 0.18, volume = 0.08, delay = 0) {
    const ctx = this.unlock();
    if (!ctx) return;

    const sampleCount = Math.floor(ctx.sampleRate * duration);
    const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / sampleCount);
    }

    const source = ctx.createBufferSource();
    source.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(900, ctx.currentTime + delay);
    filter.frequency.exponentialRampToValueAtTime(140, ctx.currentTime + delay + duration);

    const gain = ctx.createGain();
    const now = ctx.currentTime + delay;
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    source.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);

    source.start(now);
  }

  /** Upward bright neon arpeggio when starting a new game. */
  playStart() {
    const notes = [523.25, 659.25, 783.99, 1046.5]; // C5 E5 G5 C6
    notes.forEach((freq, idx) => {
      this.playTone({
        freqStart: freq,
        duration: 0.11,
        type: "triangle",
        volume: 0.11,
        delay: idx * 0.055,
      });
    });
  }

  /** Crisp juicy pickup chime that climbs subtly with combo count. */
  playEat(foodCount = 0) {
    const pitchBoost = Math.min(foodCount * 14, 240);
    this.playTone({
      freqStart: 420 + pitchBoost,
      freqEnd: 760 + pitchBoost,
      duration: 0.095,
      type: "sine",
      volume: 0.15,
    });
    this.playTone({
      freqStart: 840 + pitchBoost,
      freqEnd: 1180 + pitchBoost,
      duration: 0.11,
      type: "triangle",
      volume: 0.08,
      delay: 0.035,
    });
  }

  /** Subtle click for difficulty toggles or menu buttons. */
  playClick() {
    this.playTone({
      freqStart: 620,
      freqEnd: 480,
      duration: 0.045,
      type: "triangle",
      volume: 0.07,
    });
  }

  /** Soft descending tone on pause. */
  playPause() {
    this.playTone({ freqStart: 540, duration: 0.07, type: "sine", volume: 0.08 });
    this.playTone({ freqStart: 390, duration: 0.09, type: "sine", volume: 0.08, delay: 0.06 });
  }

  /** Soft rising tone on resume. */
  playResume() {
    this.playTone({ freqStart: 390, duration: 0.07, type: "sine", volume: 0.08 });
    this.playTone({ freqStart: 580, duration: 0.09, type: "sine", volume: 0.08, delay: 0.06 });
  }

  /** Classic arcade power-down + crunch when hitting wall or self. */
  playGameOver() {
    this.playNoiseBurst(0.18, 0.1);
    const descend = [330, 262, 196, 130.8];
    descend.forEach((freq, idx) => {
      this.playTone({
        freqStart: freq,
        freqEnd: freq * 0.86,
        duration: 0.16,
        type: "sawtooth",
        volume: 0.07,
        delay: idx * 0.075,
      });
    });
  }

  /** Celebratory synth flourish when setting a new high score. */
  playNewRecord() {
    const fanfare = [523.25, 659.25, 783.99, 1046.5, 1318.5];
    fanfare.forEach((freq, idx) => {
      this.playTone({
        freqStart: freq,
        duration: idx === fanfare.length - 1 ? 0.3 : 0.12,
        type: "triangle",
        volume: 0.1,
        delay: 0.22 + idx * 0.075,
      });
    });
  }
}

// ---------------------------------------------------------------------------
// 4. DOM References
// ---------------------------------------------------------------------------

const canvas = document.getElementById("gameCanvas");
const ctx = canvas.getContext("2d");
const boardFrame = document.getElementById("boardFrame");

// HUD Elements
const scoreCard = document.getElementById("scoreCard");
const scoreValueEl = document.getElementById("scoreValue");
const bestCard = document.getElementById("bestCard");
const highScoreValueEl = document.getElementById("highScoreValue");
const bestDiffTagEl = document.getElementById("bestDiffTag");
const speedValueEl = document.getElementById("speedValue");
const soundToggleBtn = document.getElementById("soundToggleBtn");
const soundLabelEl = document.getElementById("soundLabel");

// Overlays
const welcomeOverlay = document.getElementById("welcomeOverlay");
const pauseOverlay = document.getElementById("pauseOverlay");
const gameOverOverlay = document.getElementById("gameOverOverlay");

// Pause & Game Over Dynamic Fields
const pauseScoreValueEl = document.getElementById("pauseScoreValue");
const pauseLengthValueEl = document.getElementById("pauseLengthValue");
const gameOverTitleEl = document.getElementById("gameOverTitle");
const gameOverReasonEl = document.getElementById("gameOverReason");
const newRecordBannerEl = document.getElementById("newRecordBanner");
const finalScoreValueEl = document.getElementById("finalScoreValue");
const finalBestValueEl = document.getElementById("finalBestValue");
const finalDiffLabelEl = document.getElementById("finalDiffLabel");
const finalLengthValueEl = document.getElementById("finalLengthValue");

// Control Buttons
const startBtn = document.getElementById("startBtn");
const toolbarStartBtn = document.getElementById("toolbarStartBtn");
const pauseBtn = document.getElementById("pauseBtn");
const resumeBtn = document.getElementById("resumeBtn");
const restartBtn = document.getElementById("restartBtn");
const overlayResumeBtn = document.getElementById("overlayResumeBtn");
const overlayRestartBtn = document.getElementById("overlayRestartBtn");
const playAgainBtn = document.getElementById("playAgainBtn");

const difficultyButtons = document.querySelectorAll("[data-difficulty]");
const dpadButtons = document.querySelectorAll(".dpad-btn");

// ---------------------------------------------------------------------------
// 5. Game State Variables
// ---------------------------------------------------------------------------

const audio = new ArcadeAudio(loadMutedPreference());

const state = {
  // Game phase: "welcome" | "playing" | "paused" | "dying" | "gameover" | "victory"
  phase: "welcome",
  difficulty: loadSavedDifficulty(),
  highScores: loadHighScores(),

  score: 0,
  foodsEaten: 0,
  speed: DIFFICULTIES.medium.baseSpeed, // cells per second
  newRecordAchieved: false,
  endReason: "",

  // Snake segments stored head-first: [{ x, y }, ...]
  snake: [],
  prevSnake: [],
  direction: "right",
  directionQueue: [], // Buffers fast consecutive key presses cleanly

  // Food position in grid coords
  food: { x: 14, y: 10 },
  foodSpawnTime: 0,

  // Timing & animation state
  lastFrameTime: 0,
  elapsedTime: 0,
  moveAccumulator: 0, // Time elapsed since last grid step (seconds)
  deathTimer: 0,

  // Eye blinking & tongue animation timers
  blinkTimer: 2.8,
  isBlinking: false,
  tongueTimer: 1.8,
  tongueProgress: 0,

  // Visual juice arrays
  particles: [],
  rings: [],
  popups: [],

  // Board render dimensions (CSS pixels; canvas scaled by devicePixelRatio)
  boardPx: 540,
  cellPx: 27,

  // Touch swipe tracking
  touchStartX: null,
  touchStartY: null,
};

// ---------------------------------------------------------------------------
// 6. Canvas Sizing (High-DPI Crisp Rendering)
// ---------------------------------------------------------------------------

function resizeCanvas() {
  const rect = canvas.getBoundingClientRect();
  const cssSize = Math.max(240, Math.round(rect.width || 540));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  state.boardPx = cssSize;
  state.cellPx = cssSize / GRID_SIZE;

  const targetW = Math.round(cssSize * dpr);
  const targetH = Math.round(cssSize * dpr);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

// ---------------------------------------------------------------------------
// 7. Snake & Food Initialization
// ---------------------------------------------------------------------------

function createInitialSnake() {
  const startX = 6;
  const startY = Math.floor(GRID_SIZE / 2);
  const segments = [];
  for (let i = 0; i < INITIAL_SNAKE_LENGTH; i++) {
    segments.push({ x: startX - i, y: startY });
  }
  return segments;
}

function cloneSegments(segments) {
  return segments.map((seg) => ({ x: seg.x, y: seg.y }));
}

function spawnFood() {
  // Collect all unoccupied cells so spawning is guaranteed fast & never hangs
  const occupied = new Set(state.snake.map((seg) => `${seg.x},${seg.y}`));
  const freeCells = [];

  for (let y = 0; y < GRID_SIZE; y++) {
    for (let x = 0; x < GRID_SIZE; x++) {
      if (!occupied.has(`${x},${y}`)) {
        freeCells.push({ x, y });
      }
    }
  }

  if (freeCells.length === 0) {
    return null; // Player filled the entire board!
  }

  const chosen = freeCells[Math.floor(Math.random() * freeCells.length)];
  state.foodSpawnTime = state.elapsedTime;
  return chosen;
}

function resetWorld() {
  const preset = DIFFICULTIES[state.difficulty];
  state.score = 0;
  state.foodsEaten = 0;
  state.speed = preset.baseSpeed;
  state.newRecordAchieved = false;
  state.endReason = "";

  state.snake = createInitialSnake();
  state.prevSnake = cloneSegments(state.snake);
  state.direction = "right";
  state.directionQueue = [];
  state.moveAccumulator = 0;
  state.deathTimer = 0;

  state.particles = [];
  state.rings = [];
  state.popups = [];

  // Place initial food cleanly ahead of the snake for immediate readability
  if (state.phase === "welcome") {
    state.food = { x: 14, y: Math.floor(GRID_SIZE / 2) };
  } else {
    state.food = spawnFood() || { x: 14, y: Math.floor(GRID_SIZE / 2) };
  }

  updateHud();
}

// ---------------------------------------------------------------------------
// 8. UI & Overlay Synchronization
// ---------------------------------------------------------------------------

function updateSoundUi() {
  const isMuted = audio.muted;
  soundToggleBtn.classList.toggle("is-muted", isMuted);
  soundToggleBtn.setAttribute("aria-pressed", String(!isMuted));
  soundToggleBtn.title = isMuted ? "Sound Off (M)" : "Sound On (M)";
  soundLabelEl.textContent = isMuted ? "OFF" : "ON";
}

function updateDifficultyUi() {
  const preset = DIFFICULTIES[state.difficulty];
  difficultyButtons.forEach((btn) => {
    const active = btn.dataset.difficulty === state.difficulty;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-checked", String(active));
  });
  bestDiffTagEl.textContent = preset.shortLabel;
  highScoreValueEl.textContent = state.highScores[state.difficulty];
}

function updateHud() {
  const preset = DIFFICULTIES[state.difficulty];
  scoreValueEl.textContent = state.score;
  highScoreValueEl.textContent = state.highScores[state.difficulty];
  bestDiffTagEl.textContent = preset.shortLabel;

  const multiplier = (state.speed / preset.baseSpeed).toFixed(1);
  speedValueEl.textContent = `${multiplier}x`;

  bestCard.classList.toggle("is-new-record", state.newRecordAchieved && state.score > 0);
}

function triggerScoreBump() {
  scoreCard.classList.remove("is-bumped");
  // Force reflow so rapid consecutive eats re-trigger the bounce smoothly
  void scoreCard.offsetWidth;
  scoreCard.classList.add("is-bumped");
  setTimeout(() => scoreCard.classList.remove("is-bumped"), 180);
}

function triggerBoardPulse(className, durationMs = 220) {
  boardFrame.classList.remove(className);
  void boardFrame.offsetWidth;
  boardFrame.classList.add(className);
  setTimeout(() => boardFrame.classList.remove(className), durationMs);
}

function setOverlayVisibility(target) {
  welcomeOverlay.classList.toggle("overlay--visible", target === "welcome");
  welcomeOverlay.setAttribute("aria-hidden", String(target !== "welcome"));

  pauseOverlay.classList.toggle("overlay--visible", target === "pause");
  pauseOverlay.setAttribute("aria-hidden", String(target !== "pause"));

  const showGameOver = target === "gameover" || target === "victory";
  gameOverOverlay.classList.toggle("overlay--visible", showGameOver);
  gameOverOverlay.setAttribute("aria-hidden", String(!showGameOver));
}

function updateControlButtons() {
  const isPlaying = state.phase === "playing";
  const isPaused = state.phase === "paused";
  const isDying = state.phase === "dying";
  const isIdle = state.phase === "welcome" || state.phase === "gameover" || state.phase === "victory";

  // Toolbar Start button shown when waiting to start / after game ends
  toolbarStartBtn.hidden = !isIdle;
  toolbarStartBtn.disabled = false;

  // Pause shown during play (and disabled during brief crash animation)
  pauseBtn.hidden = isPaused || isIdle;
  pauseBtn.disabled = !isPlaying || isDying;

  // Resume shown strictly when paused
  resumeBtn.hidden = !isPaused;
  resumeBtn.disabled = !isPaused;

  // Restart is always available once a game has been started (or from Welcome too)
  restartBtn.disabled = isDying;

  // Frame glow while active
  boardFrame.classList.toggle("is-playing", isPlaying);
}

// ---------------------------------------------------------------------------
// 9. Game Lifecycle Controls (Start / Pause / Resume / Restart / Difficulty)
// ---------------------------------------------------------------------------

function startGame() {
  audio.unlock();
  state.phase = "playing";
  resetWorld();
  setOverlayVisibility(null);
  updateControlButtons();
  audio.playStart();

  // Welcome spark burst around the starting snake head
  const head = state.snake[0];
  spawnBurst((head.x + 0.5) * state.cellPx, (head.y + 0.5) * state.cellPx, "#0aff7f", 10, 85);
}

function pauseGame() {
  if (state.phase !== "playing") return;
  state.phase = "paused";
  pauseScoreValueEl.textContent = state.score;
  pauseLengthValueEl.textContent = state.snake.length;
  setOverlayVisibility("pause");
  updateControlButtons();
  audio.playPause();
}

function resumeGame() {
  if (state.phase !== "paused") return;
  state.phase = "playing";
  state.lastFrameTime = performance.now();
  setOverlayVisibility(null);
  updateControlButtons();
  audio.playResume();
}

function restartGame() {
  startGame();
}

function setDifficulty(diffKey, restartIfActive = true) {
  if (!DIFFICULTIES[diffKey]) return;
  if (state.difficulty === diffKey) return;

  state.difficulty = diffKey;
  saveDifficulty(diffKey);
  updateDifficultyUi();
  audio.playClick();

  if (state.phase === "welcome") {
    state.speed = DIFFICULTIES[diffKey].baseSpeed;
    updateHud();
  } else if (state.phase === "gameover" || state.phase === "victory") {
    // Update the displayed best score for the newly selected difficulty
    finalDiffLabelEl.textContent = DIFFICULTIES[diffKey].shortLabel;
    finalBestValueEl.textContent = state.highScores[diffKey];
    state.speed = DIFFICULTIES[diffKey].baseSpeed;
    updateHud();
  } else if (restartIfActive && (state.phase === "playing" || state.phase === "paused")) {
    restartGame();
  }
}

function finishGame(isVictory = false, reason = "") {
  const preset = DIFFICULTIES[state.difficulty];
  state.phase = isVictory ? "victory" : "gameover";
  state.endReason = reason;

  // Update Game Over / Victory UI
  gameOverTitleEl.textContent = isVictory ? "BOARD CLEARED!" : "GAME OVER";
  gameOverTitleEl.classList.toggle("overlay-title--danger", !isVictory);
  gameOverTitleEl.classList.toggle("overlay-title--victory", isVictory);
  gameOverReasonEl.textContent = reason;

  finalScoreValueEl.textContent = state.score;
  finalDiffLabelEl.textContent = preset.shortLabel;
  finalBestValueEl.textContent = state.highScores[state.difficulty];
  finalLengthValueEl.textContent = state.snake.length;
  newRecordBannerEl.hidden = !state.newRecordAchieved;

  setOverlayVisibility(isVictory ? "victory" : "gameover");
  updateControlButtons();

  if (state.newRecordAchieved || isVictory) {
    audio.playNewRecord();
  }
}

function triggerCrash(reason, impactX, impactY) {
  state.phase = "dying";
  state.deathTimer = 0.42;
  state.endReason = reason;

  updateControlButtons();
  audio.playGameOver();

  triggerBoardPulse("is-crash", 520);
  triggerBoardPulse("is-shaking", 340);

  const px = (impactX + 0.5) * state.cellPx;
  const py = (impactY + 0.5) * state.cellPx;
  spawnRing(px, py, "#ff2e4c", state.cellPx * 2.8);
  spawnBurst(px, py, "#ff2e4c", 22, 175);
  spawnBurst(px, py, "#ffbe2e", 10, 120);
}

// ---------------------------------------------------------------------------
// 10. Visual Effects (Particles, Shockwave Rings & Floating Score Popups)
// ---------------------------------------------------------------------------

function spawnBurst(x, y, color, count = 12, maxSpeed = 130) {
  for (let i = 0; i < count; i++) {
    const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.45;
    const speed = maxSpeed * (0.35 + Math.random() * 0.7);
    state.particles.push({
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      life: 0,
      maxLife: 0.36 + Math.random() * 0.28,
      radius: 2 + Math.random() * 2.6,
      color,
    });
  }
}

function spawnRing(x, y, color, targetRadius) {
  state.rings.push({
    x,
    y,
    color,
    radius: state.cellPx * 0.35,
    targetRadius,
    life: 0,
    maxLife: 0.42,
  });
}

function spawnPopup(x, y, text, color = "#0aff7f") {
  state.popups.push({
    x,
    y,
    text,
    color,
    life: 0,
    maxLife: 0.72,
  });
}

function updateEffects(dt) {
  for (let i = state.particles.length - 1; i >= 0; i--) {
    const p = state.particles[i];
    p.life += dt;
    if (p.life >= p.maxLife) {
      state.particles.splice(i, 1);
      continue;
    }
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vx *= 0.92;
    p.vy *= 0.92;
  }

  for (let i = state.rings.length - 1; i >= 0; i--) {
    const r = state.rings[i];
    r.life += dt;
    if (r.life >= r.maxLife) {
      state.rings.splice(i, 1);
      continue;
    }
    const t = r.life / r.maxLife;
    const ease = 1 - Math.pow(1 - t, 3);
    r.radius = state.cellPx * 0.35 + (r.targetRadius - state.cellPx * 0.35) * ease;
  }

  for (let i = state.popups.length - 1; i >= 0; i--) {
    const pop = state.popups[i];
    pop.life += dt;
    if (pop.life >= pop.maxLife) {
      state.popups.splice(i, 1);
      continue;
    }
    pop.y -= 34 * dt;
  }
}

// ---------------------------------------------------------------------------
// 11. Snake Steering (Buffered Queue prevents accidental 180° turns)
// ---------------------------------------------------------------------------

function queueDirection(newDir) {
  if (!DIRECTIONS[newDir]) return;
  if (state.phase !== "playing") return;

  // Compare against the last queued turn (or the active direction if queue is empty)
  const referenceDir = state.directionQueue.length > 0
    ? state.directionQueue[state.directionQueue.length - 1]
    : state.direction;

  if (newDir === referenceDir || newDir === OPPOSITE_DIR[referenceDir]) {
    return;
  }

  // Keep queue short so controls stay crisp and never feel laggy
  if (state.directionQueue.length < 3) {
    state.directionQueue.push(newDir);
  }
}

// ---------------------------------------------------------------------------
// 12. Fixed-Step Game Simulation
// ---------------------------------------------------------------------------

function stepSimulation() {
  // Save previous coordinates so renderer can smoothly interpolate movement
  state.prevSnake = cloneSegments(state.snake);

  // Pull next valid buffered turn if present
  if (state.directionQueue.length > 0) {
    state.direction = state.directionQueue.shift();
  }

  const move = DIRECTIONS[state.direction];
  const currentHead = state.snake[0];
  const nextHead = {
    x: currentHead.x + move.x,
    y: currentHead.y + move.y,
  };

  // 1) Wall collision check
  if (nextHead.x < 0 || nextHead.x >= GRID_SIZE || nextHead.y < 0 || nextHead.y >= GRID_SIZE) {
    triggerCrash("You hit the wall.", currentHead.x, currentHead.y);
    return;
  }

  // 2) Check whether snake eats the glowing red orb on this tile
  const willEat = state.food && nextHead.x === state.food.x && nextHead.y === state.food.y;

  // 3) Self collision check
  // Note: If not growing, the tail tip moves away this tick, so entering it is safe.
  const bodyToCheck = willEat ? state.snake : state.snake.slice(0, -1);
  const hitSelf = bodyToCheck.some((seg) => seg.x === nextHead.x && seg.y === nextHead.y);
  if (hitSelf) {
    triggerCrash("You ran into yourself.", nextHead.x, nextHead.y);
    return;
  }

  // 4) Advance the snake head
  state.snake.unshift(nextHead);

  if (willEat) {
    const preset = DIFFICULTIES[state.difficulty];
    state.foodsEaten += 1;
    state.score += preset.points;

    // Gradually increase speed up to the preset cap
    state.speed = Math.min(preset.maxSpeed, state.speed + preset.speedStep);

    // Check and persist high score
    if (state.score > state.highScores[state.difficulty]) {
      state.highScores[state.difficulty] = state.score;
      state.newRecordAchieved = true;
      saveHighScores(state.highScores);
    }

    // Play pickup sound & juicy visual effects
    audio.playEat(state.foodsEaten);
    triggerScoreBump();
    triggerBoardPulse("is-eat-pulse", 210);

    const fx = (nextHead.x + 0.5) * state.cellPx;
    const fy = (nextHead.y + 0.5) * state.cellPx;
    spawnRing(fx, fy, "#ff2e4c", state.cellPx * 2.1);
    spawnBurst(fx, fy, "#ff2e4c", 10, 130);
    spawnBurst(fx, fy, "#0aff7f", 7, 105);
    spawnPopup(fx, fy - state.cellPx * 0.4, `+${preset.points}`, "#ffda5e");

    // Duplicate last prev segment so the newly grown tail stays smoothly anchored
    const tailPrev = state.prevSnake[state.prevSnake.length - 1];
    state.prevSnake.push({ ...tailPrev });

    // Spawn next orb or celebrate full-board victory!
    const nextFood = spawnFood();
    if (!nextFood) {
      state.food = null;
      updateHud();
      finishGame(true, "Incredible! You filled the entire Neon Arena.");
      return;
    }
    state.food = nextFood;
    updateHud();
  } else {
    // Keep same length by dropping tail tip
    state.snake.pop();
  }
}

function updateSnakeAnimations(dt) {
  // Periodic blinking animation for expressive arcade eyes
  state.blinkTimer -= dt;
  if (state.blinkTimer <= 0) {
    state.isBlinking = !state.isBlinking;
    state.blinkTimer = state.isBlinking
      ? 0.11 // Blink closed duration
      : 2.6 + Math.random() * 2.4; // Open eyes duration
  }

  // Forked tongue flick — more frequent when close to food!
  let nearFood = false;
  if (state.food && state.snake.length > 0) {
    const head = state.snake[0];
    const dist = Math.hypot(head.x - state.food.x, head.y - state.food.y);
    nearFood = dist <= 3.6;
  }

  if (state.tongueProgress > 0) {
    state.tongueProgress = Math.max(0, state.tongueProgress - dt * 3.4);
  } else {
    state.tongueTimer -= dt * (nearFood ? 2.4 : 1);
    if (state.tongueTimer <= 0) {
      state.tongueProgress = 1;
      state.tongueTimer = 1.6 + Math.random() * 2.0;
    }
  }
}

// ---------------------------------------------------------------------------
// 13. Canvas Rendering (Board, Food Orb, Smooth Glowing Snake, Eyes, FX)
// ---------------------------------------------------------------------------

function drawBoardBackground(size, cell) {
  // Deep recessed arena gradient
  const bgGrad = ctx.createRadialGradient(
    size * 0.5, size * 0.5, size * 0.08,
    size * 0.5, size * 0.5, size * 0.72
  );
  bgGrad.addColorStop(0, "#0b1424");
  bgGrad.addColorStop(1, "#050912");
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, size, size);

  // Subtle checkerboard shading for effortless cell readability
  ctx.fillStyle = "rgba(120, 220, 255, 0.022)";
  for (let y = 0; y < GRID_SIZE; y++) {
    for (let x = 0; x < GRID_SIZE; x++) {
      if ((x + y) % 2 === 0) {
        ctx.fillRect(x * cell, y * cell, cell, cell);
      }
    }
  }

  // Ultra-crisp faint gridlines
  ctx.strokeStyle = "rgba(80, 210, 240, 0.048)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 1; i < GRID_SIZE; i++) {
    const pos = Math.round(i * cell) + 0.5;
    ctx.moveTo(pos, 0);
    ctx.lineTo(pos, size);
    ctx.moveTo(0, pos);
    ctx.lineTo(size, pos);
  }
  ctx.stroke();

  // Subtle glowing inner edge border to clearly mark walls
  ctx.strokeStyle = "rgba(10, 255, 127, 0.14)";
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, size - 2, size - 2);
}

function drawFood(cell, time) {
  if (!state.food) return;

  const cx = (state.food.x + 0.5) * cell;
  const cy = (state.food.y + 0.5) * cell;
  const age = Math.max(0, time - state.foodSpawnTime);
  const popScale = age < 0.25 ? 0.35 + 0.65 * (1 - Math.pow(1 - age / 0.25, 3)) : 1;
  const pulse = 1 + Math.sin(time * 5.2) * 0.08;
  const radius = cell * 0.34 * pulse * popScale;

  // Periodic expanding radar ring around food
  const rippleCycle = (time * 0.72) % 1;
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, cell * (0.34 + rippleCycle * 0.62), 0, Math.PI * 2);
  ctx.strokeStyle = `rgba(255, 46, 76, ${(1 - rippleCycle) * 0.38})`;
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.restore();

  // Wide outer ruby glow halo
  const haloGrad = ctx.createRadialGradient(cx, cy, radius * 0.2, cx, cy, cell * 0.92);
  haloGrad.addColorStop(0, "rgba(255, 41, 69, 0.52)");
  haloGrad.addColorStop(0.5, "rgba(255, 41, 69, 0.16)");
  haloGrad.addColorStop(1, "rgba(255, 41, 69, 0)");
  ctx.fillStyle = haloGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, cell * 0.92, 0, Math.PI * 2);
  ctx.fill();

  // Glossy glowing red orb core
  const coreGrad = ctx.createRadialGradient(
    cx - radius * 0.32, cy - radius * 0.32, radius * 0.1,
    cx, cy, radius
  );
  coreGrad.addColorStop(0, "#ffd4da");
  coreGrad.addColorStop(0.28, "#ff5b73");
  coreGrad.addColorStop(0.7, "#ff1e42");
  coreGrad.addColorStop(1, "#9b0622");

  ctx.save();
  ctx.shadowColor = "rgba(255, 36, 70, 0.9)";
  ctx.shadowBlur = cell * 0.6;
  ctx.fillStyle = coreGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Tiny crisp specular highlight reflection
  ctx.fillStyle = "rgba(255, 255, 255, 0.72)";
  ctx.beginPath();
  ctx.ellipse(
    cx - radius * 0.32,
    cy - radius * 0.32,
    radius * 0.24,
    radius * 0.14,
    -Math.PI / 4,
    0,
    Math.PI * 2
  );
  ctx.fill();

  // Little glowing emerald leaf accent on top of the apple orb
  ctx.save();
  ctx.translate(cx, cy - radius * 0.9);
  ctx.fillStyle = "#2eff92";
  ctx.shadowColor = "#0aff7f";
  ctx.shadowBlur = 6;
  ctx.beginPath();
  ctx.ellipse(radius * 0.24, -radius * 0.12, radius * 0.28, radius * 0.14, -0.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/**
 * Compute smoothly interpolated pixel points for every snake segment
 * between the previous grid tick and the current grid tick.
 */
function getInterpolatedPoints(alpha, cell) {
  const pts = [];
  const count = state.snake.length;
  for (let i = 0; i < count; i++) {
    const curr = state.snake[i];
    const prev = state.prevSnake[i] || curr;
    const x = (prev.x + (curr.x - prev.x) * alpha + 0.5) * cell;
    const y = (prev.y + (curr.y - prev.y) * alpha + 0.5) * cell;
    pts.push({ x, y });
  }
  return pts;
}

function traceSnakePath(points) {
  ctx.beginPath();
  ctx.moveTo(points[points.length - 1].x, points[points.length - 1].y);
  for (let i = points.length - 2; i >= 0; i--) {
    ctx.lineTo(points[i].x, points[i].y);
  }
}

function drawSnake(cell, alpha, time) {
  if (state.snake.length === 0) return;

  const isDead = state.phase === "dying" || state.phase === "gameover";
  const points = getInterpolatedPoints(isDead ? 1 : alpha, cell);
  const head = points[0];
  const tail = points[points.length - 1];
  const bodyWidth = cell * 0.72;

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  // 1) Soft outer neon halo pass
  ctx.shadowColor = isDead ? "rgba(255, 58, 92, 0.7)" : "rgba(10, 255, 127, 0.65)";
  ctx.shadowBlur = cell * 0.65;
  ctx.strokeStyle = isDead ? "rgba(255, 58, 92, 0.28)" : "rgba(10, 255, 127, 0.24)";
  ctx.lineWidth = bodyWidth + cell * 0.14;
  traceSnakePath(points);
  ctx.stroke();

  // 2) Core emerald-to-teal body gradient pass
  const bodyGrad = ctx.createLinearGradient(head.x, head.y, tail.x, tail.y);
  if (isDead) {
    bodyGrad.addColorStop(0, "#ff4d6d");
    bodyGrad.addColorStop(0.5, "#c9184a");
    bodyGrad.addColorStop(1, "#6f102c");
  } else {
    bodyGrad.addColorStop(0, "#4dffaa");
    bodyGrad.addColorStop(0.35, "#0aff7f");
    bodyGrad.addColorStop(1, "#008f5a");
  }

  ctx.shadowBlur = cell * 0.28;
  ctx.strokeStyle = bodyGrad;
  ctx.lineWidth = bodyWidth;
  traceSnakePath(points);
  ctx.stroke();

  // 3) Sleek dorsal neon highlight strip running down the snake's back
  ctx.shadowBlur = 0;
  ctx.strokeStyle = isDead ? "rgba(255, 200, 210, 0.24)" : "rgba(220, 255, 236, 0.34)";
  ctx.lineWidth = bodyWidth * 0.28;
  traceSnakePath(points);
  ctx.stroke();

  // 4) Subtle glowing chevron scale dots along body segments for stylish texture
  if (points.length > 2) {
    for (let i = 1; i < points.length - 1; i++) {
      const p = points[i];
      const pulse = 0.22 + 0.12 * Math.sin(time * 4 - i * 0.65);
      ctx.fillStyle = isDead
        ? `rgba(255, 220, 228, ${pulse * 0.5})`
        : `rgba(4, 34, 18, ${pulse})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, cell * 0.09, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.restore();

  // 5) Draw sculpted head, forked tongue & animated eyes
  drawSnakeHead(head, cell, isDead, time);
}

function drawSnakeHead(head, cell, isDead, time) {
  const dirInfo = DIRECTIONS[state.direction];
  const angle = dirInfo.angle;
  const headRadius = cell * 0.43;

  ctx.save();
  ctx.translate(head.x, head.y);
  ctx.rotate(angle);

  // Animated forked red tongue flicking forward
  if (!isDead && state.tongueProgress > 0) {
    const ext = Math.sin(state.tongueProgress * Math.PI) * cell * 0.38;
    const tipX = headRadius + ext;
    const forkLen = cell * 0.11;
    const wiggle = Math.sin(time * 48) * cell * 0.03;

    ctx.strokeStyle = "#ff2945";
    ctx.lineWidth = Math.max(1.8, cell * 0.065);
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(headRadius * 0.55, 0);
    ctx.lineTo(tipX, wiggle);
    ctx.moveTo(tipX, wiggle);
    ctx.lineTo(tipX + forkLen, wiggle - forkLen * 0.75);
    ctx.moveTo(tipX, wiggle);
    ctx.lineTo(tipX + forkLen, wiggle + forkLen * 0.75);
    ctx.stroke();
  }

  // Sculpted glowing rounded head
  const headGrad = ctx.createRadialGradient(
    headRadius * 0.2, -headRadius * 0.2, headRadius * 0.1,
    0, 0, headRadius * 1.1
  );
  if (isDead) {
    headGrad.addColorStop(0, "#ff8fa3");
    headGrad.addColorStop(0.55, "#ff3355");
    headGrad.addColorStop(1, "#a4133c");
  } else {
    headGrad.addColorStop(0, "#9cffcc");
    headGrad.addColorStop(0.5, "#19ff8c");
    headGrad.addColorStop(1, "#00a859");
  }

  ctx.shadowColor = isDead ? "rgba(255, 48, 86, 0.75)" : "rgba(10, 255, 127, 0.85)";
  ctx.shadowBlur = cell * 0.45;
  ctx.fillStyle = headGrad;
  ctx.beginPath();
  ctx.ellipse(cell * 0.05, 0, headRadius * 1.08, headRadius * 0.94, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;

  // Compute subtle pupil look direction toward the red food orb (in head-local space)
  let lookX = 1;
  let lookY = 0;
  if (state.food) {
    const fx = (state.food.x + 0.5) * cell - head.x;
    const fy = (state.food.y + 0.5) * cell - head.y;
    const dist = Math.hypot(fx, fy) || 1;
    // Rotate world vector into head-local coordinates
    const cos = Math.cos(-angle);
    const sin = Math.sin(-angle);
    lookX = (fx * cos - fy * sin) / dist;
    lookY = (fx * sin + fy * cos) / dist;
  }

  // Draw left & right animated eyes
  const eyeOffsetX = cell * 0.16;
  const eyeOffsetY = cell * 0.21;
  const eyeRadius = cell * 0.125;

  [-1, 1].forEach((side) => {
    const ex = eyeOffsetX;
    const ey = side * eyeOffsetY;

    if (isDead) {
      // Dizzy "X" arcade eyes on crash
      ctx.strokeStyle = "#1a040a";
      ctx.lineWidth = Math.max(1.8, cell * 0.065);
      ctx.lineCap = "round";
      const r = eyeRadius * 0.8;
      ctx.beginPath();
      ctx.moveTo(ex - r, ey - r);
      ctx.lineTo(ex + r, ey + r);
      ctx.moveTo(ex + r, ey - r);
      ctx.lineTo(ex - r, ey + r);
      ctx.stroke();
      return;
    }

    if (state.isBlinking) {
      // Closed sleepy eyelid line during blink frame
      ctx.strokeStyle = "#042514";
      ctx.lineWidth = Math.max(1.8, cell * 0.06);
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(ex - eyeRadius * 0.7, ey);
      ctx.lineTo(ex + eyeRadius * 0.7, ey);
      ctx.stroke();
      return;
    }

    // Crisp bright eye sclera
    ctx.fillStyle = "#f4fff9";
    ctx.beginPath();
    ctx.arc(ex, ey, eyeRadius, 0, Math.PI * 2);
    ctx.fill();

    // Pupil tracking the food orb
    const pupilOffset = eyeRadius * 0.36;
    const px = ex + lookX * pupilOffset;
    const py = ey + lookY * pupilOffset;
    ctx.fillStyle = "#051a0f";
    ctx.beginPath();
    ctx.arc(px, py, eyeRadius * 0.56, 0, Math.PI * 2);
    ctx.fill();

    // Tiny glossy glint inside the pupil
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(px - eyeRadius * 0.16, py - eyeRadius * 0.16, eyeRadius * 0.2, 0, Math.PI * 2);
    ctx.fill();
  });

  ctx.restore();
}

function drawEffects() {
  // Shockwave rings
  state.rings.forEach((r) => {
    const t = r.life / r.maxLife;
    ctx.save();
    ctx.globalAlpha = Math.max(0, (1 - t) * 0.75);
    ctx.strokeStyle = r.color;
    ctx.lineWidth = Math.max(1, 3 * (1 - t));
    ctx.beginPath();
    ctx.arc(r.x, r.y, r.radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  });

  // Glowing burst particles
  state.particles.forEach((p) => {
    const t = p.life / p.maxLife;
    ctx.save();
    ctx.globalAlpha = Math.max(0, 1 - t);
    ctx.fillStyle = p.color;
    ctx.shadowColor = p.color;
    ctx.shadowBlur = 8;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.radius * (1 - t * 0.5), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  });

  // Floating score popups (+10 / +15 / +25)
  state.popups.forEach((pop) => {
    const t = pop.life / pop.maxLife;
    ctx.save();
    ctx.globalAlpha = Math.max(0, 1 - Math.pow(t, 1.8));
    ctx.font = `800 ${Math.round(state.cellPx * 0.56)}px ${getComputedStyle(document.body).fontFamily}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = pop.color;
    ctx.shadowColor = "rgba(0, 0, 0, 0.85)";
    ctx.shadowBlur = 6;
    ctx.fillText(pop.text, pop.x, pop.y);
    ctx.restore();
  });
}

function render(alpha) {
  const size = state.boardPx;
  const cell = state.cellPx;

  drawBoardBackground(size, cell);
  drawFood(cell, state.elapsedTime);
  drawSnake(cell, alpha, state.elapsedTime);
  drawEffects();
}

// ---------------------------------------------------------------------------
// 14. Main Animation Loop (requestAnimationFrame)
// ---------------------------------------------------------------------------

function gameLoop(now) {
  if (!state.lastFrameTime) {
    state.lastFrameTime = now;
  }

  // Clamp dt to 50ms max so tab-switching never causes huge jumps
  const dt = Math.min(0.05, Math.max(0, (now - state.lastFrameTime) / 1000));
  state.lastFrameTime = now;
  state.elapsedTime += dt;

  // Keep subtle eye blinking, tongue flicking, and particles alive
  updateSnakeAnimations(dt);
  updateEffects(dt);

  let alpha = 1;

  if (state.phase === "playing") {
    const stepInterval = 1 / state.speed;
    state.moveAccumulator += dt;

    // Advance grid simulation cleanly even on slower displays
    while (state.moveAccumulator >= stepInterval && state.phase === "playing") {
      state.moveAccumulator -= stepInterval;
      stepSimulation();
    }

    alpha = state.phase === "playing"
      ? Math.min(1, state.moveAccumulator / stepInterval)
      : 1;
  } else if (state.phase === "dying") {
    state.deathTimer -= dt;
    if (state.deathTimer <= 0) {
      finishGame(false, state.endReason);
    }
  } else if (state.phase === "paused") {
    // Freeze snake exactly where it was paused
    const stepInterval = 1 / state.speed;
    alpha = Math.min(1, state.moveAccumulator / stepInterval);
  }

  render(alpha);
  requestAnimationFrame(gameLoop);
}

// ---------------------------------------------------------------------------
// 15. Event Listeners (Keyboard, Buttons, Touch D-Pad & Swipe Gestures)
// ---------------------------------------------------------------------------

// Keyboard controls
window.addEventListener("keydown", (event) => {
  const key = event.key.toLowerCase();

  // Prevent arrow keys & spacebar from scrolling the browser window
  if (["arrowup", "arrowdown", "arrowleft", "arrowright", " "].includes(key)) {
    event.preventDefault();
  }

  // Quick audio unlock on first key press
  if (["arrowup", "arrowdown", "arrowleft", "arrowright", "w", "a", "s", "d", " ", "enter"].includes(key)) {
    audio.unlock();
  }

  // Direction mapping (Arrow keys + WASD)
  const dirMap = {
    arrowup: "up",
    w: "up",
    arrowdown: "down",
    s: "down",
    arrowleft: "left",
    a: "left",
    arrowright: "right",
    d: "right",
  };

  if (dirMap[key]) {
    queueDirection(dirMap[key]);
    return;
  }

  // Space / Enter / P / R / M shortcuts
  if (key === " " || key === "p") {
    if (state.phase === "playing") {
      pauseGame();
    } else if (state.phase === "paused") {
      resumeGame();
    } else if (key === " " && (state.phase === "welcome" || state.phase === "gameover" || state.phase === "victory")) {
      startGame();
    }
    return;
  }

  if (key === "enter" && (state.phase === "welcome" || state.phase === "gameover" || state.phase === "victory")) {
    startGame();
    return;
  }

  if (key === "r" && state.phase !== "dying") {
    restartGame();
    return;
  }

  if (key === "m") {
    toggleSound();
  }
});

// Sound ON/OFF toggle
function toggleSound() {
  audio.setMuted(!audio.muted);
  updateSoundUi();
  if (!audio.muted) {
    audio.playClick();
  }
}

soundToggleBtn.addEventListener("click", toggleSound);

// Primary Action Buttons
startBtn.addEventListener("click", startGame);
toolbarStartBtn.addEventListener("click", startGame);
pauseBtn.addEventListener("click", pauseGame);
resumeBtn.addEventListener("click", resumeGame);
overlayResumeBtn.addEventListener("click", resumeGame);
restartBtn.addEventListener("click", restartGame);
overlayRestartBtn.addEventListener("click", restartGame);
playAgainBtn.addEventListener("click", restartGame);

// Difficulty Selection Buttons (Welcome overlay, Game Over overlay, Control bar)
difficultyButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    setDifficulty(btn.dataset.difficulty, true);
  });
});

// Mobile / Tablet Touch D-Pad Buttons (instant zero-delay pointerdown)
dpadButtons.forEach((btn) => {
  const dir = btn.dataset.dir;

  btn.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    audio.unlock();
    btn.classList.add("is-pressed");
    queueDirection(dir);
  });

  const release = () => btn.classList.remove("is-pressed");
  btn.addEventListener("pointerup", release);
  btn.addEventListener("pointercancel", release);
  btn.addEventListener("pointerleave", release);
});

// Direct Swipe Gestures on the Game Canvas
canvas.addEventListener(
  "touchstart",
  (event) => {
    if (event.touches.length !== 1) return;
    audio.unlock();
    const touch = event.touches[0];
    state.touchStartX = touch.clientX;
    state.touchStartY = touch.clientY;
  },
  { passive: true }
);

canvas.addEventListener(
  "touchmove",
  (event) => {
    if (state.phase === "playing") {
      event.preventDefault();
    }
    if (state.touchStartX === null || state.touchStartY === null || event.touches.length !== 1) {
      return;
    }

    const touch = event.touches[0];
    const dx = touch.clientX - state.touchStartX;
    const dy = touch.clientY - state.touchStartY;
    const minSwipePx = 22;

    if (Math.hypot(dx, dy) < minSwipePx) return;

    if (Math.abs(dx) > Math.abs(dy)) {
      queueDirection(dx > 0 ? "right" : "left");
    } else {
      queueDirection(dy > 0 ? "down" : "up");
    }

    // Reset start anchor so continuous swiping steers smoothly around corners
    state.touchStartX = touch.clientX;
    state.touchStartY = touch.clientY;
  },
  { passive: false }
);

canvas.addEventListener(
  "touchend",
  () => {
    state.touchStartX = null;
    state.touchStartY = null;
  },
  { passive: true }
);

// Automatically pause if user switches browser tabs while actively playing
document.addEventListener("visibilitychange", () => {
  if (document.hidden && state.phase === "playing") {
    pauseGame();
  }
});

// Resize listener to keep canvas razor-sharp on orientation change / resize
window.addEventListener("resize", resizeCanvas);

// ---------------------------------------------------------------------------
// 16. Boot Application
// ---------------------------------------------------------------------------

function init() {
  resizeCanvas();
  updateSoundUi();
  updateDifficultyUi();
  resetWorld();
  setOverlayVisibility("welcome");
  updateControlButtons();
  requestAnimationFrame(gameLoop);
}

init();
