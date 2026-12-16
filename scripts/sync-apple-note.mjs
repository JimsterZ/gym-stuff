import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function escapeHtml(str) {
  if (typeof str === 'number') return String(str);
  if (typeof str !== 'string') return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const USAGE = `Usage: node scripts/sync-apple-note.mjs [options]

Options:
  --program <id|all>   Program to sync (default: push). "all" processes every program.
  --all                Same as --program all.
  --url <url>          Link to the mobile app (for "all", #<program.id> is appended if no hash).
  --mode <mode>        html (default) | clipboard | notes | check
  --check              Same as --mode check (validate data/workouts.js).
  -h, --help           Show this help.`;

const MODES = ['html', 'clipboard', 'notes', 'check'];

function usageError(message) {
  console.error(`Error: ${message}\n\n${USAGE}`);
  process.exit(2);
}

function parseArgs() {
  const args = process.argv.slice(2);
  let programId = 'push';
  let url = null;
  let mode = 'html';

  const takeValue = (i, flag) => {
    const v = args[i + 1];
    if (v === undefined || v.startsWith('--')) usageError(`Missing value for ${flag}`);
    return v;
  };

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--help' || a === '-h') {
      console.log(USAGE);
      process.exit(0);
    } else if (a === '--program') {
      programId = takeValue(i, a);
      i++;
    } else if (a === '--url') {
      url = takeValue(i, a);
      i++;
    } else if (a === '--mode') {
      mode = takeValue(i, a);
      i++;
    } else if (a === '--all') {
      programId = 'all';
    } else if (a === '--check') {
      mode = 'check';
    } else {
      usageError(`Unknown argument "${a}"`);
    }
  }

  if (!MODES.includes(mode)) usageError(`Unknown mode "${mode}"`);
  return { programId, url, mode };
}

function isValidUrl(value) {
  if (typeof value !== 'string') return false;
  try {
    const u = new URL(value);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function validatePrograms(PROGRAMS) {
  const errors = [];
  const programIds = new Set();
  for (const [pi, program] of PROGRAMS.entries()) {
    const pLabel = `programs[${pi}]${program && program.id ? ` (${program.id})` : ''}`;
    if (!program || typeof program.id !== 'string' || !program.id) {
      errors.push(`${pLabel}: missing string id`);
      continue;
    }
    if (programIds.has(program.id)) errors.push(`${pLabel}: duplicate program id "${program.id}"`);
    programIds.add(program.id);
    if (!Array.isArray(program.exercises)) {
      errors.push(`${pLabel}: exercises must be an array`);
      continue;
    }
    const exIds = new Set();
    for (const [ei, ex] of program.exercises.entries()) {
      const eLabel = `${program.id}.exercises[${ei}]${ex && ex.id ? ` (${ex.id})` : ''}`;
      if (!ex || typeof ex.id !== 'string' || !ex.id) {
        errors.push(`${eLabel}: missing string id`);
        continue;
      }
      if (exIds.has(ex.id)) errors.push(`${eLabel}: duplicate exercise id in program`);
      exIds.add(ex.id);
      if (typeof ex.order !== 'number' || !Number.isFinite(ex.order)) {
        errors.push(`${eLabel}: order must be a number`);
      }
      if (ex.video) {
        if (!isValidUrl(ex.video.url)) errors.push(`${eLabel}: video.url is not a valid http(s) URL`);
      }
      if (ex.altVideo) {
        if (!ex.video || !ex.video.label) errors.push(`${eLabel}: altVideo requires video.label`);
        if (!isValidUrl(ex.altVideo.url)) errors.push(`${eLabel}: altVideo.url is not a valid http(s) URL`);
      }
    }
  }
  return errors;
}

function withProgramHash(url, programId) {
  if (!url) return url;
  return url.includes('#') ? url : `${url}#${programId}`;
}

function generateHtml(program, customUrl) {
  let html = `<h1>${escapeHtml(program.title)}</h1>\n`;
  if (program.subtitle) {
    html += `<p><strong>${escapeHtml(program.subtitle)}</strong></p>\n`;
  }
  if (program.durationMinutes || program.restGuide) {
    let meta = [];
    if (program.durationMinutes) meta.push(`Duration: ${escapeHtml(program.durationMinutes)}`);
    if (program.restGuide) meta.push(`Rest: ${escapeHtml(program.restGuide)}`);
    html += `<p><em>${meta.join(' | ')}</em></p>\n`;
  }
  if (customUrl) {
    html += `<p><a href="${escapeHtml(customUrl)}">Open Mobile Workout App</a></p>\n`;
  }

  html += `<hr/>\n`;

  if (Array.isArray(program.exercises)) {
    for (const ex of program.exercises) {
      const optStr = ex.optional ? ' (Optional)' : '';
      const num = Number.isFinite(ex.order) ? ex.order : program.exercises.indexOf(ex) + 1;
      html += `<h3>${num}. ${escapeHtml(ex.name)}${optStr}</h3>\n`;

      let targetLine = `${escapeHtml(ex.targetSets)} x ${escapeHtml(ex.targetReps)} @ ${escapeHtml(ex.defaultWeightKg)} kg`;
      if (ex.restSeconds) {
        targetLine += ` · Rest ${escapeHtml(ex.restSeconds)}s`;
      }
      if (ex.warmup) {
        targetLine += ` (Warmup: ${escapeHtml(ex.warmup)})`;
      }
      html += `<p>${targetLine}</p>\n`;

      if (Array.isArray(ex.cues) && ex.cues.length > 0) {
        html += `<ul>\n`;
        for (const cue of ex.cues) {
          html += `  <li>${escapeHtml(cue)}</li>\n`;
        }
        html += `</ul>\n`;
      }

      if (Array.isArray(ex.setupSteps) && ex.setupSteps.length > 0) {
        html += `<ol>\n`;
        for (const step of ex.setupSteps) {
          html += `  <li>${escapeHtml(step)}</li>\n`;
        }
        html += `</ol>\n`;
      }

      if (ex.video && ex.video.url) {
        html += `<p><a href="${escapeHtml(ex.video.url)}">Watch Form Video: ${escapeHtml(ex.video.title)}</a></p>\n`;
      }

      if (ex.altVideo && ex.altVideo.url) {
        const label = ex.altVideo.label || 'Alternative Video';
        html += `<p><a href="${escapeHtml(ex.altVideo.url)}">${escapeHtml(label)} (${escapeHtml(ex.altVideo.title)})</a></p>\n`;
      }
    }
  }

  return html;
}

function syncProgram(program, url, mode) {
  const html = generateHtml(program, url);

  if (mode === 'html') {
    process.stdout.write(html);
  } else if (mode === 'clipboard') {
    const macMsg = 'Error: clipboard RTF mode requires macOS (needs textutil and pbcopy). Use --mode html on other platforms.';
    if (process.platform !== 'darwin') {
      console.error(macMsg);
      process.exit(1);
    }
    const textutil = spawnSync('textutil', ['-stdin', '-format', 'html', '-convert', 'rtf', '-stdout'], {
      input: html,
      encoding: 'utf8'
    });
    if (textutil.error && textutil.error.code === 'ENOENT') {
      console.error(macMsg);
      process.exit(1);
    }
    if (textutil.error || textutil.status !== 0) {
      console.error('Error running textutil:', textutil.error || textutil.stderr);
      process.exit(1);
    }
    const pbcopy = spawnSync('pbcopy', [], {
      input: textutil.stdout,
      encoding: 'utf8'
    });
    if (pbcopy.error && pbcopy.error.code === 'ENOENT') {
      console.error(macMsg);
      process.exit(1);
    }
    if (pbcopy.error || pbcopy.status !== 0) {
      console.error('Error running pbcopy:', pbcopy.error || pbcopy.stderr);
      process.exit(1);
    }
    console.log(`Successfully copied Rich Text workout "${program.title}" to clipboard.`);
  } else if (mode === 'notes') {
    const appleScript = `
on run argv
  set noteTitle to item 1 of argv
  set noteHtml to item 2 of argv
  
  tell application "Notes"
    set targetAccount to missing value
    try
      set targetAccount to default account
    on error
      try
        set targetAccount to account 1
      end try
    end try
    
    set targetFolder to missing value
    if targetAccount is not missing value then
      try
        set targetFolder to folder "Notes" of targetAccount
      on error
        try
          repeat with f in every folder of targetAccount
            set fName to name of f
            if fName is not "Recently Deleted" and fName is not "Recently Deleted (Notes)" then
              set targetFolder to f
              exit repeat
            end if
          end repeat
        end try
      end try
    end if
    
    -- Find existing note by name
    set foundNote to missing value
    if targetFolder is not missing value then
      try
        set foundNote to first note of targetFolder whose name is noteTitle
      end try
    end if
    
    -- Fallback: search other folders, but never match notes in Recently Deleted
    if foundNote is missing value then
      try
        repeat with f in every folder
          set fName to name of f
          if fName is not "Recently Deleted" and fName is not "Recently Deleted (Notes)" then
            try
              set foundNote to first note of f whose name is noteTitle
              exit repeat
            end try
          end if
        end repeat
      end try
    end if
    
    if foundNote is not missing value then
      set body of foundNote to noteHtml
    else
      if targetFolder is not missing value then
        make new note at targetFolder with properties {body:noteHtml}
      else
        make new note with properties {body:noteHtml}
      end if
    end if
  end tell
end run
`;

    const osascript = spawnSync('osascript', ['-', program.title, html], {
      input: appleScript,
      encoding: 'utf8',
      timeout: 12000
    });

    if (osascript.error && osascript.error.code === 'ENOENT') {
      console.error('Error: Apple Notes mode requires macOS (osascript not found).');
      process.exit(1);
    }
    if (osascript.error) {
      console.error('Error running osascript:', osascript.error);
      process.exit(1);
    }
    if (osascript.status !== 0) {
      console.error('osascript exited non-zero:', osascript.stderr);
      process.exit(1);
    }
    console.log(`Successfully synced note "${program.title}" to Apple Notes.`);
  }
}

function main() {
  const { programId, url, mode } = parseArgs();

  const dataPath = path.resolve(__dirname, '../data/workouts.js');
  if (!fs.existsSync(dataPath)) {
    console.error(`Error: data file not found at ${dataPath}`);
    process.exit(1);
  }

  import(pathToFileURL(dataPath).href).then((mod) => {
    const PROGRAMS = mod.PROGRAMS;
    if (!Array.isArray(PROGRAMS)) {
      console.error('Error: PROGRAMS export not found or not an array in workouts.js');
      process.exit(1);
    }

    if (mode === 'check') {
      const errors = validatePrograms(PROGRAMS);
      if (errors.length) {
        console.error(`workouts.js validation failed (${errors.length} problem${errors.length === 1 ? '' : 's'}):`);
        for (const e of errors) console.error(`  - ${e}`);
        process.exit(1);
      }
      const exCount = PROGRAMS.reduce((n, p) => n + p.exercises.length, 0);
      console.log(`OK: ${PROGRAMS.length} programs, ${exCount} exercises validated.`);
      return;
    }

    let targets;
    if (programId === 'all') {
      if (mode === 'clipboard') {
        console.error('Error: --program all cannot be used with --mode clipboard (clipboard holds one note at a time). Specify --program <id>.');
        process.exit(2);
      }
      targets = PROGRAMS;
    } else {
      const program = PROGRAMS.find((p) => p.id === programId);
      if (!program) {
        console.error(`Error: Program with id "${programId}" not found. Available: ${PROGRAMS.map((p) => p.id).join(', ')}, all`);
        process.exit(1);
      }
      targets = [program];
    }

    for (const program of targets) {
      const programUrl = programId === 'all' ? withProgramHash(url, program.id) : url;
      syncProgram(program, programUrl, mode);
    }
  }).catch((err) => {
    console.error('Error:', err);
    process.exit(1);
  });
}

main();
