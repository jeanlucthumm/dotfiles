# Claude Code's file watchers (`git fsmonitor--daemon`) grow without bound and
# outlive sessions that die without closing them. This runs the reaper on a
# timer; _fsmonitor-reap.sh explains what leaks and which watchers it takes.
# macOS only: the leak was measured there, and the script leans on the system
# ps and top.
{jlib, ...}: {
  flake.modules.homeManager.agents = jlib.mkHomeManager {
    darwin = {
      config,
      pkgs,
      ...
    }: let
      reap = pkgs.writeShellApplication {
        name = "claude-fsmonitor-reap";
        text = builtins.readFile ./_fsmonitor-reap.sh;
      };
    in {
      # On PATH as well, for a manual `claude-fsmonitor-reap --dry-run`.
      home.packages = [reap];

      launchd.agents.claude-fsmonitor-reap = {
        enable = true;
        config = {
          ProgramArguments = ["${reap}/bin/claude-fsmonitor-reap"];
          # Seconds. A watcher grows about 90 MB an hour, so 15 minutes keeps
          # the worst case small without a process scan every minute.
          StartInterval = 900;
          RunAtLoad = true;
          StandardOutPath = "${config.home.homeDirectory}/Library/Logs/claude-fsmonitor-reap.log";
          StandardErrorPath = "${config.home.homeDirectory}/Library/Logs/claude-fsmonitor-reap.log";
        };
      };
    };
  };
}
