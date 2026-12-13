fp: {
  flake.darwinConfigurations."macbook" = fp.inputs.nix-darwin.lib.darwinSystem {
    modules = with fp.config.flake.modules.darwin; [
      base
      agents
      dev
      graphical
      secrets
      syncthing
      theme
      {
        networking.hostName = "macbook";
        jl.system = "aarch64-darwin";

        users.users.jeanluc.openssh.authorizedKeys.keys = with fp.config.flake.pubkeys; [
          phone
        ];
        theme = {
          name = "rose-pine";
          darkMode = false;
        };
        system.stateVersion = 4;
        system.primaryUser = "jeanluc";

        programs._1password.enable = true;

        home-manager.users.jeanluc.imports = [
          {
            age.identityPaths = [
              ./_host-specific/macbook/yubikey-identity.txt
            ];

            home.stateVersion = "24.05";
          }
        ];
      }
    ];
  };
}
