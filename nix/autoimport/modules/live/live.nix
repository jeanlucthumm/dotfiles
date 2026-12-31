# `live`: run a change to this repo on the server before it's merged, together
# with every other session's. live.sh explains the loop; nix/CLAUDE.md says
# when to use it.
#
# What must not happen without Jean-Luc's OK is `jl.askFirst`: facts about the
# system, declared here and by the modules they concern. Every built system
# carries their hashes in ask-first.json, and `live` refuses one that differs
# from the deployed system's. That compares results, so how a change is written
# doesn't matter. It is a guardrail: agents on this host have sudo.
#
# Tests: _smoke-test.sh runs in every build. _switch-test.nix is a VM test, by
# hand: nix build --impure -L -f _switch-test.nix
{inputs, ...}: {
  flake.modules.nixos.homeServer = {
    config,
    lib,
    pkgs,
    ...
  }: let
    user = "jeanluc";
    hm = config.home-manager.users.${user};

    # The facts only need to be comparable, and the store is world-readable.
    fingerprint = v: builtins.hashString "sha256" (builtins.unsafeDiscardStringContext (builtins.toJSON v));
    named = pattern: lib.filterAttrs (n: _: builtins.match pattern n != null);
    units = pattern: lib.mapAttrs (_: u: "${u.unit}") (named pattern config.systemd.units);

    declared = pkgs.writeText "ask-first-declared.json" (builtins.toJSON (lib.mapAttrs (_: lib.mapAttrs (_: fingerprint)) config.jl.askFirst));
    services = pkgs.writeText "services" (lib.concatLines (
      lib.mapAttrsToList (n: u: "${u.unit}/${n}") (named ".*\\.service" config.systemd.units)
      ++ lib.mapAttrsToList (_: f: "${f.source}") (named "systemd/user/[^/]*\\.service" hm.xdg.configFile)
    ));
    askFirst = pkgs.runCommand "ask-first.json" {nativeBuildInputs = [pkgs.jq pkgs.python3];} ''
      python3 ${./agent-facts.py} ${services} |
        jq --slurpfile declared ${declared} '$declared[0] | .["what agents may do"] += $agents[0]' \
          --slurpfile agents /dev/stdin -n >$out
    '';

    # The jj the sessions use, so an upgrade and the smoke test ship together.
    jj = [hm.programs.jujutsu.package hm.programs.git.package];

    leakScan = pkgs.writeShellApplication {
      name = "leak-scan";
      runtimeInputs = with pkgs; [coreutils gitleaks gnused jq];
      text =
        ''
          claude=${hm.jl.claude.package}/bin/claude
          facts="${hm.home.homeDirectory}/obsidian/vault/chore/Personal facts.md"
          prompt=${./leak-scan.md}
        ''
        + builtins.readFile ./leak-scan.sh;
    };

    mkLive = {
      setup,
      programs,
      derivationArgs ? {},
    }:
      pkgs.writeShellApplication {
        name = "live";
        inherit derivationArgs;
        runtimeInputs = with pkgs; [coreutils findutils gnugrep gnused jq util-linux] ++ jj ++ programs;
        text = setup + builtins.readFile ./effects.sh + builtins.readFile ./live.sh;
      };
    smoke = mkLive {
      setup = builtins.readFile ./_smoke-fakes.sh;
      programs = [];
    };
    live = mkLive {
      setup = ''
        repo=${hm.home.homeDirectory}/dotfiles
        slug=jeanlucthumm/dotfiles
        state=${hm.xdg.stateHome}/live
        current=/run/current-system
        deployed=/nix/var/nix/profiles/system
        host=${config.networking.hostName}
      '';
      programs = with pkgs; [config.nix.package config.systemd.package deploy-rs gh leakScan openssh];
      derivationArgs.postCheck = ''
        PATH=${lib.makeBinPath jj}:$PATH bash ${./_smoke-test.sh} ${smoke}/bin/live
      '';
    };
  in {
    options.jl.askFirst = lib.mkOption {
      type = lib.types.attrsOf (lib.types.attrsOf lib.types.anything);
      default = {};
      description = ''
        Facts about this system that agents may not change without Jean-Luc's
        OK, by category and name. Only compared, never used.
      '';
    };

    config = {
      jl.askFirst = {
        "secrets and keys" = lib.mapAttrs (_: s: [(builtins.hashFile "sha256" s.file) s.path s.owner s.group s.mode]) config.age.secrets;

        "logins and network" =
          {
            inherit (config.security) sudo;
            inherit (config.networking) firewall;
            wrappers = lib.mapAttrs (_: w: [w.owner w.group w.permissions w.setuid w.setgid w.capabilities]) config.security.wrappers;
          }
          // lib.mapAttrs' (n: u:
            lib.nameValuePair "user ${n}" [u.uid u.group u.extraGroups u.openssh.authorizedKeys.keys u.hashedPassword u.hashedPasswordFile])
          (lib.filterAttrs (_: u: u.isNormalUser || u.uid == 0 || u.openssh.authorizedKeys.keys != [] || lib.elem "wheel" u.extraGroups) config.users.users)
          // lib.mapAttrs (_: e: "${e.source}") (named "(ssh|pam|polkit-1).*" config.environment.etc)
          // units "(sshd|nginx|tailscale).*";

        # Plus one per agent, read from its built scripts: agent-facts.py.
        "what agents may do" = {
          inherit (hm.jl.claude.settings) permissions hooks;
          nix = {inherit (config.nix.settings) trusted-users allowed-users substituters trusted-public-keys;};
          live = map (builtins.hashFile "sha256") [./live.nix ./live.sh ./effects.sh ./agent-facts.py ./leak-scan.sh ./leak-scan.md];
        };

        "backups and data" =
          {
            swap = map (s: s.device) config.swapDevices;
            fileSystems = lib.mapAttrs (_: f: [f.device f.fsType f.options]) config.fileSystems;
            syncthing = hm.services.syncthing.settings;
          }
          // units "(.*-backup|.*-autocommit|sanoid|syncoid|zfs-).*";

        "versions" =
          lib.mapAttrs (_: i: i.narHash or "") (removeAttrs inputs ["self"])
          // lib.mapAttrs' (n: c: lib.nameValuePair "container ${n}" c.image) config.virtualisation.oci-containers.containers;
      };

      system.systemBuilderCommands = "ln -s ${askFirst} $out/ask-first.json";

      home-manager.users.${user} = {
        home.packages = [live leakScan];

        # Exact commands: `--ok` stays behind the usual permission check.
        jl.claude.settings.permissions.allow = [
          "Bash(live up)"
          "Bash(live land)"
          "Bash(live drop)"
          "Bash(live sync)"
          "Bash(live status)"
        ];

        # What `live` makes stays on this machine, even under
        # `jj git push --all`.
        programs.jujutsu.settings.git.private-commits = ''description(substring:"live-tag: ")'';
      };
    };
  };
}
