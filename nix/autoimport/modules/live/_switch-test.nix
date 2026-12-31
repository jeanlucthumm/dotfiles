# VM test of the trial switch in effects.sh: one switch for every kind of
# change, going back when a unit fails or dies later, and what a reboot does.
#
#   nix build --impure -L -f _switch-test.nix
let
  f = builtins.getFlake (toString ../../..);
  pkgs = f.inputs.nixpkgs.legacyPackages.x86_64-linux;
  switch = pkgs.writeShellScriptBin "switch" ''
    set -euo pipefail
    current=/run/current-system
    ${builtins.readFile ./effects.sh}
    switch_system "$1"
  '';
  # Starts fine, then dies: the switch itself reports success.
  dies = "${pkgs.bash}/bin/bash -c 'sleep 1; exit 1'";
in
  pkgs.testers.runNixOSTest {
    name = "live-switch";
    nodes.machine = {lib, ...}: {
      imports = [f.inputs.home-manager.nixosModules.home-manager];
      environment.systemPackages = [switch];
      environment.etc.page.text = lib.mkDefault "page 1";
      security.sudo.wheelNeedsPassword = false;
      users.users.u = {
        isNormalUser = true;
        uid = 1000;
        extraGroups = ["wheel"];
        linger = true;
      };
      home-manager = {
        useGlobalPkgs = true;
        useUserPackages = true;
        users.u = {
          home.stateVersion = "24.05";
          xdg.configFile.shell.text = lib.mkDefault "shell 1";
        };
      };
      systemd.services = {
        bystander = {
          wantedBy = ["multi-user.target"];
          serviceConfig.ExecStart = "${pkgs.coreutils}/bin/sleep infinity";
        };
        web = {
          wantedBy = ["multi-user.target"];
          serviceConfig = {
            ExecStart = lib.mkDefault "${pkgs.coreutils}/bin/sleep 1001";
            Restart = "on-failure";
            RestartSec = 5;
          };
        };
      };
      specialisation = {
        all.configuration = {
          environment.etc.page.text = "page 2";
          home-manager.users.u = {
            home.packages = [pkgs.hello];
            xdg.configFile.shell.text = "shell 2";
          };
          boot.kernel.sysctl."vm.swappiness" = 11;
          systemd.services.web.serviceConfig.ExecStart = "${pkgs.coreutils}/bin/sleep 1002";
        };
        fails.configuration.systemd.services.web.serviceConfig = {
          Type = "oneshot";
          ExecStart = "${pkgs.coreutils}/bin/false";
          Restart = lib.mkForce "no";
        };
        dies.configuration.systemd.services.web.serviceConfig.ExecStart = dies;
      };
    };
    testScript = ''
      deployed = {
          "cat /etc/page": "page 1",
          "cat /home/u/.config/shell": "shell 1",
          "ls /etc/profiles/per-user/u/bin | grep -cx hello || true": "0",
          "cat /proc/sys/vm/swappiness": "60",
          "systemctl show web -p ExecStart --value | grep -o 'sleep 100.'": "sleep 1001",
      }
      live = dict(zip(deployed, ["page 2", "shell 2", "1", "11", "sleep 1002"]))

      def runs(want):
          for command, value in want.items():
              got = machine.succeed(command).strip()
              assert got == value, f"{command}: {got!r}, expected {value!r}"
          machine.succeed("systemctl is-active web")

      def booted():
          machine.wait_for_unit("multi-user.target")
          machine.wait_for_unit("home-manager-u.service")

      pid = "systemctl show bystander -p MainPID --value"
      switch = "su - u -c 'XDG_RUNTIME_DIR=/run/user/1000 switch /run/booted-system/specialisation/%s'"

      booted()
      runs(deployed)
      before = machine.succeed(pid)
      machine.succeed(switch % "all")
      runs(live)
      assert machine.succeed(pid) == before, "restarted a service that didn't change"

      for broken in "fails", "dies":
          with subtest(f"a unit that {broken}"):
              machine.fail(switch % broken)
              runs(live)

      machine.shutdown()
      booted()
      runs(deployed)
    '';
  }
