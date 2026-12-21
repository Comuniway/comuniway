#!/usr/bin/env bash
#===============================================================================
# bundle-exec.sh - build a self-contained "new root" filesystem for an executable
#
#   * copies the target executable into NEWROOT, keeping its original absolute path
#   * copies every shared library it needs (transitively) into NEWROOT
#   * copies the ELF interpreter (dynamic loader) as well
#   * preserves directory symlinks (/lib -> usr/lib, /lib64 -> usr/lib64) and
#     file symlink chains, recreated as RELATIVE links
#   * resolves libraries that are dlopen()'d at runtime (not visible to ldd)
#   * result works with a plain chroot AND with loader --library-path
#
# Usage:
#   bundle-exec.sh [OPTIONS] NEWROOT EXECUTABLE [EXTRA_PATH ...]
#
# Options:
#   -v, --verbose    print every installed file (default)
#   -q, --quiet      only errors and the summary
#   -c, --ld-cache   also copy /etc/ld.so.cache into NEWROOT
#   -l, --link       install files as hard links instead of copies (the
#                    executable and all libraries).  Requires NEWROOT on the
#                    same filesystem as the sources, otherwise the affected
#                    files are copied instead.  Hard linked files share their
#                    inode with the original - editing one edits the other.
#       --target DIR place the executable in NEWROOT/DIR instead of its own
#                    original path (libraries always keep their original paths).
#                    DIR is a directory inside NEWROOT and the executable keeps
#                    its file name - unless DIR already ends with that name, in
#                    which case DIR is used as the full path of the executable
#       --no-scan   skip the scan for dlopen()'d libraries
#   -h, --help       show this help
#
# Examples:
#   ./bundle-exec.sh /mnt/newroot /usr/local/bin/myapp
#   ./bundle-exec.sh /mnt/newroot /usr/local/bin/myapp /etc/myapp.conf
#   ./bundle-exec.sh --target /app /mnt/newroot /usr/local/bin/myapp
#   ./bundle-exec.sh --target /app/myapp /mnt/newroot /usr/local/bin/myapp
#   sudo chroot /mnt/newroot /usr/local/bin/myapp
#===============================================================================
set -Eeuo pipefail

prog=${0##*/}

die()   { printf '%s: error: %s\n' "$prog" "$*" >&2; exit 1; }
warn()  { printf '%s: warning: %s\n' "$prog" "$*" >&2; }
info()  { if (( VERBOSE )); then printf '  + %s\n' "$*"; fi; return 0; }
usage() { sed -n '2,/^#====/p' "$0" | sed 's/^#\{1\} \{0,1\}//; $d'; }

VERBOSE=1
LD_CACHE=0
SCAN=1
LINK_MODE=0
TARGET_DIR=""
while [[ $# -gt 0 ]]; do
    case "$1" in
        -h|--help)     usage; exit 0 ;;
        -v|--verbose)  VERBOSE=1; shift ;;
        -q|--quiet)    VERBOSE=0; shift ;;
        -c|--ld-cache) LD_CACHE=1; shift ;;
        -l|--link)     LINK_MODE=1; shift ;;
        --target)      [[ $# -ge 2 ]] || die "--target needs a directory"
                      TARGET_DIR="$2"; shift 2 ;;
        --target=*)    TARGET_DIR="${1#--target=}"; shift ;;
        --no-scan)     SCAN=0; shift ;;
        --)            shift; break ;;
        -*)            die "unknown option: $1" ;;
        *)             break ;;
    esac
done

[[ $# -ge 2 ]] || { usage >&2; exit 2; }

DEST=$(readlink -m "$1"); shift
TARGET=$1; shift
declare -a EXTRA=("$@")

[[ -e $TARGET ]] || die "executable not found: $TARGET"
[[ -f $TARGET ]] || die "not a regular file: $TARGET"
[[ -x $TARGET ]] || die "not executable: $TARGET"

mkdir -p "$DEST" || die "cannot create destination: $DEST"
DEST=$(readlink -m "$DEST")

declare -A INSTALLED=()   # canonical real file path -> 1
declare -A LINKED=()      # physical symlink path     -> 1
declare -A DIRLINKS=()    # literal dir symlink       -> canonical target
declare -A LIBDIRS=()     # directory holding a library -> 1
declare -A DEP_SEEN=()    # binaries already scanned   -> 1
declare -A SONAME_MAP=()  # soname -> full path
declare -a NEEDED=()      # absolute paths to install
LINK_FALLBACKS=0          # files that could not be hard linked
declare -a UNIQ=()        # de-duplicated NEEDED
declare -a MISSING=()

TOKENS=$(mktemp) || die "cannot create temporary file"
trap 'rm -f "$TOKENS"' EXIT

#-------------------------------------------------------------------------------
# lexnorm <path> - lexical normalisation (no symlink resolution)
#-------------------------------------------------------------------------------
lexnorm() {
    local p="$1" part
    local -a parts stack=()
    IFS='/' read -r -a parts <<< "${p#/}"
    for part in "${parts[@]}"; do
        case "$part" in
            ""|".") ;;
            "..") [[ ${#stack[@]} -gt 0 ]] && unset 'stack[${#stack[@]}-1]' ;;
            *) stack+=("$part") ;;
        esac
    done
    local IFS=/
    printf '/%s' "${stack[*]}"
}

#-------------------------------------------------------------------------------
# abspath <path> - make absolute WITHOUT resolving symlinks (keeps /bin vs /usr/bin)
#-------------------------------------------------------------------------------
abspath() {
    local p="$1"
    [[ "$p" == /* ]] || p="$PWD/$p"
    lexnorm "$p"
}

#-------------------------------------------------------------------------------
# collect_dir_links <dir> - remember symlinked directory components
#-------------------------------------------------------------------------------
collect_dir_links() {
    local d="$1" acc="" part canon
    local -a parts
    IFS='/' read -r -a parts <<< "${d#/}"
    for part in "${parts[@]}"; do
        [[ -z "$part" ]] && continue
        acc="$acc/$part"
        if [[ -L "$acc" ]]; then
            canon=$(readlink -f "$acc")
            DIRLINKS["$acc"]="$canon"
            acc="$canon"
        fi
    done
}

#-------------------------------------------------------------------------------
# recreate_dir_links - write the directory symlinks into $DEST
#-------------------------------------------------------------------------------
recreate_dir_links() {
    local link target rel
    for link in "${!DIRLINKS[@]}"; do
        target="${DIRLINKS[$link]}"
        mkdir -p "$DEST$(dirname "$link")" "$DEST$target"
        rel=$(realpath --relative-to="$(dirname "$link")" "$target")
        if [[ ! -L "$DEST$link" ]]; then
            rm -rf "$DEST$link" 2>/dev/null || true
            ln -s "$rel" "$DEST$link"
            info "dirlink $link -> $rel"
        fi
    done
}

#-------------------------------------------------------------------------------
# link_or_copy <src> <dest>
#   installs a regular file - as a hard link when --link is active, otherwise
#   as a copy.  Hard links need both paths on the same filesystem, so a
#   failure falls back to copying with a warning.
#-------------------------------------------------------------------------------
link_or_copy() {
    local src="$1" dest="$2"
    mkdir -p "$(dirname "$dest")"
    if (( LINK_MODE )); then
        rm -f "$dest" 2>/dev/null || true
        if ln "$src" "$dest" 2>/dev/null; then
            return 0
        fi
        if (( LINK_FALLBACKS == 0 )); then
            warn "hard links are not possible here (different filesystem?) - copying instead"
        fi
        LINK_FALLBACKS=$((LINK_FALLBACKS + 1))
    fi
    cp -f --preserve=mode,timestamps -- "$src" "$dest" 2>/dev/null \
        || cp -f -- "$src" "$dest"
}

#-------------------------------------------------------------------------------
# copy_tree <src-dir> <dest-dir> - copy a directory, hard linking its files
#-------------------------------------------------------------------------------
copy_tree() {
    local src="$1" dest="$2" item base
    mkdir -p "$dest"
    for item in "$src"/* "$src"/.[!.]* "$src"/..?*; do
        [[ -e "$item" || -L "$item" ]] || continue
        base=$(basename "$item")
        if [[ -L "$item" ]]; then
            rm -f "$dest/$base"
            ln -s "$(readlink "$item")" "$dest/$base"
        elif [[ -d "$item" ]]; then
            copy_tree "$item" "$dest/$base"
        else
            link_or_copy "$item" "$dest/$base"
        fi
    done
}

#-------------------------------------------------------------------------------
# copy_real <canonical-path> - install a real file
#-------------------------------------------------------------------------------
copy_real() {
    local canon="$1" dest
    [[ -f $canon ]] || return 0
    [[ -n ${INSTALLED["$canon"]:-} ]] && return 0
    INSTALLED["$canon"]=1
    dest="$DEST$canon"
    link_or_copy "$canon" "$dest" || die "failed to install $canon"
    LIBDIRS["$(dirname "$canon")"]=1
    info "file $canon"
}

#-------------------------------------------------------------------------------
# make_link <literal-symlink-path> <canonical-target>
#   the link is placed at the physical (resolved) location and uses a relative
#   target, so the tree also works outside a chroot
#-------------------------------------------------------------------------------
make_link() {
    local lit="$1" target="$2"
    local phys_dir name rel linkpath
    phys_dir=$(readlink -f "$(dirname "$lit")")
    name=$(basename "$lit")
    linkpath="$DEST$phys_dir/$name"
    # the link would point at itself (e.g. /bin/bash -> /usr/bin/bash where
    # /bin is a symlink to usr/bin) - the real file already covers it
    [[ "$linkpath" == "$DEST$target" ]] && return 0
    rel=$(realpath --relative-to="$phys_dir" "$target")
    mkdir -p "$DEST$phys_dir"
    if [[ -L "$linkpath" || -e "$linkpath" ]]; then
        [[ -L "$linkpath" ]] && [[ "$(readlink "$linkpath")" == "$rel" ]] && return 0
        rm -f "$linkpath"
    fi
    ln -s "$rel" "$linkpath"
    LINKED["$linkpath"]=1
    info "link  $lit -> $rel"
}

#-------------------------------------------------------------------------------
# install_path <absolute-path> - install a file with its whole symlink chain
#-------------------------------------------------------------------------------
install_path() {
    local path="$1"
    local cur tgt canon
    local -a chain=()

    collect_dir_links "$(dirname "$path")"

    cur="$path"
    while [[ -L $cur ]]; do
        chain+=("$cur")
        tgt=$(readlink "$cur")
        if [[ $tgt == /* ]]; then cur="$tgt"; else cur="$(dirname "$cur")/$tgt"; fi
        cur=$(lexnorm "$cur")
    done

    canon=$(readlink -f "$cur")
    copy_real "$canon"

    local i
    for (( i=${#chain[@]}-1; i>=0; i-- )); do
        make_link "${chain[i]}" "$(readlink -f "${chain[i]}")"
    done
}

#-------------------------------------------------------------------------------
# collect_deps <binary> - fill NEEDED with every shared object it requires
#-------------------------------------------------------------------------------
collect_deps() {
    local bin="$1" out path

    # avoid recursion loops
    [[ -n ${DEP_SEEN["$bin"]:-} ]] && return 0
    DEP_SEEN["$bin"]=1

    # the ELF interpreter (dynamic loader)
    if command -v readelf >/dev/null 2>&1; then
        while IFS= read -r path; do
            [[ -n $path ]] && NEEDED+=("$path")
        done < <(readelf -lW "$bin" 2>/dev/null \
                 | sed -n 's/.*Requesting program interpreter: \(.*\)\]/\1/p')
    fi

    # all NEEDED objects, transitively, as resolved by the dynamic linker
    if out=$(ldd "$bin" 2>/dev/null); then
        while IFS= read -r path; do
            [[ -n $path ]] && NEEDED+=("$path")
        done < <(printf '%s\n' "$out" | awk '
            /=>/ { for (i=1;i<=NF;i++) if ($i ~ /^\//) { print $i; break }; next }
            { for (i=1;i<=NF;i++) if ($i ~ /^\// && $i ~ /\.so/) { print $i; break } }
        ')
    fi

    # a #! script needs its interpreter - and the interpreter has its own deps
    if head -c 2 "$bin" 2>/dev/null | grep -q '#!'; then
        local -a words=()
        read -r -a words < <(head -c 256 "$bin" 2>/dev/null | sed -n '1s/^#![[:space:]]*//p')
        local shebang="${words[0]:-}"
        # "#!/usr/bin/env python3" -> the real interpreter is the second word
        if [[ -n $shebang && $(basename "$shebang") == env && -n ${words[1]:-} ]]; then
            shebang="${words[1]}"
        fi
        if [[ -n $shebang && -e $shebang ]]; then
            NEEDED+=("$shebang")
            collect_deps "$(abspath "$shebang")"
        fi
    fi
}

#-------------------------------------------------------------------------------
# dlopen()'d libraries
#
#   ldd only reports libraries linked at load time.  Libraries opened later
#   with dlopen() (e.g. libssl.so.3 pulled in by python's _ssl module) appear
#   only as plain strings inside the ELF objects.  We scan the copied objects
#   for such names and resolve them through the dynamic linker cache.
#-------------------------------------------------------------------------------
build_soname_map() {
    local soname rest path
    # ldconfig -p prints: "<soname> (libc6,x86-64) => /full/path"
    while read -r soname rest; do
        [[ -n $soname ]] || continue
        case "$rest" in
            *" => "*) ;;
            *) continue ;;
        esac
        path=${rest##*=> }
        path=${path%%[[:space:]]*}
        [[ "$path" == /* ]] && SONAME_MAP["$soname"]="$path"
    done < <(ldconfig -p 2>/dev/null)
    return 0
}

# scan_tokens <file>... - append library-like names found in ELF objects
scan_tokens() {
    local f magic
    for f in "$@"; do
        [[ -f $f ]] || continue
        magic=$(head -c 4 "$f" 2>/dev/null | od -An -tx1 2>/dev/null | tr -d ' \n')
        [[ "$magic" == "7f454c46" ]] || continue
        grep -a -o -E 'lib[A-Za-z0-9_.+-]*\.so[0-9.]*' "$f" 2>/dev/null >> "$TOKENS" || true
        grep -a -o -E '/[A-Za-z0-9_./+-]*\.so[0-9.]*' "$f" 2>/dev/null >> "$TOKENS" || true
    done
}

# resolve_token <token> - sets RESOLVED to the library path, or to empty
RESOLVED=""
resolve_token() {
    RESOLVED=""
    local tok="$1" base p
    case "$tok" in
        /*)
            base=${tok##*/}
            case "$base" in
                lib*.so|lib*.so.*) [[ -f "$tok" ]] && RESOLVED="$tok" ;;
            esac
            ;;
        lib*.so|lib*.so.*)
            p=${SONAME_MAP["$tok"]:-}
            [[ -n "$p" ]] && RESOLVED="$p"
            ;;
    esac
    return 0
}

#-------------------------------------------------------------------------------
# gather everything
#-------------------------------------------------------------------------------
TARGET_ABS=$(abspath "$TARGET")

# where the executable will live inside NEWROOT
#   without --target it keeps its own absolute path
EFFECTIVE="$TARGET_ABS"
if [[ -n $TARGET_DIR ]]; then
    t=${TARGET_DIR%/}
    t=${t#/}                       # relative to the root of NEWROOT
    base=$(basename "$TARGET_ABS")
    if [[ -z $t ]]; then
        EFFECTIVE="/$base"
    elif [[ $(basename "$t") == "$base" ]]; then
        EFFECTIVE="/$t"           # a full file path was given
    else
        EFFECTIVE="/$t/$base"     # a directory was given
    fi
else
    NEEDED+=("$TARGET_ABS")
fi
collect_deps "$TARGET_ABS"

# libraries that could not be resolved
while IFS= read -r path; do
    [[ -z $path ]] && continue
    MISSING+=("$path")
done < <(ldd "$TARGET_ABS" 2>/dev/null | awk '/=> not found/ { print $1 }')

for e in "${EXTRA[@]}"; do
    [[ -e $e ]] || die "extra path not found: $e"
    ap=$(abspath "$e")
    NEEDED+=("$ap")
    # a shared library given explicitly may pull in further libraries
    case "$(basename "$ap")" in
        *.so|*.so.*) collect_deps "$ap" ;;
    esac
done

dedup_needed() {
    local r u seen
    UNIQ=()
    for r in "${NEEDED[@]}"; do
        seen=0
        for u in "${UNIQ[@]}"; do [[ $u == "$r" ]] && { seen=1; break; }; done
        (( seen )) || UNIQ+=("$r")
    done
}
dedup_needed

#-------------------------------------------------------------------------------
# install
#-------------------------------------------------------------------------------
install_all() {
    local r
    for r in "${UNIQ[@]}"; do
        if [[ -d $r ]]; then
            if (( LINK_MODE )); then
                copy_tree "$r" "$DEST$r"
            else
                mkdir -p "$DEST$r"
                cp -a -- "$r/." "$DEST$r/" 2>/dev/null || true
            fi
            info "dir   $r"
        else
            install_path "$r"
        fi
    done
    recreate_dir_links
}

install_all

# the executable itself - at the requested location inside NEWROOT
if [[ -n $TARGET_DIR ]]; then
    exec_src=$(readlink -f "$TARGET_ABS")
    exec_dest="$DEST$EFFECTIVE"
    link_or_copy "$exec_src" "$exec_dest" || die "failed to install $TARGET_ABS"
    info "file $EFFECTIVE"
fi

# keep pulling in dlopen()'d libraries until the tree is stable
if (( SCAN )); then
    build_soname_map
    scan_tokens $(find "$DEST" -type f -name '*.so' -o -type f -name '*.so.*' 2>/dev/null)
    for _round in 1 2 3 4 5; do
        declare -a NEW=()
        declare -A SEEN_NEW=()
        while IFS= read -r tok; do
            [[ -n $tok ]] || continue
            resolve_token "$tok"
            [[ -n $RESOLVED ]] || continue
            canon=$(readlink -f "$RESOLVED" 2>/dev/null || printf '%s' "$RESOLVED")
            [[ -n ${INSTALLED["$canon"]:-} ]] && continue
            [[ -n ${SEEN_NEW["$canon"]:-} ]] && continue
            SEEN_NEW["$canon"]=1
            NEW+=("$RESOLVED")
        done < <(sort -u "$TOKENS")
        (( ${#NEW[@]} == 0 )) && break
        before=$(printf '%s\n' "${!INSTALLED[@]}" | sort)
        for r in "${NEW[@]}"; do
            NEEDED+=("$r")
            collect_deps "$r"
        done
        dedup_needed
        install_all
        # newly installed objects may reference further libraries
        after=$(printf '%s\n' "${!INSTALLED[@]}" | sort)
        newfiles=$(comm -13 <(printf '%s\n' "$before") <(printf '%s\n' "$after"))
        [[ -n $newfiles ]] && scan_tokens $newfiles
    done
fi

if (( LD_CACHE )) && [[ -f /etc/ld.so.cache ]]; then
    mkdir -p "$DEST/etc"
    link_or_copy /etc/ld.so.cache "$DEST/etc/ld.so.cache"
    info "file  /etc/ld.so.cache"
fi

#-------------------------------------------------------------------------------
# summary
#-------------------------------------------------------------------------------
n_files=$(find "$DEST" -type f 2>/dev/null | wc -l)
n_links=$(find "$DEST" -type l 2>/dev/null | wc -l)

printf '%s: bundled %s\n' "$prog" "$TARGET_ABS"
printf '  destination : %s\n' "$DEST"
if [[ -n $TARGET_DIR ]]; then
    printf '  executable  : %s\n' "$EFFECTIVE"
fi
printf '  files       : %s\n' "$n_files"
printf '  symlinks    : %s\n' "$n_links"
if (( LINK_MODE )); then
    printf '  mode        : hard links'
    if (( LINK_FALLBACKS > 0 )); then
        printf ' (%d copied instead - different filesystem)' "$LINK_FALLBACKS"
    fi
    printf '\n'
fi

if (( ${#MISSING[@]} > 0 )); then
    printf '  MISSING     : %s\n' "${MISSING[*]}"
    warn "some libraries were reported as 'not found' - the program may fail to start"
fi

# loader + library search path, for running without chroot
loader=""
for f in "${!INSTALLED[@]}"; do
    case "$f" in
        */ld-linux-*.so*|*/ld64.so*|*/ld.so.*) loader="$f"; break ;;
    esac
done
if [[ -n $loader ]]; then
    libpath=""
    for d in "${!LIBDIRS[@]}"; do
        [[ -n $libpath ]] && libpath="$libpath:"
        libpath="$libpath$DEST$d"
    done
    printf '  loader      : %s\n' "$DEST$loader"
    printf '  run without chroot:\n'
    printf '    %s --library-path %s %s\n' "$DEST$loader" "$libpath" "$DEST$EFFECTIVE"
fi
printf '  run with chroot:\n'
printf '    sudo chroot %s %s\n' "$DEST" "$EFFECTIVE"

# interpreters need their runtime data (stdlib, modules) on top of the libraries
case "$(basename "$TARGET_ABS")" in
    python*|perl*|ruby*|lua*|node*|java*)
        warn "looks like an interpreter: it also needs its runtime data, not just libraries"
        hint=""
        if command -v "$TARGET_ABS" >/dev/null 2>&1; then
            hint=$("$TARGET_ABS" -c 'import sysconfig; print(sysconfig.get_paths()["stdlib"])' 2>/dev/null || true)
        fi
        [[ -n $hint ]] && printf '         add it as an extra path: %s\n' "$hint"
        ;;
esac

