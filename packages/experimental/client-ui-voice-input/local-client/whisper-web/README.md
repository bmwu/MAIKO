# Local MAIKO dictation for Web and desktop

English | [中文](README.zh.md)

Both profiles load `@local/maiko-whisper-web` after `@local/maiko-voice`. They share the composer microphone, authentication and draft insertion logic. The default language is Chinese with support for mixed technical terms. Selecting English removes the Chinese prompt. You can switch back to SenseVoice in the voice plugin settings.

## Local setup

On an Apple Silicon Mac, use an existing Silero model and an MLX Whisper large-v3-turbo snapshot. Run these commands from `local-client` and set `SNAPSHOT` to the directory containing `config.json` and `weights.safetensors`. Check the Web instance’s DSH_HOME and match the pnpm version used by that profile.

```sh
root="${DSH_HOME:-$HOME/.dsh}/speech-to-text"
runtime="$root/whisper-large-v3-turbo"
test -f "$root/sensevoice/models/silero/silero_vad.onnx" || exit 1
test -f "${SNAPSHOT:?}/weights.safetensors" && test -f "$SNAPSHOT/config.json" || exit 1
uv venv --python 3.12 "$runtime/env"
uv pip install --python "$runtime/env/bin/python" --no-deps mlx-whisper==0.4.3
uv pip install --python "$runtime/env/bin/python" mlx==0.33.0 sherpa-onnx==1.13.8 numba numpy scipy more-itertools tiktoken huggingface_hub tqdm
ln -s "$SNAPSHOT" "$runtime/model"
dsh plugin --profile web add --offline --ignore-scripts "@local/maiko-whisper-web@link:$PWD/whisper-web"
```

Restart the local Web service. Recognition runs offline. Each recording goes to a separate process over standard input. The worker detects speech before loading MLX and exits after transcription. It loads MLX weights directly without a PyTorch converter.

## Share the Web environment with desktop

Install `@local/maiko-voice` in both profiles and make sure Silero is available on desktop. The two profiles share the MLX environment, model and personal dictionary. Desktop works while Web is offline. The commands below assume default paths. Check existing directories before creating links. Wait for active tasks to finish, quit MAIKO and use the bundled CLI.

```sh
desktop="$HOME/.maiko/speech-to-text"
web="$HOME/.dsh/speech-to-text/whisper-large-v3-turbo"
test -x "$web/env/bin/python" && test -f "$web/model/weights.safetensors" || exit 1
test -f "$desktop/sensevoice/models/silero/silero_vad.onnx" || exit 1
if ! test -e "$desktop/whisper-large-v3-turbo"; then
  ln -s "$web" "$desktop/whisper-large-v3-turbo"
fi
/Applications/MAIKO.app/Contents/Resources/runtime/cli/bin/dsh plugin --profile desktop add --offline --ignore-scripts "@local/maiko-whisper-web@link:$PWD/whisper-web"
```

Reopen MAIKO. Desktop loads its own voice preferences. If you have previously selected an engine manually, choose Whisper large-v3-turbo in the voice plugin settings.

## Hotwords and personal corrections

Open MAIKO dictation under Plugins and expand Hotwords and personal corrections. These settings apply to local Whisper only. Dynamic hotwords are enabled by default. When recording starts, the plugin extracts up to eight short terms from the active document tab, workspace name and conversation title. It does not read document contents, chat history or prior audio. The prompt prioritizes context, then personal terms, then correction targets. It includes up to 16 distinct terms and 96 characters. English mode only includes ASCII terms.

Enter one hotword per line, up to 20 characters each. Use one correction per line, such as `上成一个 => 生成一个`. Both lists start empty and accept up to 100 entries each. Longer phrases take priority. Matching ignores English case, accepts flexible word spacing and applies replacements in one pass. Clear a list and save to remove it. Use matching UI and recognition plugins. Each transcription reads `personal-dictionary.json` in the shared directory above. Keep personal dictionaries out of source control.

## Verification

```sh
node --test whisper-web.test.mjs
"$runtime/env/bin/python" -I -B test_whisper_web.py
```
