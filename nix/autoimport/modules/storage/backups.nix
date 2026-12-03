# Systemd services to backup critical data to ZFS pool
{
  flake.modules.nixos.homeServer = {pkgs, ...}: {
    environment.systemPackages = with pkgs; let
      restoreBackups = pkgs.writeShellScriptBin "restore-backups" (builtins.readFile ./restore.sh);
    in [
      rsync
      restoreBackups
      smartmontools # for disk health monitoring
      zfs # ZFS filesystem tools
    ];

    boot = {
      supportedFilesystems = ["zfs"];
      zfs.forceImportRoot = false;
    };

    # Sanoid automated snapshots
    services.sanoid = {
      enable = true;
      interval = "*-*-* 14:15:00"; # Afternoon, after backups

      templates = {
        # Template for critical data (backups)
        critical = {
          daily = 14; # 2 weeks of daily
          weekly = 4; # 1 month of weekly
        };

        # Template for large infrequent storage (media/games)
        storage = {
          daily = 7; # 1 week of daily
          weekly = 4; # 1 month of weekly
        };
      };

      datasets = {
        "tank/backups" = {
          useTemplate = ["critical"];
        };
        "tank/media" = {
          useTemplate = ["storage"];
        };
        "tank/games" = {
          useTemplate = ["storage"];
        };
        # Skip tank/tmp - it's temporary data
      };
    };

    # Home directory backup
    systemd.services.home-backup = {
      description = "Backup home directory to ZFS pool";
      serviceConfig = {
        Type = "oneshot";
        User = "root";
        ExecStart = "${pkgs.rsync}/bin/rsync -av --delete --include '/.ssh/' --include '/.ssh/**' --include '/.gnupg/' --include '/.gnupg/**' --exclude '/.*' --exclude 'restore.sh' --exclude '.cache' --exclude '.npm' --exclude '.nix-defexpr' --exclude '.nix-profile' --exclude '.nix-channels' /home/jeanluc/ /srv/backups/home/";
      };
    };

    systemd.timers.home-backup = {
      description = "Weekly home directory backup";
      wantedBy = ["timers.target"];
      timerConfig = {
        OnCalendar = "Sun *-*-* 14:00:00";
        Persistent = true;
      };
    };

    # Obsidian vault, including the server-local git history that
    # obsidian-vault.nix accumulates. Runs before sanoid's 14:15 snapshot.
    systemd.services.vault-backup = {
      description = "Backup Obsidian vault to ZFS pool";
      serviceConfig = {
        Type = "oneshot";
        User = "jeanluc";
        Group = "users";
        ExecStart = "${pkgs.rsync}/bin/rsync -a --delete /home/jeanluc/obsidian/vault/ /srv/backups/vault/";
      };
    };

    systemd.timers.vault-backup = {
      description = "Nightly Obsidian vault backup";
      wantedBy = ["timers.target"];
      timerConfig = {
        OnCalendar = "*-*-* 14:00:00";
        Persistent = true;
      };
    };

    # ~/data: personal data that lives only on the server (no repo, no other
    # copy). Runs before sanoid's 14:15 snapshot, like the vault.
    systemd.services.data-backup = {
      description = "Backup ~/data to ZFS pool";
      serviceConfig = {
        Type = "oneshot";
        User = "jeanluc";
        Group = "users";
        ExecStart = "${pkgs.rsync}/bin/rsync -a --delete /home/jeanluc/data/ /srv/backups/data/";
      };
    };

    systemd.timers.data-backup = {
      description = "Nightly ~/data backup";
      wantedBy = ["timers.target"];
      timerConfig = {
        OnCalendar = "*-*-* 14:00:00";
        Persistent = true;
      };
    };

    # Home Assistant backup
    systemd.services.homeassistant-backup = {
      description = "Backup Home Assistant data to ZFS pool";
      serviceConfig = {
        Type = "oneshot";
        User = "root";
        ExecStart = "${pkgs.rsync}/bin/rsync -av --delete /var/lib/home-assistant/ /srv/backups/homeassistant/";
      };
    };

    systemd.timers.homeassistant-backup = {
      description = "Weekly Home Assistant backup";
      wantedBy = ["timers.target"];
      timerConfig = {
        OnCalendar = "Sun *-*-* 14:05:00";
        Persistent = true;
      };
    };

    # Plex database backup
    systemd.services.plex-backup = {
      description = "Backup Plex database to ZFS pool";
      serviceConfig = {
        Type = "oneshot";
        User = "root";
        ExecStart = "${pkgs.rsync}/bin/rsync -av --delete '/var/lib/plex/Plex Media Server/Plug-in Support/Databases/' /srv/backups/plex/";
      };
    };

    systemd.timers.plex-backup = {
      description = "Weekly Plex database backup";
      wantedBy = ["timers.target"];
      timerConfig = {
        OnCalendar = "Sun *-*-* 14:10:00";
        Persistent = true;
      };
    };

    # Openclaw data backup
    systemd.services.openclaw-backup = {
      description = "Backup Openclaw data to ZFS pool";
      serviceConfig = {
        Type = "oneshot";
        User = "root";
        ExecStart = "${pkgs.rsync}/bin/rsync -av --delete /var/lib/openclaw/ /srv/backups/openclaw/";
      };
    };

    systemd.timers.openclaw-backup = {
      description = "Daily Openclaw backup";
      wantedBy = ["timers.target"];
      timerConfig = {
        OnCalendar = "*-*-* 14:12:00";
        Persistent = true;
      };
    };

    # Ensure backup directories exist
    systemd.tmpfiles.rules = [
      "d /srv/backups/home 0755 jeanluc users -"
      "d /srv/backups/vault 0755 jeanluc users -"
      "d /srv/backups/data 0700 jeanluc users -"
      "d /srv/backups/homeassistant 0755 root root -"
      "d /srv/backups/plex 0755 root root -"
      "d /srv/backups/openclaw 0755 root root -"
    ];
  };
}
