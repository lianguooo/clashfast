#!/bin/zsh -f
# Install only for this Chrome user. No changes to Chrome preferences or system policy.
emulate -LR zsh
set -euo pipefail
umask 077
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
fail() { print -u2 -- "clashfastplugin: $1"; exit 1 }
(( EUID != 0 && UID == EUID )) || fail '请使用普通用户。'
[[ $# == 0 || ( $# == 1 && $1 == --uninstall ) ]] || fail '参数无效。'
remove=0
if (( $# )); then remove=1; fi

base=${0:a:h}
host=app.wayline.verge.chrome
origin='chrome-extension://anggigndgpchkpchkjolgfpeneenhnlf/'
support="$HOME/Library/Application Support"
root="$support/$host"
directory="$support/Google/Chrome/NativeMessagingHosts"
registration="$directory/$host.json"
app="$root/clashfastplugin"
program="$root/clashfast-host"
previous="$root/wv-host"
source_host="$base/clashfast-host"
receipt="$root/.clashfastplugin-v1"
lock="$root/.clashfastplugin.lock"
# Both previous standalone macOS bundles shipped this same signed host.
legacy=fbb3261157653173f0c6de30f0696abc2499e420913318ed39c1e81dc91ecfbd

check_dir() {
    [[ ! -L $1 && ( ! -e $1 || ( -d $1 && -O $1 ) ) ]] || fail "目录归属异常或存在符号链接 $1"
}
check_file() {
    [[ ! -L $1 && ( ! -e $1 || ( -f $1 && -O $1 ) ) ]] || fail "文件归属异常或存在符号链接 $1"
    if [[ -f $1 ]]; then [[ $(stat -f %l "$1") == 1 ]] || fail "不修改硬链接 $1"; fi
}
[[ $HOME == /* && -d $HOME ]] || fail '用户目录无效。'
for d in "$HOME" "$HOME/Library" "$support" "$root" "$support/Google" "$support/Google/Chrome" "$directory"; do check_dir "$d"; done
if (( remove )) && [[ ! -e "$root" && ! -e "$registration" && ! -L "$registration" ]]; then exit 0; fi
mkdir -p "$root"
check_dir "$root"
[[ $(stat -f %Lp "$root") == 700 ]] || fail '本机服务目录必须为当前用户私有。'
check_file "$lock"
if [[ ! -e "$lock" ]]; then (set -C; : >"$lock") 2>/dev/null || [[ -f "$lock" ]]; fi
check_file "$lock"
zmodload zsh/system
zsystem flock -t 8 -f lock_fd "$lock" || fail '另一安装操作正在进行。'
# The kernel drops the lock on exit. Never unlink it while another client waits.
check_dir "$app"
for f in "$program" "$previous" "$receipt" "$registration"; do check_file "$f"; done
read_key() { plutil -extract "$2" raw -o - "$1"; }
check_registration() {
    local keys
    keys=$({ print -r -- '{"root":'; cat "$1"; print -r -- '}'; } |
        plutil -extract root raw -o - - | LC_ALL=C sort | paste -sd, -) || fail '注册清单格式无效。'
    [[ "$keys" == allowed_origins,description,name,path,type && $(read_key "$1" name) == "$host" && $(read_key "$1" type) == stdio &&
       $(read_key "$1" path) == "$2" && $(read_key "$1" allowed_origins) == 1 &&
       $(read_key "$1" allowed_origins.0) == "$origin" ]] || fail '已有其他 Chrome 宿主注册，保留原文件。'
}
file_hash() { shasum -a 256 <"$1" | cut -d' ' -f1; }
tree_hash() (
    cd "$1" || exit 1
    local item
    local -a files
    for item in **/*(ND); do
        [[ ! -L $item ]] || fail "扩展含有符号链接 $item"
        if [[ -d $item ]]; then
            case "$item" in
                assets|icons|_metadata|_metadata/generated_indexed_rulesets) continue ;;
                *) fail "保留未知目录 $item" ;;
            esac
        fi
        [[ -f $item ]] || fail "存在非普通文件 $item"
        case "$item" in
            # Chrome writes these caches when it loads unpacked DNR rules.
            _metadata/generated_indexed_rulesets/_ruleset1|_metadata/computed_hashes.json|_metadata/verified_contents.json) continue ;;
            manifest.json|guard.json|popup.html|options.html|worker.js|icons/vless-*.png|assets/*.js|assets/*.css) files+=("$item") ;;
            *) fail "保留未知文件 $item" ;;
        esac
    done
    for item in manifest.json guard.json popup.html options.html worker.js; do
        [[ -f $item ]] || fail "扩展文件缺失 $item"
    done
    [[ $(read_key manifest.json key | base64 -D | shasum -a 256 | cut -d' ' -f1) == 0d6686d36f27af27a9eb65f4d44d7db56dbf1261f3df1538924a2d063828ca3f ]] || fail '扩展身份不匹配。'
    shasum -a 256 "${files[@]}" | shasum -a 256 | cut -d' ' -f1
)
old_host=none
old_app=none
old_title=''
# Receipt v1 covers exactly one host. Never infer ownership of a second
# executable merely from its filename or replace an occupied migration target.
installed="$program"
if [[ -e "$registration" ]]; then
    if [[ $(read_key "$registration" path) == "$previous" ]]; then installed="$previous"; fi
    check_registration "$registration" "$installed"
    old_title=$(read_key "$registration" description)
elif [[ -e "$previous" ]]; then
    installed="$previous"
fi
if [[ "$installed" == "$previous" && -e "$program" ]]; then
    fail '目标宿主已存在，保留两个文件。'
fi
if [[ -e "$installed" ]]; then old_host=$(file_hash "$installed"); fi
if [[ -e "$app" ]]; then old_app=$(tree_hash "$app"); fi
if [[ -e "$receipt" ]]; then
    saved=$(<"$receipt")
    pattern='^clashfastplugin-v1 ([a-f0-9]{64}) ([a-f0-9]{64})$'
    [[ "$saved" =~ $pattern ]] || fail '无法识别已有安装记录。'
    [[ ( "$old_host" == none || "$old_host" == "$match[1]" ) &&
       ( "$old_app" == none || "$old_app" == "$match[2]" ) ]] || fail '已安装的组件发生变化，保留原文件。'
else
    [[ $old_host == none || ( "$installed" == "$previous" && $old_host == "$legacy" ) ]] || fail '保留未登记的宿主。'
    [[ $old_app == none ]] || fail '保留未登记的扩展目录。'
fi

if (( ! remove )); then
    [[ ! -L "$base" && ! -L "$base/extension" && -d "$base/extension" && ! -L "$source_host" && -x "$source_host" ]] || fail '捆绑组件无效。'
    codesign --verify --strict "$source_host"
    new_host=$(file_hash "$source_host")
    new_app=$(tree_hash "$base/extension")
    if [[ "$installed" == "$program" && "$old_host" == "$new_host" && "$old_app" == "$new_app" && "$old_title" == clashfastplugin && -x "$program" ]]; then
        print -r -- "$app"
        exit 0
    fi
fi

stage=$(mktemp -d "$root/.install.XXXXXXXX")
typeset -a changed
committed=0
cleanup() {
    if (( ! committed )); then
        local i dest
        for (( i=${#changed}; i>=1; --i )); do
            dest=${changed[i]}
            if [[ -e "$dest" ]]; then mv "$dest" "$stage/failed-$i" || return 1; fi
            if [[ -e "$stage/previous-$i" ]]; then mv "$stage/previous-$i" "$dest" || return 1; fi
        done
    fi
    rm -rf -- "$stage"
}
trap cleanup EXIT
replace() {
    local dest="$1" next="$2"
    # Explicit exit is essential here. zsh can skip the EXIT trap on a
    # bare errexit in a nested function.
    if [[ -e "$dest" ]]; then
        mv "$dest" "$stage/previous-$(($#changed+1))" || fail "无法暂存已有文件 $dest"
    fi
    changed+=("$dest")
    if [[ -e "$next" ]]; then
        mv "$next" "$dest" || fail "无法写入文件 $dest"
    fi
}
if (( remove )); then
    for dest in "$registration" "$receipt" "$app" "$installed"; do
        if [[ -e "$dest" ]]; then replace "$dest" "$stage/absent"; fi
    done
    committed=1
    print '已移除 clashfastplugin 本机组件。请在 chrome://extensions 移除扩展。'
    exit 0
fi
if [[ "$old_host" != "$new_host" || ! -x "$program" ]]; then
    cp "$source_host" "$stage/clashfast-host"
    chmod 700 "$stage/clashfast-host"
    codesign --verify --strict "$stage/clashfast-host"
    [[ $(file_hash "$stage/clashfast-host") == "$new_host" ]] || fail '宿主文件复制失败。'
    replace "$program" "$stage/clashfast-host"
fi
if [[ "$old_app" != "$new_app" ]]; then
    cp -R "$base/extension" "$stage/extension"
    [[ $(tree_hash "$stage/extension") == "$new_app" ]] || fail '扩展文件复制失败。'
    replace "$app" "$stage/extension"
fi
if [[ ! -e "$receipt" || "$old_host" != "$new_host" || "$old_app" != "$new_app" ]]; then
    print -r -- "clashfastplugin-v1 $new_host $new_app" >"$stage/receipt"
    replace "$receipt" "$stage/receipt"
fi
if [[ "$installed" != "$program" || "$old_title" != clashfastplugin ]]; then
    mkdir -p "$directory"
    check_dir "$directory"
    print -r -- "{\"name\":\"$host\",\"description\":\"clashfastplugin\",\"type\":\"stdio\",\"allowed_origins\":[\"$origin\"]}" >"$stage/manifest.json"
    plutil -insert path -string "$program" "$stage/manifest.json"
    plutil -convert json "$stage/manifest.json"
    check_registration "$stage/manifest.json" "$program"
    replace "$registration" "$stage/manifest.json"
fi
check_registration "$registration" "$program"
# Keep the previous binary until Chrome points to the verified new path.
# Staging the removal last also restores it first if a later check fails.
if [[ "$installed" == "$previous" && "$old_host" != none ]]; then
    check_file "$previous"
    [[ $(file_hash "$previous") == "$old_host" ]] || fail '旧宿主已变化，保留原文件。'
    replace "$previous" "$stage/absent"
fi
committed=1
print -r -- "$app"
