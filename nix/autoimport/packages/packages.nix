fp: {
  perSystem = {pkgs, ...}: {
    packages = {
      agent-device = pkgs.callPackage ./_derivations/agent-device.nix {};
      mcp-opennutrition = pkgs.callPackage ./_derivations/mcp-opennutrition.nix {};
      mcp-language-server = pkgs.callPackage ./_derivations/mcp-language-server.nix {};
      reddit-mcp-server = pkgs.callPackage ./_derivations/reddit-mcp-server.nix {};
      hex-cli = pkgs.callPackage ./_derivations/hex-cli.nix {};
      bt = pkgs.callPackage ./_derivations/bt.nix {};
      mcp-flutter = pkgs.callPackage ./_derivations/mcp-flutter.nix {};
      notify = pkgs.callPackage ./_derivations/notify.nix {};
      review-pr = pkgs.callPackage ./_derivations/review-pr.nix {};
      tinfoil-proxy = pkgs.callPackage ./_derivations/tinfoil-proxy.nix {};
    };
  };
}
