# Food log: Telegram agent that records what I eat, same shape as chore-hub.nix.
# Instructions: vault ai/food-log/CLAUDE.md, which it edits itself.
# Attach: tmux -L food-log attach
{withSystem, ...}: {
  flake.modules.nixos.homeServer = {
    config,
    pkgs,
    ...
  }: let
    # TELEGRAM_BOT_TOKEN, TELEGRAM_ALLOWED_USERS.
    envFile = config.age.secrets.food-telegram.path;
    photos = "/srv/media/food";
    opennutrition = withSystem pkgs.stdenv.hostPlatform.system ({config, ...}: config.packages.mcp-opennutrition);
  in {
    age.secrets.food-telegram = {
      file = ../secrets/_age/food-telegram.age;
      owner = "jeanluc";
    };

    systemd.tmpfiles.rules = ["d ${photos} 0700 jeanluc users -"];

    home-manager.users.jeanluc = {
      config,
      pkgs,
      ...
    }: let
      # Bot only: --continue resumes this dir's newest conversation.
      dir = "${config.home.homeDirectory}/obsidian/vault/ai/food-log";
      data = "${config.home.homeDirectory}/data/food";
      stateDir = "${config.xdg.stateHome}/food-log/telegram";
      tmuxCmd = "${pkgs.tmux}/bin/tmux -L food-log";
      claude = "${config.jl.claude.package}/bin/claude";
      model = "claude-opus-5-6";

      marketplace = "claude-plugins-official";
      plugin = "telegram@${marketplace}";
      settings = pkgs.writeText "food-log-settings.json" (builtins.toJSON {
        enabledPlugins.${plugin} = true;
        permissions = {
          allow = ["mcp__food"];
          additionalDirectories = [photos stateDir];
        };
      });
      mcp = pkgs.writeText "food-log-mcp.json" (builtins.toJSON {
        mcpServers.food = {
          command = "${pkgs.python3}/bin/python3";
          args = ["${./_food-log-mcp.py}"];
          env = {
            FOODLOG_DIR = data;
            FOODLOG_PHOTOS = photos;
            FOODLOG_MODEL = model;
            FOODLOG_DB = "${opennutrition}/lib/mcp-opennutrition/data_local/opennutrition_foods.db";
          };
        };
      });

      # Channel plugins run on Bun.
      path = "export PATH=${pkgs.bun}/bin:$PATH";

      # Must not fail: a failed user unit fails the activation, and the deploy.
      bootstrap = pkgs.writeShellScript "food-log-bootstrap" ''
        set -uo pipefail
        umask 077
        ${path}
        mkdir -p ${stateDir}
        # Static allowlist, read once at boot.
        ${pkgs.jq}/bin/jq -n --arg ids "''${TELEGRAM_ALLOWED_USERS:-}" '{
          dmPolicy: "allowlist",
          allowFrom: ($ids | split(",") | map(gsub("[[:space:]]"; "")) | map(select(length > 0))),
          groups: {},
          pending: {}
        }' > ${stateDir}/access.json
        # A marketplace clone older than the plugin doesn't list it.
        ${claude} plugin marketplace update ${marketplace} || true
      '';

      # Ends in a shell so there's always something to attach to.
      runBot = pkgs.writeShellScript "food-log-run" ''
        ${path}
        bot() {
          ${claude} "$@" \
            --model ${model} \
            --remote-control food-log \
            --channels plugin:${plugin} \
            --permission-mode auto \
            --mcp-config ${mcp} \
            --settings ${settings}
        }
        # --continue fails when there is no conversation yet.
        cd ${dir} && { bot --continue || bot; }
        echo "claude exited. Restart: systemctl --user restart claude-food-log"
        exec ${pkgs.bashInteractive}/bin/bash -i
      '';
    in {
      systemd.user.services.claude-food-log = {
        Unit.Description = "Claude Code food log (tmux session)";
        Service = {
          Type = "oneshot";
          RemainAfterExit = true;
          Environment = [
            "TERM=xterm-256color"
            "TELEGRAM_STATE_DIR=${stateDir}"
          ];
          EnvironmentFile = "-${envFile}";
          ExecStartPre = "${bootstrap}";
          ExecStart = "${tmuxCmd} new-session -d -A -s main ${runBot}";
          ExecStop = "-${tmuxCmd} kill-server";
        };
        Install.WantedBy = ["default.target"];
      };
    };
  };
}
