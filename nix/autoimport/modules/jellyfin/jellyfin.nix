# Jellyfin beside Plex (torrenting.nix), on the same folders and `media` group.
# Free to watch away from home, over Tailscale. Libraries and users are set up
# in its web UI; that state lives in /var/lib/jellyfin (backed up in
# storage/backups.nix).
#
# VM test, by hand: nix build --impure -L -f _vm-test.nix
{
  flake.modules.nixos.homeServer = {
    services.jellyfin = {
      enable = true;
      group = "media";
      # The Ryzen's Radeon 680M through Mesa's VA-API driver. Codecs are what
      # `vainfo` lists on it: no MPEG-2 or VC-1. Applied on the first start
      # only; after that the dashboard owns them. (forceEncodingConfig would
      # leave a backup file at every restart, since Jellyfin rewrites them.)
      hardwareAcceleration = {
        enable = true;
        type = "vaapi";
        device = "/dev/dri/renderD128";
      };
      transcoding = {
        enableHardwareEncoding = true;
        hardwareEncodingCodecs.hevc = true;
        hardwareDecodingCodecs = {
          h264 = true;
          hevc = true;
          hevc10bit = true;
          vp9 = true;
          av1 = true;
        };
      };
    };
    # Puts the VA-API driver in /run/opengl-driver.
    hardware.graphics.enable = true;

    systemd.services.jellyfin = {
      # Plex reads the same folders, so Jellyfin only reads them. Libraries
      # must not save artwork, .nfo files or subtitles next to the media:
      # those writes fail.
      serviceConfig.ReadOnlyPaths = ["/srv/media"];
      # The pool is unlocked by hand after a boot (~/zfs.sh restarts this).
      # Until then, an empty /srv/media would look like a deleted library.
      unitConfig.ConditionPathIsMountPoint = "/srv/media";
    };

    # 8096 stays out of allowedTCPPorts, so the firewall keeps it off the LAN.
    # tailscaled accepts all tailnet traffic ahead of the NixOS firewall.
  };
}
