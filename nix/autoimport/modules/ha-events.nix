# Home Assistant events to agent sessions, one way.
#
# An HA shell_command appends one JSON line per event (awake, bed, arrive /
# leave home, work and gym, Apple TV on / off) to a file here; the ha-events
# mod in a Claude session follows the file and turns each line into a turn.
# The line format and the mod live in claude/_ha-events-mod; the automations
# that emit are in HA's own automations.yaml.
#
# No port and no HA token: the agent only reads a file that root writes.
{
  flake.modules.nixos.homeServer = {
    lib,
    pkgs,
    ...
  }: let
    dir = "/run/ha-events";
  in {
    # Who may read the events. HA's container runs as root and writes.
    users.groups.ha-events.members = ["claude-agent"];

    # /run is tmpfs: an event is only worth delivering for minutes, so a
    # reboot wiping the file loses nothing and it never grows for long.
    # setgid, so a file HA re-creates keeps the group.
    systemd.tmpfiles.rules = [
      "d ${dir} 2750 root ha-events -"
      "f ${dir}/events.jsonl 0640 root ha-events -"
    ];

    virtualisation.oci-containers.containers.homeassistant.volumes = ["${dir}:/events"];

    # podman refuses a bind mount whose source is missing, and activation
    # doesn't order the container's restart after the tmpfiles rules above.
    systemd.services.podman-homeassistant.preStart =
      lib.mkBefore "${pkgs.systemd}/bin/systemd-tmpfiles --create --prefix=${dir}";
  };
}
