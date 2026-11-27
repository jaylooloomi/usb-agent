#!/bin/sh
set -eu
base=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
case "$(uname -s):$(uname -m)" in
  Darwin:arm64) target=macos-arm64 ;;
  Linux:x86_64) target=linux-x86_64 ;;
  *) printf '%s\n' 'Unsupported platform' >&2; exit 1 ;;
esac
case "${1:-}" in
  enable|disable|status) command=$1 ;;
  *) printf '%s\n' "Usage: sh $0 enable|disable|status" >&2; exit 1 ;;
esac
stage=$(mktemp -d "${TMPDIR:-/tmp}/usb-agent-setup.XXXXXXXX")
trap 'rm -f -- "$stage/node"; rmdir -- "$stage"' EXIT
cp "$base/runtime/$target/node" "$stage/node"
chmod 700 "$stage/node"
"$stage/node" "$base/watch/watch.mjs" "$command"
