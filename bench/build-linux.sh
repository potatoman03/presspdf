#!/usr/bin/env bash
# Build standalone, static Linux executables without a system cross linker.
set -euo pipefail
if [[ $# != 1 ]]; then
    echo 'Usage: bash bench/build-linux.sh NEW_DIRECTORY' >&2
    exit 2
fi
mkdir "$1"
out="$(cd "$1" && pwd)"
cd "$(dirname "$0")/.."
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
export BLOOD_CPU=generic BLOOD_CC="$work/clang" CC="$work/clang"
export JOBS="${JOBS:-4}"
cat >"$CC" <<'CLANG'
#!/usr/bin/env bash
set -eu
args=()
link=1
# The Blood build and its IR bootstrap ask the same compiler for a target.
# Zig uses its own target spelling and supplies the static musl runtime.
while [[ $# -gt 0 ]]; do
    case "$1" in
        -c) link=0; args+=("-c") ;;
        -target|--target) shift ;;
        --|--target=*|-target=*) ;;
        *) args+=("$1") ;;
    esac
    shift
done
if [[ $link == 1 ]]; then args+=("-Wl,--gc-sections" "-s" "-O3"); fi
exec zig cc -target "$PRESS_TARGET" -static -g0 "${args[@]}"
CLANG
chmod +x "$CC"
for arch in aarch64 x86_64; do
    case "$arch" in
        aarch64) platform=arm64 ;;
        x86_64) platform=x64 ;;
    esac
    export PRESS_TARGET="$arch-linux-musl"
    ir="$work/$platform"
    blood build --emit ir --target "$arch-unknown-linux-musl" -o "$ir" --all-errors
    sh "$ir/bootstrap.sh"
    mkdir "$out/$platform"
    cp "$ir/blood0" "$out/$platform/presspdf"
done
