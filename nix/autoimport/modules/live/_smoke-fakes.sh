# The programs effects.sh calls, faked for _smoke-test.sh, which sets $T. A
# "system" is a directory with the commit's files. Files in the test repo steer
# it: `ask` holds an ask-first fact, `broken-build` and `broken-start` fail
# there, and text with LEAK in it is a leak. GitHub is a bare repo, with a file
# per PR in $T/prs.

repo=$T/repo
slug=owner/dotfiles
state=$T/state
current=$T/running
deployed=$T/deployed
host=server
export LIVE_DETACHED=1

nix() {
  case "$1 $2" in
    "build --quiet")
      local rev=${3#*rev=} out
      rev=${rev%%#*}
      out=$T/systems/$(git -C "$repo" rev-parse "$rev^{tree}")
      mkdir -p "$out"
      git -C "$repo" archive "$rev" | tar -x -C "$out"
      [[ ! -e $out/broken-build ]] || return 1
      touch "$out/activate"
      jq -n --arg v "$(cat "$out/ask")" '{"secrets and keys": {thing: $v}}' >"$out/ask-first.json"
      echo "$out"
      ;;
    build*) ln -sfn "$2" "$4" ;;
    flake*) [[ ! -e $T/failing-check ]] ;;
  esac
}

sudo() { # <system>/bin/switch-to-configuration test
  local system=${1%/bin/*}
  [[ ! -e $system/broken-start ]] || return 1
  ln -sfn "$system" "$current"
}
systemctl() { :; }
sleep() { :; }

deploy() { # --boot --skip-checks <flake>
  [[ ! -e $T/failing-deploy ]] || return 1
  local rev=${3#*rev=}
  ln -sfn "$(nix build --quiet "rev=$rev")" "$deployed"
}

leak-scan() {
  cat >"$T/scanned"
  [[ ! -e $T/failing-scan ]] || return 2
  ! grep LEAK "$T/scanned"
}

gh() {
  local args="$*" n
  case "$args" in
    "api repos/$slug/pulls?"*)
      args=${args#*head=owner:}
      for n in "$T"/prs/*; do
        if [[ -e $n && $(<"$n") == "branch ${args%% *}" ]]; then basename "$n"; fi
      done
      ;;
    "api repos/$slug/pulls -F"*)
      n=$(($(find "$T/prs" -type f | wc -l) + 1))
      args=${args#* head=}
      echo "branch ${args%% *}" >"$T/prs/$n"
      echo "$n"
      ;;
    "api repos/$slug/pulls/"*)
      n=${args#*pulls/}
      if grep -qx merged "$T/prs/${n%% *}"; then echo true; else echo false; fi
      ;;
    "pr merge "*)
      local sha=${args##* } tree origin=$T/origin.git
      n=$3
      [[ $(git -C "$origin" rev-parse "$(sed -n 's/^branch //p' "$T/prs/$n")") == "$sha" ]] || return 1
      tree=$(git -C "$origin" merge-tree --write-tree main "$sha")
      git -C "$origin" update-ref refs/heads/main "$(git -C "$origin" commit-tree "$tree" -p main -m "squashed (#$n)")"
      echo merged >>"$T/prs/$n"
      ;;
  esac
}

