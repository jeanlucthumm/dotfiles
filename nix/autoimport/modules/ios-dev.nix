# iOS development for the server's agents: `ios run`, `ios press`, `ios ship`.
#
# The Mac Mini builds and runs simulators; agents stay on the server and reach it
# over ssh through one command, `ios`. Everything on the Mac happens as `iosdev`,
# a user made for this: no sudo, no Apple account, and no way to read the home of
# the Mac's owner. A build runs whatever code is in the project, so that user is
# the wall, not the ssh key. The wall has to hold on localhost too, hence the
# Syncthing setting below.
#
# By hand, once:
#   1. Xcode from the App Store, then `ios-dev-setup` as an admin.
#   2. For `ios ship`: an App Store Connect team key (Admin, so it can register
#      new apps and sign in Apple's cloud) in the "Server" 1Password vault as an
#      API Credential item "app-store-connect": the .p8 text as the credential,
#      plus fields key-id, issuer-id and team-id. The key is read per upload and
#      never kept on the Mac.
#   3. Per app: "New App" in App Store Connect. Apple's API can't do that one.
#
# _ios-dev/test/loop.sh is the test, run on GitHub's Macs by
# .github/workflows/ios-dev.yml.
fp @ {withSystem, ...}: let
  user = "iosdev";
  id = 610;
  files = ./_ios-dev;
in {
  flake.modules.darwin.iosDev = {
    config,
    pkgs,
    ...
  }: {
    users.knownUsers = [user];
    users.knownGroups = [user];
    # Its own group: `staff`, the default, can look into other users' homes.
    users.groups.${user}.gid = id;
    users.users.${user} = {
      uid = id;
      gid = id;
      home = "/Users/${user}";
      createHome = true;
      shell = "/bin/zsh";
      openssh.authorizedKeys.keys = [
        ''restrict,from="100.64.0.0/10,fd7a:115c:a1e0::/48" ${fp.config.flake.pubkeys.server.ssh}''
      ];
    };

    # On a port, every local user could open Syncthing's page and so reach the
    # synced folders. A socket inside the home keeps it to its owner. To see it:
    #   ssh -L 8384:/Users/jeanluc/.syncthing-gui.sock macmini
    home-manager.users.jeanluc.services.syncthing.guiAddress = "/Users/jeanluc/.syncthing-gui.sock";

    environment.systemPackages = [
      (withSystem config.jl.system ({config, ...}: config.packages.agent-device))
      pkgs.xcodegen
      pkgs.jq
      (pkgs.writeShellApplication {
        name = "ios-dev-setup";
        text = ''
          sudo xcode-select -s /Applications/Xcode.app
          sudo xcodebuild -license accept
          sudo xcodebuild -runFirstLaunch
          sudo xcodebuild -downloadPlatform iOS
          sudo -iu ${user} /bin/bash -s doctor <${files}/host.sh
        '';
      })
    ];

    launchd.daemons.ios-dev-clean = {
      command = "/bin/bash ${files}/host.sh clean";
      serviceConfig = {
        UserName = user;
        EnvironmentVariables.HOME = "/Users/${user}";
        StartCalendarInterval = [
          {
            Hour = 4;
            Minute = 30;
          }
        ];
      };
    };
  };

  # On the server only, like get-key: that is where the key and the agents are.
  flake.modules.nixos.homeServer = {
    programs.ssh.knownHosts.macmini.publicKey = fp.config.flake.pubkeys.macmini.hostKey;

    home-manager.users.jeanluc = {pkgs, ...}: {
      home.packages = [
        (pkgs.writeShellApplication {
          name = "ios";
          runtimeInputs = with pkgs; [coreutils findutils gnugrep gnused gnutar openssh];
          text =
            ''
              files=${files}
              mac=''${IOS_MAC:-${user}@macmini}
            ''
            + builtins.readFile ./_ios-dev/ios.sh;
        })
      ];
    };
  };
}
