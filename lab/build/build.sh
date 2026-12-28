#!/usr/bin/env bash
# Supply the pinned PressPDF and BloodPDF checkouts, both read-only.
set -euo pipefail
if [[ $# != 3 ]]; then
  echo 'Usage: bash build.sh PRESSPDF BLOODPDF OUTPUT_DIR' >&2
  exit 1
fi
press="$(cd "$1" && pwd)"
bloodpdf="$(cd "$2" && pwd)"
mkdir -p "$3"
out="$(cd "$3" && pwd)"
here="$(cd "$(dirname "$0")" && pwd)"
[[ "$(git -C "$press" rev-parse HEAD)" == 01a8ed006f02f3f724c5f89e6844a0be40d238d4 ]]
[[ "$(git -C "$bloodpdf" rev-parse HEAD)" == 9d19f80ba29801f9af7a8a5311413f31d09f0a39 ]]
tmp="$(mktemp -d)"
trap 'rm -rf -- "$tmp"' EXIT
mkdir -p "$tmp/press/src" "$tmp/base"
git -C "$press" archive HEAD package.lock src | tar -x -C "$tmp/press"
git -C "$bloodpdf" archive HEAD core wasm | tar -x -C "$tmp/base"
# Only include the in-memory renderer. Disk and command-line drivers require capabilities.
rm "$tmp/press/src/"{main,batch,files,archive}.blood
cp "$here/package.blood" "$tmp/press/"
cp "$here/bridge.blood" "$tmp/press/src/main.blood"
printf 'Workspace { members:["core", "wasm"], toolchain:"0.0.25" }\n' > "$tmp/base/workspace.blood"
export BLOOD_WASM_LD="$here/wasm-ld"
flags=(--target wasm32-unknown-unknown --emit cdylib --release --opt 3 --lto full)
(cd "$tmp/press" && blood build presspdf "${flags[@]}" -o "$out/presspdf.wasm")
(cd "$tmp/base" && blood pkg lock && blood build bloodpdf.wasm "${flags[@]}" -o "$out/bloodpdf.wasm")
chmod 644 "$out"/{presspdf,bloodpdf}.wasm
node --input-type=module - "$out" <<'JS'
import fs from 'node:fs';
for(const name of ['presspdf','bloodpdf']){
  const code=fs.readFileSync(process.argv[2]+'/'+name+'.wasm');
  if(WebAssembly.Module.imports(new WebAssembly.Module(code)).length)throw Error(name+' needs host access');
  console.log(name,code.length,'bytes, no Wasm imports');
}
JS
