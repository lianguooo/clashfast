#!/bin/sh
# Local macOS arm64 -> macOS arm64 and Windows x64 build. No installation or network takeover.
set -eu
cd "$(dirname "$0")/.."
export WK="${WK:-$PWD/.build}"
mkdir -p "$WK"
export CARGO_PROFILE_RELEASE_DEBUG=0 CARGO_PROFILE_RELEASE_LTO=false CARGO_PROFILE_RELEASE_OPT_LEVEL=1
export CARGO_PROFILE_RELEASE_CODEGEN_UNITS=32 CARGO_PROFILE_RELEASE_INCREMENTAL=false CARGO_PROFILE_RELEASE_STRIP=symbols
export DYLD_FALLBACK_LIBRARY_PATH="$(rustc --print sysroot)/lib:/usr/lib"
export PATH="/opt/homebrew/opt/llvm/bin:$PATH"
# Remove personal build paths from panic messages and diagnostic strings.
set_remap_flags() {
  sep=$(printf '\037')
  flags="--remap-path-prefix=$PWD=/clashfast${sep}--remap-path-prefix=$WK=/build"
  flags="$flags${sep}--remap-path-prefix=${CARGO_HOME:-"$HOME/.cargo"}=/cargo"
  # The bundled C TLS library embeds __FILE__ strings separately from Rust.
  case "${CARGO_HOME:-"$HOME/.cargo"}" in
    *" "*) ;;
    *)
      prefix_map="-ffile-prefix-map=${CARGO_HOME:-"$HOME/.cargo"}=/cargo"
      export CFLAGS_aarch64_apple_darwin="${CFLAGS_aarch64_apple_darwin:-} $prefix_map"
      # cargo-xwin supplies its own CFLAGS. clang-cl also reads CL.
      export CL="${CL:-} /clang:$prefix_map"
      ;;
  esac
  export CARGO_ENCODED_RUSTFLAGS="$flags${sep}--remap-path-prefix=$HOME=/builder"
}
set_remap_flags
target=x86_64-pc-windows-msvc
if [ "${1:-}" = --package-mac-only ]; then
  python3 -B scripts/package.py --mac-only
  exec python3 -B scripts/check-artifacts.py --mac-only
fi
if [ "${1:-}" = --package-only ]; then
  python3 -B scripts/package.py
  exec python3 -B scripts/check-artifacts.py
fi
case "${1:-}" in
  ""|--mac-only) ;;
  *) echo 'usage: sh scripts/build.sh [--mac-only|--package-only|--package-mac-only]' >&2; exit 2 ;;
esac
scope=${1:-}
python3 -B scripts/resources.py $scope
(
  cd chrome
  pnpm install --frozen-lockfile --ignore-scripts
  export PATH="$PWD/node_modules/.bin:$PATH"
  vue-tsc --noEmit
  vite build
  node --test tests/*.test.ts
)
(
  cd core
  go test -mod=readonly -race -tags with_gvisor -run '^Test(Wayline|Browser)' -count=1 \
    ./adapter/outbound ./tunnel ./hub/executor ./hub/route ./rules ./listener
  go test -mod=readonly -race ./cmd/clashfast-host
)
sh scripts/cores.sh $scope
(
  cd service
  export CARGO_TARGET_DIR="$WK/auxbuild"
  set -- --locked --release --features standalone,client --bin clashfast-service --bin clashfast-service-install --bin clashfast-service-uninstall
  cargo build "$@"
  [ "$scope" != --mac-only ] || exit 0
  export CARGO_ENCODED_RUSTFLAGS="$CARGO_ENCODED_RUSTFLAGS${sep}-C${sep}target-feature=+crt-static"
  cargo xwin build --target "$target" "$@"
)
(
  cd desktop
  pnpm install --frozen-lockfile --ignore-scripts --config.minimumReleaseAge=5760
  export PATH="$PWD/node_modules/.bin:$PATH"
  tsrs -p . --noEmit
  vitest run wayline get-system notice-manager clash-core-viewer rule-groups log-route
  vite build
  touch src-tauri/tauri.conf.json src-tauri/src/lib.rs
  export CARGO_TARGET_DIR="$WK/target"
  cargo test --locked --release -p clash-verge --lib -- wayline clashfast_core_tests core_occupancy_explanation core::runstate::probe config::rule_file clashfast_core_requirement windows_service_mismatch
  cargo test --locked --release -p clash-verge --lib core::updater
  cargo build --locked --release -p clash-verge --bin clash-verge --example verify-update
  [ "$scope" != --mac-only ] || exit 0
  export CARGO_TARGET_DIR="$WK/winbuild"
  cargo xwin build --locked --release --target "$target" -p clash-verge --bin clash-verge
)
python3 -B scripts/package.py $scope
python3 -B scripts/check-artifacts.py $scope
