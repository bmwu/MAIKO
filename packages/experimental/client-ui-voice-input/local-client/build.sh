#!/bin/sh
# Package the MAIKO desktop profile extension from the voice plugin's own sources.
set -eu
umask 077
cd "$(dirname "$0")/../../../.."
src=packages/experimental/client-ui-voice-input/local-client
out=${1:?absolute output directory}
case $out in /*) ;; *) exit 2 ;; esac
mkdir "$out"
cp "$src/cordis.patch.yml" "$out/"
cat >"$out/package.json" <<'JSON'
{
  "name": "@local/maiko-voice",
  "version": "0.1.0",
  "private": true,
  "description": "MAIKO 会话听写 · 本机语音识别、热词与个人纠错",
  "type": "module",
  "main": "index.js",
  "exports": {
    ".": "./index.js", "./client": "./client.js",
    "./cordis.patch.yml": "./cordis.patch.yml", "./package.json": "./package.json"
  },
  "dsh": {
    "bundle": { "patch": "./cordis.patch.yml" },
    "client": { "platform": "web", "immediately": true }
  }
}
JSON
echo 'export function apply() {}' >"$out/index.js"
node_modules/.bin/esbuild "$src/../src/client/maiko.ts" --outfile="$out/client.js" --format=cjs \
  --platform=browser --bundle --target=chrome128 --jsx=automatic --loader:.css=local-css \
  --external:react --external:zod --external:@deepseek-ai/dsh-api-gateway/client \
  --external:@deepseek-ai/dsh-client-store --external:@deepseek-ai/dsh-client-ui-primitives/client \
  --banner:js="window.__ModuleLoader__.load({id:'@local/maiko-voice',factory:require=>{var module={exports:{}},exports=module.exports;"
node --input-type=module - "$out" <<'JS'
import { readFileSync, appendFileSync, unlinkSync } from 'node:fs'
const root = process.argv[2]
const css = JSON.stringify(readFileSync(root + '/client.css', 'utf8'))
appendFileSync(root + '/client.js', 'return module.exports},meta:()=>({stylesheets:{"voice.css":{text:()=>'+css+'}}})})\n')
unlinkSync(root + '/client.css')
JS
