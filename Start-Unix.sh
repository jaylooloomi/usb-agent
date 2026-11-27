#!/bin/sh
set -eu
base=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
case "$(uname -s):$(uname -m)" in
  Darwin:arm64) target=macos-arm64 ;;
  Linux:x86_64) target=linux-x86_64 ;;
  *) echo "Unsupported platform" >&2; exit 1 ;;
esac
stage=$(mktemp -d "${TMPDIR:-/tmp}/usbagent.XXXXXXXX")
trap 'rm -f "$stage/node" "$stage/engine"; rmdir "$stage"' EXIT
# A terminal interrupt is handled by the agent while this launcher waits.
trap ':' INT
trap 'exit 143' TERM
node="$base/runtime/$target/node"
if [ ! -x "$node" ]; then
  cp "$node" "$stage/node"
  chmod 700 "$stage/node"
  node="$stage/node"
fi
# An executable bit can be visible on a file on a noexec mount.
if ! "$node" --version >/dev/null 2>&1; then
  if [ "$node" = "$stage/node" ]; then
    echo "Unable to run the bundled Node.js on this machine" >&2
    exit 1
  fi
  cp "$node" "$stage/node"
  chmod 700 "$stage/node"
  node="$stage/node"
fi
exec "$node" "$base/src/start-unix.mjs" "$stage" "$target" "${1:-$PWD}"
