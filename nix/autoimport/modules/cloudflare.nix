# Agent access to Cloudflare: an account of its own with no payment method.
# Its infra is plain Terraform in infra/cloudflare/ at the repo root.
#
# Unlike GCP (gcp/gcp.nix), nothing is exported to every session: Cloudflare
# clients want the token itself in the environment, not a path to a key file.
# `with-cloudflare` fetches it from 1Password for one command.
_: {
  flake.modules.nixos.homeServer = {
    home-manager.users.jeanluc = {pkgs, ...}: {
      home.packages = with pkgs; [
        wrangler

        # get-key comes from PATH (secrets/get-key.nix).
        (writeShellApplication {
          name = "with-cloudflare";
          text = ''
            if [[ $# -eq 0 || $1 == -* ]]; then
              cat >&2 <<EOF
            Usage: with-cloudflare COMMAND [ARGS...]

            Runs COMMAND with the agents' Cloudflare credentials, e.g.
              with-cloudflare tofu plan
              with-cloudflare wrangler pages project list
            EOF
              exit 2
            fi

            CLOUDFLARE_API_TOKEN=$(get-key cloudflare)
            CLOUDFLARE_ACCOUNT_ID=$(get-key cloudflare/username)
            export CLOUDFLARE_API_TOKEN CLOUDFLARE_ACCOUNT_ID
            export TF_VAR_account_id=$CLOUDFLARE_ACCOUNT_ID
            export WRANGLER_SEND_METRICS=false
            exec "$@"
          '';
        })
      ];
    };
  };
}
