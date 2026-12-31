# Built by live.nix, which prepends effects.sh: everything outside jj.
#
# The server runs one commit, the bookmark `live`: a jj merge of master and
# every live change. So sessions add to each other instead of undoing each
# other, and what runs is always a commit. The boot default stays on the last
# deploy, so a reboot goes back to that; `live sync` puts the changes back.
#
# Live changes are frozen copies. jj carries later edits of a commit into its
# descendants, so with the originals as parents, another session's half-done
# edit would go live with yours. "live-of: <change>" in a copy's description
# names the original.
#
# Every command makes new commits, and only moves `live` once they run. What
# `live` doesn't reach at the end is swept away, whatever stopped the command.

usage() {
  cat <<EOF
Usage: live up|land [--ok]            this workspace's change
       live drop [CHANGE] [--ok]      this workspace's, or the one with that ID
       live sync [--ok]               everything that's live
       live status

  up      Run the change here now, then push it to its draft PR.
          Repeat after every edit.
  land    After reviews and checks: merge the PR, deploy master.
          Lands what ran: needs an \`up\` since the last edit.
  drop    Stop running the change. The commit and the PR stay.
  sync    Rebuild from the newest master, without changes that landed or no
          longer fit it. After another deploy or a reboot.
  status  What runs here that isn't on master.

Exit 3: Jean-Luc has to agree first, because of the ask-first list or a
possible leak. --ok says he saw the last such message and agreed. It covers
exactly what that listed. Never add it yourself.
EOF
}

# A failure inside $(...) must stop the command, not read as an empty answer:
# an empty answer here can mean "nothing to ask" or "nobody else is live".
shopt -s inherit_errexit

die() {
  echo "live: $*" >&2
  exit 1
}

# From the root, because jj prints paths relative to the current directory.
j() { (cd "$repo" && jj --ignore-working-copy --quiet --color never "$@"); }
# ids <revset> [template]: one line per commit
ids() { j log --no-graph -r "$1" -T "${2:-commit_id} ++ \"\n\""; }
title() { ids "$1" 'description.first_line()'; }
# into <array> <command...>: the command's output lines
into() {
  local out
  out=$("${@:2}") || return 1
  mapfile -t "$1" < <(printf '%s' "$out")
}

live='bookmarks(exact:"live")'
copies="(parents($live) ~ ::trunk())"
# Revset of the copies of a change or of the commits below it: `up` after one
# more commit replaces the copy from before it.
copies_of() { # <change>
  local id stack=() revset="none()"
  into stack ids "trunk()..$1" change_id
  for id in "${stack[@]}"; do revset+=" | description(substring:\"live-of: $id\")"; done
  echo "($copies & ($revset))"
}

# A new commit, in $made. The tag finds it now and sweeps it later.
make() { # <message> <parent>...
  local tag="live-tag: $$-$RANDOM"
  j new --no-edit -m "$1"$'\n'"$tag" "${@:2}" || return 1
  made=$(ids "description(substring:\"$tag\")") && [[ -n $made ]]
}

sweep() {
  local left=()
  into left ids "description(substring:\"live-tag: \") ~ $live ~ parents($live)"
  [[ ${#left[@]} == 0 ]] || j abandon "${left[@]}"
}

# The change this workspace is on, in $me; its working copy in $at. An empty
# working copy means the commit below it.
find_change() {
  local root
  root=$(jj git root) && [[ $root == "$repo/.git" ]] || die "run this from a workspace of $repo"
  jj --quiet status >/dev/null # snapshots the working copy into its commit
  at=$(jj log --no-graph -r @ -T change_id)
  me=$(ids "$at" 'if(empty, "", change_id)')
  me=${me:-$(ids "$at-" change_id)}
  [[ $(wc -l <<<"$me") == 1 ]] || die "the working copy is an empty merge; edit or describe a change first"
  [[ -z $(ids "$me & ::trunk()") ]] || die "nothing here that isn't on master"
  [[ -n $(title "$me") ]] || die "describe the change first (jj describe -m): that becomes the PR"
}

# One commit with everything the change adds to master, in $copy.
freeze() { # <change>
  make "$(title "$1")"$'\n\n'"live-of: $1" "fork_point(trunk() | $1)"
  copy=$(ids "$made" change_id)
  j restore --from "$1" --into "$copy"
  copy=$(ids "$copy")
  [[ -n $(j diff -r "$copy" --summary) ]] || die "the change is empty"
}

# Builds master plus these copies, in $candidate and $system. Callers handle
# the failure, which turns errexit off in here.
try() { # <copy>...
  local want="trunk()" c parents=()
  for c in "$@"; do want+=" | $c"; done
  into parents ids "heads($want)" || return 1
  make "live: what the server runs"$'\n' "${parents[@]}" || return 1
  candidate=$made
  if [[ $(ids "$candidate" conflict) != false ]]; then
    echo "live: these don't fit together:" >&2
    for c in "$@"; do echo "  $(title "$c")" >&2; done
    j resolve --list -r "$candidate" >&2
    return 1
  fi
  system=$(build_system "$candidate") || {
    echo "live: it doesn't build" >&2
    return 1
  }
}

go_live() {
  switch_system "$system" || die "something didn't stay up, so the previous system is back"
  j bookmark set live --allow-backwards -r "$candidate" 2> >(grep -v "^Warning: Moving" >&2)
  remember "$system"
}

# Runs master plus these copies. One that no longer fits is set aside, so it
# can't keep everybody else from changing the server.
settle() { # <copy>...
  local c keep=()
  if ! try "$@"; then
    for c in "$@"; do
      if try "${keep[@]}" "$c"; then
        keep+=("$c")
      else
        echo "live: set aside \"$(title "$c")\". Its session can rebase it on master and run \`live up\`." >&2
      fi
    done
    try "${keep[@]}" || die "master itself doesn't build"
  fi
  check_facts
  go_live
  echo "live: running master and $(ids "$copies" | wc -l) change(s)"
}

# Whether he agreed to this exact line: the last message about $me listed it,
# and this is the --ok run.
agreed() { [[ -n $ok && -e $state/asked/$me ]] && grep -qxF -- "$1" "$state/asked/$me"; }
ask() { # <line>...: call this after showing them
  mkdir -p "$state/asked"
  printf '%s\n' "$@" >"$state/asked/$me"
}

# Facts of <system> that differ from the deployed ones, one "category: name
# value" a line. Those of the running live system count as agreed: they passed
# this check when they went live.
changed_facts() { # <system>
  local running=$deployed/ask-first.json
  [[ -e $running ]] || die "the deployed system has no ask-first.json"
  [[ ! -e $state/system/ask-first.json ]] || running=$state/system/ask-first.json
  jq -rn --slurpfile old "$deployed/ask-first.json" --slurpfile live "$running" --slurpfile new "$1/ask-first.json" '
    [$old[0], $live[0], $new[0]] | map(to_entries | map({category: .key} + (.value | to_entries[]))
      | map({key: "\(.category): \(.key)", value}) | from_entries)
    | . as [$old, $live, $new]
    | ($old + $live + $new | keys_unsorted[])
    | select($new[.] != $old[.] and $new[.] != $live[.])
    | "\(.) \($new[.] // "gone")"'
}

# Exits 3 unless he agreed to every fact $system changes, and to these lines.
check_facts() { # <line>...
  local line all=() new='' master masters=''
  into all changed_facts "$system"
  all+=("$@")
  for line in "${all[@]}"; do agreed "$line" || new=1; done
  [[ -n $new ]] || return 0
  if master=$(build_system "$(ids "trunk()")" 2>/dev/null); then masters=$(changed_facts "$master"); fi
  {
    echo "live: this needs Jean-Luc first. Nothing changed. It touches:"
    for line in "${all[@]}"; do
      if grep -qxF -- "$line" <<<"$masters"; then
        echo "  ${line% *} (not from this change: merged to master, not deployed yet)"
      else
        echo "  ${line% *}"
      fi
    done
  } >&2
  ask "${all[@]}"
  exit 3
}

up() {
  find_change
  fetch
  local rest=() before
  into rest ids "$copies ~ $(copies_of "$me")"
  freeze "$me"
  if ! try "${rest[@]}" "$copy"; then
    if [[ -e $state/landed/$me ]]; then
      die "nothing changed. This change landed before: put the new edit on a fresh one (jj new master@origin)"
    fi
    die "nothing changed. If that isn't about your change, \`live sync\` sets aside the live ones that no longer fit master"
  fi
  check_facts
  before=$(running)
  go_live
  if [[ $system == "$before" ]]; then
    echo "live: this changes nothing in the server's build. Files outside nix/ reach \$HOME through yadm, once merged."
  else
    echo "live: running \"$(title "$me")\" and ${#rest[@]} other change(s)"
  fi
  publish "$me"
}

drop() {
  local gone rest=()
  if [[ -n $change ]]; then
    gone="($copies & description(substring:\"live-of: $change\"))"
  else
    find_change
    gone=$(copies_of "$me")
  fi
  [[ -n $(ids "$gone") ]] || die "that change isn't live"
  into rest ids "$copies ~ $gone"
  settle "${rest[@]}"
}

sync() {
  local c all=() keep=()
  into all ids "$copies"
  for c in "${all[@]}"; do
    # On master: its PR merged, or merging it would change nothing.
    make "live: probe"$'\n' "trunk()" "$c"
    if merged "$(ids "$c" description | sed -n 's/^live-of: //p')" "$c" ||
      [[ -z $(j diff --from "trunk()" --to "$made" --summary) ]]; then
      echo "live: on master now: $(title "$c")"
    else
      keep+=("$c")
    fi
  done
  settle "${keep[@]}"
}

land() {
  find_change
  fetch
  if ! merged "$me" "$(ids "$me")"; then
    local ran paid=() sum
    ran=$(ids "$(copies_of "$me")")
    [[ $(wc -w <<<"$ran") == 1 ]] || die "this change isn't live: run \`live up\` first"
    freeze "$me"
    [[ -z $(j interdiff --from "$ran" --to "$copy" --summary) ]] ||
      die "the change was edited since it went live: run \`live up\` again"
    # What master will be: this change alone, without the other live ones.
    if ! try "$copy" || ! check "$candidate"; then
      die "on master without the other live changes, it doesn't pass"
    fi
    # Terraform isn't part of the system.
    sum=$(j diff --from "trunk()" --to "$candidate" --git 'glob:infra/**' | sha256sum | cut -d' ' -f1)
    into paid j diff --from "trunk()" --to "$candidate" 'glob:infra/**' -T "\"paid or public: \" ++ path ++ \" $sum\n\""
    check_facts "${paid[@]}"
    merge_pr "$me"
    mkdir -p "$state/landed"
    touch "$state/landed/$me"
    fetch
  fi
  try || die "it's merged, but master doesn't build"
  check_facts
  # The new boot default. The switch is up to `sync`: what master adds is
  # mostly running already, and the other live changes stay up.
  deploy_master "$(ids "trunk()")" "$system" || die "it's merged, but not deployed: \`live land\` tries that again"
  sync
}

status() {
  ids "$copies" 'description.first_line() ++ "  (" ++ committer.timestamp().ago() ++ ", "
    ++ description.lines().filter(|l| l.starts_with("live-of: ")).map(|l| l.remove_prefix("live-of: ").substr(0, 8)).join("") ++ ")"'
  if [[ -n $(ids "$copies") && $(running) != "$(readlink -f "$state/system")" ]]; then
    echo "Not running now, after a deploy or a reboot. \`live sync\` puts them back."
  fi
}

command=${1:-}
change=
ok=
# Whose --ok it is: the change's, or this directory's when there is none.
me=$(sha256sum <<<"$PWD" | cut -d' ' -f1)
case "$#:$command:${2:-}:${3:-}" in
  1:up:: | 1:land:: | 1:drop:: | 1:sync:: | 1:status::) ;;
  2:up:--ok: | 2:land:--ok: | 2:drop:--ok: | 2:sync:--ok:) ok=1 ;;
  2:drop:[k-z]*:) change=$2 ;;
  3:drop:[k-z]*:--ok) change=$2 ok=1 ;;
  1:-h:: | 1:--help::) usage; exit ;;
  *) usage >&2; exit 2 ;;
esac
if [[ $command == status ]]; then
  status
  exit
fi
mkdir -p "$state"
detach "$@"
exec 9>"$state/lock"
flock -w 900 9 || die "another live command has been running for 15 minutes"
trap sweep EXIT
[[ $command != sync ]] || fetch
"$command"
