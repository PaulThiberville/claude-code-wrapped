---
description: Génère ton Claude Code Wrapped (récap animé de l'année) à partir de tes sessions locales
argument-hint: "[année | --all-time | --since AAAA-MM-JJ] [--fast] [--no-music]"
allowed-tools: Bash(node:*), Write
---

Génère le « Claude Code Wrapped » de l'utilisateur. Toutes les données sont lues localement dans `~/.claude/projects` et le résultat est une page HTML locale : n'envoie rien à un service extérieur.

Arguments reçus : `$ARGUMENTS`

## 1. Choisir la période

Traduis les arguments en options du script :
- rien → année en cours (aucune option) ;
- une année seule (ex. `2025`) → `--year 2025` ;
- `--all-time`, `--since AAAA-MM-JJ`, `--until AAAA-MM-JJ` → tels quels.

`--fast` n'est pas une option du script : retiens-le pour l'étape 3. `--no-music` se passe tel quel au rendu (étape 4).

## 2. Collecter les stats

Lance (timeout 10 minutes, la lecture de plusieurs Go de transcripts peut prendre une minute) :

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/wrapped.mjs" collect <options>
```

La sortie standard est un résumé compact des stats. Préviens l'utilisateur en une ligne que la lecture est en cours.

## 3. Écrire les textes personnalisés (sauf avec `--fast`)

À partir du résumé uniquement, écris avec l'outil Write le fichier `~/.claude/wrapped/insights.json` (chemin absolu, `~` développé), dans la langue de l'utilisateur, ton complice et chaleureux façon récap musical de fin d'année, sans jamais inventer de chiffre :

```json
{
  "nickname": "Surnom de dev en 2 à 4 mots, inspiré de la persona et des projets",
  "headline": "Une phrase d'accroche pour l'ouverture (max 90 caractères)",
  "personaLine": "Une phrase qui justifie le surnom (max 110 caractères)",
  "projectsBlurb": "Une phrase sur ce qu'il a construit, d'après les projets et titres de sessions (max 120 caractères)",
  "story": "2 ou 3 phrases qui racontent son année avec Claude Code (max 320 caractères)",
  "roast": "Une taquinerie bienveillante appuyée sur une stat précise (max 160 caractères)",
  "prediction": "Une prédiction amusante pour l'année suivante (max 120 caractères)"
}
```

Ne cite aucun secret, chemin complet, nom de client sensible ou contenu de prompt mot pour mot.

## 4. Générer la page

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/wrapped.mjs" render <options> --insights ~/.claude/wrapped/insights.json
```

(Sans `--insights` avec `--fast`.) Le script ouvre la page dans le navigateur par défaut. Termine par le chemin du fichier HTML affiché par le script, et rappelle que la musique démarre au bouton « Lancer », que `M` coupe le son, qu'on navigue au clic ou aux flèches, que l'espace met en pause et que la dernière slide permet de télécharger une image à partager.
