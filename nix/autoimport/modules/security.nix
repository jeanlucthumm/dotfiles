# Crypto, auth, SSH, security, etc.
fp: {
  flake.modules.nixos.base = {
    lib,
    pkgs,
    ...
  }: {
    # See the `nixpkgs-wrappers` input in flake.nix.
    disabledModules = ["security/wrappers/default.nix"];
    imports = ["${fp.inputs.nixpkgs-wrappers}/nixos/modules/security/wrappers/default.nix"];
    # Pinned by rev, so a flake update would leave it behind.
    warnings =
      lib.optional (fp.inputs.nixpkgs.lastModified > fp.inputs.nixpkgs-wrappers.lastModified)
      "nixpkgs is now newer than nixpkgs-wrappers: drop that input and its override in security.nix";

    programs = {
      # Manages GPG keys for signing stuff like git commits
      gnupg.agent = {
        enable = true;
        # Use the CLI to provide key passwords
        pinentryPackage = pkgs.pinentry-tty;
        settings = {
          # Don't ask for password within given time
          default-cache-ttl = 14400;
          max-cache-ttl = 14400;
          # Prevent scdaemon from grabbing YubiKey CCID interface (conflicts with pcscd)
          # NB: = true renders as "disable-scdaemon true" which crashes gpg-agent.
          # Empty string renders as bare flag. See https://github.com/NixOS/nixpkgs/issues/488446
          disable-scdaemon = "";
        };
      };

      # Manages SSH keys so you can do `ssh-add`
      ssh.startAgent = true;
    };

    security = {
      # Privilege escalation for user programs
      polkit.enable = true;

      # Allow wheel group users to mount drives without password
      polkit.extraConfig = ''
        polkit.addRule(function(action, subject) {
          var YES = polkit.Result.YES;
          var permission = {
            "org.freedesktop.udisks2.filesystem-mount": YES,
            "org.freedesktop.udisks2.filesystem-mount-system": YES,
            "org.freedesktop.udisks2.eject-media": YES,
            "org.freedesktop.udisks2.power-off-drive": YES
          };
          if (subject.isInGroup("wheel")) {
            return permission[action.id];
          }
        });
      '';
    };
  };
}
