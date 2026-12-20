#!/bin/bash
# Compiles the notification extension's decrypt code (apple/NotificationService/PushText.swift) on its own and checks it
# against the shared vector (shared/protocol/push-vector.json), no device or Xcode project needed. Needs swiftc (Xcode's).
set -e
here="$(cd "$(dirname "$0")/.." && pwd)"
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
swiftc -O -o "$out/verify" "$here/apple/NotificationService/PushText.swift" "$here/scripts/verify-push-text/main.swift"
"$out/verify" "$here/shared/protocol/push-vector.json"
