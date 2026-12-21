# Always-on `claude rc` (Remote Control) servers, one systemd user unit per
# project directory, so sessions can be driven from claude.ai/code and the
# phone app across reboots. Needs linger for the user so units start at boot.
#
# Flags per unit:
#   --spawn <mode>                per dir. `worktree`: each new session gets
#                                 its own git worktree (dir must be a git
#                                 repo). `same-dir`: sessions work in the dir
#                                 itself -- for trees where edits must land
#                                 in place, e.g. the Syncthing-shared vault;
#   --no-create-session-in-dir    otherwise every restart leaves an empty
#                                 session behind in the app;
#   --permission-mode auto        classifier-gated; degrades to prompts rather
#                                 than wedging, unlike skip-permissions;
#   --debug-file                  the only local record of the environment ID
#                                 the unit registers on each start (see
#                                 rc-env.sh). rc derives a debug log and a
#                                 transcript copy per session from it in the
#                                 same directory; a tmpfiles rule ages those out.
# On restart rc reconnects the sessions it had; no --continue needed.
#
# rc takes no --add-dir/--mcp-config/--settings, so everything that scopes a
# session (instructions, MCP servers, extra readable dirs) comes from the
# directory itself: its CLAUDE.md chain, .claude/settings.json and .mcp.json.
# Pointing a unit at a subdirectory is therefore how an agent gets a scope.
# Secrets follow the same rule: an optional <dir>/.env (KEY=value lines) is
# loaded into the unit's environment, so a committed .mcp.json can say
# `${KERNEL_API_KEY}` and the value stays in a gitignored file next to it.
#
# Workspace trust is the one interactive gate: on an untrusted dir rc exits
# with "Workspace not trusted". ExecStartPre seeds it in ~/.claude.json,
# keyed the way Claude Code keys it: the git toplevel when the dir is inside
# a repo, else the dir itself. Trust also gates the dir's .claude/settings.json
# (project allow rules, additionalDirectories), which is otherwise silently
# ignored. Live claude processes rewrite that file too, so the seed only
# writes when the flag is missing, via temp file + atomic mv to keep the race
# window small.
_: {
  flake.modules.homeManager.agents = {
    config,
    lib,
    pkgs,
    ...
  }: let
    cfg = config.jl.claude.rc;
    jq = "${pkgs.jq}/bin/jq";
    stateDir = "${config.xdg.stateHome}/claude-rc";
    rcEnv = ''
      rc_state=${lib.escapeShellArg stateDir}
    ''
    + builtins.readFile ./rc-env.sh;

    # A fresh debug log per start, so a registration in it is this start's.
    rotateLog = name: let
      dir = lib.escapeShellArg "${stateDir}/${name}";
    in
      pkgs.writeShellScript "claude-rc-rotate-log" ''
        set -eu
        mkdir -p ${dir}
        if [ -e ${dir}/rc.log ]; then mv -f ${dir}/rc.log ${dir}/rc.log.old; fi
      '';

    seedTrust = dir:
      pkgs.writeShellScript "claude-rc-seed-trust" ''
        set -euo pipefail
        f="$HOME/.claude.json"
        [ -s "$f" ] || echo '{}' >"$f"
        key=$(${pkgs.git}/bin/git -C ${lib.escapeShellArg dir} rev-parse --show-toplevel 2>/dev/null \
          || echo ${lib.escapeShellArg dir})
        if ! ${jq} -e --arg d "$key" \
          '.projects[$d].hasTrustDialogAccepted == true' "$f" >/dev/null; then
          tmp=$(mktemp "$f.XXXXXX")
          ${jq} --arg d "$key" \
            '.projects[$d].hasTrustDialogAccepted = true' "$f" >"$tmp"
          mv "$tmp" "$f"
        fi
      '';

    mkUnit = name: {
      dir,
      spawn,
      ...
    }: {
      name = "claude-rc-${name}";
      value = {
        Unit = {
          Description = "Claude Code remote control: ${name} (${dir})";
          # Don't restart on switch: the unit's cgroup holds every session it
          # spawned, including one that may be running the switch itself. A
          # new claude takes effect on the next manual restart or reboot.
          X-SwitchMethod = "keep-old";
        };
        Service = {
          WorkingDirectory = dir;
          EnvironmentFile = "-${dir}/.env";
          ExecStartPre = ["${seedTrust dir}" "${rotateLog name}"];
          ExecStart = lib.escapeShellArgs [
            "${config.jl.claude.package}/bin/claude"
            "rc"
            "--permission-mode"
            "auto"
            "--spawn"
            spawn
            "--no-create-session-in-dir"
            "--name"
            name
            "--debug-file"
            "${stateDir}/${name}/rc.log"
          ];
          Restart = "always";
          RestartSec = 10;
          # The TUI redraws constantly with no terminal attached.
          StandardOutput = "null";
        };
        Install.WantedBy = ["default.target"];
      };
    };

    # Lets a session that no rc unit spawned (a Telegram bot, a cron job)
    # start one under a unit. See rc-spawn.sh.
    rcSpawn = pkgs.writeShellApplication {
      name = "rc-spawn";
      runtimeInputs = with pkgs; [coreutils gnugrep gnused jq util-linux];
      text =
        rcEnv
        + ''
          declare -A rc_dirs=(${lib.concatMapAttrsStringSep " " (
              name: {dir, ...}: "[${lib.escapeShellArg name}]=${lib.escapeShellArg dir}"
            )
            cfg.dirs})
          declare -A rc_efforts=(${lib.concatMapAttrsStringSep " " (
              name: {effort, ...}: "[${lib.escapeShellArg name}]=${effort}"
            )
            cfg.dirs})
          rc_spawn_inner=${pkgs.writeShellScript "rc-spawn-inner" ''
            exec ${config.jl.claude.package}/bin/claude --cloud "$RC_SPAWN_PROMPT" \
              --permission-mode auto --model "$RC_SPAWN_MODEL" \
              ''${RC_SPAWN_EFFORT:+--effort "$RC_SPAWN_EFFORT"} \
              --settings "$RC_SPAWN_SETTINGS" --debug-file "$RC_SPAWN_DEBUG"
          ''}
        ''
        + builtins.readFile ./rc-spawn.sh;
    };

    # Switches leave the units on their old claude and environment (see
    # X-SwitchMethod), so this is how they move to the new ones. Run it from
    # outside the units, e.g. over ssh: a session inside one dies with it.
    # Each restart registers a new environment ID; this waits for every unit
    # to log it and records it for rc-spawn.
    restartRc = pkgs.writeShellApplication {
      name = "restart-claude-rc";
      runtimeInputs = with pkgs; [coreutils gnugrep];
      text =
        rcEnv
        + ''
          names=(${lib.escapeShellArgs (lib.attrNames cfg.dirs)})
          if [[ $# -gt 0 ]]; then names=("$@"); fi
          systemctl --user restart "''${names[@]/#/claude-rc-}"
          status=0
          for name in "''${names[@]}"; do
            id=
            for _ in $(seq 60); do
              id=$(rc_record_id "$name") && break
              sleep 1
            done
            if [[ -n $id ]]; then
              echo "claude-rc-$name: $id"
            else
              echo "claude-rc-$name: no registration logged in 60s; rc-spawn $name refuses until it is" >&2
              status=1
            fi
          done
          exit "$status"
        '';
    };

    rcDir = lib.types.submodule {
      options = {
        dir = lib.mkOption {
          type = lib.types.strMatching "/.*";
          description = "Absolute directory the sessions start in.";
        };
        spawn = lib.mkOption {
          type = lib.types.enum ["worktree" "same-dir"];
          default = "worktree";
          description = ''
            `worktree`: each session gets its own git worktree (dir must be
            a git repo). `same-dir`: sessions share the directory itself, so
            edits land in place -- for non-repos and Syncthing-shared trees.
          '';
        };
        effort = lib.mkOption {
          type = lib.types.enum ["low" "medium" "high" "xhigh" "max"];
          default = "xhigh";
          description = ''
            Effort rc-spawn gives the Opus sessions it starts here, unless
            the spawn passes --effort. Sessions started from the app keep
            Claude Code's default.
          '';
        };
      };
    };
  in {
    options.jl.claude.rc.dirs = lib.mkOption {
      type = lib.types.attrsOf rcDir;
      default = {};
      example = {
        dotfiles.dir = "/home/jeanluc/dotfiles";
        chore = {
          dir = "/home/jeanluc/obsidian/vault/chore";
          spawn = "same-dir";
          effort = "high";
        };
      };
      description = ''
        `claude rc` servers to run, keyed by session name. Each becomes the
        user unit claude-rc-<name>.
      '';
    };

    config = {
      systemd.user.services = lib.mapAttrs' mkUnit cfg.dirs;
      # Per-session debug logs and transcript copies; rc.log stays while its
      # unit runs. Gated on dirs: tmpfiles is Linux-only and darwin has none.
      systemd.user.tmpfiles.rules = lib.optionals (cfg.dirs != {}) [
        "e ${stateDir} - - - 3d"
        "x ${stateDir}/*/rc.log"
      ];
      home.packages = [rcSpawn restartRc];
    };
  };
}
