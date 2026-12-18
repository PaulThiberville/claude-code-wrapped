#!/usr/bin/env python3
"""Génère des morceaux avec ACE-Step 1.5 à partir d'un fichier de specs JSON.

À lancer avec le Python de l'installation ACE-Step :
    "$ACESTEP_DIR/.venv/bin/python" scripts/ace_generate.py --spec music/tracks.json --out music/
    "$ACESTEP_DIR/.venv/bin/python" scripts/ace_generate.py --spec anthem.json --out ~/.claude/wrapped/

Spec : {"tracks": [{"id", "caption", "lyrics"?, "bpm"?, "key"?, "duration", "language"?, "seed"?}]}
Chaque morceau est écrit en <out>/<id>.mp3 (le meilleur de `--candidates` essais, choisi
sur l'intensité sonore et l'absence de longs silences).
"""
import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time

for k in ("http_proxy", "https_proxy", "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY"):
    os.environ.pop(k, None)
os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")


def find_acestep_dir():
    cands = [os.environ.get("ACESTEP_DIR"), os.path.expanduser("~/ACE-Step-1.5"), os.path.expanduser("~/ACE-Step")]
    for c in cands:
        if c and os.path.isdir(os.path.join(c, "acestep")) and os.path.isdir(os.path.join(c, "checkpoints")):
            return c
    return None


def audio_score(path):
    """Note un fichier : intensité moyenne correcte et peu de silence."""
    try:
        out = subprocess.run(
            ["ffmpeg", "-hide_banner", "-nostats", "-i", path, "-af", "silencedetect=n=-40dB:d=1.5,volumedetect", "-f", "null", "-"],
            capture_output=True, text=True, timeout=120,
        ).stderr
    except Exception:
        return 0.0
    mean = re.search(r"mean_volume: (-?[\d.]+) dB", out)
    silence = sum(float(x) for x in re.findall(r"silence_duration: ([\d.]+)", out))
    mean_db = float(mean.group(1)) if mean else -60.0
    return -abs(mean_db + 14) - silence * 3  # vise ~-14 dB moyen, pénalise les silences


def probe_duration(path):
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path], capture_output=True, text=True).stdout
    try:
        return float(out.strip())
    except ValueError:
        return 0.0


def to_mp3(src, dst, duration, fade_out=2.5, bitrate="128k"):
    # Retire le silence de fin (sinon la boucle a un trou), puis fondus et normalisation.
    trimmed = src + ".trim.wav"
    subprocess.run(
        ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-i", src,
         "-af", "areverse,silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.1,areverse", trimmed],
        check=True,
    )
    duration = min(duration, probe_duration(trimmed) or duration)
    fade_start = max(0.0, duration - fade_out)
    subprocess.run(
        ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-i", trimmed, "-t", str(duration),
         "-af", f"afade=t=in:d=0.3,afade=t=out:st={fade_start}:d={fade_out},loudnorm=I=-15:TP=-1.5:LRA=11",
         "-ar", "44100", "-ac", "2", "-b:a", bitrate, dst],
        check=True,
    )
    os.remove(trimmed)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--spec", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--only", nargs="*", help="ids à générer (défaut : tous)")
    ap.add_argument("--candidates", type=int, default=2)
    ap.add_argument("--lm", default="acestep-5Hz-lm-1.7B")
    ap.add_argument("--keep-candidates", action="store_true")
    args = ap.parse_args()

    root = find_acestep_dir()
    if not root:
        print("ACE-Step introuvable (définis ACESTEP_DIR).", file=sys.stderr)
        sys.exit(2)
    sys.path.insert(0, root)
    from acestep.handler import AceStepHandler
    from acestep.llm_inference import LLMHandler
    from acestep.inference import GenerationParams, GenerationConfig, generate_music

    spec = json.load(open(os.path.expanduser(args.spec), encoding="utf-8"))
    tracks = [t for t in spec["tracks"] if not args.only or t["id"] in args.only]
    out_dir = os.path.expanduser(args.out)
    os.makedirs(out_dir, exist_ok=True)

    t0 = time.time()
    dit = AceStepHandler()
    msg, ok = dit.initialize_service(project_root=root, config_path="acestep-v15-turbo", device="auto", offload_to_cpu=False)
    if not ok:
        print(f"Init DiT impossible : {msg}", file=sys.stderr); sys.exit(1)
    llm = LLMHandler()
    backend = "mlx" if sys.platform == "darwin" else "vllm"
    msg, ok = llm.initialize(checkpoint_dir=os.path.join(root, "checkpoints"), lm_model_path=args.lm, backend=backend, device="auto", offload_to_cpu=False, dtype=None)
    if not ok:
        print(f"Init LM impossible : {msg}", file=sys.stderr); sys.exit(1)
    print(f"[ace] modèles chargés en {time.time() - t0:.0f} s", flush=True)

    for t in tracks:
        t1 = time.time()
        lyrics = t.get("lyrics") or "[Instrumental]"
        instrumental = lyrics.strip() == "[Instrumental]"
        params = GenerationParams(
            task_type="text2music",
            thinking=True,
            caption=t["caption"],
            lyrics=lyrics,
            instrumental=instrumental,
            bpm=t.get("bpm"),
            keyscale=t.get("key", ""),
            timesignature=t.get("timesig", "4"),
            vocal_language=t.get("language", "unknown"),
            duration=float(t["duration"]) + 3,  # marge pour le fondu de fin
            inference_steps=8,
            shift=3.0,
        )
        seeds = t.get("seeds") or ([t["seed"]] if "seed" in t else None)
        config = GenerationConfig(batch_size=args.candidates, audio_format="wav", use_random_seed=seeds is None, seeds=seeds)
        tmp = tempfile.mkdtemp(prefix=f"ace-{t['id']}-")
        res = generate_music(dit, llm, params, config, save_dir=tmp)
        if not res.success or not res.audios:
            print(f"[ace] ✗ {t['id']} : {res.error}", file=sys.stderr, flush=True)
            continue
        scored = sorted(((audio_score(a["path"]), a) for a in res.audios), key=lambda x: x[0], reverse=True)
        best = scored[0][1]
        dst = os.path.join(out_dir, f"{t['id']}.mp3")
        to_mp3(best["path"], dst, float(t["duration"]), bitrate=t.get("bitrate", "128k"))
        if args.keep_candidates:
            for i, (_, a) in enumerate(scored):
                to_mp3(a["path"], os.path.join(out_dir, f"{t['id']}.cand{i}.mp3"), float(t["duration"]))
        shutil.rmtree(tmp, ignore_errors=True)
        seed = best.get("params", {}).get("seed")
        print(f"[ace] ✓ {t['id']} → {dst} (seed {seed}, scores {[round(s, 1) for s, _ in scored]}, {time.time() - t1:.0f} s)", flush=True)


if __name__ == "__main__":
    main()
