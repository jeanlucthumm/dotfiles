# Version history and a nightly backup for the Telegram agent's own files
# (claude-agent.nix): its journal, notes, memory and skills.
#
# Same idea as obsidian-vault.nix: every minute a pass commits whatever is
# dirty. A nightly copy goes to the ZFS pool, on other disks than the live
# files.
#
# The files are private to the agent's user, so everything here runs as that
# user, every copy is 0700 and there is no remote.
#
# The repo sits beside the files (history.git) rather than as a `.git` around
# them. Claude Code picks a project's memory directory by its git root, so a
# `.git` in the home would make the agent start over with an empty memory.
#
# All of the below runs in a root bash in /var/lib/claude-agent.
#
# Look around, or bring back an old version of a file:
#   sudo -u claude-agent git --git-dir=history.git log --stat
#   sudo -u claude-agent git --git-dir=history.git --work-tree=. \
#     restore --worktree --source=COMMIT -- workspace/FILE
#
# Lost disk, or an emptied home (older copies: .zfs/snapshot in the backup):
#   systemctl stop claude-agent claude-agent-autocommit.timer
#   rm -rf history.git
#   chown -R claude-agent: /srv/backups/claude-agent   # a new host, a new uid
#   rsync -a /srv/backups/claude-agent/ ./
#   systemctl start claude-agent-autocommit.timer claude-agent
#
# Forget something for good. Delete it from the live files and wait for the
# commit. words.txt holds one text per line, readable by the agent; delete it
# afterwards. To drop a whole file use `--invert-paths --path FILE` instead of
# --replace-text.
#   nix shell nixpkgs#git nixpkgs#git-filter-repo
#   sudo -u claude-agent env PATH="$PATH" \
#     git --git-dir=history.git filter-repo --force --replace-text words.txt
#   rm -rf /srv/backups/claude-agent/history.git
#   systemctl start claude-agent-backup
#   zfs list -Ho name -t snapshot tank/backups/claude-agent | xargs -n1 zfs destroy
_: {
  flake.modules.nixos.homeServer = {
    config,
    lib,
    pkgs,
    ...
  }: let
    user = "claude-agent";
    inherit (config.users.users.${user}) home group;

    # A dataset of its own, so its snapshots can expire or be destroyed
    # without touching the other backups. Mounts at /srv/backups/claude-agent.
    dataset = "tank/backups/${user}";
    backupDir = "/srv/backups/${user}";

    # Relative to the home. A list of what to keep, not of what to skip: the
    # rest of the home holds the bot token, the Claude login and transcripts.
    kept = lib.escapeShellArgs [
      "workspace"
      ".claude/skills"
      # Claude Code names a project's directory after its path.
      ".claude/projects/${lib.replaceStrings ["/"] ["-"] "${home}/workspace"}/memory"
    ];
    # Inside those: Claude Code's lock files, and skills synced from claude.ai.
    skipped = [
      "workspace/.claude/*.lock"
      ".claude/skills/synced"
    ];

    service = {
      Type = "oneshot";
      User = user;
      Group = group;
      UMask = "0077";
      WorkingDirectory = home;
    };

    gitConfig = pkgs.writeText "claude-agent-gitconfig" (lib.generators.toGitINI {
      user = {
        name = "claude-agent-autocommit";
        email = "claude-agent-autocommit@server.local";
      };
      # Without it a power cut can leave an empty commit object, and every
      # later pass fails on it.
      core.fsync = "committed";
      # Detached, git's cleanup is killed when the unit exits.
      maintenance.autoDetach = false;
    });
  in {
    systemd.services = {
      claude-agent-autocommit = {
        description = "Commit the Telegram agent's files if dirty";
        path = [pkgs.git];
        serviceConfig = service;
        environment = {
          GIT_CONFIG_GLOBAL = gitConfig;
          GIT_DIR = "${home}/history.git";
          GIT_WORK_TREE = home;
        };
        script = ''
          if [ ! -e "$GIT_DIR" ]; then
            # Bare, or the filter-repo step above would reset the live files
            # to the last commit and lose what the agent is writing.
            env -u GIT_WORK_TREE git init -q --bare -b main
          fi
          # Left by a pass that died. Only one runs at a time.
          rm -f "$GIT_DIR/index.lock"
          # git and rsync both fail on a path that doesn't exist.
          mkdir -p ${kept}
          # A repo the agent makes inside its workspace is an error to `add`
          # until it has a commit. The rest is staged anyway.
          git add -A --ignore-errors -- ${kept} \
            ${lib.escapeShellArgs (map (p: ":(exclude)${p}") skipped)} || true
          if ! git diff --cached --quiet; then
            git commit -q -m "changes on $(date -Is)"
          fi
        '';
      };

      claude-agent-backup = {
        description = "Backup the Telegram agent's files to ZFS pool";
        path = [pkgs.git pkgs.rsync];
        environment.GIT_CONFIG_GLOBAL = gitConfig;
        serviceConfig =
          service
          // {
            # As root. Fails when the pool is missing, so the copy can't land
            # on the disk it's meant to protect against.
            ExecStartPre = "+${pkgs.writeShellScript "claude-agent-backup-dataset" ''
              set -eu
              zfs=${config.boot.zfs.package}/bin/zfs
              $zfs list ${dataset} >/dev/null 2>&1 || $zfs create ${dataset}
              ${pkgs.util-linux}/bin/mountpoint -q ${backupDir}
              ${pkgs.coreutils}/bin/install -d -m 0700 -o ${user} -g ${group} ${backupDir}
            ''}";
          };
        # The fetch comes first and only moves forward: when the live history
        # is gone or was started over, it fails and the good copy stays.
        script = ''
          copy=${backupDir}/history.git
          [ -e "$copy" ] || git init -q --bare -b main "$copy"
          git --git-dir="$copy" fetch -q "$PWD/history.git" main:main
          rsync -aR --delete --delete-excluded \
            ${lib.escapeShellArgs (map (p: "--exclude=/${p}") skipped)} \
            ${kept} ${backupDir}/
        '';
      };
    };

    systemd.timers = {
      claude-agent-autocommit = {
        description = "Commit the Telegram agent's files every minute";
        wantedBy = ["timers.target"];
        timerConfig = {
          OnBootSec = "1min";
          OnUnitActiveSec = "1min";
        };
      };

      # Before sanoid's 14:15 snapshot, like the other backups.
      claude-agent-backup = {
        description = "Nightly backup of the Telegram agent's files";
        wantedBy = ["timers.target"];
        timerConfig = {
          OnCalendar = "*-*-* 14:00:00";
          Persistent = true;
        };
      };
    };

    # Deleted text lives on in snapshots, so these go after about 5 weeks.
    # The zeros matter: sanoid's own defaults add hourly and 6 monthly ones.
    services.sanoid.datasets.${dataset} = {
      useTemplate = ["critical"];
      hourly = 0;
      monthly = 0;
    };
  };
}
