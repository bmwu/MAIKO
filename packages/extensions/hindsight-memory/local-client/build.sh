#!/bin/sh
# Build the standalone profile plugin into a new directory. Never edit a running profile.
# Usage: ./build.sh <new-output-directory> <absolute-wiki-directory> <existing-bank>
set -eu
umask 077
if [ "$#" -ne 3 ]; then
  echo "Usage: $0 <new-output-directory> <absolute-wiki-directory> <existing-bank>" >&2
  exit 2
fi
src=$(cd "$(dirname "$0")" && pwd)
root=$(node - "$2" "$3" <<'NODE'
const [, , workspace, bank] = process.argv
if (!require('node:path').isAbsolute(workspace) || !require('node:fs').statSync(workspace).isDirectory()) {
  throw Error('Expected the absolute path of an existing Wiki directory')
}
if (!/^[a-zA-Z0-9_-]{1,64}$/.test(bank) || bank === 'maiko-rules') throw Error('Invalid history bank')
console.log(JSON.stringify(require('node:fs').realpathSync(workspace)))
NODE
)
mkdir -- "$1"
dir=$(cd "$1" && pwd)
cp "$src/package.json.in" "$dir/package.json"
cat > "$dir/cordis.patch.yml" <<PATCH
- insert:
    - id: maiko-local-recall
      name: "@local/maiko-recall"
      config:
        workspace: $root
        bank: "$3"
PATCH
cd "$src/../../../.."
# Bundle only the read-only entry, never the upstream lifecycle.
printf '%s\n' 'export { installLocalRecall as apply } from "./packages/extensions/hindsight-memory/src/local-recall.ts"' 'export const name = "maiko-local-recall", inject = ["agents"]' | node_modules/.bin/esbuild --bundle --alias:@deepseek-ai/dsh-llm=./packages/llm/llm/src/message.ts --format=esm --platform=node --target=node24 --outfile="$dir/index.js"
# Inline pure client helpers. React is supplied by the desktop module registry.
node_modules/.bin/esbuild packages/extensions/hindsight-memory/local-client/index.jsx \
  --bundle --format=cjs --platform=browser --target=chrome128 --loader:.css=text \
  --external:react --define:MAIKO_RECALL_ROOT="$root" \
  --banner:js="window.__ModuleLoader__.load({id:'@local/maiko-recall',factory:require=>{var module={exports:{}},exports=module.exports;" \
  --footer:js='return module.exports}})' --outfile="$dir/client.js"
