// Attribue une « personnalité de dev » à partir des stats, façon personnalité d'écoute.
export function computePersona(s) {
  const t = s.totals;
  const tools = Object.fromEntries((s.topTools || []).map((x) => [x.name, x.value]));
  const totalTools = Math.max(1, t.toolCalls);
  const share = (n) => (tools[n] || 0) / totalTools;
  const hours = s.hours || [];
  const total = Math.max(1, hours.reduce((a, b) => a + b, 0));
  const night = [22, 23, 0, 1, 2, 3, 4].reduce((a, h) => a + (hours[h] || 0), 0) / total;
  const morning = [5, 6, 7, 8].reduce((a, h) => a + (hours[h] || 0), 0) / total;
  const weekend = ((s.weekdays?.[5] || 0) + (s.weekdays?.[6] || 0)) / Math.max(1, (s.weekdays || []).reduce((a, b) => a + b, 0));
  const avgSessionMin = t.sessions ? (t.activeHours * 60) / t.sessions : 0;

  const candidates = [
    { id: 'night-owl', name: 'Le Hibou de minuit', emoji: '🦉', tagline: 'Tes meilleures idées arrivent quand tout le monde dort.', score: night * 2.2 },
    { id: 'early-bird', name: "L'Aube productive", emoji: '🌅', tagline: 'Café, terminal, et le code est mergé avant 9 h.', score: morning * 3 },
    { id: 'weekend', name: 'Le Guerrier du week-end', emoji: '🛠️', tagline: 'Les side projects ne se codent pas tout seuls.', score: weekend * 1.8 },
    { id: 'delegator', name: 'Le Chef d\'orchestre', emoji: '🎼', tagline: 'Pourquoi un agent quand on peut en lancer dix ?', score: Math.min(1, t.subagentSpawns / Math.max(1, t.sessions) / 3) * 1.1 + (t.subagentMessages > t.assistantMessages ? 0.4 : 0) },
    { id: 'shell', name: 'Le Murmureur de shell', emoji: '🐚', tagline: 'Le terminal est ta langue maternelle.', score: share('Bash') * 1.6 },
    { id: 'architect', name: "L'Architecte", emoji: '📐', tagline: 'Lire dix fois, éditer une fois.', score: (share('Read') + share('Grep') + share('Glob')) * 1.3 },
    { id: 'builder', name: 'Le Bâtisseur', emoji: '🧱', tagline: 'Des lignes, encore des lignes, toujours des lignes.', score: (share('Edit') + share('Write') + share('MultiEdit')) * 1.8 },
    { id: 'marathon', name: 'Le Marathonien', emoji: '🏃', tagline: 'Une session, c\'est une journée entière.', score: Math.min(1, avgSessionMin / 120) * 0.9 },
    { id: 'explorer', name: "L'Explorateur", emoji: '🧭', tagline: 'Un projet, puis un autre, puis un autre…', score: Math.min(1, t.projects / 25) * 0.9 },
    { id: 'connector', name: 'Le Connecteur', emoji: '🔌', tagline: 'Figma, Jira, Firebase : tout est branché.', score: Math.min(1, (s.topMcpServers || []).reduce((a, x) => a + x.value, 0) / totalTools * 3) },
  ];
  candidates.sort((a, b) => b.score - a.score);
  const [best, second] = candidates;
  return { ...best, runnerUp: second && { name: second.name, emoji: second.emoji } };
}
