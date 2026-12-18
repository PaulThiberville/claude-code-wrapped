# ✳ Claude Code Wrapped

Ton année avec Claude Code, façon récap musical de fin d'année : une suite de slides animées (heures passées, projets favoris, outils « en boucle », langages, heure de pointe, séries de jours, personnalité de dev…) générée à partir des transcripts de sessions stockés **localement** dans `~/.claude/projects`.

Chaque partie du récap a sa musique : des morceaux instrumentaux générés une fois pour toutes avec [ACE-Step 1.5](https://github.com/ace-step/ACE-Step-1.5) et livrés dans `music/` et enchaînés en fondu comme dans les stories. Rien à installer à part Node.

Rien n'est envoyé nulle part : le script lit les fichiers sur ta machine et produit une page HTML autonome dans `~/.claude/wrapped/`. Seule l'étape facultative des textes personnalisés passe par Claude, qui ne reçoit qu'un résumé chiffré.

## Installation

Dans Claude Code :

```
/plugin marketplace add PaulThiberville/claude-code-wrapped
/plugin install code-wrapped@code-wrapped
```

Prérequis : Node 18 ou plus (déjà présent si tu as installé Claude Code via npm).

## Utilisation

```
/wrapped              # année en cours, avec textes personnalisés écrits par Claude
/wrapped 2025         # une autre année
/wrapped --all-time   # depuis le tout début
/wrapped --fast       # sans les textes de Claude (aucun token consommé)
/wrapped --no-music   # page muette
```

Navigation : bouton « Lancer » pour démarrer avec le son, `M` pour couper la musique, clic à droite / à gauche ou flèches du clavier, espace pour mettre en pause. La dernière slide permet de télécharger une image 1080×1920 à partager.

### Sans Claude Code

```bash
node scripts/wrapped.mjs              # collecte + rendu + ouverture
node scripts/wrapped.mjs --year 2025
node scripts/wrapped.mjs collect      # stats seules (résumé texte)
node scripts/wrapped.mjs render --insights insights.json
```

## Musique

| Morceau | Slides |
| --- | --- |
| Premier prompt | Ouverture |
| Mode turbo | Heures, prompts, projets, outils |
| Slap & Bash | Terminal, langages, lignes de code |
| Commit de minuit | Horloge, calendrier, modèles |
| Interrompu (encore) | Orchestre, petites manies |
| Merge final | Plus longue session, persona, mot de Claude, résumé |

Les styles sont décrits dans [`music/tracks.json`](music/tracks.json). Pour régénérer la bande-son (réservé à qui maintient le plugin, avec une installation d'[ACE-Step 1.5](https://github.com/ace-step/ACE-Step-1.5)) :

```bash
"$ACESTEP_DIR/.venv/bin/python" scripts/ace_generate.py --spec music/tracks.json --out music/
```


## Ce qui est mesuré

| Slide | Source |
| --- | --- |
| Heures actives | Écart entre événements d'une session, pauses de plus de 5 min exclues |
| Prompts, tokens | Messages humains et champ `usage` des réponses (dédupliqués) |
| Projets | Dossier de travail (`cwd`) de chaque session, worktrees regroupés |
| Outils, Bash, MCP, skills | Blocs `tool_use`, sous-agents compris |
| Langages, lignes écrites | Extensions et contenu des `Edit` / `Write` |
| Horloge, calendrier | Horodatage des prompts (fuseau local) |

Les chiffres sont des estimations ludiques, pas une facturation.
