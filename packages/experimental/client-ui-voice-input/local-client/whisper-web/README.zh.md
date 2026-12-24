# MAIKO Web 和桌面端本地听写

[English](README.md) | 中文

Web 和桌面端共用同一个识别插件，沿用已安装的包名 `@local/maiko-whisper-web`。两个配置分别将本插件放在 `@local/maiko-voice` 之后。它复用原会话录音控件、鉴权和草稿插入逻辑。默认按中文听写，保留中英文术语。切换到英文时不带中文提示。可在原语音插件详情里手动切回 SenseVoice。

## 本机部署

在 Apple Silicon Mac 上使用现有的 Silero 模型和 MLX 版 Whisper large-v3-turbo 快照。以下命令在源码的 `local-client` 目录执行。将 `SNAPSHOT` 设为包含 `config.json` 和 `weights.safetensors` 的本地目录。安装前确认 Web 实例使用的 DSH_HOME，并使用与该配置相同的 pnpm 版本。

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

重启本地 Web 后生效。识别过程不联网。每次录音通过标准输入交给独立进程，先检测人声，再加载 MLX，识别完成后退出。只加载 MLX 权重，无需 PyTorch 转换器。

## 桌面端复用 Web 的识别环境

先确认两个配置都已安装 `@local/maiko-voice` 且桌面端已有 Silero。共享本机的 MLX 运行环境、模型与个人词典，不依赖 Web 服务在线。以下命令使用默认目录。已有运行环境时先核对路径，不覆盖已有目录。等正在执行的任务结束，完全退出 MAIKO，再使用应用自带 CLI 安装同一份插件。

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

重新打开 MAIKO。桌面端启动时会读取自己的语音设置。若以前手动指定过识别引擎，可在会话听写插件详情中切换到 Whisper large-v3-turbo。

## 热词与个人纠错词典

在插件页打开 MAIKO 会话听写，展开「热词与个人纠错词典」。这两项设置只作用于本机 Whisper。动态热词默认开启，开始录音时读取本会话的文档标签名、工作区目录名和会话标题，提取至多 8 个短词。插件不读取正文、聊天记录或历史录音。模型按当前上下文、个人热词、纠错目标的顺序取词，去重后最多 16 个词、合计 96 个字符。英文模式只提示 ASCII 词。

个人热词每行一个，单词最长 20 个字符。个人纠错每行一组，例如 `上成一个 => 生成一个`。两份列表默认为空，各最多 100 条。纠错按长词优先、英文忽略大小写、单次替换处理，支持词间空格。清空并保存可删除。新版前端配合新版识别插件使用，配置保存于上述共享目录里的 `personal-dictionary.json`，下一次转写时读取。不要把个人词典加入代码仓库。

## 验证

```sh
node --test whisper-web.test.mjs
"$runtime/env/bin/python" -I -B test_whisper_web.py
```
