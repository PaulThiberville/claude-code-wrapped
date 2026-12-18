// Parcourt les transcripts locaux de Claude Code (~/.claude/projects/**/*.jsonl)
// et en extrait des statistiques agrégées. Aucune donnée ne quitte la machine.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import readline from 'node:readline';

const IDLE_CAP_MS = 5 * 60 * 1000; // au-delà de 5 min sans activité, on considère une pause

const STOPWORDS = new Set(`
a about above after again all also am an and any are as at be because been before being below between both but by can could did do does doing down during each few for from further had has have having he her here hers him his how i if in into is it its itself just me more most my no nor not now of off on once only or other our out over own same she should so some such than that the their them then there these they this those through to too under until up very was we were what when where which while who whom why will with would you your yours yes ok okay let lets make want need like get use using also still just
au aux avec ce ces cet cette dans de des du elle en et eux il ils je la le les leur lui ma mais me même mes moi mon ne nos notre nous on ou où par pas pour qu que qui sa se ses son sur ta te tes toi ton tu un une vos votre vous c d j l m n s t y été être avoir fait faire est sont ai as avons avez ont était plus moins comme tout tous toute toutes alors aussi bien très peu donc car si ça cela ceci ici là quand comment pourquoi quoi dont chaque peut faut veux veut vais va fais met mets mettre quel quelle quels quelles sans sous entre vers chez après avant encore déjà juste non oui bon ok voilà ya the
etre meme deja tres apres aimerais voudrais deux peux peut doit dois puis faut fois maintenant avoir était sera serait devrait pourrais pourrait voir dire truc chose choses besoin aller vois sais sait trop beaucoup autre autres même mêmes dont elles celui celle ceux depuis pendant toujours rien there their this that what when then than them into just only also have been will would should could does didn don't it's i'm can't you're
`.split(/\s+/).filter(Boolean));

const POLITE_RE = /\b(merci|thanks|thank you|thx|please|plz|stp|svp|s'il te pla[iî]t|s'il vous pla[iî]t)\b/i;
const FRUSTRATION_RE = /\b(putain|merde|wtf|fuck|fucking|bordel|shit|damn|argh+|pff+|non non|nope|again\?!|encore\s*!)\b/i;

const EXT_LANG = {
  js: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript', jsx: 'JavaScript (JSX)',
  ts: 'TypeScript', tsx: 'TypeScript (TSX)', py: 'Python', rb: 'Ruby', go: 'Go', rs: 'Rust',
  java: 'Java', kt: 'Kotlin', swift: 'Swift', m: 'Objective-C', mm: 'Objective-C', c: 'C', h: 'C/C++ header',
  cpp: 'C++', cc: 'C++', hpp: 'C++', cs: 'C#', php: 'PHP', dart: 'Dart', lua: 'Lua', luau: 'Luau', gd: 'GDScript',
  html: 'HTML', css: 'CSS', scss: 'SCSS', sass: 'SCSS', vue: 'Vue', svelte: 'Svelte',
  json: 'JSON', yml: 'YAML', yaml: 'YAML', toml: 'TOML', xml: 'XML', md: 'Markdown', mdx: 'MDX',
  sh: 'Shell', zsh: 'Shell', bash: 'Shell', sql: 'SQL', rules: 'Firebase rules', graphql: 'GraphQL',
  gradle: 'Gradle', pbxproj: 'Xcode project', plist: 'Plist', svg: 'SVG', txt: 'Text', csv: 'CSV',
  ex: 'Elixir', exs: 'Elixir', zig: 'Zig', scala: 'Scala', r: 'R', glsl: 'GLSL', wgsl: 'WGSL', hlsl: 'HLSL',
};

const inc = (obj, key, by = 1) => { if (key == null || key === '') return; obj[key] = (obj[key] || 0) + by; };
const topN = (obj, n = 10) => Object.entries(obj).sort((a, b) => b[1] - a[1]).slice(0, n).map(([name, value]) => ({ name, value }));
const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function projectName(cwd) {
  if (!cwd) return null;
  const home = os.homedir();
  let p = cwd.replace(/\/\.claude\/worktrees\/[^/]+.*$/, '').replace(/\/\.worktrees?\/[^/]+.*$/, '');
  if (/^\/(private\/)?(tmp|var\/folders)\//.test(p)) return '(fichiers temporaires)';
  if (p === home) return '~ (dossier perso)';
  return path.basename(p);
}

function toolDisplayName(name) {
  if (!name) return name;
  if (name.startsWith('mcp__')) {
    const parts = name.split('__');
    return `${parts[1]} · ${parts.slice(2).join('__')}`;
  }
  return name;
}

function mcpServer(name) {
  if (!name?.startsWith('mcp__')) return null;
  const s = name.split('__')[1] || '';
  if (s.startsWith('ccd_')) return null; // outils internes de l'app desktop
  // Les serveurs connectés via claude.ai ont un UUID comme nom : on les regroupe.
  return /^[0-9a-f]{8}-[0-9a-f]{4}-/.test(s) ? 'connecteur claude.ai' : s;
}

function bashHead(cmd) {
  if (typeof cmd !== 'string') return null;
  // Première commande « significative » de la ligne.
  const first = cmd.trim().split(/\s*(?:&&|\|\||;|\|)\s*/)[0] || '';
  const tokens = first.split(/\s+/).filter((t) => !/^\w+=/.test(t) && t !== 'sudo' && t !== 'cd');
  let head = tokens[0];
  if (!head) return null;
  head = path.basename(head.replace(/^["']|["']$/g, ''));
  if (['npm', 'pnpm', 'yarn', 'bun', 'git', 'gh', 'npx', 'docker', 'firebase', 'cargo', 'go', 'xcrun', 'pod', 'brew', 'kubectl', 'uv', 'pip', 'python3'].includes(head) && tokens[1] && !tokens[1].startsWith('-')) {
    return `${head} ${tokens[1]}`;
  }
  return head.length > 30 ? null : head;
}

function* walk(dir) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (e.isFile() && e.name.endsWith('.jsonl')) yield p;
  }
}

function extractText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  if (content.some((c) => c?.type === 'tool_result')) return null;
  return content.filter((c) => c?.type === 'text').map((c) => c.text).join('\n');
}

export async function collect({ year = null, since = null, until = null, root = path.join(os.homedir(), '.claude', 'projects'), onProgress } = {}) {
  let start = since ? new Date(since) : null;
  let end = until ? new Date(until) : null;
  if (year) { start = new Date(year, 0, 1); end = new Date(year + 1, 0, 1); }
  const startMs = start ? start.getTime() : -Infinity;
  const endMs = end ? end.getTime() : Infinity;

  const files = [...walk(root)].filter((f) => {
    if (!start) return true;
    try { return fs.statSync(f).mtimeMs >= startMs; } catch { return false; }
  });

  const seenMsg = new Set();
  const seenUser = new Set();
  const sessions = new Map(); // sessionId -> {project, first, last, active, prompts, tools, title}
  const S = {
    prompts: 0, promptChars: 0, slashCommands: {}, interrupts: 0, politePrompts: 0, frustratedPrompts: 0, longestPrompt: 0,
    assistantMessages: 0, subagentMessages: 0, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    models: {}, modelTokens: {}, tools: {}, mcpServers: {}, skills: {}, subagentTypes: {}, bash: {}, languages: {},
    files: {}, linesWritten: 0, projects: {}, projectPrompts: {}, hours: Array(24).fill(0), weekdays: Array(7).fill(0),
    days: {}, months: Array(12).fill(0), words: {}, webSearches: 0, webFetches: 0, todos: 0, planModes: 0,
    subagentSpawns: 0, firstTs: null, lastTs: null, versions: {}, entrypoints: {},
  };

  let processed = 0;
  for (const file of files) {
    processed++;
    onProgress?.(processed, files.length);
    const isSubFile = file.includes(`${path.sep}subagents${path.sep}`) || file.includes(`${path.sep}workflows${path.sep}`);
    const stream = fs.createReadStream(file, { encoding: 'utf8' });
    const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
    for await (const line of rl) {
      // Filtrage bon marché avant JSON.parse : les fichiers font plusieurs Go.
      const isAssistant = line.includes('"type":"assistant"');
      const isUser = !isAssistant && line.includes('"type":"user"');
      const isTitle = !isAssistant && !isUser && (line.startsWith('{"type":"custom-title"') || line.startsWith('{"type":"summary"') || line.startsWith('{"type":"agent-name"'));
      if (!isAssistant && !isUser && !isTitle) continue;
      if (isUser && line.length > 20000 && line.includes('"tool_result"')) {
        // Résultat d'outil volumineux : on ne garde que l'horodatage pour le temps actif.
        const m = line.match(/"timestamp":"([^"]+)"/); const sid = line.match(/"sessionId":"([^"]+)"/);
        if (m && sid) touchSession(sid[1], Date.parse(m[1]), null);
        continue;
      }
      let d;
      try { d = JSON.parse(line); } catch { continue; }

      if (isTitle) {
        const t = d.customTitle || d.summary || d.agentName;
        const sid = d.sessionId || d.leafUuid;
        if (t && sid) { const s = sessions.get(sid) || newSession(sid); s.title = t; sessions.set(sid, s); }
        continue;
      }
      if (d.type !== 'assistant' && d.type !== 'user') continue;
      const ts = Date.parse(d.timestamp);
      if (!Number.isFinite(ts) || ts < startMs || ts >= endMs) continue;
      const isSide = isSubFile || d.isSidechain === true;
      const project = projectName(d.cwd);
      if (!isSide) touchSession(d.sessionId, ts, project);
      if (d.version) inc(S.versions, d.version.split('.').slice(0, 2).join('.'));

      if (d.type === 'assistant') {
        const m = d.message || {};
        const key = m.id ? `${m.id}:${d.requestId || ''}` : d.uuid;
        const firstTime = !seenMsg.has(key);
        if (firstTime) {
          seenMsg.add(key);
          if (m.model && m.model !== '<synthetic>') {
            if (isSide) S.subagentMessages++; else S.assistantMessages++;
            inc(S.models, prettyModel(m.model));
            const u = m.usage || {};
            S.tokens.input += u.input_tokens || 0;
            S.tokens.output += u.output_tokens || 0;
            S.tokens.cacheRead += u.cache_read_input_tokens || 0;
            S.tokens.cacheWrite += u.cache_creation_input_tokens || 0;
            inc(S.modelTokens, prettyModel(m.model), u.output_tokens || 0);
            S.webSearches += u.server_tool_use?.web_search_requests || 0;
          }
        }
        if (d.uuid && seenUser.has(d.uuid)) continue;
        if (d.uuid) seenUser.add(d.uuid);
        for (const c of m.content || []) {
          if (c?.type !== 'tool_use') continue;
          handleToolUse(c, project, d.sessionId, isSide);
        }
        continue;
      }

      // user
      if (isSide || d.isMeta) continue;
      if (d.uuid) { if (seenUser.has(d.uuid)) continue; seenUser.add(d.uuid); }
      if (d.origin && d.origin.kind && d.origin.kind !== 'human') continue;
      const text = extractText(d.message?.content);
      if (text == null) continue;
      const trimmed = text.trim();
      if (!trimmed) continue;
      if (trimmed.startsWith('[Request interrupted')) { S.interrupts++; continue; }
      if (/^<(local-command-stdout|local-command-stderr|bash-stdout|bash-stderr|system-reminder|task-notification|side-sessions-event|ci-monitor-event)/.test(trimmed)) continue;
      if (trimmed.startsWith('Caveat:') || trimmed.startsWith('This session is being continued')) continue;
      const cmd = trimmed.match(/<command-name>\/?([^<]+)<\/command-name>/);
      if (cmd) { inc(S.slashCommands, `/${cmd[1].trim()}`); }
      const clean = cmd ? (trimmed.match(/<command-args>([\s\S]*?)<\/command-args>/)?.[1] || '') : trimmed;
      registerPrompt(clean, ts, project, d.sessionId, !!cmd);
    }
  }

  function prettyModel(id) {
    const m = id.match(/claude-(?:(\d+)-(\d+)-)?(opus|sonnet|haiku|fable)(?:-(\d+)(?:-(\d))?)?/i);
    if (!m) return id;
    const fam = m[3][0].toUpperCase() + m[3].slice(1);
    const ver = m[1] ? `${m[1]}.${m[2]}` : (m[4] ? (m[5] && m[5].length === 1 ? `${m[4]}.${m[5]}` : m[4]) : '');
    return `${fam} ${ver}`.trim();
  }

  function newSession(id) { return { id, project: null, first: Infinity, last: -Infinity, lastTs: null, active: 0, prompts: 0, tools: 0, title: null }; }
  function touchSession(id, ts, project) {
    if (!id || !Number.isFinite(ts) || ts < startMs || ts >= endMs) return;
    const s = sessions.get(id) || newSession(id);
    if (project && !s.project) s.project = project;
    if (s.lastTs != null) {
      const gap = ts - s.lastTs;
      if (gap > 0) s.active += Math.min(gap, IDLE_CAP_MS);
    }
    if (s.lastTs == null || ts > s.lastTs) s.lastTs = ts;
    s.first = Math.min(s.first, ts); s.last = Math.max(s.last, ts);
    sessions.set(id, s);
    if (S.firstTs == null || ts < S.firstTs) S.firstTs = ts;
    if (S.lastTs == null || ts > S.lastTs) S.lastTs = ts;
  }

  function registerPrompt(text, ts, project, sessionId, isCommand) {
    S.prompts++;
    S.promptChars += text.length;
    if (text.length > S.longestPrompt) S.longestPrompt = text.length;
    if (POLITE_RE.test(text)) S.politePrompts++;
    if (FRUSTRATION_RE.test(text)) S.frustratedPrompts++;
    const dt = new Date(ts);
    S.hours[dt.getHours()]++;
    S.weekdays[(dt.getDay() + 6) % 7]++; // lundi = 0
    S.months[dt.getMonth()]++;
    inc(S.days, dayKey(dt));
    inc(S.projectPrompts, project);
    const s = sessions.get(sessionId); if (s) s.prompts++;
    if (!isCommand && text.length <= 1200 && !text.includes('<pasted')) {
      // Prompts courts uniquement (les longs sont souvent des logs collés) ; on ignore chemins, URLs, identifiants.
      const tokens = text.toLowerCase().replace(/```[\s\S]*?```/g, ' ').split(/\s+/).map((w) => w.replace(/^[«"'(\[]+|[.,;:!?…»"')\]]+$/g, '')).filter((w) => !/[\/\\._=<>@#{}\[\]0-9]|https?:/.test(w));
      const words = tokens.join(' ').match(/[\p{L}][\p{L}'-]{3,}/gu) || [];
      for (const w of words) { const k = w.replace(/^(c|j|l|d|qu|n|s|m|t)['’]/, '').replace(/^['-]+|['-]+$/g, ''); if (k.length >= 4 && !STOPWORDS.has(k)) inc(S.words, k); }
    }
  }

  function handleToolUse(c, project, sessionId, isSide) {
    const name = c.name;
    const input = c.input || {};
    inc(S.tools, toolDisplayName(name));
    const s = sessions.get(sessionId); if (s && !isSide) s.tools++;
    inc(S.projects, project);
    const srv = mcpServer(name); if (srv) inc(S.mcpServers, srv);
    switch (name) {
      case 'Bash': inc(S.bash, bashHead(input.command)); break;
      case 'Skill': inc(S.skills, input.skill || input.name); break;
      case 'Task': case 'Agent': S.subagentSpawns++; inc(S.subagentTypes, input.subagent_type || 'general-purpose'); break;
      case 'WebFetch': S.webFetches++; break;
      case 'WebSearch': S.webSearches++; break;
      case 'TodoWrite': case 'mcp__ccd_turn__update_plan': S.todos++; break;
      case 'ExitPlanMode': S.planModes++; break;
      case 'Edit': case 'MultiEdit': case 'Write': case 'NotebookEdit': {
        const fp = input.file_path || input.notebook_path;
        if (fp) {
          inc(S.files, fp);
          const ext = path.extname(fp).slice(1).toLowerCase() || path.basename(fp);
          inc(S.languages, EXT_LANG[ext] || (ext.length <= 6 ? `.${ext}` : 'Autre'));
        }
        const count = (t) => (typeof t === 'string' && t.length ? t.split('\n').length : 0);
        if (name === 'Write') S.linesWritten += count(input.content);
        else if (name === 'MultiEdit') for (const e of input.edits || []) S.linesWritten += count(e.new_string);
        else S.linesWritten += count(input.new_string || input.new_source);
        break;
      }
      default: break;
    }
  }

  // --- Agrégats finaux ---------------------------------------------------
  const sessionList = [...sessions.values()].filter((s) => Number.isFinite(s.first) && (s.prompts > 0 || s.tools > 0));
  const activeMs = sessionList.reduce((a, s) => a + s.active, 0);
  const projectTime = {};
  for (const s of sessionList) inc(projectTime, s.project || '?', s.active);

  const dayEntries = Object.entries(S.days).sort();
  let longestStreak = 0, cur = 0, prev = null, streakEnd = null;
  for (const [k] of dayEntries) {
    const t = new Date(`${k}T12:00:00`).getTime();
    cur = prev != null && Math.round((t - prev) / 86400000) === 1 ? cur + 1 : 1;
    if (cur > longestStreak) { longestStreak = cur; streakEnd = k; }
    prev = t;
  }
  const busiestDay = dayEntries.reduce((best, e) => (e[1] > (best?.[1] || 0) ? e : best), null);
  const longestSession = sessionList.reduce((b, s) => (s.active > (b?.active || 0) ? s : b), null);
  const topSessions = [...sessionList].sort((a, b) => b.active - a.active).slice(0, 40)
    .map((s) => ({ title: s.title, project: s.project, minutes: Math.round(s.active / 60000), prompts: s.prompts, tools: s.tools, date: dayKey(new Date(s.first)) }));
  const topFiles = topN(S.files, 5).map((f) => ({ ...f, name: path.basename(f.name), path: f.name }));

  return {
    generatedAt: new Date().toISOString(),
    period: { year, since: start?.toISOString() ?? null, until: end?.toISOString() ?? null, first: S.firstTs && new Date(S.firstTs).toISOString(), last: S.lastTs && new Date(S.lastTs).toISOString() },
    totals: {
      sessions: sessionList.length,
      projects: Object.keys(projectTime).length,
      activeHours: Math.round(activeMs / 36e5 * 10) / 10,
      prompts: S.prompts,
      avgPromptChars: S.prompts ? Math.round(S.promptChars / S.prompts) : 0,
      longestPromptChars: S.longestPrompt,
      assistantMessages: S.assistantMessages,
      subagentMessages: S.subagentMessages,
      toolCalls: Object.values(S.tools).reduce((a, b) => a + b, 0),
      tokens: S.tokens,
      filesTouched: Object.keys(S.files).length,
      linesWritten: S.linesWritten,
      activeDays: dayEntries.length,
      longestStreak, streakEnd,
      interrupts: S.interrupts, politePrompts: S.politePrompts, frustratedPrompts: S.frustratedPrompts,
      subagentSpawns: S.subagentSpawns, webSearches: S.webSearches, webFetches: S.webFetches, todos: S.todos, planModes: S.planModes,
    },
    busiestDay: busiestDay && { date: busiestDay[0], prompts: busiestDay[1] },
    longestSession: longestSession && { title: longestSession.title, project: longestSession.project, minutes: Math.round(longestSession.active / 60000), prompts: longestSession.prompts, date: dayKey(new Date(longestSession.first)) },
    topProjects: topN(projectTime, 8).map((p) => ({ name: p.name, hours: Math.round(p.value / 36e5 * 10) / 10, prompts: S.projectPrompts[p.name] || 0, toolCalls: S.projects[p.name] || 0 })),
    topTools: topN(S.tools, 8),
    topBash: topN(S.bash, 8),
    topLanguages: topN(S.languages, 8),
    topFiles,
    topModels: topN(S.models, 6),
    modelOutputTokens: topN(S.modelTokens, 6),
    topMcpServers: topN(S.mcpServers, 6),
    topSkills: topN(S.skills, 6),
    topSlashCommands: topN(S.slashCommands, 6),
    topSubagents: topN(S.subagentTypes, 6),
    topWords: topN(S.words, 15),
    hours: S.hours, weekdays: S.weekdays, months: S.months,
    days: S.days,
    topSessions,
  };
}
