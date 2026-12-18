#!/bin/zsh -f
set -eu
installer=${0:a:h}/install.command
[[ -f "$installer" && ! -L "$installer" ]] || exit 1
exec /bin/zsh -f "$installer" --uninstall
