# Tappable links that open an app on the phone: a note in Obsidian, or a call
# recorded with Granola. URL shapes are at the top of _server.py. Links already
# sent point at this port and these paths, so keep both working.
#
# Logs: journalctl -u phone-links.
{
  flake.modules.nixos.homeServer = {pkgs, ...}: {
    systemd.services.phone-links = {
      description = "Links that open apps on the phone";
      wantedBy = ["multi-user.target"];
      serviceConfig = {
        ExecStart = "${pkgs.python3}/bin/python3 -I ${./_server.py}";
        Restart = "on-failure";
        RestartSec = 5;

        # Tailscale's range only. The firewall already keeps the LAN off this
        # port; this holds even if someone opens it.
        IPAddressDeny = "any";
        IPAddressAllow = "100.64.0.0/10";

        DynamicUser = true;
        ProtectHome = true;
        RestrictAddressFamilies = "AF_INET";
      };
    };
  };
}
