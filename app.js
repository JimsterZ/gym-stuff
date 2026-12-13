import { PROGRAMS } from "./data/workouts.js";

const STORAGE_PREFIX = "gym-stuff:session:v1";
const ACTIVE_PROGRAM_KEY = "gym-stuff:active-program:v1";
const RESET_CONFIRM_TIMEOUT_MS = 4000;
const COPY_FEEDBACK_TIMEOUT_MS = 2000;

let activeProgram = resolveInitialProgram();

const elements = {
  programSwitcher: document.getElementById("program-switcher"),
  title: document.getElementById("workout-title"),
  subtitle: document.getElementById("workout-subtitle"),
  setsCounter: document.getElementById("sets-counter"),
  sessionDate: document.getElementById("session-date"),
  progressTrack: document.getElementById("progress-track"),
  progressFill: document.getElementById("progress-fill"),
  restBanner: document.getElementById("rest-banner"),
  restTime: document.getElementById("rest-time"),
  restLabel: document.getElementById("rest-label"),
  restMinus: document.getElementById("rest-minus"),
  restPlus: document.getElementById("rest-plus"),
  restDismiss: document.getElementById("rest-dismiss"),
  exerciseList: document.getElementById("exercise-list"),
  copyCheckinBtn: document.getElementById("copy-checkin-btn"),
  resetTodayBtn: document.getElementById("reset-today-btn"),
};

let currentDateKey = getLocalDateKey();
let session = loadSession(activeProgram, currentDateKey);
let timer = { status: "idle" };
let timerIntervalId = null;
const expandedVideos = new Set();
let resetArmed = false;
let resetTimeoutId = null;
let copyTimeoutId = null;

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
    note: "",
    videoMode: "primary",
  };
}

function createDefaultSession(targetProgram) {
  const exercises = {};
  for (const exercise of targetProgram.exercises) {
    exercises[exercise.id] = createDefaultExerciseState(exercise);
  }
  return { exercises };
}

function sanitizeSession(raw, targetProgram) {
  const defaults = createDefaultSession(targetProgram);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return defaults;
  }

  const rawExercises =
    raw.exercises && typeof raw.exercises === "object" && !Array.isArray(raw.exercises)
      ? raw.exercises
      : {};

  for (const exercise of targetProgram.exercises) {
    const candidate = rawExercises[exercise.id];
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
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
      note,
      videoMode,
    };
  }

  return defaults;
}

function loadSession(targetProgram, dateKey) {
  try {
    const raw = window.localStorage.getItem(getStorageKey(targetProgram.id, dateKey));
    if (!raw) {
      return createDefaultSession(targetProgram);
    }
    return sanitizeSession(JSON.parse(raw), targetProgram);
  } catch {
    return createDefaultSession(targetProgram);
  }
}

function saveSession() {
  try {
    window.localStorage.setItem(
      getStorageKey(activeProgram.id, currentDateKey),
      JSON.stringify(session),
    );
  } catch {
  }
}

function clearSavedSession() {
  try {
    window.localStorage.removeItem(getStorageKey(activeProgram.id, currentDateKey));
  } catch {
  }
}

function countCoreSets() {
  let done = 0;
  let total = 0;
  for (const exercise of activeProgram.exercises) {
    if (exercise.optional) continue;
    total += exercise.targetSets;
    const exState = session.exercises[exercise.id];
    done += exState.sets.filter(Boolean).length;
  }
  return { done, total };
}

function renderProgress() {
  const { done, total } = countCoreSets();
  elements.setsCounter.textContent = `${done} / ${total} sets`;
  elements.sessionDate.textContent = currentDateKey;

  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  elements.progressFill.style.width = `${pct}%`;
  elements.progressFill.classList.toggle("is-complete", total > 0 && done === total);
  elements.progressTrack.setAttribute("aria-valuemax", String(total));
  elements.progressTrack.setAttribute("aria-valuenow", String(done));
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

function syncTimer() {
  if (timer.status === "running") {
    const remaining = getRemainingSeconds(timer);
    if (remaining <= 0) {
      timer = {
        status: "done",
        exerciseId: timer.exerciseId,
        exerciseName: timer.exerciseName,
        durationSec: timer.durationSec,
      };
      stopTimerInterval();
      if (typeof navigator.vibrate === "function") {
        navigator.vibrate([150, 80, 150]);
      }
    }
  }
  renderTimerBanner();
}

function startRestTimer(exercise) {
  stopTimerInterval();
  timer = {
    status: "running",
    exerciseId: exercise.id,
    exerciseName: exercise.name,
    durationSec: exercise.restSeconds,
    endsAtMs: Date.now() + exercise.restSeconds * 1000,
  };
  timerIntervalId = window.setInterval(syncTimer, 250);
  renderTimerBanner();
}

function adjustRestTimer(deltaSec) {
  if (timer.status === "running") {
    const nextEndsAtMs = timer.endsAtMs + deltaSec * 1000;
    if (nextEndsAtMs <= Date.now()) {
      timer = {
        status: "done",
        exerciseId: timer.exerciseId,
        exerciseName: timer.exerciseName,
        durationSec: timer.durationSec,
      };
      stopTimerInterval();
    } else {
      timer = {
        ...timer,
        durationSec: Math.max(0, timer.durationSec + deltaSec),
        endsAtMs: nextEndsAtMs,
      };
    }
    renderTimerBanner();
    return;
  }

  if (timer.status === "done" && deltaSec > 0) {
    stopTimerInterval();
    timer = {
      status: "running",
      exerciseId: timer.exerciseId,
      exerciseName: timer.exerciseName,
      durationSec: deltaSec,
      endsAtMs: Date.now() + deltaSec * 1000,
    };
    timerIntervalId = window.setInterval(syncTimer, 250);
    renderTimerBanner();
  }
}

function dismissRestTimer() {
  stopTimerInterval();
  timer = { status: "idle" };
  renderTimerBanner();
}

function renderTimerBanner() {
  if (timer.status === "idle") {
    elements.restBanner.hidden = true;
    elements.restBanner.classList.remove("is-done");
    return;
  }

  elements.restBanner.hidden = false;

  if (timer.status === "done") {
    elements.restBanner.classList.add("is-done");
    elements.restTime.textContent = "Rest Done";
    elements.restLabel.textContent = timer.exerciseName;
    elements.restMinus.disabled = true;
    return;
  }

  elements.restBanner.classList.remove("is-done");
  elements.restTime.textContent = formatClock(getRemainingSeconds(timer));
  elements.restLabel.textContent = `Rest · ${timer.exerciseName}`;
  elements.restMinus.disabled = false;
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

  if (exercise.altVideo) {
    const swapRow = document.createElement("div");
    swapRow.className = "video-swap-row";

    const primaryBtn = document.createElement("button");
    primaryBtn.type = "button";
    primaryBtn.className = "swap-btn";
    primaryBtn.textContent = exercise.video.label || "Default";
    primaryBtn.setAttribute("aria-pressed", String(exState.videoMode === "primary"));
    primaryBtn.addEventListener("click", () => {
      if (exState.videoMode !== "primary") {
        exState.videoMode = "primary";
        saveSession();
        renderVideoSection(exercise, container);
      }
    });

    const altBtn = document.createElement("button");
    altBtn.type = "button";
    altBtn.className = "swap-btn";
    altBtn.textContent = exercise.altVideo.label;
    altBtn.setAttribute("aria-pressed", String(exState.videoMode === "alt"));
    altBtn.addEventListener("click", () => {
      if (exState.videoMode !== "alt") {
        exState.videoMode = "alt";
        saveSession();
        renderVideoSection(exercise, container);
      }
    });

    swapRow.append(primaryBtn, altBtn);
    container.appendChild(swapRow);
  }

  if (!isExpanded) {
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
    facadeBtn.addEventListener("click", () => {
      expandedVideos.add(exercise.id);
      renderVideoSection(exercise, container);
    });

    const linksRow = document.createElement("div");
    linksRow.className = "video-links-row";
    linksRow.appendChild(createYoutubeLink(activeVideo.url));

    container.append(facadeBtn, linksRow);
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

  embedFrame.appendChild(iframe);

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

  linksRow.append(hideBtn, createYoutubeLink(activeVideo.url));
  container.append(embedFrame, linksRow);
}

function createYoutubeLink(url) {
  const link = document.createElement("a");
  link.className = "youtube-link";
  link.href = url;
  link.target = "_blank";
  link.rel = "noopener";
  link.textContent = "Open in YouTube ↗";
  return link;
}

function updateCardCompletion(card, exState) {
  const allDone = exState.sets.every(Boolean);
  card.classList.toggle("is-complete", allDone);
}

function renderExerciseCard(exercise, index) {
  const exState = session.exercises[exercise.id];
  const card = document.createElement("article");
  card.className = "exercise-card";
  updateCardCompletion(card, exState);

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

  if (exercise.optional) {
    const optBadge = document.createElement("span");
    optBadge.className = "optional-badge";
    optBadge.textContent = "Optional";
    titleLine.appendChild(optBadge);
  }

  const targetMeta = document.createElement("p");
  targetMeta.className = "target-meta";
  targetMeta.textContent = `${exercise.targetSets} × ${exercise.targetReps} reps · Rest ${exercise.restSeconds}s`;

  titleWrap.append(titleLine, targetMeta);
  header.append(orderBadge, titleWrap);
  card.appendChild(header);

  if (exercise.warmup) {
    const warmup = document.createElement("div");
    warmup.className = "warmup-banner";
    warmup.textContent = `Warm-up: ${exercise.warmup}`;
    card.appendChild(warmup);
  }

  const controlsRow = document.createElement("div");
  controlsRow.className = "controls-row";

  const stepper = document.createElement("div");
  stepper.className = "weight-stepper";

  const minusBtn = document.createElement("button");
  minusBtn.type = "button";
  minusBtn.className = "stepper-btn";
  minusBtn.textContent = "−";
  minusBtn.setAttribute("aria-label", `Decrease ${exercise.name} weight`);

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
  plusBtn.textContent = "+";
  plusBtn.setAttribute("aria-label", `Increase ${exercise.name} weight`);

  const applyWeight = (nextWeight) => {
    const clamped = Math.min(1000, Math.max(0, roundWeight(nextWeight)));
    exState.weightKg = clamped;
    weightInput.value = formatWeight(clamped);
    saveSession();
  };

  minusBtn.addEventListener("click", () => {
    applyWeight(exState.weightKg - exercise.weightStepKg);
  });

  plusBtn.addEventListener("click", () => {
    applyWeight(exState.weightKg + exercise.weightStepKg);
  });

  weightInput.addEventListener("input", () => {
    const parsed = Number.parseFloat(weightInput.value);
    if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 1000) {
      exState.weightKg = roundWeight(parsed);
      saveSession();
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
  controlsRow.appendChild(stepper);

  const setsRow = document.createElement("div");
  setsRow.className = "sets-row";

  exState.sets.forEach((isDone, setIdx) => {
    const setBtn = document.createElement("button");
    setBtn.type = "button";
    setBtn.className = "set-btn";
    setBtn.setAttribute("aria-pressed", String(isDone));
    setBtn.textContent = isDone ? `✓ Set ${setIdx + 1}` : `Set ${setIdx + 1}`;

    setBtn.addEventListener("click", () => {
      const nextDone = !exState.sets[setIdx];
      exState.sets[setIdx] = nextDone;
      setBtn.setAttribute("aria-pressed", String(nextDone));
      setBtn.textContent = nextDone ? `✓ Set ${setIdx + 1}` : `Set ${setIdx + 1}`;
      updateCardCompletion(card, exState);
      saveSession();
      renderProgress();
      if (nextDone) {
        startRestTimer(exercise);
      }
    });

    setsRow.appendChild(setBtn);
  });

  controlsRow.appendChild(setsRow);
  card.appendChild(controlsRow);

  if (
    (Array.isArray(exercise.cues) && exercise.cues.length > 0) ||
    (Array.isArray(exercise.setupSteps) && exercise.setupSteps.length > 0)
  ) {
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

    card.appendChild(cuesBox);
  }

  const videoSection = document.createElement("div");
  videoSection.className = "video-section";
  renderVideoSection(exercise, videoSection);
  card.appendChild(videoSection);

  const noteInput = document.createElement("input");
  noteInput.type = "text";
  noteInput.className = "note-input";
  noteInput.placeholder = "Notes (seat pin, feel, etc.)";
  noteInput.value = exState.note;
  noteInput.maxLength = 500;
  noteInput.setAttribute("aria-label", `${exercise.name} notes`);
  noteInput.addEventListener("input", () => {
    exState.note = noteInput.value;
    saveSession();
  });
  card.appendChild(noteInput);

  return card;
}

function renderAllExercises() {
  const fragment = document.createDocumentFragment();
  activeProgram.exercises.forEach((exercise, idx) => {
    fragment.appendChild(renderExerciseCard(exercise, idx));
  });
  elements.exerciseList.replaceChildren(fragment);
}

function buildCheckinMarkdown() {
  const { done, total } = countCoreSets();
  const lines = [
    `### ${currentDateKey} - ${activeProgram.title} (${done}/${total} core sets)`,
  ];

  for (const exercise of activeProgram.exercises) {
    const exState = session.exercises[exercise.id];
    const doneSets = exState.sets.filter(Boolean).length;
    const optionalLabel = exercise.optional ? " *(Optional)*" : "";
    const swapLabel =
      exercise.altVideo && exState.videoMode === "alt"
        ? ` [${exercise.altVideo.label}]`
        : "";
    const trimmedNote = exState.note.trim();
    const noteSuffix = trimmedNote ? ` — ${trimmedNote}` : "";

    lines.push(
      `- **${exercise.name}**${optionalLabel}${swapLabel}: ${doneSets}/${exercise.targetSets} sets @ ${formatWeight(exState.weightKg)} kg${noteSuffix}`,
    );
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
  document.body.appendChild(textarea);
  textarea.select();
  textarea.setSelectionRange(0, text.length);

  let copied = false;
  try {
    copied = document.execCommand("copy");
  } finally {
    document.body.removeChild(textarea);
  }
  return copied;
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

function renderProgramHeader() {
  document.title = `${activeProgram.title} — Gym Stuff`;
  elements.title.textContent = activeProgram.title;
  elements.subtitle.textContent = `${activeProgram.subtitle} · ${activeProgram.durationMinutes}`;
}

function renderProgramSwitcher() {
  const fragment = document.createDocumentFragment();
  for (const item of PROGRAMS) {
    const btn = document.createElement("button");
    btn.type = "button";
    const isActive = item.id === activeProgram.id;
    btn.className = isActive ? "program-tab is-active" : "program-tab";
    btn.textContent = item.shortTitle || item.title;
    if (isActive) {
      btn.setAttribute("aria-current", "page");
    }
    btn.addEventListener("click", () => {
      switchProgram(item);
    });
    fragment.appendChild(btn);
  }
  elements.programSwitcher.replaceChildren(fragment);
}

function switchProgram(nextProgram, { updateHash = true } = {}) {
  if (!nextProgram || nextProgram.id === activeProgram.id) return;

  activeProgram = nextProgram;

  try {
    window.localStorage.setItem(ACTIVE_PROGRAM_KEY, activeProgram.id);
  } catch {
  }

  if (updateHash) {
    try {
      window.history.replaceState(null, "", `${window.location.pathname}#${activeProgram.id}`);
    } catch {
    }
  }

  currentDateKey = getLocalDateKey();
  session = loadSession(activeProgram, currentDateKey);
  expandedVideos.clear();
  disarmReset();
  renderProgramHeader();
  renderProgramSwitcher();
  renderProgress();
  renderAllExercises();
}

function handleDayRolloverIfNeeded() {
  const latestKey = getLocalDateKey();
  if (latestKey !== currentDateKey) {
    currentDateKey = latestKey;
    session = loadSession(activeProgram, currentDateKey);
    expandedVideos.clear();
    disarmReset();
    renderProgress();
    renderAllExercises();
  }
}

function init() {
  renderProgramHeader();
  renderProgramSwitcher();
  renderProgress();
  renderTimerBanner();
  renderAllExercises();

  window.addEventListener("hashchange", () => {
    const hashId = window.location.hash.replace(/^#/, "");
    const target = findProgramById(hashId);
    if (target) {
      switchProgram(target, { updateHash: false });
    }
  });

  elements.restMinus.addEventListener("click", () => adjustRestTimer(-15));
  elements.restPlus.addEventListener("click", () => adjustRestTimer(30));
  elements.restDismiss.addEventListener("click", dismissRestTimer);

  elements.copyCheckinBtn.addEventListener("click", async () => {
    const markdown = buildCheckinMarkdown();
    const ok = await copyTextToClipboard(markdown);

    if (copyTimeoutId !== null) {
      window.clearTimeout(copyTimeoutId);
    }

    elements.copyCheckinBtn.textContent = ok ? "Copied!" : "Copy Failed";
    elements.copyCheckinBtn.classList.toggle("is-copied", ok);
    copyTimeoutId = window.setTimeout(() => {
      elements.copyCheckinBtn.textContent = "Copy Check-in";
      elements.copyCheckinBtn.classList.remove("is-copied");
      copyTimeoutId = null;
    }, COPY_FEEDBACK_TIMEOUT_MS);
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
    clearSavedSession();
    session = createDefaultSession(activeProgram);
    expandedVideos.clear();
    dismissRestTimer();
    renderProgress();
    renderAllExercises();
  });

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      handleDayRolloverIfNeeded();
      syncTimer();
    }
  });
}

init();
