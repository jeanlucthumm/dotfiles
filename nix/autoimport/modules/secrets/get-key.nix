# API keys for the server's agents, from 1Password: `get-key exa`.
#
# A 1Password service account with read-only access to one vault ("Server")
# is the only credential on the box; its token is the agenix secret below.
# Keys themselves live in the vault, so a new key is an item added from the
# phone, with no deploy and no restart.
#
# get-key fetches on first use and caches in $XDG_RUNTIME_DIR (tmpfs, 0700,
# per user) for a day. Fetching at unit start would mean restarting the
# long-lived rc units on every new key, and the Families plan allows 1,000
# reads a day for the whole account (one `op read` by name costs 3).
#
# Only jeanluc can read the token, so only his sessions (rc units, hubs,
# chores) get keys. The service account's vault access can't be changed
# after creation; a second vault means a new service account.
_: {
  flake.modules.nixos.homeServer = {config, ...}: let
    tokenFile = config.age.secrets.op-service-account.path;
  in {
    age.secrets.op-service-account = {
      file = ./_age/op-service-account.age;
      owner = "jeanluc";
    };

    home-manager.users.jeanluc = {pkgs, ...}: {
      home.packages = [
        (pkgs.writeShellApplication {
          name = "get-key";
          runtimeInputs = with pkgs; [_1password-cli coreutils jq];
          text =
            ''
              token_file=${tokenFile}
              vault=Server
            ''
            + builtins.readFile ./get-key.sh;
        })
      ];
    };
  };
}
