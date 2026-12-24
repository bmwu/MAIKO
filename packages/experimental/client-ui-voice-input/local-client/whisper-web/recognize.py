"""One local dictation per process. No audio files, network requests or conversation history."""
import json
import os
import sys
from pathlib import Path

import numpy as np
import sherpa_onnx

RATE = 16000
PROMPT = ("以下是简体中文的工作记录，涉及 Markdown、MD、README、Python、JavaScript、"
          "JSON、PDF、Git、Claude、Codex、飞书、周报和代码块。")


def speech_windows(samples, vad_path):
    """Keep short pauses and quiet onsets. Never pass a silence-only window to Whisper."""
    config = sherpa_onnx.VadModelConfig()
    config.sample_rate = RATE
    config.silero_vad.model = vad_path
    config.silero_vad.min_silence_duration = 1.25
    config.silero_vad.min_speech_duration = 0.25
    config.silero_vad.max_speech_duration = 25
    detector = sherpa_onnx.VoiceActivityDetector(config, buffer_size_in_seconds=33)
    end = 0
    for offset in range(0, len(samples), 512):
        detector.accept_waveform(samples[offset:offset + 512])
        if offset + 512 >= len(samples):
            detector.flush()
        while not detector.empty():
            segment = detector.front
            start = max(end, segment.start - RATE)
            end = min(len(samples), segment.start + len(segment.samples))
            detector.pop()
            yield samples[start:end]


def prompt_for(language, terms):
    if language in ("zh", "auto"):
        return PROMPT + ("相关术语：" + "、".join(terms) + "。" if terms else "")
    if language == "en":
        terms = [word for word in terms if word.isascii()]
    return ", ".join(terms) or None


def recognize(model, vad_path, language, samples, terms=()):
    os.environ.update(HF_HUB_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1")
    if not all((model / f).is_file() for f in ("config.json", "weights.safetensors")):
        raise FileNotFoundError("Missing local Whisper snapshot")
    pieces = []
    for window in speech_windows(samples, vad_path):
        # Defer MLX and model allocation until Silero has detected speech.
        import mlx_whisper

        result = mlx_whisper.transcribe(
            window, path_or_hf_repo=str(model), language=None if language == "auto" else language,
            initial_prompt=prompt_for(language, terms),
            temperature=0.0, condition_on_previous_text=False, verbose=None,
        )
        pieces.append(result["text"].strip())
    return " ".join(filter(None, pieces))


if __name__ == "__main__":
    # Allow already-running hosts to finish raw PCM requests during a plugin update.
    terms = json.loads(sys.stdin.buffer.readline(2048)) if sys.argv[4:] == ["--terms"] else []
    pcm = np.frombuffer(sys.stdin.buffer.read(), dtype="<i2").astype(np.float32) / 32768.0
    print(json.dumps({"text": recognize(Path(sys.argv[1]), sys.argv[2], sys.argv[3], pcm, terms)}, ensure_ascii=False))
