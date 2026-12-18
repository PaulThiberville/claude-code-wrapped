#!/usr/bin/env node
// Claude Code Wrapped — point d'entrée CLI.
//   node wrapped.mjs [all]     collecte + rendu + ouverture (défaut)
//   node wrapped.mjs collect   écrit stats.json et affiche un résumé compact
//   node wrapped.mjs render    rend le HTML à partir de stats.json (+ insights.json optionnel)
// Options : --year 2026 | --all-time | --since 2026-06-01 [--until ...] | --out <fichier> | --stats <fichier>
//           --insights <fichier> | --no-open | --root <dossier projects>
//           --no-music
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { collect } from './collect.mjs';
import { computePersona } from './persona.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const cmd = args[0] && !args[0].startsWith('--') ? args.shift() : 'all';
const opt = (name, def = null) => { const i = args.indexOf(`--${name}`); return i >= 0 ? (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true) : def; };

const allTime = !!opt('all-time');
const since = opt('since');
const year = allTime || since ? null : Number(opt('year', new Date().getFullYear()));
const label = allTime ? 'all-time' : since ? `since-${since}` : String(year);
const outDir = path.join(os.homedir(), '.claude', 'wrapped');
const statsPath = opt('stats', path.join(outDir, `stats-${label}.json`));
const htmlPath = opt('out', path.join(outDir, `wrapped-${label}.html`));

fs.mkdirSync(outDir, { recursive: true });

async function doCollect() {
  const t0 = Date.now();
  let last = 0;
  const stats = await collect({
    year, since, until: opt('until'), root: opt('root') || undefined,
    onProgress: (i, n) => {
      if (!process.stderr.isTTY) return;
      const now = Date.now(); if (now - last < 150 && i < n) return; last = now;
      process.stderr.write(`\r  Lecture des sessions… ${i}/${n}`);
    },
  });
  if (process.stderr.isTTY) process.stderr.write('\n');
  stats.persona = computePersona(stats);
  stats.label = label;
  fs.writeFileSync(statsPath, JSON.stringify(stats, null, 2));
  console.error(`  ✓ ${stats.totals.sessions} sessions analysées en ${((Date.now() - t0) / 1000).toFixed(1)} s → ${statsPath}`);
  return stats;
}

function summary(s) {
  // Résumé compact destiné à Claude (pour écrire les textes personnalisés) ou à l'humain.
  const t = s.totals;
  const list = (arr, f = (x) => `${x.name} (${x.value})`) => (arr || []).slice(0, 6).map(f).join(', ') || '—';
  return [
    `Période : ${s.label} (${s.period.first?.slice(0, 10)} → ${s.period.last?.slice(0, 10)})`,
    `Sessions : ${t.sessions} · Projets : ${t.projects} · Heures actives : ${t.activeHours} · Jours actifs : ${t.activeDays} · Plus longue série : ${t.longestStreak} j`,
    `Prompts : ${t.prompts} (moy. ${t.avgPromptChars} car.) · Réponses Claude : ${t.assistantMessages} · Messages de sous-agents : ${t.subagentMessages}`,
    `Appels d'outils : ${t.toolCalls} · Fichiers touchés : ${t.filesTouched} · Lignes écrites : ${t.linesWritten}`,
    `Tokens sortie : ${t.tokens.output} · Interruptions : ${t.interrupts} · Prompts polis : ${t.politePrompts} · Prompts agacés : ${t.frustratedPrompts}`,
    `Projets : ${list(s.topProjects, (p) => `${p.name} (${p.hours} h)`)}`,
    `Outils : ${list(s.topTools)}`,
    `Bash : ${list(s.topBash)}`,
    `Langages : ${list(s.topLanguages)}`,
    `Modèles : ${list(s.topModels)}`,
    `MCP : ${list(s.topMcpServers)} · Skills : ${list(s.topSkills)} · Commandes : ${list(s.topSlashCommands)}`,
    `Mots fétiches : ${list(s.topWords.slice(0, 10))}`,
    `Jour record : ${s.busiestDay?.date} (${s.busiestDay?.prompts} prompts) · Plus longue session : ${s.longestSession?.title || s.longestSession?.project} (${s.longestSession?.minutes} min)`,
    `Persona calculée : ${s.persona.name} — ${s.persona.tagline}`,
    `Titres des plus longues sessions : ${s.topSessions.slice(0, 25).map((x) => `${x.title || '(sans titre)'} [${x.project}]`).join(' | ')}`,
  ].join('\n');
}

function render(stats) {
  const insightsPath = opt('insights');
  if (insightsPath && fs.existsSync(insightsPath)) {
    try { stats.insights = JSON.parse(fs.readFileSync(insightsPath, 'utf8')); } catch (e) { console.error(`  ! insights ignorés : ${e.message}`); }
  }
  const tpl = fs.readFileSync(path.join(here, '..', 'template', 'wrapped.html'), 'utf8');
  const json = JSON.stringify(stats).replace(/</g, '\\u003c');
  const audio = JSON.stringify(loadAudio()).replace(/</g, '\\u003c');
  const html = tpl.replace('/*__WRAPPED_DATA__*/null', () => json).replace('/*__WRAPPED_AUDIO__*/null', () => audio);
  fs.writeFileSync(htmlPath, html);
  console.error(`  ✓ Wrapped généré → ${htmlPath}`);
  if (!opt('no-open')) {
    const opener = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open';
    execFile(opener, [htmlPath], () => {});
  }
}

function loadAudio() {
  // Bande-son livrée avec le plugin (music/*.mp3, générée une fois avec ACE-Step).
  if (opt('no-music')) return null;
  const musicDir = path.join(here, '..', 'music');
  const tracks = {};
  let specs = [];
  try { specs = JSON.parse(fs.readFileSync(path.join(musicDir, 'tracks.json'), 'utf8')).tracks; } catch { /* pas de specs */ }
  const dataUri = (file) => `data:audio/mpeg;base64,${fs.readFileSync(file).toString('base64')}`;
  for (const t of specs) {
    const f = path.join(musicDir, `${t.id}.mp3`);
    if (fs.existsSync(f)) tracks[t.id] = { title: t.title || t.id, by: 'ACE-Step', src: dataUri(f) };
  }
  return Object.keys(tracks).length ? { tracks } : null;
}

if (cmd === 'collect') {
  const s = await doCollect();
  console.log(summary(s));
} else if (cmd === 'render') {
  if (!fs.existsSync(statsPath)) { console.error(`Pas de stats trouvées (${statsPath}). Lance d'abord : collect`); process.exit(1); }
  render(JSON.parse(fs.readFileSync(statsPath, 'utf8')));
} else if (cmd === 'summary') {
  console.log(summary(JSON.parse(fs.readFileSync(statsPath, 'utf8'))));
} else {
  render(await doCollect());
}
