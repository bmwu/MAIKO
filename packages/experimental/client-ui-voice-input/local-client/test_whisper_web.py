"""Run with the shared plugin's MLX environment on Apple Silicon."""
import importlib.util
import os
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

import numpy as np

spec = importlib.util.spec_from_file_location("voice", Path(__file__).parent / "whisper-web/recognize.py")
voice = importlib.util.module_from_spec(spec)
spec.loader.exec_module(voice)
root = Path(os.environ.get("DSH_HOME", Path.home() / ".dsh")) / "speech-to-text"
model = root / "whisper-large-v3-turbo/model"
vad = root / "sensevoice/models/silero/silero_vad.onnx"


class WebDictation(unittest.TestCase):
    def test_silence_and_noise_do_not_start_whisper(self):
        transcribe = Mock(side_effect=AssertionError("no voice"))
        with patch.dict(sys.modules, mlx_whisper=SimpleNamespace(transcribe=transcribe)):
            for samples in (np.zeros(48000), np.random.default_rng(0).normal(0, 0.002, 48000)):
                self.assertEqual(voice.recognize(model, str(vad), "zh", samples.astype(np.float32)), "")
        transcribe.assert_not_called()

    def test_terms_guide_decoding_without_rewriting_names_or_old_text(self):
        transcribe = Mock(side_effect=[{"text": " Macron "}, {"text": "paragraph"}])
        with patch.dict(sys.modules, mlx_whisper=SimpleNamespace(transcribe=transcribe)), \
                patch.object(voice, "speech_windows", return_value=[np.ones(100), np.ones(200)]):
            text = voice.recognize(model, str(vad), "zh", np.zeros(300))
        self.assertEqual(text, "Macron paragraph")
        for call in transcribe.call_args_list:
            self.assertIn("Markdown、MD", call.kwargs["initial_prompt"])
            self.assertFalse(call.kwargs["condition_on_previous_text"])
            self.assertEqual(call.kwargs["language"], "zh")

    def test_explicit_english_does_not_receive_chinese_terms(self):
        transcribe = Mock(return_value={"text": "OK"})
        with patch.dict(sys.modules, mlx_whisper=SimpleNamespace(transcribe=transcribe)), \
                patch.object(voice, "speech_windows", return_value=[np.ones(100)]):
            self.assertEqual(voice.recognize(model, str(vad), "en", np.zeros(100)), "OK")
        self.assertIsNone(transcribe.call_args.kwargs["initial_prompt"])

    def test_each_speech_window_gets_current_terms_without_leaking_to_the_next_recording(self):
        transcribe = Mock(return_value={"text": "OK"})
        with patch.dict(sys.modules, mlx_whisper=SimpleNamespace(transcribe=transcribe)), \
                patch.object(voice, "speech_windows", return_value=[np.ones(100), np.ones(200)]):
            voice.recognize(model, str(vad), "zh", np.zeros(300), ["周报", "MAIKO"])
            voice.recognize(model, str(vad), "zh", np.zeros(300))
        prompts = [call.kwargs["initial_prompt"] for call in transcribe.call_args_list]
        self.assertEqual(prompts[:2], [voice.PROMPT + "相关术语：周报、MAIKO。"] * 2)
        self.assertEqual(prompts[2:], [voice.PROMPT] * 2)
        self.assertEqual(voice.prompt_for("en", ["运营", "MAIKO"]), "MAIKO")
        self.assertIsNone(voice.prompt_for("en", ["运营"]))

    def test_missing_model_does_not_trigger_a_download(self):
        with self.assertRaises(FileNotFoundError):
            voice.recognize(model / "missing", str(vad), "zh", np.zeros(100))


if __name__ == "__main__":
    unittest.main()
