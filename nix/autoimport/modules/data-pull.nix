# Daily pull of personal data into ~/data at 11:00. What gets pulled, and how,
# lives in the private repo that owns the script, so this file stays generic.
# storage/backups.nix copies ~/data to the ZFS pool at 14:00.
#
# Manual run: systemctl --user start data-pull. Logs: journalctl --user -u data-pull.
_: {
  flake.modules.nixos.homeServer = {
    home-manager.users.jeanluc = {pkgs, ...}: {
      systemd.user.services.data-pull = {
        Unit.Description = "Pull personal data into ~/data";
        Service = {
          Type = "oneshot";
          ExecStart = "${pkgs.bash}/bin/bash %h/research-pipeline/scripts/pull-data";
        };
      };

      systemd.user.timers.data-pull = {
        Unit.Description = "Daily data pull at 11:00";
        Timer = {
          OnCalendar = "*-*-* 11:00:00";
          Persistent = true;
        };
        Install.WantedBy = ["timers.target"];
      };
    };
  };
}
