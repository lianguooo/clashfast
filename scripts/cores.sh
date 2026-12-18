#!/bin/sh
# Compile the paired core and the restricted native-messaging host.
set -eu
cd "$(dirname "$0")/../core"
export CGO_ENABLED=0
side=../desktop/src-tauri/sidecar
mkdir -p "$side" ../packaging/bin
flags="-s -w -X github.com/metacubex/mihomo/constant.Version=v1.19.35-clashfast.3 -X github.com/metacubex/mihomo/constant.BuildTime=2026-12-18"
targets=darwin
if [ "${1:-}" != --mac-only ]; then targets="darwin windows"; fi
for target in $targets
do
  if [ "$target" = darwin ]; then
    export GOOS=darwin GOARCH=arm64
    name=aarch64-apple-darwin
    suffix=
  else
    export GOOS=windows GOARCH=amd64
    name=x86_64-pc-windows-msvc
    suffix=.exe
  fi
  go build -buildvcs=false -mod=readonly -trimpath -tags with_gvisor -ldflags "$flags" -o "$side/clashfast-core-$name$suffix" .
  go build -buildvcs=false -mod=readonly -trimpath -ldflags '-s -w' -o "../packaging/bin/clashfast-host$suffix" ./cmd/clashfast-host
done
