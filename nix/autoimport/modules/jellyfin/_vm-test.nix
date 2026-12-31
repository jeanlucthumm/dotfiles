# VM test of jellyfin.nix and its backup: it waits for the pool, scans a
# library without writing to the media, stays off the LAN, and the backup
# holds a sound database.
#
#   nix build --impure -L -f _vm-test.nix
let
  f = builtins.getFlake (toString ../../..);
  pkgs = f.inputs.nixpkgs.legacyPackages.x86_64-linux;
  backup = f.nixosConfigurations.server.config.systemd.services.jellyfin-backup;
  movie = pkgs.runCommand "movie" {nativeBuildInputs = [pkgs.ffmpeg-headless];} ''
    mkdir $out
    ffmpeg -f lavfi -i testsrc=duration=3:size=320x240:rate=10 -c:v libx264 -pix_fmt yuv420p $out/Big.Buck.Bunny.2008.mp4
  '';
in
  pkgs.testers.runNixOSTest {
    name = "jellyfin";
    nodes = {
      server = {
        imports = [(import ./jellyfin.nix).flake.modules.nixos.homeServer];
        virtualisation = {
          memorySize = 2048;
          diskSize = 4096; # Jellyfin refuses to start with under 2 GiB free
        };
        users.groups.media = {};
        systemd.tmpfiles.rules = [
          "d /srv/media 0755 root root -"
          "d /srv/backups/jellyfin 0700 root root -"
        ];
        systemd.services.jellyfin-backup = {inherit (backup) path script serviceConfig;};
        environment.systemPackages = [pkgs.sqlite pkgs.jq];
      };
      lan = {};
    };
    testScript = ''
      import json

      start_all()
      api = "http://localhost:8096"
      auth = 'Authorization: MediaBrowser Client="vm", Device="vm", DeviceId="vm", Version="1"'

      def cmd(method, path, body=None, token=None):
          h = auth + (f', Token="{token}"' if token else "")
          data = f"-H 'Content-Type: application/json' -d '{json.dumps(body)}'" if body is not None else ""
          return f"curl -sf -X {method} -H '{h}' {data} '{api}{path}'"

      with subtest("waits for the pool to be mounted"):
          server.wait_for_unit("multi-user.target")
          server.succeed("test $(systemctl show -P ActiveState jellyfin) = inactive")
          server.succeed("test $(systemctl show -P ConditionResult jellyfin) = no")
          server.succeed(
              "mount -t tmpfs media /srv/media",
              "install -d -m 2775 -g media /srv/media/movies",
              "cp -r ${movie} /srv/media/movies/Big.Buck.Bunny.2008",
              "systemctl restart jellyfin",
          )
          server.wait_for_unit("jellyfin.service")
          server.wait_until_succeeds("curl -sf localhost:8096/health | grep -q Healthy", timeout=120)

      with subtest("first-run setup and a library over the API"):
          server.succeed(cmd("POST", "/Startup/Configuration", {"UICulture": "en-US", "MetadataCountryCode": "US", "PreferredMetadataLanguage": "en"}))
          server.succeed(cmd("GET", "/Startup/User"))
          server.succeed(cmd("POST", "/Startup/User", {"Name": "test", "Password": "test"}))
          server.succeed(cmd("POST", "/Startup/Complete"))
          token = json.loads(server.succeed(cmd("POST", "/Users/AuthenticateByName", {"Username": "test", "Pw": "test"})))["AccessToken"]
          # Asks for .nfo files and artwork next to the media: the read-only mount must stop them.
          server.succeed(cmd("POST", "/Library/VirtualFolders?name=Movies&collectionType=movies&refreshLibrary=true",
              {"LibraryOptions": {"SaveLocalMetadata": True, "MetadataSavers": ["Nfo"], "PathInfos": [{"Path": "/srv/media/movies"}]}}, token))
          server.wait_until_succeeds(
              cmd("GET", "/Items?Recursive=true&IncludeItemTypes=Movie", token=token) + " | jq -e '.TotalRecordCount == 1'",
              timeout=180)

      with subtest("media folders are read-only to Jellyfin"):
          server.succeed("test $(find /srv/media | wc -l) = 4")
          pid = server.succeed("systemctl show -P MainPID jellyfin").strip()
          server.fail(f"nsenter -t {pid} -m -- touch /srv/media/movies/probe")
          server.succeed("systemctl is-active jellyfin")

      with subtest("off the LAN"):
          lan.fail("curl -sf --max-time 10 http://server:8096/health")

      with subtest("backup holds the database, without artwork or logs"):
          server.succeed("systemctl start jellyfin-backup")
          server.succeed("test \"$(sqlite3 /srv/backups/jellyfin/data/jellyfin.db 'PRAGMA integrity_check')\" = ok")
          server.succeed("sqlite3 /srv/backups/jellyfin/data/jellyfin.db 'select Username from Users' | grep -qx test")
          server.succeed("test -d /srv/backups/jellyfin/config -a -d /srv/backups/jellyfin/root")
          server.fail("test -e /srv/backups/jellyfin/metadata -o -e /srv/backups/jellyfin/log")
    '';
  }
