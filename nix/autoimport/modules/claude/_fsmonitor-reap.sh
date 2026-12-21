# Reap Claude Code file watchers that leak memory.
#
# Claude Code starts one `git fsmonitor--daemon run` per session and per
# subagent worktree to see which files a Bash command changed. Nothing ever
# asks such a daemon for its events, so it buffers every filesystem change
# under its work tree without bound: one watching a busy checkout grows about
# 90 MB an hour, while one watching a quiet worktree stays at a few MB.
#
# Two kinds are reaped:
# - Orphans. Each daemon runs under a small /bin/sh wrapper meant to stop it
#   when the session's pipe closes. When that fails the wrapper is reparented
#   to launchd (pid 1) and no session is left to read the daemon.
# - Any watcher above MAX_MB, orphan or not. The session that owns it keeps
#   working: its Bash calls still succeed and it does not start a new watcher.
#
# The system ps, top, awk and pkill are named by path on purpose: the nix
# procps ps cannot read other processes on macOS ("requires entitlement").
#
# Usage: claude-fsmonitor-reap [--dry-run]

MAX_MB=500

dry_run=0
if [ "${1:-}" = "--dry-run" ]; then dry_run=1; fi

# Claude Code's wrapper, as `ps` prints it. Matching it keeps us away from any
# fsmonitor daemon that git itself started for a normal repository.
# shellcheck disable=SC2016
wrapper_prefix='/bin/sh -c exec 3<&0; "$@" & watcher=$!'

parent_of() { /bin/ps -o ppid= -p "$1" 2>/dev/null | /usr/bin/tr -d ' ' || true; }
command_of() { /bin/ps -ww -o command= -p "$1" 2>/dev/null || true; }
age_of() { /bin/ps -o etime= -p "$1" 2>/dev/null | /usr/bin/tr -d ' ' || true; }
alive() { kill -0 "$1" 2>/dev/null; }

# Pids of git processes above MAX_MB, space separated. top's MEM column is the
# footprint, which counts compressed and swapped pages; ps RSS does not, and
# reads a few MB for a swapped-out daemon that holds a gigabyte.
big_pids=" $(
  /usr/bin/top -l 1 -o mem -n 200 -stats pid,command,mem 2>/dev/null |
    /usr/bin/awk -v max="$MAX_MB" '
      $2 == "git" {
        mb = $3 + 0
        if ($3 ~ /G/) mb *= 1024
        else if ($3 ~ /K/) mb /= 1024
        else if ($3 !~ /M/) mb /= 1048576
        if (mb >= max) printf "%s ", $1
      }' || true
)"

reaped=0
while read -r pid wrapper; do
  [ -n "$pid" ] || continue
  case "$(command_of "$wrapper")" in
    "$wrapper_prefix"*) ;;
    *) continue ;;
  esac

  if [ "$(parent_of "$wrapper")" = "1" ]; then
    why=orphan
  else
    case "$big_pids" in
      *" $pid "*) why="over ${MAX_MB} MB" ;;
      *) continue ;;
    esac
  fi

  age=$(age_of "$pid")
  if [ "$dry_run" = 1 ]; then
    echo "would reap git=$pid wrapper=$wrapper age=$age ($why)"
    continue
  fi

  kill -TERM "$pid" 2>/dev/null || true
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    alive "$pid" || break
    /bin/sleep 0.5
  done
  if alive "$pid"; then kill -KILL "$pid" 2>/dev/null || true; fi
  # The wrapper exits by itself once the daemon is gone; this covers the case
  # where it does not, along with its `read` subshell.
  /bin/sleep 0.5
  if alive "$wrapper"; then
    /usr/bin/pkill -TERM -P "$wrapper" 2>/dev/null || true
    kill -TERM "$wrapper" 2>/dev/null || true
  fi
  echo "$(/bin/date -u +%FT%TZ) reaped git=$pid wrapper=$wrapper age=$age ($why)"
  reaped=$((reaped + 1))
done < <(
  /bin/ps -axww -o pid=,ppid=,command= |
    /usr/bin/awk '/fsmonitor--daemon run$/ && /core\.alternateRefsCommand/ && $3 != "/bin/sh" { print $1, $2 }'
)
