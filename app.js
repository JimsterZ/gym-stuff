import { PROGRAMS } from "./data/workouts.js";

const STORAGE_PREFIX = "gym-stuff:session:v1";
const ACTIVE_PROGRAM_KEY = "gym-stuff:active-program:v1";
const PREFS_KEY = "gym-stuff:prefs:v1";
const TIMER_KEY = "gym-stuff:timer:v1";
const TIMER_STALE_MS = 60 * 60 * 1000;
const ROLLOVER_TOAST_TIMEOUT_MS = 12000;
const STORAGE_WARNING_TIMEOUT_MS = 8000;
const RESET_CONFIRM_TIMEOUT_MS = 4000;
const COPY_FEEDBACK_TIMEOUT_MS = 2000;
const UNDO_TOAST_TIMEOUT_MS = 6000;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

let activeProgram = resolveInitialProgram();

const elements = {
  programSwitcher: document.getElementById("program-switcher"),
  title: document.getElementById("workout-title"),
  subtitle: document.getElementById("workout-subtitle"),
  sessionDuration: document.getElementById("session-duration"),
  sessionRestGuide: document.getElementById("session-rest-guide"),
  setsCounter: document.getElementById("sets-counter"),
  setsOptionalPill: document.getElementById("sets-optional-pill"),
  sessionDateBtn: document.getElementById("session-date-btn"),
  sessionDate: document.getElementById("session-date"),
  progressTrack: document.getElementById("progress-track"),
  progressFill: document.getElementById("progress-fill"),
  completionBanner: document.getElementById("completion-banner"),
  completionBannerDetail: document.getElementById("completion-banner-detail"),
  heroCopyCheckinBtn: document.getElementById("hero-copy-checkin-btn"),
  filterAllBtn: document.getElementById("filter-all-btn"),
  filterRemainingBtn: document.getElementById("filter-remaining-btn"),
  quickJumpStrip: document.getElementById("quick-jump-strip"),
  exerciseList: document.getElementById("exercise-list"),
  toastRegion: document.getElementById("toast-region"),
  srAnnouncer: document.getElementById("sr-announcer"),
  bottomDock: document.getElementById("bottom-dock"),
  restBanner: document.getElementById("rest-banner"),
  restProgressFill: document.getElementById("rest-progress-fill"),
  restTime: document.getElementById("rest-time"),
  restLabel: document.getElementById("rest-label"),
  restSoundToggle: document.getElementById("rest-sound-toggle"),
  restMinus: document.getElementById("rest-minus"),
  restPlus: document.getElementById("rest-plus"),
  restDismiss: document.getElementById("rest-dismiss"),
  copyCheckinBtn: document.getElementById("copy-checkin-btn"),
  historyBtn: document.getElementById("history-btn"),
  resetTodayBtn: document.getElementById("reset-today-btn"),
  historyDialog: document.getElementById("history-dialog"),
  historyCloseBtn: document.getElementById("history-close-btn"),
  dialogTabCheckin: document.getElementById("dialog-tab-checkin"),
  dialogTabCalendar: document.getElementById("dialog-tab-calendar"),
  dialogTabHistory: document.getElementById("dialog-tab-history"),
  dialogFeedback: document.getElementById("dialog-feedback"),
  dialogPanelCheckin: document.getElementById("dialog-panel-checkin"),
  dialogPanelCalendar: document.getElementById("dialog-panel-calendar"),
  dialogPanelHistory: document.getElementById("dialog-panel-history"),
  checkinPreview: document.getElementById("checkin-preview"),
  dialogCopyBtn: document.getElementById("dialog-copy-btn"),
  dialogShareBtn: document.getElementById("dialog-share-btn"),
  calendarPrevBtn: document.getElementById("calendar-prev-btn"),
  calendarNextBtn: document.getElementById("calendar-next-btn"),
  calendarTodayBtn: document.getElementById("calendar-today-btn"),
  calendarMonthLabel: document.getElementById("calendar-month-label"),
  calendarMonthStats: document.getElementById("calendar-month-stats"),
  calendarGrid: document.getElementById("calendar-grid"),
  calendarDayDetail: document.getElementById("calendar-day-detail"),
  historyList: document.getElementById("history-list"),
  exportJsonBtn: document.getElementById("export-json-btn"),
  importJsonBtn: document.getElementById("import-json-btn"),
  importJsonFile: document.getElementById("import-json-file"),
};

let currentDateKey = getLocalDateKey();
let prefs = loadPrefs();
let { session, prior } = loadSession();
let timer = { status: "idle" };
let timerIntervalId = null;
let lastCountdownBeepSec = null;
let storageWarningShown = false;
let pendingRolloverKey = null;
const expandedVideos = new Set();
let exerciseFilter = "all";
const hiddenCompletedInFilter = new Set();
let resetArmed = false;
let resetTimeoutId = null;
let copyTimeoutId = null;
let audioCtx = null;
let lastFocusedBeforeDialog = null;
let calendarYear = Number(currentDateKey.slice(0, 4));
let calendarMonth = Number(currentDateKey.slice(5, 7)) - 1;
let selectedCalendarDateKey = currentDateKey;

function prefersReducedMotion() {
  return Boolean(
    window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isValidDateKey(dateKey) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return false;
  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  return (
    dt.getFullYear() === y &&
    dt.getMonth() === m - 1 &&
    dt.getDate() === d
  );
}

function formatFriendlyDate(dateKey) {
  if (!isValidDateKey(dateKey)) return dateKey;
  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  try {
    return new Intl.DateTimeFormat(undefined, {
      weekday: "short",
      month: "short",
      day: "numeric",
    }).format(dt);
  } catch {
    return dateKey;
  }
}

function findProgramById(candidateId) {
  if (typeof candidateId !== "string") return null;
  const normalized = candidateId.trim().toLowerCase();
  if (!normalized) return null;
  return PROGRAMS.find((item) => item.id.toLowerCase() === normalized) || null;
}

function resolveInitialProgram() {
  const params = new URLSearchParams(window.location.search);
  const queryId = params.get("program") || params.get("workout");
  const fromQuery = findProgramById(queryId);
  if (fromQuery) return fromQuery;

  const hashId = window.location.hash.replace(/^#/, "");
  const fromHash = findProgramById(hashId);
  if (fromHash) return fromHash;

  try {
    const savedId = window.localStorage.getItem(ACTIVE_PROGRAM_KEY);
    const fromStorage = findProgramById(savedId);
    if (fromStorage) return fromStorage;
  } catch {
  }

  return PROGRAMS[0];
}

function getLocalDateKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function getStorageKey(programId, dateKey) {
  return `${STORAGE_PREFIX}:${programId}:${dateKey}`;
}

function parseSessionKey(key) {
  if (!key.startsWith(`${STORAGE_PREFIX}:`)) return null;
  const [id, dateKey] = key.slice(STORAGE_PREFIX.length + 1).split(":");
  const program = findProgramById(id);
  if (!program || !isValidDateKey(dateKey) || key !== getStorageKey(program.id, dateKey)) {
    return null;
  }
  return { program, dateKey };
}

function warnStorageFailure() {
  if (storageWarningShown) return;
  storageWarningShown = true;
  showToast(
    "Couldn't save to browser storage (full or disabled). Changes may not persist after reload.",
    { durationMs: STORAGE_WARNING_TIMEOUT_MS, id: "storage-warning" },
  );
}

function safeSetItem(key, value) {
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    warnStorageFailure();
    return false;
  }
}

function safeRemoveItem(key) {
  try {
    window.localStorage.removeItem(key);
  } catch {
    warnStorageFailure();
  }
}

function loadPrefs() {
  try {
    return sanitizePrefs(JSON.parse(window.localStorage.getItem(PREFS_KEY)));
  } catch {
    return sanitizePrefs(null);
  }
}

function sanitizePrefs(parsed) {
  if (!isPlainObject(parsed)) return { soundEnabled: true, collapsed: Object.create(null) };
  const soundEnabled =
    typeof parsed.soundEnabled === "boolean" ? parsed.soundEnabled : true;
  const collapsed = Object.create(null);
  if (isPlainObject(parsed.collapsed)) {
    const keys = Object.keys(parsed.collapsed)
      .filter((key) => !FORBIDDEN_KEYS.has(key))
      .slice(-10);
    for (const key of keys) {
      const list = parsed.collapsed[key];
      if (Array.isArray(list)) {
        collapsed[key] = list.filter((id) => typeof id === "string").slice(0, 30);
      }
    }
  }
  return { soundEnabled, collapsed };
}

function savePrefs() {
  prefs = sanitizePrefs(prefs);
  safeSetItem(PREFS_KEY, JSON.stringify(prefs));
}

function getCollapsedKey(programId = activeProgram.id, dateKey = currentDateKey) {
  return `${programId}:${dateKey}`;
}

function getCollapsedIds(programId = activeProgram.id, dateKey = currentDateKey) {
  const list = prefs.collapsed[getCollapsedKey(programId, dateKey)];
  return Array.isArray(list) ? list.slice() : [];
}

function setCollapsedIds(ids, programId = activeProgram.id, dateKey = currentDateKey) {
  const key = getCollapsedKey(programId, dateKey);
  if (Array.isArray(ids) && ids.length > 0) {
    prefs.collapsed[key] = ids.slice(0, 30);
  } else {
    delete prefs.collapsed[key];
  }
  savePrefs();
}

function isExerciseCollapsed(exerciseId) {
  const list = prefs.collapsed[getCollapsedKey()];
  return Array.isArray(list) && list.includes(exerciseId);
}

function setExerciseCollapsed(exerciseId, collapsed) {
  const next = new Set(getCollapsedIds());
  if (collapsed) next.add(exerciseId);
  else next.delete(exerciseId);
  setCollapsedIds([...next]);
}

function roundWeight(value) {
  return Math.round(value * 100) / 100;
}

function formatWeight(value) {
  return Number.isInteger(value) ? String(value) : String(roundWeight(value));
}

function createDefaultExerciseState(exercise) {
  return {
    weightKg: exercise.defaultWeightKg,
    sets: Array.from({ length: exercise.targetSets }, () => false),
    reps: Array.from({ length: exercise.targetSets }, () => null),
    note: "",
    videoMode: "primary",
  };
}

function createDefaultSession(targetProgram) {
  const exercises = {};
  for (const exercise of targetProgram.exercises) {
    exercises[exercise.id] = createDefaultExerciseState(exercise);
  }
  return {
    exercises,
    startedAt: null,
    completedAt: null,
  };
}

function sanitizeIsoTimestamp(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

function sanitizeRep(value) {
  return Number.isInteger(value) && value >= 0 && value <= 100 ? value : null;
}

function sanitizeSession(raw, targetProgram) {
  const defaults = createDefaultSession(targetProgram);
  if (!isPlainObject(raw)) {
    return defaults;
  }

  defaults.startedAt = sanitizeIsoTimestamp(raw.startedAt);
  defaults.completedAt = sanitizeIsoTimestamp(raw.completedAt);

  const rawExercises = isPlainObject(raw.exercises) ? raw.exercises : {};

  for (const exercise of targetProgram.exercises) {
    const candidate = rawExercises[exercise.id];
    if (!isPlainObject(candidate)) {
      continue;
    }

    const weightValid =
      typeof candidate.weightKg === "number" &&
      Number.isFinite(candidate.weightKg) &&
      candidate.weightKg >= 0 &&
      candidate.weightKg <= 1000;

    const rawSets = Array.isArray(candidate.sets) ? candidate.sets : [];
    const sets = Array.from({ length: exercise.targetSets }, (_, idx) =>
      Boolean(rawSets[idx]),
    );

    const note =
      typeof candidate.note === "string" ? candidate.note.slice(0, 500) : "";

    const videoMode =
      exercise.altVideo && candidate.videoMode === "alt" ? "alt" : "primary";

    defaults.exercises[exercise.id] = {
      weightKg: weightValid
        ? roundWeight(candidate.weightKg)
        : exercise.defaultWeightKg,
      sets,
      reps: sets.map((done, idx) =>
        done && Array.isArray(candidate.reps) ? sanitizeRep(candidate.reps[idx]) : null,
      ),
      note,
      videoMode,
    };
  }

  return defaults;
}

function readStoredSessionOnly(targetProgram, dateKey) {
  try {
    const raw = window.localStorage.getItem(getStorageKey(targetProgram.id, dateKey));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return isPlainObject(parsed) ? sanitizeSession(parsed, targetProgram) : null;
  } catch {
    return null;
  }
}

/**
 * Most recent stored session for `targetProgram` strictly before `beforeDateKey`
 * that has at least one logged set (core or optional). Empty or reset-only days
 * are skipped so they never wipe out earlier calibrated weights.
 * @returns {{ dateKey: string, session: object } | null}
 */
function findPriorSessionCalibration(targetProgram, beforeDateKey) {
  const candidates = [];
  try {
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (!key) continue;
      const target = parseSessionKey(key);
      if (target?.program === targetProgram && target.dateKey < beforeDateKey) {
        candidates.push(target.dateKey);
      }
    }
  } catch {
    return null;
  }

  candidates.sort().reverse();
  for (const dateKey of candidates) {
    const session = readStoredSessionOnly(targetProgram, dateKey);
    if (!session) continue;
    const { done, optDone } = countSets(targetProgram, session);
    if (done + optDone > 0) return { dateKey, session };
  }
  return null;
}

function loadSession() {
  const prior = findPriorSessionCalibration(activeProgram, currentDateKey);
  const stored = readStoredSessionOnly(activeProgram, currentDateKey);
  if (stored) return { session: stored, prior };

  const session = createDefaultSession(activeProgram);
  if (prior) {
    for (const exercise of activeProgram.exercises) {
      const previous = prior.session.exercises[exercise.id];
      session.exercises[exercise.id].weightKg = previous.weightKg;
      session.exercises[exercise.id].videoMode = previous.videoMode;
    }
  }
  return { session, prior };
}

function syncSessionLifecycleTimestamps(targetProgram = activeProgram, targetSession = session) {
  const { done, total, optDone } = countSets(targetProgram, targetSession);
  const anySetDone = done + optDone > 0;
  const allCoreDone = total > 0 && done === total;
  const nowIso = new Date().toISOString();

  if (anySetDone) {
    if (!targetSession.startedAt) {
      targetSession.startedAt = nowIso;
    }
  } else {
    targetSession.startedAt = null;
  }

  if (allCoreDone) {
    if (!targetSession.completedAt) {
      targetSession.completedAt = nowIso;
    }
  } else {
    targetSession.completedAt = null;
  }
}

function saveSession() {
  syncSessionLifecycleTimestamps(activeProgram, session);
  safeSetItem(getStorageKey(activeProgram.id, currentDateKey), JSON.stringify(session));
}

function cloneSessionData(data) {
  try {
    return JSON.parse(JSON.stringify(data));
  } catch {
    return createDefaultSession(activeProgram);
  }
}

function countSets(targetProgram = activeProgram, targetSession = session) {
  let done = 0;
  let total = 0;
  let optDone = 0;
  let optTotal = 0;

  for (const exercise of targetProgram.exercises) {
    const exState = targetSession.exercises[exercise.id];
    const exDone = exState ? exState.sets.filter(Boolean).length : 0;
    if (exercise.optional) {
      optTotal += exercise.targetSets;
      optDone += exDone;
    } else {
      total += exercise.targetSets;
      done += exDone;
    }
  }
  return { done, total, optDone, optTotal };
}

function isExerciseComplete(exercise, targetSession = session) {
  const exState = targetSession.exercises[exercise.id];
  return Boolean(exState) && exState.sets.every(Boolean);
}

function getNextUpExerciseId() {
  for (const exercise of activeProgram.exercises) {
    if (!exercise.optional && !isExerciseComplete(exercise)) {
      return exercise.id;
    }
  }
  return null;
}

function getExerciseUnitHint(exercise) {
  const cueText = Array.isArray(exercise.cues) ? exercise.cues.join(" ").toLowerCase() : "";
  if (cueText.includes("per dumbbell")) return "Per dumbbell";
  if (cueText.includes("total weight")) return "Total weight (or log per side)";
  if (cueText.includes("per side")) return "Per side";
  return "";
}

function announceSr(message) {
  if (!elements.srAnnouncer) return;
  elements.srAnnouncer.textContent = "";
  window.requestAnimationFrame(() => {
    elements.srAnnouncer.textContent = message;
  });
}

function updateDocumentTitle() {
  let prefix = "";
  if (timer.status === "running") {
    prefix = `[${formatClock(getRemainingSeconds(timer))}] `;
  } else if (timer.status === "done") {
    prefix = "[Rest Done] ";
  }
  const nextTitle = `${prefix}${activeProgram.title} — Gym Stuff`;
  if (document.title !== nextTitle) {
    document.title = nextTitle;
  }
}

function updateDockClearance() {
  if (!elements.bottomDock) return;
  const dockHeight = elements.bottomDock.offsetHeight;
  const effectiveDockHeight = dockHeight > 0 ? dockHeight : 74;
  const clearance = dockHeight > 0 ? dockHeight + 18 : 168;
  document.documentElement.style.setProperty(
    "--dock-height",
    `${effectiveDockHeight}px`,
  );
  document.documentElement.style.setProperty(
    "--dock-clearance",
    `calc(${clearance}px + env(safe-area-inset-bottom))`,
  );
}

function renderProgress() {
  const { done, total, optDone } = countSets();
  elements.setsCounter.textContent = `${done} / ${total} sets`;

  if (optDone > 0) {
    elements.setsOptionalPill.hidden = false;
    elements.setsOptionalPill.textContent = `+${optDone} opt`;
  } else {
    elements.setsOptionalPill.hidden = true;
  }

  elements.sessionDate.textContent = formatFriendlyDate(currentDateKey);
  elements.sessionDate.setAttribute("datetime", currentDateKey);
  elements.sessionDate.title = currentDateKey;

  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  elements.progressFill.style.width = `${pct}%`;
  const allCoreDone = total > 0 && done === total;
  elements.progressFill.classList.toggle("is-complete", allCoreDone);
  elements.progressTrack.setAttribute("aria-valuemax", String(total));
  elements.progressTrack.setAttribute("aria-valuenow", String(done));

  elements.completionBanner.hidden = !allCoreDone;
  if (allCoreDone) {
    const optSuffix = optDone > 0 ? ` (+${optDone} optional)` : "";
    elements.completionBannerDetail.textContent = `${done}/${total} core sets logged${optSuffix} — ready to share.`;
  }
}

function renderQuickJumpStrip() {
  const fragment = document.createDocumentFragment();
  const nextUpId = getNextUpExerciseId();

  activeProgram.exercises.forEach((exercise, idx) => {
    const orderNum = exercise.order ?? idx + 1;
    const complete = isExerciseComplete(exercise);
    const isNext = exercise.id === nextUpId;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "jump-chip";
    if (complete) btn.classList.add("is-done");
    else if (isNext) btn.classList.add("is-next");
    if (exercise.optional) btn.classList.add("is-optional");

    btn.textContent = complete ? `✓ ${orderNum}` : String(orderNum);
    btn.setAttribute(
      "aria-label",
      `Jump to ${orderNum}. ${exercise.name}${complete ? " (completed)" : isNext ? " (up next)" : ""}`,
    );
    btn.title = `${orderNum}. ${exercise.name}`;

    btn.addEventListener("click", () => {
      jumpToExercise(exercise.id);
    });

    fragment.appendChild(btn);
  });

  elements.quickJumpStrip.replaceChildren(fragment);
}

function jumpToExercise(exerciseId) {
  let needsRender = false;
  if (exerciseFilter === "remaining" && hiddenCompletedInFilter.has(exerciseId)) {
    exerciseFilter = "all";
    hiddenCompletedInFilter.clear();
    updateFilterButtons();
    needsRender = true;
  }

  if (isExerciseCollapsed(exerciseId)) {
    setExerciseCollapsed(exerciseId, false);
    needsRender = true;
  }

  if (needsRender) {
    renderAllExercises();
  }

  const card = document.getElementById(`exercise-${exerciseId}`);
  if (card) {
    card.scrollIntoView({
      behavior: prefersReducedMotion() ? "auto" : "smooth",
      block: "start",
    });
  }
}

function updateFilterButtons() {
  const isAll = exerciseFilter === "all";
  elements.filterAllBtn.classList.toggle("is-active", isAll);
  elements.filterAllBtn.setAttribute("aria-pressed", String(isAll));
  elements.filterRemainingBtn.classList.toggle("is-active", !isAll);
  elements.filterRemainingBtn.setAttribute("aria-pressed", String(!isAll));
}

function setExerciseFilter(nextFilter) {
  exerciseFilter = nextFilter;
  hiddenCompletedInFilter.clear();

  if (nextFilter === "remaining") {
    for (const exercise of activeProgram.exercises) {
      if (isExerciseComplete(exercise)) {
        hiddenCompletedInFilter.add(exercise.id);
      }
    }
  }

  updateFilterButtons();
  renderAllExercises();
}

function formatClock(totalSeconds) {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function getRemainingSeconds(timerState) {
  if (timerState.status !== "running") return 0;
  return Math.max(0, Math.ceil((timerState.endsAtMs - Date.now()) / 1000));
}

function stopTimerInterval() {
  if (timerIntervalId !== null) {
    window.clearInterval(timerIntervalId);
    timerIntervalId = null;
  }
}

function getAudioContext() {
  if (audioCtx) return audioCtx;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    audioCtx = new AudioCtx();
    return audioCtx;
  } catch {
    return null;
  }
}

function unlockAudio() {
  if (!prefs.soundEnabled) return;
  try {
    const ctx = getAudioContext();
    if (ctx && ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }
  } catch {
  }
}

function playRestDoneChime() {
  if (!prefs.soundEnabled) return;
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }
    const now = ctx.currentTime;
    const notes = [
      { freq: 880, start: now, duration: 0.14 },
      { freq: 1174.66, start: now + 0.16, duration: 0.24 },
    ];
    for (const note of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(note.freq, note.start);
      gain.gain.setValueAtTime(0.001, note.start);
      gain.gain.exponentialRampToValueAtTime(0.14, note.start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, note.start + note.duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(note.start);
      osc.stop(note.start + note.duration + 0.02);
    }
  } catch {
  }
}

function playRestCountdownTick() {
  if (!prefs.soundEnabled) return;
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(660, now);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.09, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.09);
  } catch {
  }
}

function renderSoundToggle() {
  const on = Boolean(prefs.soundEnabled);
  elements.restSoundToggle.setAttribute("aria-pressed", String(on));
  elements.restSoundToggle.setAttribute(
    "aria-label",
    on ? "Rest timer sound on, mute" : "Rest timer sound muted, unmute",
  );
  elements.restSoundToggle.textContent = on ? "Sound On" : "Muted";
}

function getNextSetContextText(exercise) {
  const exState = session.exercises[exercise.id];
  if (!exState) return `Rest · ${exercise.name}`;
  const nextSetIdx = exState.sets.findIndex((done) => !done);
  if (nextSetIdx !== -1) {
    return `Next: Set ${nextSetIdx + 1} of ${exercise.targetSets} · ${exercise.name}`;
  }
  return `Done · ${exercise.name}`;
}

function createTimerId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function sanitizeStoredTimer(raw, nowMs = Date.now()) {
  if (!isPlainObject(raw)) return { status: "idle" };
  if (raw.status !== "running" && raw.status !== "done") return { status: "idle" };
  if (typeof raw.exerciseId !== "string" || typeof raw.exerciseName !== "string") {
    return { status: "idle" };
  }
  const durationSec = Number(raw.durationSec);
  if (!Number.isFinite(durationSec) || durationSec <= 0 || durationSec > 3600) {
    return { status: "idle" };
  }

  const base = {
    id: typeof raw.id === "string" ? raw.id.slice(0, 40) : createTimerId(),
    exerciseId: raw.exerciseId.slice(0, 80),
    exerciseName: raw.exerciseName.slice(0, 120),
    durationSec,
    contextLabel:
      typeof raw.contextLabel === "string" ? raw.contextLabel.slice(0, 200) : "",
  };

  if (raw.status === "running") {
    const endsAtMs = Number(raw.endsAtMs);
    if (!Number.isFinite(endsAtMs)) return { status: "idle" };
    if (endsAtMs > nowMs) {
      return { ...base, status: "running", endsAtMs };
    }
    if (nowMs - endsAtMs > TIMER_STALE_MS) return { status: "idle" };
    return { ...base, status: "done", completedAtMs: endsAtMs };
  }

  const completedAtMs = Number(raw.completedAtMs);
  const safeCompletedAt = Number.isFinite(completedAtMs) ? Math.min(completedAtMs, nowMs) : nowMs;
  if (nowMs - safeCompletedAt > TIMER_STALE_MS) return { status: "idle" };
  return { ...base, status: "done", completedAtMs: safeCompletedAt };
}

function parseStoredTimer(rawText) {
  if (!rawText) return { status: "idle" };
  try {
    return sanitizeStoredTimer(JSON.parse(rawText));
  } catch {
    return { status: "idle" };
  }
}

function readStoredTimer() {
  try {
    return parseStoredTimer(window.localStorage.getItem(TIMER_KEY));
  } catch {
    return { status: "idle" };
  }
}

function persistTimer() {
  if (timer.status === "idle") {
    safeRemoveItem(TIMER_KEY);
    return;
  }
  safeSetItem(TIMER_KEY, JSON.stringify(timer));
}

function startTimerInterval() {
  stopTimerInterval();
  if (timer.status === "running") {
    timerIntervalId = window.setInterval(syncTimer, 250);
  } else if (timer.status === "done") {
    // Tick once a second so the overdue "+m:ss" readout stays current.
    timerIntervalId = window.setInterval(syncTimer, 1000);
  }
}

function getOverdueSeconds(timerState, nowMs = Date.now()) {
  if (timerState.status !== "done" || !Number.isFinite(timerState.completedAtMs)) return 0;
  return Math.max(0, Math.floor((nowMs - timerState.completedAtMs) / 1000));
}

function formatOverdue(totalSeconds) {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `+${mins}:${String(secs).padStart(2, "0")}`;
}

function wasTimerCompletedElsewhere(timerId) {
  // Hydration converts overdue running timers to done. Only a persisted
  // completion means another tab already announced this timer.
  try {
    const stored = JSON.parse(window.localStorage.getItem(TIMER_KEY));
    return stored?.status === "done" && stored.id === timerId;
  } catch {
    return false;
  }
}

/**
 * Single completion path for the rest timer (natural expiry, -15s expiry,
 * background/visibility catch-up). Vibration and the SR announcement fire even
 * when sound is muted; the chime respects the sound preference.
 */
function completeRestTimer(completedAtMs) {
  if (timer.status !== "running") return;
  const timerId = timer.id || createTimerId();
  // Another tab sharing this timer may already have alerted for it.
  const shouldAlert = !wasTimerCompletedElsewhere(timerId);

  timer = {
    status: "done",
    id: timerId,
    exerciseId: timer.exerciseId,
    exerciseName: timer.exerciseName,
    durationSec: timer.durationSec,
    contextLabel: timer.contextLabel,
    completedAtMs: Math.min(completedAtMs, Date.now()),
  };
  persistTimer();
  startTimerInterval();

  if (shouldAlert) {
    playRestDoneChime();
    announceSr(`Rest done. Ready for ${timer.exerciseName}.`);
    try {
      if (typeof navigator.vibrate === "function") {
        navigator.vibrate([150, 80, 150]);
      }
    } catch {
    }
  }

  renderTimerBanner();
  updateDocumentTitle();
}

function syncTimer() {
  const now = Date.now();
  if (timer.status === "running") {
    if (now - timer.endsAtMs > TIMER_STALE_MS) {
      dismissRestTimer();
      return;
    }
    const remaining = getRemainingSeconds(timer);
    if (remaining <= 0) {
      lastCountdownBeepSec = null;
      completeRestTimer(timer.endsAtMs);
      return;
    }
    if (remaining <= 5) {
      if (remaining !== lastCountdownBeepSec) {
        lastCountdownBeepSec = remaining;
        playRestCountdownTick();
      }
    } else {
      lastCountdownBeepSec = null;
    }
  } else if (
    timer.status === "done" &&
    Number.isFinite(timer.completedAtMs) &&
    now - timer.completedAtMs > TIMER_STALE_MS
  ) {
    dismissRestTimer();
    return;
  }
  renderTimerBanner();
  updateDocumentTitle();
}

function startRestTimer(exercise) {
  unlockAudio();
  lastCountdownBeepSec = null;
  const contextLabel = getNextSetContextText(exercise);
  timer = {
    status: "running",
    id: createTimerId(),
    exerciseId: exercise.id,
    exerciseName: exercise.name,
    durationSec: exercise.restSeconds,
    endsAtMs: Date.now() + exercise.restSeconds * 1000,
    contextLabel,
  };
  persistTimer();
  startTimerInterval();
  announceSr(`Rest timer started: ${exercise.restSeconds} seconds for ${exercise.name}.`);
  renderTimerBanner();
  updateDocumentTitle();
}

function adjustRestTimer(deltaSec) {
  if (timer.status === "running") {
    const nextEndsAtMs = timer.endsAtMs + deltaSec * 1000;
    if (nextEndsAtMs <= Date.now()) {
      completeRestTimer(Date.now());
      return;
    }
    const remaining = Math.ceil((nextEndsAtMs - Date.now()) / 1000);
    if (remaining > 5) {
      lastCountdownBeepSec = null;
    }
    timer = {
      ...timer,
      durationSec: Math.max(remaining, timer.durationSec + deltaSec, 1),
      endsAtMs: nextEndsAtMs,
    };
    persistTimer();
    renderTimerBanner();
    updateDocumentTitle();
    return;
  }

  if (timer.status === "done" && deltaSec > 0) {
    unlockAudio();
    lastCountdownBeepSec = null;
    timer = {
      status: "running",
      id: createTimerId(),
      exerciseId: timer.exerciseId,
      exerciseName: timer.exerciseName,
      durationSec: deltaSec,
      endsAtMs: Date.now() + deltaSec * 1000,
      contextLabel: timer.contextLabel || `Rest · ${timer.exerciseName}`,
    };
    persistTimer();
    startTimerInterval();
    renderTimerBanner();
    updateDocumentTitle();
  }
}

function dismissRestTimer() {
  stopTimerInterval();
  lastCountdownBeepSec = null;
  timer = { status: "idle" };
  persistTimer();
  renderTimerBanner();
  updateDocumentTitle();
}

/** Adopt a timer state from storage (hydration or another tab) without re-persisting. */
function applyExternalTimer(nextTimer) {
  lastCountdownBeepSec = null;
  timer = nextTimer;
  startTimerInterval();
  renderTimerBanner();
  updateDocumentTitle();
}

function hydrateTimer() {
  timer = readStoredTimer();
  // Re-persist so expired (running -> done) or stale (-> removed) records are normalised.
  persistTimer();
  startTimerInterval();
}

function refreshTimerContextForExercise(exercise) {
  if (timer.status === "idle" || timer.exerciseId !== exercise.id) return;
  timer = { ...timer, contextLabel: getNextSetContextText(exercise) };
  persistTimer();
  renderTimerBanner();
}

function renderTimerBanner() {
  renderSoundToggle();

  if (timer.status === "idle") {
    elements.restBanner.hidden = true;
    elements.restBanner.classList.remove("is-done");
    elements.restProgressFill.style.width = "0%";
    updateDockClearance();
    return;
  }

  elements.restBanner.hidden = false;

  if (timer.status === "done") {
    const overdue = getOverdueSeconds(timer);
    elements.restBanner.classList.add("is-done");
    elements.restTime.textContent =
      overdue > 0 ? `Rest Done (${formatOverdue(overdue)})` : "Rest Done";
    elements.restLabel.textContent = `Rest Done · Ready for ${timer.exerciseName}`;
    elements.restMinus.disabled = true;
    elements.restProgressFill.style.width = "100%";
    updateDockClearance();
    return;
  }

  const remaining = getRemainingSeconds(timer);
  const total = Math.max(1, timer.durationSec);
  const pct = Math.max(0, Math.min(100, (remaining / total) * 100));

  elements.restBanner.classList.remove("is-done");
  elements.restTime.textContent = formatClock(remaining);
  elements.restLabel.textContent = timer.contextLabel || `Rest · ${timer.exerciseName}`;
  elements.restMinus.disabled = false;
  elements.restProgressFill.style.width = `${pct}%`;
  updateDockClearance();
}

function getActiveVideo(exercise, exState) {
  if (exercise.altVideo && exState.videoMode === "alt") {
    return exercise.altVideo;
  }
  return exercise.video;
}

function renderVideoSection(exercise, container) {
  container.replaceChildren();
  const exState = session.exercises[exercise.id];
  const activeVideo = getActiveVideo(exercise, exState);
  const isExpanded = expandedVideos.has(exercise.id);

  if (!isExpanded) {
    const inlineRow = document.createElement("div");
    inlineRow.className = "video-inline-row";

    const facadeBtn = document.createElement("button");
    facadeBtn.type = "button";
    facadeBtn.className = "video-facade-btn";

    const thumbWrap = document.createElement("span");
    thumbWrap.className = "video-thumb-wrap";

    const thumbImg = document.createElement("img");
    thumbImg.className = "video-thumb";
    thumbImg.src = `https://i.ytimg.com/vi/${activeVideo.id}/hqdefault.jpg`;
    thumbImg.alt = activeVideo.title;
    thumbImg.loading = "lazy";
    thumbImg.addEventListener("error", () => {
      thumbWrap.classList.add("is-fallback");
      thumbImg.hidden = true;
    });

    const playPill = document.createElement("span");
    playPill.className = "video-play-pill";
    playPill.setAttribute("aria-hidden", "true");
    playPill.textContent = "▶";

    thumbWrap.append(thumbImg, playPill);

    const textWrap = document.createElement("span");
    textWrap.className = "video-facade-text";

    const actionSpan = document.createElement("span");
    actionSpan.className = "video-facade-action";
    actionSpan.textContent = "Watch Form Video";

    const titleSpan = document.createElement("span");
    titleSpan.className = "video-facade-title";
    titleSpan.textContent = activeVideo.title;

    textWrap.append(actionSpan, titleSpan);
    facadeBtn.append(thumbWrap, textWrap);

    const ytLink = createYoutubeLink(activeVideo.url, activeVideo.title, true);

    facadeBtn.addEventListener("click", () => {
      if (navigator.onLine === false) {
        showToast("Offline: form video requires an internet connection.");
        if (!container.querySelector(".video-offline-note")) {
          const offlineNote = document.createElement("p");
          offlineNote.className = "video-offline-note";
          offlineNote.textContent =
            "You appear to be offline. Video embeds will load once your connection returns.";
          container.appendChild(offlineNote);
        }
        return;
      }
      expandedVideos.add(exercise.id);
      renderVideoSection(exercise, container);
    });

    inlineRow.append(facadeBtn, ytLink);
    container.appendChild(inlineRow);
    return;
  }

  const embedFrame = document.createElement("div");
  embedFrame.className = `video-embed-frame ${
    activeVideo.aspect === "landscape" ? "is-landscape" : "is-portrait"
  }`;

  const iframe = document.createElement("iframe");
  iframe.src = `https://www.youtube-nocookie.com/embed/${activeVideo.id}?playsinline=1&rel=0`;
  iframe.title = activeVideo.title;
  iframe.referrerPolicy = "strict-origin-when-cross-origin";
  iframe.allow =
    "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture";
  iframe.allowFullscreen = true;

  const hint = document.createElement("span");
  hint.className = "video-loading-hint";
  hint.textContent = "Loading video… Slow connection? Try Open in YouTube below.";
  iframe.addEventListener("load", () => hint.remove(), { once: true });
  embedFrame.append(hint, iframe);

  const linksRow = document.createElement("div");
  linksRow.className = "video-links-row";

  const hideBtn = document.createElement("button");
  hideBtn.type = "button";
  hideBtn.className = "video-hide-btn";
  hideBtn.textContent = "Hide Video";
  hideBtn.addEventListener("click", () => {
    expandedVideos.delete(exercise.id);
    renderVideoSection(exercise, container);
  });

  linksRow.append(hideBtn, createYoutubeLink(activeVideo.url, activeVideo.title, false));
  container.append(embedFrame, linksRow);
}

function createYoutubeLink(url, videoTitle, compact = false) {
  const link = document.createElement("a");
  link.className = "youtube-link";
  link.href = url;
  link.target = "_blank";
  link.rel = "noopener";
  link.textContent = compact ? "YouTube ↗" : "Open in YouTube ↗";
  link.setAttribute("aria-label", `Open ${videoTitle} in YouTube`);
  return link;
}

function autoResizeTextarea(el) {
  el.style.height = "auto";
  if (el.scrollHeight === 0) return;
  el.style.height = `${Math.max(44, el.scrollHeight)}px`;
}

function formatCollapsedSummary(exercise, exState) {
  const doneSets = exState.sets.filter(Boolean).length;
  const prefix = doneSets === exercise.targetSets ? "✓ " : "";
  const noteSnippet = exState.note.trim() ? ` · "${exState.note.trim().slice(0, 48)}"` : "";
  return `${prefix}${doneSets}/${exercise.targetSets} sets @ ${formatWeight(exState.weightKg)} kg${noteSnippet}`;
}

function updateAllCardsLiveState() {
  const nextUpId = getNextUpExerciseId();
  for (const exercise of activeProgram.exercises) {
    const card = document.getElementById(`exercise-${exercise.id}`);
    if (!card) continue;
    const exState = session.exercises[exercise.id];
    const doneSets = exState.sets.filter(Boolean).length;
    const allDone = doneSets === exercise.targetSets;
    const isNext = !allDone && exercise.id === nextUpId;

    card.classList.toggle("is-complete", allDone);
    card.classList.toggle("is-next", isNext);

    const setsPill = card.querySelector(".card-sets-pill");
    if (setsPill) {
      setsPill.textContent = `${doneSets}/${exercise.targetSets} sets`;
    }

    const doneBadge = card.querySelector(".done-badge");
    if (doneBadge) {
      doneBadge.hidden = !allDone;
    }

    const nextBadge = card.querySelector(".next-badge");
    if (nextBadge) {
      nextBadge.hidden = !isNext;
    }

    const collapsedSummary = card.querySelector(".collapsed-summary");
    if (collapsedSummary) {
      collapsedSummary.textContent = formatCollapsedSummary(exercise, exState);
    }
  }
}

function refreshAfterSetOrWeightChange() {
  updateAllCardsLiveState();
  syncCoreCompleteNote();
  renderProgress();
  renderQuickJumpStrip();
  renderProgramSwitcher();
}

/**
 * In the "Remaining" filter, once every core set is logged but an optional
 * finisher is still open, show a subtle note above the first remaining
 * optional card.
 */
function syncCoreCompleteNote() {
  const existing = elements.exerciseList.querySelector(".core-complete-note");
  if (existing) existing.remove();
  if (exerciseFilter !== "remaining") return;

  const { done, total } = countSets();
  if (total === 0 || done !== total) return;

  const firstOptional = activeProgram.exercises.find(
    (exercise) =>
      exercise.optional &&
      !isExerciseComplete(exercise) &&
      !hiddenCompletedInFilter.has(exercise.id),
  );
  if (!firstOptional) return;
  const card = document.getElementById(`exercise-${firstOptional.id}`);
  if (!card || card.parentElement !== elements.exerciseList) return;

  const note = document.createElement("p");
  note.className = "core-complete-note";
  note.textContent = "Core complete — optional finisher below";
  elements.exerciseList.insertBefore(note, card);
}

function renderExerciseCard(exercise, index, nextUpId) {
  const exState = session.exercises[exercise.id];
  const doneSets = exState.sets.filter(Boolean).length;
  const allDone = doneSets === exercise.targetSets;
  const isNext = !allDone && exercise.id === nextUpId;
  const collapsed = isExerciseCollapsed(exercise.id);

  const card = document.createElement("article");
  card.id = `exercise-${exercise.id}`;
  card.className = "exercise-card";
  if (exercise.optional) card.classList.add("is-optional");
  if (allDone) card.classList.add("is-complete");
  if (isNext) card.classList.add("is-next");
  if (collapsed) card.classList.add("is-collapsed");

  const header = document.createElement("div");
  header.className = "card-header";

  const orderBadge = document.createElement("span");
  orderBadge.className = "order-badge";
  orderBadge.textContent = String(exercise.order ?? index + 1);

  const titleWrap = document.createElement("div");
  titleWrap.className = "card-title-wrap";

  const titleLine = document.createElement("div");
  titleLine.className = "card-title-line";

  const title = document.createElement("h2");
  title.className = "card-title";
  title.textContent = exercise.name;
  titleLine.appendChild(title);

  const nextBadge = document.createElement("span");
  nextBadge.className = "status-badge next-badge";
  nextBadge.textContent = "Up Next";
  nextBadge.hidden = !isNext;
  titleLine.appendChild(nextBadge);

  const doneBadge = document.createElement("span");
  doneBadge.className = "status-badge done-badge";
  doneBadge.textContent = "Done";
  doneBadge.hidden = !allDone;
  titleLine.appendChild(doneBadge);

  if (exercise.optional) {
    const optBadge = document.createElement("span");
    optBadge.className = "status-badge optional-badge";
    optBadge.textContent = "Optional";
    titleLine.appendChild(optBadge);
  }

  const metaRow = document.createElement("div");
  metaRow.className = "card-meta-row";

  const targetMeta = document.createElement("p");
  targetMeta.className = "target-meta";
  targetMeta.textContent = `${exercise.targetSets} × ${exercise.targetReps} reps · Rest ${exercise.restSeconds}s`;

  const setsPill = document.createElement("span");
  setsPill.className = "card-sets-pill";
  setsPill.textContent = `${doneSets}/${exercise.targetSets} sets`;

  metaRow.append(targetMeta, setsPill);
  titleWrap.append(titleLine, metaRow);

  const collapseBtn = document.createElement("button");
  collapseBtn.type = "button";
  collapseBtn.className = "card-collapse-btn";
  collapseBtn.setAttribute("aria-expanded", String(!collapsed));
  collapseBtn.setAttribute(
    "aria-label",
    collapsed ? `Expand ${exercise.name}` : `Collapse ${exercise.name}`,
  );
  collapseBtn.textContent = collapsed ? "Expand" : "Collapse";

  header.append(orderBadge, titleWrap, collapseBtn);
  card.appendChild(header);

  const collapsedSummary = document.createElement("p");
  collapsedSummary.className = "collapsed-summary";
  collapsedSummary.hidden = !collapsed;
  collapsedSummary.textContent = formatCollapsedSummary(exercise, exState);
  card.appendChild(collapsedSummary);

  collapseBtn.addEventListener("click", () => {
    const nextCollapsed = !card.classList.contains("is-collapsed");
    card.classList.toggle("is-collapsed", nextCollapsed);
    collapsedSummary.hidden = !nextCollapsed;
    collapsedSummary.textContent = formatCollapsedSummary(exercise, exState);
    collapseBtn.setAttribute("aria-expanded", String(!nextCollapsed));
    collapseBtn.setAttribute(
      "aria-label",
      nextCollapsed ? `Expand ${exercise.name}` : `Collapse ${exercise.name}`,
    );
    collapseBtn.textContent = nextCollapsed ? "Expand" : "Collapse";
    setExerciseCollapsed(exercise.id, nextCollapsed);
    if (!nextCollapsed) {
      const noteEl = card.querySelector(".note-input");
      if (noteEl) {
        autoResizeTextarea(noteEl);
      }
    }
  });

  const body = document.createElement("div");
  body.className = "card-body";

  const videoSection = document.createElement("div");
  videoSection.className = "video-section";

  if (exercise.altVideo) {
    const swapWrap = document.createElement("div");
    swapWrap.className = "video-swap-wrap";

    const swapLabel = document.createElement("span");
    swapLabel.className = "swap-group-label";
    swapLabel.textContent = "Variation / Machine";

    const swapRow = document.createElement("div");
    swapRow.className = "video-swap-row";
    swapRow.setAttribute("role", "group");
    swapRow.setAttribute("aria-label", `${exercise.name} variation`);

    const primaryBtn = document.createElement("button");
    primaryBtn.type = "button";
    primaryBtn.className = "swap-btn";
    primaryBtn.textContent = exercise.video.label || "Default";
    primaryBtn.setAttribute("aria-pressed", String(exState.videoMode === "primary"));

    const altBtn = document.createElement("button");
    altBtn.type = "button";
    altBtn.className = "swap-btn";
    altBtn.textContent = exercise.altVideo.label;
    altBtn.setAttribute("aria-pressed", String(exState.videoMode === "alt"));

    const updateSwapUI = () => {
      primaryBtn.setAttribute("aria-pressed", String(exState.videoMode === "primary"));
      altBtn.setAttribute("aria-pressed", String(exState.videoMode === "alt"));
    };

    primaryBtn.addEventListener("click", () => {
      if (exState.videoMode !== "primary") {
        exState.videoMode = "primary";
        saveSession();
        updateSwapUI();
        renderVideoSection(exercise, videoSection);
      }
    });

    altBtn.addEventListener("click", () => {
      if (exState.videoMode !== "alt") {
        exState.videoMode = "alt";
        saveSession();
        updateSwapUI();
        renderVideoSection(exercise, videoSection);
      }
    });

    swapRow.append(primaryBtn, altBtn);
    swapWrap.append(swapLabel, swapRow);
    body.appendChild(swapWrap);
  }

  if (exercise.warmup) {
    const warmup = document.createElement("div");
    warmup.className = "warmup-banner";
    const pill = document.createElement("span");
    pill.className = "warmup-pill";
    pill.textContent = "Warm-up";
    const text = document.createElement("span");
    text.textContent = exercise.warmup;
    warmup.append(pill, text);
    body.appendChild(warmup);
  }

  const controlsRow = document.createElement("div");
  controlsRow.className = "controls-row";

  const weightRow = document.createElement("div");
  weightRow.className = "weight-row";

  const stepper = document.createElement("div");
  stepper.className = "weight-stepper";

  const stepDisplay = formatWeight(exercise.weightStepKg);

  const minusBtn = document.createElement("button");
  minusBtn.type = "button";
  minusBtn.className = "stepper-btn";
  minusBtn.textContent = `−${stepDisplay}`;
  minusBtn.setAttribute(
    "aria-label",
    `Decrease ${exercise.name} weight by ${stepDisplay} kg`,
  );

  const weightInputWrap = document.createElement("label");
  weightInputWrap.className = "weight-input-wrap";

  const weightInput = document.createElement("input");
  weightInput.type = "number";
  weightInput.className = "weight-input";
  weightInput.inputMode = "decimal";
  weightInput.min = "0";
  weightInput.max = "1000";
  weightInput.step = String(exercise.weightStepKg);
  weightInput.value = formatWeight(exState.weightKg);
  weightInput.setAttribute("aria-label", `${exercise.name} weight in kg`);

  const unitSpan = document.createElement("span");
  unitSpan.className = "weight-unit";
  unitSpan.textContent = "kg";

  weightInputWrap.append(weightInput, unitSpan);

  const plusBtn = document.createElement("button");
  plusBtn.type = "button";
  plusBtn.className = "stepper-btn";
  plusBtn.textContent = `+${stepDisplay}`;
  plusBtn.setAttribute(
    "aria-label",
    `Increase ${exercise.name} weight by ${stepDisplay} kg`,
  );

  const weightSubRow = document.createElement("div");
  weightSubRow.className = "weight-sub-row";

  if (prior) {
    const previous = prior.session.exercises[exercise.id];
    const done = previous.sets.filter(Boolean).length;
    const chip = document.createElement("span");
    chip.className = "last-session-chip";
    chip.textContent = `Last: ${formatWeight(previous.weightKg)} kg (${done}/${exercise.targetSets})`;
    chip.title = prior.dateKey;
    weightSubRow.appendChild(chip);
    if (previous.note.trim()) {
      const note = document.createElement("span");
      note.className = "last-session-note";
      note.textContent = previous.note.trim();
      note.title = note.textContent;
      weightSubRow.appendChild(note);
    }
  }

  const unitHint = getExerciseUnitHint(exercise);
  if (unitHint) {
    const hintBadge = document.createElement("span");
    hintBadge.className = "unit-hint-badge";
    hintBadge.textContent = unitHint;
    weightSubRow.appendChild(hintBadge);
  }

  const defaultWeightBtn = document.createElement("button");
  defaultWeightBtn.type = "button";
  defaultWeightBtn.className = "default-weight-btn";
  defaultWeightBtn.textContent = `Default ${formatWeight(exercise.defaultWeightKg)} kg`;
  defaultWeightBtn.setAttribute(
    "aria-label",
    `Reset ${exercise.name} weight to default ${formatWeight(exercise.defaultWeightKg)} kg`,
  );
  defaultWeightBtn.hidden = exState.weightKg === exercise.defaultWeightKg;
  weightSubRow.appendChild(defaultWeightBtn);

  const syncWeightSubRow = () => {
    defaultWeightBtn.hidden = exState.weightKg === exercise.defaultWeightKg;
    collapsedSummary.textContent = formatCollapsedSummary(exercise, exState);
  };

  const applyWeight = (nextWeight) => {
    const clamped = Math.min(1000, Math.max(0, roundWeight(nextWeight)));
    exState.weightKg = clamped;
    weightInput.value = formatWeight(clamped);
    saveSession();
    syncWeightSubRow();
  };

  minusBtn.addEventListener("click", () => {
    applyWeight(exState.weightKg - exercise.weightStepKg);
  });

  plusBtn.addEventListener("click", () => {
    applyWeight(exState.weightKg + exercise.weightStepKg);
  });

  defaultWeightBtn.addEventListener("click", () => {
    applyWeight(exercise.defaultWeightKg);
  });

  weightInput.addEventListener("focus", () => {
    weightInput.select();
  });

  weightInput.addEventListener("input", () => {
    const parsed = Number.parseFloat(weightInput.value);
    if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 1000) {
      exState.weightKg = roundWeight(parsed);
      saveSession();
      syncWeightSubRow();
    }
  });

  weightInput.addEventListener("blur", () => {
    const parsed = Number.parseFloat(weightInput.value);
    if (!Number.isFinite(parsed) || parsed < 0) {
      weightInput.value = formatWeight(exState.weightKg);
      return;
    }
    applyWeight(parsed);
  });

  stepper.append(minusBtn, weightInputWrap, plusBtn);
  weightRow.append(stepper, weightSubRow);
  controlsRow.appendChild(weightRow);

  const setsMetaBar = document.createElement("div");
  setsMetaBar.className = "sets-meta-bar";

  const repHint = document.createElement("span");
  repHint.className = "sets-rep-hint";
  repHint.textContent = `Target: ${exercise.targetReps} reps`;

  const cardRestBtn = document.createElement("button");
  cardRestBtn.type = "button";
  cardRestBtn.className = "card-rest-btn";
  cardRestBtn.textContent = `Rest ${exercise.restSeconds}s`;
  cardRestBtn.setAttribute(
    "aria-label",
    `Start ${exercise.restSeconds} second rest timer for ${exercise.name}`,
  );
  cardRestBtn.addEventListener("click", () => {
    startRestTimer(exercise);
  });

  setsMetaBar.append(repHint, cardRestBtn);
  controlsRow.appendChild(setsMetaBar);

  const setsRow = document.createElement("div");
  setsRow.className = "sets-row";

  exState.sets.forEach((isDone, setIdx) => {
    const setBtn = document.createElement("button");
    setBtn.type = "button";
    setBtn.className = "set-btn";
    setBtn.setAttribute("aria-pressed", String(isDone));
    setBtn.setAttribute(
      "aria-label",
      `${exercise.name}, Set ${setIdx + 1} of ${exercise.targetSets}, target ${exercise.targetReps} reps`,
    );
    setBtn.textContent = isDone ? `✓ Set ${setIdx + 1}` : `Set ${setIdx + 1}`;

    const reps = document.createElement("input");
    reps.type = "number";
    reps.inputMode = "numeric";
    reps.className = "rep-input";
    reps.min = "0";
    reps.max = "100";
    reps.placeholder = "Reps";
    reps.setAttribute("aria-label", `${exercise.name}, Set ${setIdx + 1} reps (optional)`);
    reps.hidden = !isDone;
    reps.value = exState.reps[setIdx] ?? "";
    reps.addEventListener("input", () => {
      exState.reps[setIdx] = sanitizeRep(reps.valueAsNumber);
      saveSession();
    });
    reps.addEventListener("blur", () => {
      reps.value = exState.reps[setIdx] ?? "";
    });

    setBtn.addEventListener("click", () => {
      const nextDone = !exState.sets[setIdx];
      exState.sets[setIdx] = nextDone;
      reps.hidden = !nextDone;
      if (!nextDone) {
        exState.reps[setIdx] = null;
        reps.value = "";
      }
      setBtn.setAttribute("aria-pressed", String(nextDone));
      setBtn.textContent = nextDone ? `✓ Set ${setIdx + 1}` : `Set ${setIdx + 1}`;
      if (nextDone) {
        setBtn.classList.remove("just-checked");
        void setBtn.offsetWidth;
        setBtn.classList.add("just-checked");
      } else {
        setBtn.classList.remove("just-checked");
      }
      saveSession();
      refreshAfterSetOrWeightChange();
      if (nextDone) {
        startRestTimer(exercise);
      } else {
        refreshTimerContextForExercise(exercise);
      }
    });

    const setControl = document.createElement("div");
    setControl.className = "set-control";
    setControl.append(setBtn, reps);
    setsRow.appendChild(setControl);
  });

  controlsRow.appendChild(setsRow);
  body.appendChild(controlsRow);

  if (
    (Array.isArray(exercise.cues) && exercise.cues.length > 0) ||
    (Array.isArray(exercise.setupSteps) && exercise.setupSteps.length > 0)
  ) {
    const details = document.createElement("details");
    details.className = "cues-details";
    details.open = Array.isArray(exercise.setupSteps) && exercise.setupSteps.length > 0;

    const summary = document.createElement("summary");
    summary.className = "cues-summary";
    summary.textContent =
      Array.isArray(exercise.setupSteps) && exercise.setupSteps.length > 0
        ? "Form cues & cable setup"
        : "Form cues";

    const cuesBox = document.createElement("div");
    cuesBox.className = "cues-box";

    if (Array.isArray(exercise.cues)) {
      for (const cue of exercise.cues) {
        const p = document.createElement("p");
        p.textContent = cue;
        cuesBox.appendChild(p);
      }
    }

    if (Array.isArray(exercise.setupSteps) && exercise.setupSteps.length > 0) {
      const label = document.createElement("p");
      label.className = "setup-label";
      label.textContent = "Quick cable setup:";
      cuesBox.appendChild(label);

      const ol = document.createElement("ol");
      for (const step of exercise.setupSteps) {
        const li = document.createElement("li");
        li.textContent = step;
        ol.appendChild(li);
      }
      cuesBox.appendChild(ol);
    }

    details.append(summary, cuesBox);
    body.appendChild(details);
  }

  renderVideoSection(exercise, videoSection);
  body.appendChild(videoSection);

  const noteInput = document.createElement("textarea");
  noteInput.className = "note-input";
  noteInput.rows = 1;
  noteInput.placeholder = "Notes (seat pin, feel, etc.)";
  noteInput.value = exState.note;
  noteInput.maxLength = 500;
  noteInput.setAttribute("aria-label", `${exercise.name} notes`);
  noteInput.addEventListener("input", () => {
    exState.note = noteInput.value;
    autoResizeTextarea(noteInput);
    saveSession();
    collapsedSummary.textContent = formatCollapsedSummary(exercise, exState);
  });
  body.appendChild(noteInput);

  card.appendChild(body);

  if (exState.note && !collapsed) {
    window.requestAnimationFrame(() => autoResizeTextarea(noteInput));
  }

  return card;
}

function renderAllExercises() {
  const fragment = document.createDocumentFragment();
  const nextUpId = getNextUpExerciseId();
  let visibleCount = 0;

  activeProgram.exercises.forEach((exercise, idx) => {
    if (
      exerciseFilter === "remaining" &&
      hiddenCompletedInFilter.has(exercise.id)
    ) {
      return;
    }
    visibleCount += 1;
    fragment.appendChild(renderExerciseCard(exercise, idx, nextUpId));
  });

  if (visibleCount === 0 && exerciseFilter === "remaining") {
    const emptyBox = document.createElement("div");
    emptyBox.className = "empty-filter-state";

    const msg = document.createElement("p");
    msg.textContent = "No remaining exercises — every exercise in this session is complete.";

    const showAllBtn = document.createElement("button");
    showAllBtn.type = "button";
    showAllBtn.className = "show-all-btn";
    showAllBtn.textContent = "Show All";
    showAllBtn.addEventListener("click", () => {
      setExerciseFilter("all");
    });

    emptyBox.append(msg, showAllBtn);
    fragment.appendChild(emptyBox);
  }

  elements.exerciseList.replaceChildren(fragment);
  syncCoreCompleteNote();
  renderQuickJumpStrip();
}

function buildCheckinMarkdown(
  targetProgram = activeProgram,
  targetSession = session,
  dateKey = currentDateKey,
) {
  const { done, total } = countSets(targetProgram, targetSession);
  const lines = [
    `### ${dateKey} - ${targetProgram.title} (${done}/${total} core sets)`,
  ];

  for (const exercise of targetProgram.exercises) {
    const exState = targetSession.exercises[exercise.id];
    const optionalLabel = exercise.optional ? " *(Optional)*" : "";
    const name = `- **${exercise.name}**${optionalLabel}`;
    lines.push(formatExerciseLogLine(exercise, exState, name));
  }

  return lines.join("\n");
}

async function copyTextToClipboard(text) {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
    }
  }

  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.top = "-9999px";
  textarea.style.opacity = "0";
  const parent = elements.historyDialog.open ? elements.historyDialog : document.body;
  const previousFocus = document.activeElement;
  parent.appendChild(textarea);
  textarea.select();
  textarea.setSelectionRange(0, text.length);

  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch {
    copied = false;
  } finally {
    textarea.remove();
    previousFocus?.focus({ preventScroll: true });
  }
  return copied;
}

const toastTimers = new WeakMap();

function dismissToast(toast) {
  if (!toast) return;
  const timeoutId = toastTimers.get(toast);
  if (timeoutId !== undefined) {
    window.clearTimeout(timeoutId);
    toastTimers.delete(toast);
  }
  toast.remove();
}

// Replace only matching notifications so copying cannot dismiss Undo or a storage warning.
function showToast(
  message,
  { actionLabel = null, onAction = null, durationMs = 3600, id = "message" } = {},
) {
  for (const existing of Array.from(elements.toastRegion.children)) {
    if (existing.dataset.toastId === id) dismissToast(existing);
  }

  const toast = document.createElement("div");
  toast.className = "toast";
  toast.dataset.toastId = id;

  const textSpan = document.createElement("span");
  textSpan.textContent = message;
  toast.appendChild(textSpan);

  const actions = document.createElement("div");
  actions.className = "toast-actions";

  if (actionLabel && onAction) {
    const actionBtn = document.createElement("button");
    actionBtn.type = "button";
    actionBtn.className = "toast-action-btn";
    actionBtn.textContent = actionLabel;
    actionBtn.addEventListener("click", () => {
      dismissToast(toast);
      onAction();
    });
    actions.appendChild(actionBtn);
  }

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "toast-dismiss-btn";
  closeBtn.setAttribute("aria-label", "Dismiss notification");
  closeBtn.textContent = "×";
  closeBtn.addEventListener("click", () => dismissToast(toast));
  actions.appendChild(closeBtn);

  toast.appendChild(actions);
  elements.toastRegion.appendChild(toast);

  toastTimers.set(
    toast,
    window.setTimeout(() => dismissToast(toast), durationMs),
  );
  return toast;
}

async function handleCopyCheckin() {
  const markdown = buildCheckinMarkdown();
  const ok = await copyTextToClipboard(markdown);

  if (copyTimeoutId !== null) {
    window.clearTimeout(copyTimeoutId);
  }

  elements.copyCheckinBtn.textContent = ok ? "Copied!" : "Copy Failed";
  elements.copyCheckinBtn.classList.toggle("is-copied", ok);
  if (ok) {
    showToast("Check-in Markdown copied to clipboard.");
  }
  copyTimeoutId = window.setTimeout(() => {
    elements.copyCheckinBtn.textContent = "Copy Check-in";
    elements.copyCheckinBtn.classList.remove("is-copied");
    copyTimeoutId = null;
  }, COPY_FEEDBACK_TIMEOUT_MS);
}

function disarmReset() {
  if (resetTimeoutId !== null) {
    window.clearTimeout(resetTimeoutId);
    resetTimeoutId = null;
  }
  resetArmed = false;
  elements.resetTodayBtn.textContent = "Reset Today";
  elements.resetTodayBtn.classList.remove("is-armed");
}

function exportBackup() {
  try {
    const backup = Object.create(null);
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith("gym-stuff:")) backup[key] = localStorage.getItem(key);
    }
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `gym-stuff-backup-${getLocalDateKey()}.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    setDialogFeedback("Backup download started.");
  } catch {
    setDialogFeedback("Unable to export a backup from this browser.");
  }
}

async function importBackup(file) {
  let backup;
  try {
    backup = JSON.parse(await file.text());
  } catch {
    setDialogFeedback("Unable to read this file. Choose a JSON backup.");
    return;
  }

  let sessions = 0;
  let importedPrefs = false;
  let failed = 0;
  for (const [key, value] of Object.entries(isPlainObject(backup) ? backup : {})) {
    const target = parseSessionKey(key);
    if (!target && key !== PREFS_KEY) continue;
    let raw;
    try {
      raw = typeof value === "string" ? JSON.parse(value) : value;
    } catch {
      continue;
    }
    if (!isPlainObject(raw)) continue;
    let sanitized;
    if (target) {
      if (!isPlainObject(raw.exercises)) continue;
      const hasExercise = target.program.exercises.some(({ id }) => {
        const ex = raw.exercises[id];
        return isPlainObject(ex) && (
          Array.isArray(ex.sets) || typeof ex.note === "string" || Number.isFinite(ex.weightKg)
        );
      });
      if (!hasExercise) continue;
      sanitized = sanitizeSession(raw, target.program);
    } else {
      if (typeof raw.soundEnabled !== "boolean" && !isPlainObject(raw.collapsed)) continue;
      sanitized = sanitizePrefs(raw);
    }
    if (!safeSetItem(key, JSON.stringify(sanitized))) {
      failed++;
    } else if (target) {
      sessions++;
    } else {
      importedPrefs = true;
    }
  }

  if (!sessions && !importedPrefs) {
    setDialogFeedback(failed ? "Unable to save the backup." : "No valid sessions or preferences found.");
    return;
  }

  prefs = loadPrefs();
  reloadActiveSession();
  renderTimerBanner();
  const summary = `Imported ${sessions} session${sessions === 1 ? "" : "s"}${importedPrefs ? " and preferences" : ""}.`;
  setDialogFeedback(failed ? `${summary} ${failed} entries could not be saved.` : summary);
}

function scanHistoryEntries() {
  const entries = [];

  try {
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const storageKey = window.localStorage.key(i);
      if (!storageKey) continue;
      const target = parseSessionKey(storageKey);
      if (!target) continue;
      const { program, dateKey } = target;
      const sanitized = readStoredSessionOnly(program, dateKey);
      if (!sanitized) continue;

      const counts = countSets(program, sanitized);
      const totalDoneSets = counts.done + counts.optDone;
      if (!totalDoneSets && !Object.values(sanitized.exercises).some((ex) => ex.note.trim())) {
        continue;
      }
      let status = "note";
      if (counts.total > 0 && counts.done === counts.total) {
        status = "completed";
      } else if (totalDoneSets > 0) {
        status = "started";
      }
      entries.push({
        program,
        dateKey,
        session: sanitized,
        counts,
        status,
      });
    }
  } catch {
    return [];
  }

  entries.sort((a, b) => {
    const dateCmp = b.dateKey.localeCompare(a.dateKey);
    if (dateCmp !== 0) return dateCmp;
    return PROGRAMS.indexOf(a.program) - PROGRAMS.indexOf(b.program);
  });

  return entries;
}

function formatExerciseLogLine(exercise, exState, name = exercise.name) {
  const doneSets = exState.sets.filter(Boolean).length;
  const trimmedNote = exState.note.trim();
  const swapText =
    exercise.altVideo && exState.videoMode === "alt"
      ? ` [${exercise.altVideo.label}]`
      : "";
  const noteText = trimmedNote ? ` — ${trimmedNote}` : "";
  const reps = exState.reps.filter((value) => value !== null);
  const repText = reps.length ? ` (${reps.join(", ")} reps)` : "";
  return `${name}${swapText}: ${doneSets}/${exercise.targetSets} sets @ ${formatWeight(exState.weightKg)} kg${repText}${noteText}`;
}

function buildLoggedExerciseList(entry) {
  const list = document.createElement("ul");
  list.className = "history-exercise-list";
  for (const exercise of entry.program.exercises) {
    const exState = entry.session.exercises[exercise.id];
    if (!exState) continue;
    const doneSets = exState.sets.filter(Boolean).length;
    if (doneSets === 0 && !exState.note.trim()) continue;
    const li = document.createElement("li");
    li.textContent = formatExerciseLogLine(exercise, exState);
    list.appendChild(li);
  }
  return list;
}

const ENTRY_STATUS_LABELS = {
  completed: "Completed",
  started: "In Progress",
  note: "Notes only",
};

function getEntryStatusClass(status) {
  if (status === "completed") return "is-completed";
  if (status === "started") return "is-started";
  return "is-note";
}

function createEntryCopyButton(entry) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "entry-copy-btn";
  button.textContent = "Copy";
  button.setAttribute("aria-label", `Copy ${entry.program.title} check-in for ${entry.dateKey}`);
  button.addEventListener("click", async () => {
    const markdown = buildCheckinMarkdown(entry.program, entry.session, entry.dateKey);
    const ok = await copyTextToClipboard(markdown);
    setDialogFeedback(ok ? `Copied check-in for ${entry.dateKey}.` : "Unable to copy to clipboard.");
  });
  return button;
}

function renderHistoryList() {
  const entries = scanHistoryEntries();
  if (entries.length === 0) {
    const empty = document.createElement("p");
    empty.className = "history-empty";
    empty.textContent =
      "No logged workout sessions yet. Complete a set or add a note to build your history.";
    elements.historyList.replaceChildren(empty);
    return;
  }

  const fragment = document.createDocumentFragment();
  for (const entry of entries) {
    const card = document.createElement("article");
    card.className = "history-entry";

    const header = document.createElement("div");
    header.className = "history-entry-header";

    const title = document.createElement("span");
    title.className = "history-entry-title";
    title.textContent = `${formatFriendlyDate(entry.dateKey)} · ${entry.program.title}`;

    const meta = document.createElement("span");
    meta.className = "history-entry-meta";
    const optPart =
      entry.counts.optDone > 0 ? ` + ${entry.counts.optDone} opt` : "";
    meta.textContent = `${entry.dateKey} · ${entry.counts.done}/${entry.counts.total} core${optPart}`;

    header.append(title, meta, createEntryCopyButton(entry));
    card.appendChild(header);

    const list = buildLoggedExerciseList(entry);
    if (list.childElementCount > 0) {
      card.appendChild(list);
    }
    fragment.appendChild(card);
  }

  elements.historyList.replaceChildren(fragment);
}

function formatShortTime(isoString) {
  if (!isoString) return "";
  const dt = new Date(isoString);
  if (Number.isNaN(dt.getTime())) return "";
  try {
    return new Intl.DateTimeFormat(undefined, {
      hour: "numeric",
      minute: "2-digit",
    }).format(dt);
  } catch {
    return "";
  }
}

function formatMonthYear(year, monthIndex) {
  const dt = new Date(year, monthIndex, 1);
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: "long",
      year: "numeric",
    }).format(dt);
  } catch {
    return `${year}-${String(monthIndex + 1).padStart(2, "0")}`;
  }
}

function buildDateKey(year, monthIndex, day) {
  return `${year}-${String(monthIndex + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function getProgramCalendarClass(programId) {
  const normalized = String(programId || "").toLowerCase();
  if (normalized === "push") return "cal-badge-push";
  if (normalized === "pull") return "cal-badge-pull";
  if (normalized === "legs") return "cal-badge-legs";
  return "cal-badge-push";
}

function renderCalendarDayDetail(dateKey, entriesForDay) {
  const fragment = document.createDocumentFragment();

  const header = document.createElement("div");
  header.className = "calendar-detail-header";

  const heading = document.createElement("h3");
  heading.className = "calendar-detail-date";
  heading.textContent = formatFriendlyDate(dateKey);

  const iso = document.createElement("span");
  iso.className = "calendar-detail-iso";
  iso.textContent = dateKey === currentDateKey ? `${dateKey} · Today` : dateKey;

  header.append(heading, iso);
  fragment.appendChild(header);

  if (!entriesForDay || entriesForDay.length === 0) {
    const empty = document.createElement("p");
    empty.className = "calendar-detail-empty";
    empty.textContent = "Rest day — no workout logged.";
    fragment.appendChild(empty);
    elements.calendarDayDetail.replaceChildren(fragment);
    return;
  }

  const list = document.createElement("div");
  list.className = "calendar-detail-list";

  for (const entry of entriesForDay) {
    const card = document.createElement("article");
    card.className = "calendar-detail-card";

    const top = document.createElement("div");
    top.className = "calendar-detail-card-top";

    const titleWrap = document.createElement("div");
    titleWrap.className = "calendar-detail-title-wrap";

    const dot = document.createElement("span");
    dot.className = `cal-dot cal-type-${entry.program.id.toLowerCase()}`;
    dot.setAttribute("aria-hidden", "true");

    const title = document.createElement("span");
    title.className = "calendar-detail-program";
    title.textContent = entry.program.title;

    const statusPill = document.createElement("span");
    statusPill.className = `calendar-status-pill ${getEntryStatusClass(entry.status)}`;
    statusPill.textContent = ENTRY_STATUS_LABELS[entry.status] || ENTRY_STATUS_LABELS.note;

    titleWrap.append(dot, title, statusPill);

    const meta = document.createElement("span");
    meta.className = "calendar-detail-meta";
    const optPart =
      entry.counts.optDone > 0 ? ` + ${entry.counts.optDone} opt` : "";
    const timeLabel = entry.session.completedAt
      ? ` · Finished ${formatShortTime(entry.session.completedAt)}`
      : entry.session.startedAt
        ? ` · Started ${formatShortTime(entry.session.startedAt)}`
        : "";
    meta.textContent = `${entry.counts.done}/${entry.counts.total} core${optPart}${timeLabel}`;

    top.append(titleWrap, meta, createEntryCopyButton(entry));
    card.appendChild(top);

    const exList = buildLoggedExerciseList(entry);
    if (exList.childElementCount > 0) {
      card.appendChild(exList);
    }

    list.appendChild(card);
  }

  fragment.appendChild(list);
  elements.calendarDayDetail.replaceChildren(fragment);
}

function renderCalendar() {
  const entries = scanHistoryEntries();
  const entriesByDate = new Map();
  for (const entry of entries) {
    const existing = entriesByDate.get(entry.dateKey);
    if (existing) {
      existing.push(entry);
    } else {
      entriesByDate.set(entry.dateKey, [entry]);
    }
  }

  const todayYear = Number(currentDateKey.slice(0, 4));
  const todayMonth = Number(currentDateKey.slice(5, 7)) - 1;
  const isCurrentMonth = calendarYear === todayYear && calendarMonth === todayMonth;

  elements.calendarMonthLabel.textContent = formatMonthYear(calendarYear, calendarMonth);
  elements.calendarTodayBtn.hidden = isCurrentMonth;

  const monthPrefix = `${calendarYear}-${String(calendarMonth + 1).padStart(2, "0")}-`;
  let monthWorkouts = 0;
  let monthCompleted = 0;
  for (const entry of entries) {
    if (!entry.dateKey.startsWith(monthPrefix)) continue;
    if (entry.status === "note") continue;
    monthWorkouts += 1;
    if (entry.status === "completed") {
      monthCompleted += 1;
    }
  }

  if (monthWorkouts === 0) {
    elements.calendarMonthStats.textContent = "0 workouts this month";
  } else {
    const workoutWord = monthWorkouts === 1 ? "workout" : "workouts";
    elements.calendarMonthStats.textContent = `${monthWorkouts} ${workoutWord} (${monthCompleted} completed)`;
  }

  const firstOfMonth = new Date(calendarYear, calendarMonth, 1);
  const startWeekday = (firstOfMonth.getDay() + 6) % 7; // Monday = 0 .. Sunday = 6
  const daysInMonth = new Date(calendarYear, calendarMonth + 1, 0).getDate();

  if (!selectedCalendarDateKey.startsWith(monthPrefix)) {
    selectedCalendarDateKey = isCurrentMonth
      ? currentDateKey
      : buildDateKey(calendarYear, calendarMonth, 1);
  }

  const fragment = document.createDocumentFragment();
  for (let i = 0; i < startWeekday; i += 1) {
    const spacer = document.createElement("div");
    spacer.className = "calendar-spacer";
    spacer.setAttribute("aria-hidden", "true");
    fragment.appendChild(spacer);
  }

  for (let day = 1; day <= daysInMonth; day += 1) {
    const dateKey = buildDateKey(calendarYear, calendarMonth, day);
    const dayEntries = entriesByDate.get(dateKey) || [];
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "calendar-day";
    btn.dataset.date = dateKey;
    if (dateKey === currentDateKey) btn.classList.add("is-today");
    if (dateKey === selectedCalendarDateKey) btn.classList.add("is-selected");
    btn.setAttribute("aria-pressed", String(dateKey === selectedCalendarDateKey));

    const summaryText =
      dayEntries.length > 0
        ? dayEntries
            .map(
              (entry) =>
                `${entry.program.shortTitle || entry.program.title} (${ENTRY_STATUS_LABELS[entry.status] || entry.status})`,
            )
            .join(", ")
        : "Rest day";
    btn.setAttribute("aria-label", `${formatFriendlyDate(dateKey)}: ${summaryText}`);

    const num = document.createElement("span");
    num.className = "calendar-day-num";
    num.textContent = String(day);
    btn.appendChild(num);

    if (dayEntries.length > 0) {
      const badges = document.createElement("span");
      badges.className = "calendar-day-badges";
      for (const entry of dayEntries) {
        const badge = document.createElement("span");
        const typeClass = getProgramCalendarClass(entry.program.id);
        const statusClass = getEntryStatusClass(entry.status);
        badge.className = `cal-badge ${typeClass} ${statusClass}`;
        const shortName = entry.program.shortTitle || entry.program.title;
        badge.textContent =
          entry.status === "completed" ? `${shortName}✓` : shortName;
        badges.appendChild(badge);
      }
      btn.appendChild(badges);
    }

    btn.addEventListener("click", () => {
      selectedCalendarDateKey = dateKey;
      renderCalendar();
    });

    fragment.appendChild(btn);
  }

  elements.calendarGrid.replaceChildren(fragment);
  renderCalendarDayDetail(
    selectedCalendarDateKey,
    entriesByDate.get(selectedCalendarDateKey) || [],
  );
}

function shiftCalendarMonth(delta) {
  const next = new Date(calendarYear, calendarMonth + delta, 1);
  calendarYear = next.getFullYear();
  calendarMonth = next.getMonth();
  renderCalendar();
}

function setDialogTab(tabName) {
  const isCheckin = tabName === "checkin";
  const isCalendar = tabName === "calendar";
  const isHistory = tabName === "history";

  elements.dialogTabCheckin.classList.toggle("is-active", isCheckin);
  elements.dialogTabCheckin.setAttribute("aria-selected", String(isCheckin));
  elements.dialogPanelCheckin.hidden = !isCheckin;

  elements.dialogTabCalendar.classList.toggle("is-active", isCalendar);
  elements.dialogTabCalendar.setAttribute("aria-selected", String(isCalendar));
  elements.dialogPanelCalendar.hidden = !isCalendar;

  elements.dialogTabHistory.classList.toggle("is-active", isHistory);
  elements.dialogTabHistory.setAttribute("aria-selected", String(isHistory));
  elements.dialogPanelHistory.hidden = !isHistory;

  if (isCalendar) {
    renderCalendar();
  } else if (isHistory) {
    renderHistoryList();
  }
}

function setDialogFeedback(message) {
  elements.dialogFeedback.textContent = message;
}

function openHistoryDialog(initialTab = "checkin") {
  lastFocusedBeforeDialog = document.activeElement;
  elements.checkinPreview.textContent = buildCheckinMarkdown();
  calendarYear = Number(currentDateKey.slice(0, 4));
  calendarMonth = Number(currentDateKey.slice(5, 7)) - 1;
  selectedCalendarDateKey = currentDateKey;
  setDialogFeedback("");
  setDialogTab(initialTab);
  renderHistoryList();
  if (typeof elements.historyDialog.showModal === "function") {
    elements.historyDialog.showModal();
  }
}

function closeHistoryDialog() {
  if (elements.historyDialog.open) {
    elements.historyDialog.close();
  }
}

function renderProgramHeader() {
  elements.title.textContent = activeProgram.title;
  elements.subtitle.textContent = activeProgram.subtitle;
  elements.sessionDuration.textContent = activeProgram.durationMinutes || "";
  elements.sessionDuration.hidden = !activeProgram.durationMinutes;
  elements.sessionRestGuide.textContent = activeProgram.restGuide
    ? `Rest: ${activeProgram.restGuide}`
    : "";
  elements.sessionRestGuide.hidden = !activeProgram.restGuide;
  updateDocumentTitle();
}

function renderProgramSwitcher() {
  const restoreTabFocus = Boolean(
    elements.programSwitcher &&
      document.activeElement &&
      elements.programSwitcher.contains(document.activeElement),
  );
  let activeBtn = null;
  const fragment = document.createDocumentFragment();
  for (const item of PROGRAMS) {
    const btn = document.createElement("button");
    btn.type = "button";
    const isActive = item.id === activeProgram.id;
    btn.className = isActive ? "program-tab is-active" : "program-tab";
    if (isActive) {
      btn.setAttribute("aria-current", "page");
      activeBtn = btn;
    }

    const labelSpan = document.createElement("span");
    labelSpan.className = "tab-title";
    labelSpan.textContent = item.shortTitle || item.title;
    btn.appendChild(labelSpan);

    const itemSession = isActive
      ? session
      : readStoredSessionOnly(item, currentDateKey);
    if (itemSession) {
      const { done, total, optDone } = countSets(item, itemSession);
      if (done > 0) {
        const badge = document.createElement("span");
        badge.className = done === total && total > 0 ? "tab-badge is-done" : "tab-badge";
        badge.textContent = done === total && total > 0 ? "✓" : `${done}/${total}`;
        badge.setAttribute("aria-label", `${done} of ${total} core sets completed`);
        btn.appendChild(badge);
      } else if (optDone > 0) {
        const badge = document.createElement("span");
        badge.className = "tab-badge is-optional";
        badge.textContent = `+${optDone} opt`;
        badge.setAttribute("aria-label", `${optDone} optional sets completed`);
        btn.appendChild(badge);
      }
    }

    btn.addEventListener("click", () => {
      switchProgram(item);
    });
    fragment.appendChild(btn);
  }
  elements.programSwitcher.replaceChildren(fragment);
  if (restoreTabFocus && activeBtn) {
    activeBtn.focus({ preventScroll: true });
  }
}

function hasDeepLinkQuery() {
  const params = new URLSearchParams(window.location.search);
  return params.has("program") || params.has("workout");
}

/** Drop ?program= / ?workout= (keeping any other params) so reloads honour the hash. */
function clearDeepLinkQuery(hash = window.location.hash) {
  if (!hasDeepLinkQuery()) return;
  const params = new URLSearchParams(window.location.search);
  params.delete("program");
  params.delete("workout");
  const query = params.toString();
  try {
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${query ? `?${query}` : ""}${hash}`,
    );
  } catch {
  }
}

function isSessionInProgress(targetSession = session) {
  const { done, total, optDone } = countSets(activeProgram, targetSession);
  return done + optDone > 0 && !(total > 0 && done === total);
}

function shouldDeferDayRollover() {
  return isSessionInProgress() || timer.status === "running";
}

function setCurrentDateKey(nextKey) {
  pendingRolloverKey = null;
  if (nextKey === currentDateKey) return;
  currentDateKey = nextKey;
  calendarYear = Number(nextKey.slice(0, 4));
  calendarMonth = Number(nextKey.slice(5, 7)) - 1;
  selectedCalendarDateKey = nextKey;
  const rolloverToast = elements.toastRegion.querySelector('[data-toast-id="day-rollover"]');
  if (rolloverToast) dismissToast(rolloverToast);
}

function notifyPendingDayRollover(latestKey) {
  pendingRolloverKey = latestKey;
  showToast("New day started — you're still on yesterday's workout.", {
    actionLabel: "Switch to Today",
    id: "day-rollover",
    durationMs: ROLLOVER_TOAST_TIMEOUT_MS,
    onAction: () => applyDayRollover(getLocalDateKey()),
  });
}

function resetSessionView() {
  expandedVideos.clear();
  exerciseFilter = "all";
  hiddenCompletedInFilter.clear();
  updateFilterButtons();
  disarmReset();
}

function reloadActiveSession() {
  ({ session, prior } = loadSession());
  resetSessionView();
  renderProgramSwitcher();
  renderProgress();
  renderAllExercises();
  if (elements.historyDialog.open) {
    elements.checkinPreview.textContent = buildCheckinMarkdown();
    if (!elements.dialogPanelCalendar.hidden) renderCalendar();
    if (!elements.dialogPanelHistory.hidden) renderHistoryList();
  }
}

function applyDayRollover(latestKey) {
  setCurrentDateKey(latestKey);
  reloadActiveSession();
}

function switchProgram(nextProgram, { updateHash = true, scrollTop = true } = {}) {
  if (!nextProgram || nextProgram.id === activeProgram.id) return;

  // Decide the date against the session being left: an in-progress workout (or
  // running timer) pins the current day until the user opts into "today".
  const latestKey = getLocalDateKey();
  if (latestKey !== currentDateKey) {
    if (shouldDeferDayRollover()) {
      notifyPendingDayRollover(latestKey);
    } else {
      setCurrentDateKey(latestKey);
    }
  }

  activeProgram = nextProgram;
  safeSetItem(ACTIVE_PROGRAM_KEY, activeProgram.id);

  if (updateHash) {
    try {
      window.history.replaceState(null, "", `#${activeProgram.id}`);
    } catch {
    }
  }

  renderProgramHeader();
  reloadActiveSession();

  if (scrollTop) {
    window.scrollTo({
      top: 0,
      behavior: prefersReducedMotion() ? "auto" : "smooth",
    });
  }
}

function handleDayRolloverIfNeeded() {
  const latestKey = getLocalDateKey();
  if (latestKey === currentDateKey) {
    pendingRolloverKey = null;
    return;
  }
  if (shouldDeferDayRollover()) {
    notifyPendingDayRollover(latestKey);
    return;
  }
  applyDayRollover(latestKey);
}

function init() {
  safeSetItem(ACTIVE_PROGRAM_KEY, activeProgram.id);
  if (hasDeepLinkQuery()) {
    clearDeepLinkQuery(`#${activeProgram.id}`);
  }
  hydrateTimer();

  renderProgramHeader();
  renderProgramSwitcher();
  renderProgress();
  renderTimerBanner();
  renderAllExercises();
  updateDockClearance();

  if ("serviceWorker" in navigator && window.location.protocol !== "file:") {
    try {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    } catch {
      // Storage-restricted contexts can block access synchronously.
    }
  }

  window.addEventListener("resize", updateDockClearance);

  window.addEventListener("hashchange", () => {
    clearDeepLinkQuery();
    const hashId = window.location.hash.replace(/^#/, "");
    const target = findProgramById(hashId);
    if (target) {
      switchProgram(target, { updateHash: false });
    }
  });

  window.addEventListener("storage", (event) => {
    if (event.key === TIMER_KEY) {
      applyExternalTimer(parseStoredTimer(event.newValue));
    } else if (event.key === null) {
      applyExternalTimer({ status: "idle" });
    }
  });

  elements.filterAllBtn.addEventListener("click", () => setExerciseFilter("all"));
  elements.filterRemainingBtn.addEventListener("click", () =>
    setExerciseFilter("remaining"),
  );

  elements.restSoundToggle.addEventListener("click", () => {
    prefs.soundEnabled = !prefs.soundEnabled;
    savePrefs();
    if (prefs.soundEnabled) {
      unlockAudio();
    }
    renderSoundToggle();
  });

  elements.restMinus.addEventListener("click", () => adjustRestTimer(-15));
  elements.restPlus.addEventListener("click", () => adjustRestTimer(30));
  elements.restDismiss.addEventListener("click", dismissRestTimer);

  elements.copyCheckinBtn.addEventListener("click", handleCopyCheckin);
  elements.heroCopyCheckinBtn.addEventListener("click", handleCopyCheckin);

  elements.historyBtn.addEventListener("click", () => openHistoryDialog("checkin"));
  if (elements.sessionDateBtn) {
    elements.sessionDateBtn.addEventListener("click", () =>
      openHistoryDialog("calendar"),
    );
  }
  elements.historyCloseBtn.addEventListener("click", closeHistoryDialog);

  elements.dialogTabCheckin.addEventListener("click", () => {
    setDialogFeedback("");
    setDialogTab("checkin");
  });
  elements.dialogTabCalendar.addEventListener("click", () => {
    setDialogFeedback("");
    setDialogTab("calendar");
  });
  elements.dialogTabHistory.addEventListener("click", () => {
    setDialogFeedback("");
    setDialogTab("history");
  });

  elements.calendarPrevBtn.addEventListener("click", () => shiftCalendarMonth(-1));
  elements.calendarNextBtn.addEventListener("click", () => shiftCalendarMonth(1));
  elements.calendarTodayBtn.addEventListener("click", () => {
    calendarYear = Number(currentDateKey.slice(0, 4));
    calendarMonth = Number(currentDateKey.slice(5, 7)) - 1;
    selectedCalendarDateKey = currentDateKey;
    renderCalendar();
  });

  elements.exportJsonBtn.addEventListener("click", exportBackup);
  elements.importJsonBtn.addEventListener("click", () => elements.importJsonFile.click());
  elements.importJsonFile.addEventListener("change", () => {
    const [file] = elements.importJsonFile.files;
    elements.importJsonFile.value = "";
    if (file) importBackup(file);
  });

  elements.dialogCopyBtn.addEventListener("click", async () => {
    const ok = await copyTextToClipboard(buildCheckinMarkdown());
    setDialogFeedback(
      ok ? "Copied check-in Markdown to clipboard." : "Unable to copy to clipboard.",
    );
  });

  elements.dialogShareBtn.addEventListener("click", async () => {
    const markdown = buildCheckinMarkdown();
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({
          title: `${activeProgram.title} (${currentDateKey})`,
          text: markdown,
        });
        setDialogFeedback("Check-in shared.");
        return;
      } catch (err) {
        if (err && err.name === "AbortError") {
          return;
        }
      }
    }
    const ok = await copyTextToClipboard(markdown);
    setDialogFeedback(
      ok
        ? "Sharing unavailable here — copied check-in to clipboard."
        : "Unable to share or copy check-in.",
    );
  });

  elements.historyDialog.addEventListener("click", (event) => {
    if (event.target === elements.historyDialog) {
      closeHistoryDialog();
    }
  });

  elements.historyDialog.addEventListener("close", () => {
    if (
      lastFocusedBeforeDialog &&
      typeof lastFocusedBeforeDialog.focus === "function"
    ) {
      lastFocusedBeforeDialog.focus();
    } else {
      elements.historyBtn.focus();
    }
    lastFocusedBeforeDialog = null;
  });

  elements.resetTodayBtn.addEventListener("click", () => {
    if (!resetArmed) {
      resetArmed = true;
      elements.resetTodayBtn.textContent = "Confirm Reset?";
      elements.resetTodayBtn.classList.add("is-armed");
      resetTimeoutId = window.setTimeout(disarmReset, RESET_CONFIRM_TIMEOUT_MS);
      return;
    }

    disarmReset();

    let hadSavedEntry = false;
    try {
      hadSavedEntry =
        window.localStorage.getItem(getStorageKey(activeProgram.id, currentDateKey)) !==
        null;
    } catch {
      hadSavedEntry = false;
    }

    const undoSnapshot = {
      programId: activeProgram.id,
      programTitle: activeProgram.title,
      dateKey: currentDateKey,
      sessionSnapshot: cloneSessionData(session),
      collapsedIds: getCollapsedIds(),
      hadSavedEntry,
    };

    session = createDefaultSession(activeProgram);
    saveSession();
    resetSessionView();
    setCollapsedIds([]);
    dismissRestTimer();
    renderProgramSwitcher();
    renderProgress();
    renderAllExercises();
    announceSr(`${activeProgram.title} session reset for today.`);

    showToast(`${activeProgram.title} reset for today.`, {
      actionLabel: "Undo",
      id: `reset-${undoSnapshot.programId}-${undoSnapshot.dateKey}`,
      durationMs: UNDO_TOAST_TIMEOUT_MS,
      onAction: () => {
        const key = getStorageKey(undoSnapshot.programId, undoSnapshot.dateKey);
        if (undoSnapshot.hadSavedEntry) {
          safeSetItem(key, JSON.stringify(undoSnapshot.sessionSnapshot));
        } else {
          safeRemoveItem(key);
        }
        setCollapsedIds(undoSnapshot.collapsedIds, undoSnapshot.programId, undoSnapshot.dateKey);

        if (
          activeProgram.id === undoSnapshot.programId &&
          currentDateKey === undoSnapshot.dateKey
        ) {
          session = sanitizeSession(undoSnapshot.sessionSnapshot, activeProgram);
          renderProgramSwitcher();
          renderProgress();
          renderAllExercises();
        } else {
          renderProgramSwitcher();
        }
        announceSr(`Restored ${undoSnapshot.programTitle} session.`);
      },
    });
  });

  window.setInterval(() => {
    if (!document.hidden && (!pendingRolloverKey || !shouldDeferDayRollover())) {
      handleDayRolloverIfNeeded();
    }
  }, 60000);

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      // Settle an expired timer first so it doesn't needlessly pin yesterday.
      syncTimer();
      handleDayRolloverIfNeeded();
    }
  });
}

init();
