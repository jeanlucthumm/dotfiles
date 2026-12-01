# Prepended by get-key.nix: token_file, vault.

usage() {
  cat >&2 <<EOF
Usage: get-key [--fresh] ITEM[/FIELD]
       get-key --list

Prints an API key from the "$vault" 1Password vault. ITEM is the item's
title. FIELD defaults to credential (API Credential items); a login has
username and password.

A key is cached in memory (\$XDG_RUNTIME_DIR) for a day, so new keys work
at once and 1Password's 1,000 reads a day go far. --fresh skips the cache,
e.g. after the key was rotated. If 1Password can't be reached, a cached
key is used however old.

  --list   Titles of every item in the vault (not cached).
EOF
  exit 2
}

op_() {
  if [[ ! -r $token_file ]]; then
    echo "get-key: can't read the 1Password token at $token_file" >&2
    exit 1
  fi
  OP_SERVICE_ACCOUNT_TOKEN=$(<"$token_file") op "$@"
}

fresh=
case "${1:-}" in
  --list)
    op_ item list --vault "$vault" --format json | jq -r '.[].title'
    exit
    ;;
  --fresh)
    fresh=1
    shift
    ;;
  -*) usage ;;
esac
[[ $# -eq 1 ]] || usage

item=${1%%/*}
field=credential
[[ $1 == */* ]] && field=${1#*/}
# What op:// takes by name. Each is a path component of the cache, so no
# leading dot either.
valid='^[A-Za-z0-9][A-Za-z0-9 ._-]*$'
if [[ ! $item =~ $valid || ! $field =~ $valid ]]; then
  echo "get-key: '$1': use letters, digits, spaces, . - and _ only" >&2
  exit 2
fi

dir=${XDG_RUNTIME_DIR:-/run/user/$(id -u)}/get-key
cached=$dir/$item/$field

if [[ -z $fresh && -f $cached ]] &&
  (($(date +%s) - $(stat -c %Y "$cached") < 24 * 60 * 60)); then
  cat "$cached"
  exit
fi

umask 077
mkdir -p "$dir/$item"
tmp=$(mktemp "$dir/.tmp.XXXXXX")
trap 'rm -f "$tmp"' EXIT

if op_ read "op://$vault/$item/$field" >"$tmp"; then
  mv "$tmp" "$cached"
elif [[ -f $cached ]]; then
  echo "get-key: 1Password failed; using the cached $1 from $(date -r "$cached")" >&2
else
  echo "get-key: couldn't fetch '$1' (op's error above). Titles: get-key --list" >&2
  exit 1
fi
cat "$cached"
