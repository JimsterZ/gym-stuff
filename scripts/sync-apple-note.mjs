import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function escapeHtml(str) {
  if (typeof str !== 'string') return '';
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function parseArgs() {
  const args = process.argv.slice(2);
  let programId = 'push';
  let url = null;
  let mode = 'html';

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--program' && args[i + 1]) {
      programId = args[i + 1];
      i++;
    } else if (args[i] === '--url' && args[i + 1]) {
      url = args[i + 1];
      i++;
    } else if (args[i] === '--mode' && args[i + 1]) {
      mode = args[i + 1];
      i++;
    }
  }

  return { programId, url, mode };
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
      html += `<h3>${ex.order}. ${escapeHtml(ex.name)}${optStr}</h3>\n`;

      let targetLine = `${ex.targetSets} x ${escapeHtml(ex.targetReps)} @ ${ex.defaultWeightKg} kg`;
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
        html += `<p><a href="${escapeHtml(ex.altVideo.url)}">${escapeHtml(label)}: ${escapeHtml(ex.altVideo.title)}</a></p>\n`;
      }
    }
  }

  return html;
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

    const program = PROGRAMS.find((p) => p.id === programId);
    if (!program) {
      console.error(`Error: Program with id "${programId}" not found.`);
      process.exit(1);
    }

    const html = generateHtml(program, url);

    if (mode === 'html') {
      process.stdout.write(html);
    } else if (mode === 'clipboard') {
      const textutil = spawnSync('textutil', ['-stdin', '-format', 'html', '-convert', 'rtf', '-stdout'], {
        input: html,
        encoding: 'utf8'
      });
      if (textutil.error || textutil.status !== 0) {
        console.error('Error running textutil:', textutil.error || textutil.stderr);
        process.exit(1);
      }
      const pbcopy = spawnSync('pbcopy', [], {
        input: textutil.stdout,
        encoding: 'utf8'
      });
      if (pbcopy.error || pbcopy.status !== 0) {
        console.error('Error running pbcopy:', pbcopy.error || pbcopy.stderr);
        process.exit(1);
      }
      console.log('Successfully copied Rich Text workout to clipboard.');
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
          set targetFolder to folder 1 of targetAccount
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
    
    if foundNote is missing value then
      try
        set foundNote to first note whose name is noteTitle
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

      if (osascript.error) {
        console.error('Error running osascript:', osascript.error);
        process.exit(1);
      }
      if (osascript.status !== 0) {
        console.error('osascript exited non-zero:', osascript.stderr);
        process.exit(1);
      }
      console.log(`Successfully synced note "${program.title}" to Apple Notes.`);
    } else {
      console.error(`Error: Unknown mode "${mode}"`);
      process.exit(1);
    }
  }).catch((err) => {
    console.error('Error importing workouts.js:', err);
    process.exit(1);
  });
}

main();
