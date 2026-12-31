# What `live` does outside jj: Nix, systemd, GitHub, deploy-rs. Sourced ahead of
# live.sh by live.nix, which sets the variables. The smoke test replaces the
# programs called here (_smoke-fakes.sh), not these functions.

flake() { echo "git+file://$repo?dir=nix&rev=$1"; }

fetch() { j git fetch; }

build_system() { # <commit>: prints the built system
  nix build --quiet "$(flake "$1")#nixosConfigurations.$host.config.system.build.toplevel" --no-link --print-out-paths
}

check() { nix flake check --quiet "$(flake "$1")"; }

running() { readlink -f "$current"; }

# An out-link and not a symlink, so garbage collection keeps it.
remember() { nix build "$1" --out-link "$state/system"; }

failing() {
  {
    systemctl list-units --plain --no-legend --state=failed,auto-restart
    systemctl --user list-units --plain --no-legend --state=failed,auto-restart
  } | cut -d' ' -f1 | sort
}

# A trial switch: nothing about the next boot changes. Goes back if a unit
# fails, including one that starts and then dies. (`deploy --test` is no
# substitute: it moves the system profile, so a reboot would keep the trial.)
switch_system() { # <system>
  local before was broken
  before=$(running)
  [[ $1 != "$before" ]] || return 0
  was=$(failing)
  if sudo "$1/bin/switch-to-configuration" test; then
    sleep 3
    broken=$(comm -13 <(echo "$was") <(failing))
    [[ -n $broken ]] || return 0
    echo "live: failing now: $broken" >&2
  fi
  # Its exit code also counts units that failed before, so look for ourselves.
  sudo "$before/bin/switch-to-configuration" test || true
  sleep 3
  broken=$(comm -13 <(echo "$was") <(failing))
  [[ $(running) == "$before" && -z $broken ]] ||
    die "GOING BACK DIDN'T WORK EITHER. The server is between two systems, tell Jean-Luc now. Failing: ${broken:-nothing}. Wanted: $before"
  return 1
}

# Everything pushing the commit would make public: messages, file names, added
# lines.
to_publish() { # <commit>
  ids "trunk()..$1" description
  j log --no-graph -p --git -r "trunk()..$1" -T '""' | sed -nE '/^(\+|diff --git |rename |Binary files )/p'
}

# The bookmark to push. One more commit on top moves the bookmark below it,
# unless that commit is what another session is working on.
branch_of() { # <change>
  local branch
  branch=$(ids "$1 & bookmarks()" 'local_bookmarks.map(|b| b.name()).join("\n")' | head -n1)
  if [[ -z $branch ]]; then
    branch=$(ids "heads(trunk()..$1 & bookmarks()) ~ ::(working_copies() ~ $at)" \
      'local_bookmarks.map(|b| b.name()).join("\n")' | head -n1)
  fi
  echo "${branch:-change-$(ids "$1" 'change_id.short(8)')}"
}

# The PR is public from the first push, draft or not.
publish() { # <change>
  local rev text new sum branch pr code=0
  rev=$(ids "$1")
  text=$(to_publish "$rev")
  # Only what isn't public yet, so what he agreed to doesn't come up again.
  mkdir -p "$state/published" "$state/pr"
  touch "$state/published/$1"
  new=$(grep -vxFf "$state/published/$1" <<<"$text" || true)
  sum="leak $(sha256sum <<<"$new")"
  if ! agreed "$sum"; then
    leak-scan <<<"$new" || code=$?
    if [[ $code == 1 ]]; then
      ask "$sum"
      echo "live: it runs, but it isn't pushed, because the PR is public. Take the above out, or ask Jean-Luc." >&2
      exit 3
    fi
    [[ $code == 0 ]] || die "it runs, but it isn't pushed: the leak check didn't work. \`live up\` tries again"
  fi
  [[ $(ids "$1") == "$rev" ]] || die "it runs, but it was edited during the leak check, so it isn't pushed: run \`live up\` again"

  branch=$(branch_of "$1")
  j bookmark set "$branch" -r "$rev"
  j git push -b "$branch"
  printf '%s\n' "$text" >"$state/published/$1"
  pr=$(gh api "repos/$slug/pulls?state=open&head=${slug%/*}:$branch" --jq '.[0].number // empty')
  if [[ -z $pr ]]; then
    pr=$(gh api "repos/$slug/pulls" -F draft=true -f base=master -f head="$branch" \
      -f title="$(title "$1")" -f body="$(ids "$1" description | tail -n +3)" --jq .number)
  fi
  # What the PR holds: the change as pushed (signing rewrites it) and the copy.
  echo "$pr $(ids "$1") $copy" >"$state/pr/$1"
  echo "live: https://github.com/$slug/pull/$pr"
}

# Whether this version of the change, or this copy of it, is on master. A
# change edited after its PR merged is a new one.
merged() { # <change> <commit>
  local pr pushed held
  [[ -e $state/pr/$1 ]] || return 1
  read -r pr pushed held <"$state/pr/$1"
  [[ $2 == "$pushed" || $2 == "$held" ]] || return 1
  [[ $(gh api "repos/$slug/pulls/$pr" --jq .merged) == true ]]
}

merge_pr() { # <change>
  local pr
  [[ -e $state/pr/$1 ]] || die "no PR yet: run \`live up\` again"
  read -r pr _ <"$state/pr/$1"
  gh pr ready "$pr" -R "$slug"
  # The commit is named so GitHub refuses if the PR holds anything else.
  gh pr merge "$pr" -R "$slug" --squash --match-head-commit "$(ids "$1")"
}

deploy_master() { # <commit> <its system>
  if [[ $2/activate == "$(readlink -f "$deployed/activate")" ]]; then
    echo "live: nothing to deploy, the server's build is the same"
    return
  fi
  deploy --boot --skip-checks "$(flake "$1")#$host"
}

# Runs the command as its own unit, so it finishes even if the switch restarts
# the session that asked for it.
detach() {
  [[ -z ${LIVE_DETACHED:-} ]] || return 0
  local log=$state/log/$$ code=0
  mkdir -p "$state/log"
  find "$state/log" -type f -mtime +7 -delete
  echo "live: working. If this gets cut off, the result is in $log"
  systemd-run --user --quiet --wait --collect --unit="live-$$" --working-directory="$PWD" \
    -p StandardOutput="append:$log" -p StandardError="append:$log" \
    -E LIVE_DETACHED=1 -E PATH="$PATH" -E SSH_AUTH_SOCK="${SSH_AUTH_SOCK:-}" "$0" "$@" || code=$?
  cat "$log"
  rm "$log"
  exit "$code"
}

