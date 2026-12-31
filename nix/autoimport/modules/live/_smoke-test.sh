# Runs `live` in a scratch repo with several sessions, using the real jj and
# git and the fake programs in _smoke-fakes.sh. Part of every build, so a jj
# release that changes something `live` relies on fails the build and not the
# next `live up`.
#
#   bash _smoke-test.sh <path to the live built with the fakes>

set -euo pipefail
live=$1
T=$(mktemp -d)
export T HOME=$T/home JJ_CONFIG=$T/jj.toml GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=test@localhost GIT_COMMITTER_NAME=test GIT_COMMITTER_EMAIL=test@localhost
mkdir -p "$HOME" "$T/systems" "$T/prs"
echo 'user = {name = "test", email = "test@localhost"}' >"$JJ_CONFIG"

fail() {
  echo "live smoke test, line ${BASH_LINENO[-2]}: $*" >&2
  sed 's/^/  | /' "$T/log" >&2 || true
  exit 1
}
in_() { # <session> <expected exit code> <live args...>
  local code=0
  (cd "$T/$1" && "$live" "${@:3}") >"$T/log" 2>&1 || code=$?
  [[ $code == "$2" ]] || fail "\`live ${*:3}\` in $1: exit $code, expected $2"
}
runs() { # <file> <content>: what the server has now
  local has
  has=$(cat "$T/running/$1" 2>/dev/null || true)
  [[ $has == "$2" ]] || fail "server has $1=$has, expected $2"
}
says() { grep -q -- "$1" "$T/log" || fail "didn't say: $1"; }
lines() { [[ $(wc -l <"$T/log") == "$1" ]] || fail "expected $1 lines"; }
jj_() { (cd "$T/$1" && jj --quiet "${@:2}"); }
new() { # <session> <message>: a session on a fresh change
  [[ -d $T/$1 ]] || jj_ repo workspace add --name "$1" -r main@origin "$T/$1"
  jj_ "$1" new main@origin -m "$2"
}
prs() { [[ $(find "$T/prs" -type f | wc -l) == "$1" ]] || fail "expected $1 PRs"; }
public() { git -C "$T/origin.git" show "$1:$2"; }

git init -q --bare -b main "$T/origin.git"
jj --quiet git init --colocate "$T/repo"
cd "$T/repo"
for f in shell web ask; do echo 1 >$f; done
jj --quiet commit -m init
jj --quiet bookmark create main -r @-
jj --quiet git remote add origin "$T/origin.git"
jj --quiet git push -b main
echo 'revset-aliases."trunk()" = "main@origin"' >>"$JJ_CONFIG"
mkdir "$T/sys"
cp shell web ask "$T/sys"
echo '{"secrets and keys": {"thing": "1"}}' >"$T/sys/ask-first.json"
ln -s "$T/sys" "$T/deployed"
ln -s "$T/sys" "$T/running"

# Nothing to run, or no description.
new a ""; new b "web 2"
in_ a 1 up; says "nothing here"
echo 2 >"$T/a/shell"
in_ a 1 up; says "describe the change"

# Two sessions add up, and a second `up` replaces the first.
jj_ a describe -m "shell 2"; in_ a 0 up; runs shell 2
echo 2 >"$T/b/web"; in_ b 0 up; runs shell 2; runs web 2; prs 2
echo 3 >"$T/a/shell"; echo half-done >"$T/b/web"; jj_ b status >/dev/null
in_ a 0 up; runs shell 3; runs web 2; prs 2
in_ a 0 status; lines 2

# Refusals leave the server and the other session alone.
echo 9 >"$T/b/shell"; in_ b 1 up; says "don't fit"; runs shell 3; runs web 2
jj_ b restore --from main@origin shell; echo 2 >"$T/b/web"
touch "$T/b/broken-build"; in_ b 1 up; says "doesn't build"; rm "$T/b/broken-build"
touch "$T/b/broken-start"; in_ b 1 up; says "didn't stay up"; rm "$T/b/broken-start"
runs web 2; in_ a 0 up; runs web 2; in_ a 0 status; lines 2

# Ask-first facts: refused, then agreed, after which others aren't stopped.
echo 2 >"$T/b/ask"
in_ b 3 up; says "secrets and keys: thing"; runs ask 1
in_ b 0 up --ok; runs ask 2
in_ a 0 up; runs ask 2
# Another value of the same fact is a new question, and only the last one
# counts: 3 was shown, then 4 was, so an OK now isn't about 3.
echo 3 >"$T/b/ask"; in_ b 3 up --ok; says "secrets and keys: thing"; runs ask 2
echo 4 >"$T/b/ask"; in_ b 3 up; echo 3 >"$T/b/ask"; in_ b 3 up --ok; runs ask 2
in_ b 0 drop; runs ask 1; runs web 1; runs shell 3
in_ b 1 drop; says "isn't live"

# Leaks: it runs, but isn't pushed. An OK for a fact says nothing about a leak
# and an OK for a leak nothing about the next one.
echo "LEAK 1" >"$T/b/note"
in_ b 3 up; says "secrets and keys"
in_ b 3 up --ok; says "isn't pushed"; runs note "LEAK 1"
! public change-"$(jj_ b log --no-graph -r @ -T 'change_id.short(8)')" note 2>/dev/null || fail "pushed a leak"
in_ b 0 up --ok
in_ b 0 up; [[ ! -s $T/scanned || $(<"$T/scanned") == "" ]] || fail "scanned what's public already"
echo "LEAK 2" >>"$T/b/note"; in_ b 3 up --ok; says "isn't pushed"
echo "ok" >"$T/b/note"; touch "$T/failing-scan"; in_ b 1 up; says "didn't work"; rm "$T/failing-scan"
printf '\0' >"$T/b/image"; mv "$T/b/note" "$T/b/renamed"; in_ b 0 up
grep -q "^Binary files .*image" "$T/scanned" && grep -q renamed "$T/scanned" || fail "names not scanned"
rm "$T/b/image" "$T/b/renamed"; jj_ b restore --from main@origin ask; in_ b 0 up; prs 2

# Landing: only what ran, only if it passes alone, and the rest stays live.
echo 4 >"$T/a/shell"; in_ a 1 land; says "edited since"; in_ a 0 up
touch "$T/failing-check"; in_ a 1 land; says "doesn't pass"; rm "$T/failing-check"
touch "$T/failing-deploy"; in_ a 1 land; says "not deployed"; rm "$T/failing-deploy"
[[ $(public main shell) == 4 ]] || fail "not on master"
in_ a 0 land; says "on master now: shell 2"
[[ $(cat "$T/deployed/shell") == 4 && $(cat "$T/deployed/web") == 1 ]] || fail "deployed more or less than master"
runs shell 4; runs web 2; in_ b 0 status; lines 1

# The same change, edited after it landed: new work, not "merged already".
echo 5 >"$T/a/more"; in_ a 1 land; says "isn't live"
touch "$T/failing-scan"; in_ a 1 up; says "didn't work"; rm "$T/failing-scan"; in_ b 0 sync; runs more 5
in_ a 0 up; prs 3; in_ a 0 land; runs more 5; [[ $(public main more) == 5 ]] || fail "not on master"
# On the same lines it conflicts with what landed, and says what to do.
echo 6 >"$T/a/shell"; in_ a 1 up; says "fresh one"

# A deploy or reboot switches live changes off; sync puts them back.
ln -sfn "$(readlink -f "$T/deployed")" "$T/running"; runs web 1
in_ b 0 status; says "Not running now"
in_ b 0 sync; runs web 2; runs shell 4

# One more commit on top: the same PR, and one copy.
jj_ b new -m "web 3"; echo 3 >"$T/b/web"; in_ b 0 up; runs web 3; prs 3; in_ b 0 status; lines 1

# A change that no longer fits master is set aside, so others can go on.
new c "web 9"; new d "other"
echo x >"$T/d/other"; in_ d 0 up; runs other x
git clone -q "$T/origin.git" "$T/clone"; (cd "$T/clone" && echo 7 >web && git commit -qam "web 7" && git push -q)
echo y >"$T/d/other"; in_ d 1 up; says "live sync"
in_ d 0 sync; says 'set aside "web 3"'; runs web 7; runs other x
in_ d 0 up; runs other y
in_ b 1 up; says "don't fit"; runs web 7
jj_ b squash --from @- --into @ -m "web 3"; jj_ b rebase -b @ -d main@origin; echo 8 >"$T/b/web"; in_ b 0 up; runs web 8

# Anyone can drop a change by its ID.
in_ c 0 drop "$(jj_ b log --no-graph -r @ -T 'change_id.short(8)')"; runs web 7; runs other y

# Terraform isn't part of the system, so it's caught by path, at the merge.
new c "infra"; mkdir "$T/c/infra"; echo x >"$T/c/infra/x"; in_ c 0 up
in_ c 3 land; says "paid or public: infra/x"
echo y >"$T/c/infra/x"; in_ c 0 up; in_ c 3 land --ok; says "paid or public: infra/x"
echo x >"$T/c/infra/x"; in_ c 0 up; in_ c 3 land; in_ c 0 land --ok; [[ $(public main infra/x) == x ]] || fail "not on master"

# A merged change that isn't deployed isn't this session's fault.
(cd "$T/clone" && git pull -q && echo 5 >ask && git commit -qam "ask 5" && git push -q)
in_ d 3 up; says "not from this change"

# No copies or probes are left lying around, and none can be pushed.
left=$(jj_ repo --ignore-working-copy log --no-graph -r 'description(substring:"live-tag: ") ~ bookmarks(live) ~ parents(bookmarks(live))' -T '"x"')
[[ -z $left ]] || fail "${#left} commits left behind"
rm -rf "$T"
