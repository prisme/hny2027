#!/usr/bin/env python3
"""Fabrique la boucle du morceau de la carte (reprise du générateur de presets d'INKDROP).

    python3 tools/make_song.py --src tracks-src/leafar-alone-st.wav --target 300 --bpm 120.02 \
        --beats 60 --out public/songs/leafar-alone.m4a

Règles (identiques aux presets INKDROP) :
  * départ calé sur un kick (plus forte montée d'énergie < 140 Hz dans ±1,2 s de la cible),
  * longueur = `--beats` temps au BPM mesuré (60 temps → ~30 s),
  * boucle sans couture : les `xfade` premières secondes sont la suite naturelle du morceau
    (raw[n + i]) fondue dans la tête — aucun fondu vers le silence,
  * RMS normalisé à −12 dBFS (le pic 0,97 gagne si nécessaire),
  * encodage AAC 128 kbps stéréo via afconvert (pas de ffmpeg sur cette machine).
"""
import argparse
import array
import math
import os
import subprocess
import sys
import tempfile
import wave


def read_pcm(path):
    """Lecteur WAV 16-bit PCM, accepte aussi WAVE_FORMAT_EXTENSIBLE (0xFFFE) d'afconvert."""
    import struct
    b = open(path, 'rb').read()
    if b[:4] != b'RIFF' or b[8:12] != b'WAVE':
        sys.exit(f'{path}: WAV attendu')
    off = 12
    fmt = None
    data = None
    while off + 8 <= len(b):
        cid = b[off:off + 4]
        size = struct.unpack_from('<I', b, off + 4)[0]
        if cid == b'fmt ':
            fmt = struct.unpack_from('<HHIIHH', b, off + 8)
        elif cid == b'data':
            data = (off + 8, size)
        off += 8 + size + (size & 1)
    if not fmt or not data:
        sys.exit(f'{path}: WAV incomplet')
    tag, ch, sr, _, align, bits = fmt
    if tag not in (1, 0xFFFE) or bits != 16:
        sys.exit(f'{path}: PCM 16-bit attendu (format {tag}, {bits} bits)')
    off, size = data
    a = array.array('h')
    a.frombytes(b[off:off + (size // (2 * ch)) * (2 * ch)])
    return sr, ch, a


def beat_start(src, target, window=1.2, hop=256):
    """Temps de la plus forte montée d'énergie basse (< 140 Hz) dans ±window autour de target."""
    sr, ch, pcm = read_pcm(src)
    n = len(pcm) // ch
    pre = 0.05
    s0 = max(0, int((target - window - pre) * sr))
    s1 = min(n, int((target + window) * sr))
    raw = pcm[s0 * ch:s1 * ch]
    a = 1 - math.exp(-2 * math.pi * 140 / sr)
    lp = 0.0
    prev = 0.0
    best_t, best_nov = target, 0.0
    frame = hop * ch
    for i in range(0, len(raw) - frame + 1, frame):
        seg = raw[i:i + frame:ch]
        ss = 0.0
        for v in seg:
            lp += a * (v / 32768.0 - lp)
            ss += lp * lp
        e = ss / hop
        nov = min(1.0, (e - prev) / (e + 0.01)) if e > prev * 1.8 + 1e-5 else 0.0
        prev = e
        t = (s0 + i + frame) / ch / sr
        if abs(t - target) <= window and nov > best_nov:
            best_nov, best_t = nov, t
    return max(0.0, best_t - 0.015), best_nov


def cut(src, dst, start, secs, xfade=0.25, norm_db=-12.0, peak=0.97):
    sr, ch, pcm = read_pcm(src)
    n = len(pcm) // ch
    s0 = int(round(start * sr))
    nfr = min(int(round(secs * sr)), n - s0)
    nf = max(0, min(int(round(xfade * sr)), nfr // 4, n - s0 - nfr))
    raw = pcm[s0 * ch:(s0 + nfr + nf) * ch]
    a = array.array("h", raw[: nfr * ch])
    # continuité de boucle : a[i] = raw[nfr + i]·(1−g) + raw[i]·g, g = i / nf
    for i in range(nf):
        g = i / nf
        for c in range(ch):
            a[i * ch + c] = int(raw[(nfr + i) * ch + c] * (1.0 - g) + raw[i * ch + c] * g)
    probe = a[::97]
    rms = (sum(x * x for x in probe) / max(1, len(probe))) ** 0.5 / 32768
    pk = max(1, max(abs(x) for x in probe)) / 32768
    gain = min((10 ** (norm_db / 20.0)) / max(rms, 1e-6), peak / max(pk, 1e-6))
    if abs(gain - 1.0) > 0.01:
        a = array.array("h", (max(-32768, min(32767, int(x * gain))) for x in a))
        rms *= gain
    with wave.open(dst, "wb") as o:
        o.setnchannels(ch)
        o.setsampwidth(2)
        o.setframerate(sr)
        o.writeframes(a.tobytes())
    return sr, ch, nfr / sr, rms


def verify(m4a, tmpdir):
    """Re-décode le m4a encodé et mesure : durée, RMS tête/corps, saut de couture."""
    wav = os.path.join(tmpdir, "back.wav")
    subprocess.run(["afconvert", "-f", "WAVE", "-d", "LEI16", m4a, wav], check=True)
    sr, ch, raw = read_pcm(wav)

    def chans(i):
        return [raw[i * ch + c] / 32768.0 for c in range(ch)]

    def rms(i0, i1):
        s = 0.0
        for i in range(i0, i1):
            for c in chans(i):
                s += c * c
        return math.sqrt(s / max(1, (i1 - i0) * ch))

    n_n = len(raw) // ch
    head = rms(int(0.25 * sr), int(0.75 * sr))
    body = rms(n_n // 2, n_n // 2 + int(0.5 * sr))
    seam = max(abs(chans(0)[c] - chans(n_n - 1)[c]) for c in range(ch))
    steps = [abs(chans(i + 1)[0] - chans(i)[0]) for i in range(n_n // 2, n_n // 2 + 20000)]
    med = sorted(steps)[len(steps) // 2]
    print(f"  décodé : {n_n / sr:.3f} s · {ch} canal(aux) · {sr} Hz")
    print(f"  RMS tête 0.25–0.75 s = {head:.3f} · corps = {body:.3f} (pas de tête silencieuse)")
    print(f"  saut de couture |a[0] − a[n−1]| = {seam:.4f} · pas médian voisin = {med:.4f}")
    return n_n / sr, head, body, seam, med


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", required=True)
    ap.add_argument("--target", type=float, required=True)
    ap.add_argument("--bpm", type=float, required=True)
    ap.add_argument("--beats", type=int, default=60)
    ap.add_argument("--xfade", type=float, default=0.25)
    ap.add_argument("--norm", type=float, default=-12.0)
    ap.add_argument("--peak", type=float, default=0.97)
    ap.add_argument("--out", required=True)
    ap.add_argument("--bitrate", type=int, default=128000)
    ap.add_argument("--no-align", action="store_true")
    args = ap.parse_args()

    start, nov = (args.target, 0.0) if args.no_align else beat_start(args.src, args.target)
    secs = (args.beats * 60.0) / args.bpm
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    with tempfile.TemporaryDirectory() as td:
        tmp = os.path.join(td, "cut.wav")
        sr, ch, dur, rms = cut(args.src, tmp, start, secs, args.xfade, args.norm, args.peak)
        subprocess.run(["afconvert", "-f", "m4af", "-d", "aac", "-b", str(args.bitrate), "-c", str(ch), tmp, args.out], check=True)
        print(f"start {start:.3f}s (onset {nov:.2f}) · {args.beats} temps @ {args.bpm} = {dur:.3f}s · "
              f"{ch} canaux · rms {20 * math.log10(max(rms, 1e-9)):.1f} dBFS · {os.path.getsize(args.out) // 1024} Ko -> {args.out}")
        verify(args.out, td)


if __name__ == "__main__":
    main()
