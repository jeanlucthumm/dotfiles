{
  description = "Jean-Luc Thumm normal systems configuration";

  # Pin nixpkgs for every imput to avoid multiple evaluations.
  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixpkgs-unstable";

    agenix = {
      url = "github:ryantm/agenix";
      inputs.nixpkgs.follows = "nixpkgs";
    };
    home-manager = {
      url = "github:nix-community/home-manager";
      inputs.nixpkgs.follows = "nixpkgs";
    };
    stylix = {
      url = "github:danth/stylix";
      inputs.nixpkgs.follows = "nixpkgs";
    };
    nix-darwin = {
      url = "github:lnl7/nix-darwin";
      inputs.nixpkgs.follows = "nixpkgs";
    };
    zen-browser = {
      url = "github:0xc000022070/zen-browser-flake";
      inputs.nixpkgs.follows = "nixpkgs";
    };
    niri = {
      url = "github:sodiboo/niri-flake";
      inputs.nixpkgs.follows = "nixpkgs";
    };
    disko = {
      url = "github:nix-community/disko";
      inputs.nixpkgs.follows = "nixpkgs";
    };
    deploy-rs = {
      url = "github:serokell/deploy-rs";
      inputs.nixpkgs.follows = "nixpkgs";
    };
    reddit-easy-post = {
      url = "github:jeanlucthumm/reddit-easy-post";
      inputs.nixpkgs.follows = "nixpkgs";
      inputs.pyproject-nix.follows = "pyproject-nix";
      inputs.uv2nix.follows = "uv2nix";
      inputs.pyproject-build-systems.follows = "pyproject-build-systems";
    };
    taskwarrior-enhanced = {
      url = "github:jeanlucthumm/taskwarrior-enhanced";
      inputs.nixpkgs.follows = "nixpkgs";
      inputs.pyproject-nix.follows = "pyproject-nix";
      inputs.uv2nix.follows = "uv2nix";
      inputs.pyproject-build-systems.follows = "pyproject-build-systems";
    };
    flake-parts = {
      url = "github:hercules-ci/flake-parts";
    };

    import-tree = {
      url = "github:vic/import-tree";
    };

    # Personal fork — switch to upstream once user isolation implemented
    nix-openclaw = {
      url = "github:jeanlucthumm/nix-openclaw/jeanluc-fixes";
      inputs.nixpkgs.follows = "nixpkgs";
      inputs.home-manager.follows = "home-manager";
    };

    # For making python overlays.
    pyproject-nix = {
      url = "github:pyproject-nix/pyproject.nix";
      inputs.nixpkgs.follows = "nixpkgs";
    };

    uv2nix = {
      url = "github:pyproject-nix/uv2nix";
      inputs.pyproject-nix.follows = "pyproject-nix";
      inputs.nixpkgs.follows = "nixpkgs";
    };

    pyproject-build-systems = {
      url = "github:pyproject-nix/build-system-pkgs";
      inputs.pyproject-nix.follows = "pyproject-nix";
      inputs.uv2nix.follows = "uv2nix";
      inputs.nixpkgs.follows = "nixpkgs";
    };

    claude-code = {
      url = "github:sadjow/claude-code-nix";
      inputs.nixpkgs.follows = "nixpkgs";
    };

    # Personal fork branch — switch to upstream if the flake PR lands
    terminal-browser = {
      url = "github:jeanlucthumm/terminal-browser/nix-flake";
      inputs.nixpkgs.follows = "nixpkgs";
    };

    # Installs Homebrew itself; nix-darwin's `homebrew` module only drives it.
    nix-homebrew.url = "github:zhaofengli/nix-homebrew";

    # Separate pin for the desktop's AI lab (autoimport/modules/ailab.nix).
    # Deliberately does not follow `nixpkgs`: ROCm PyTorch is only in the binary
    # cache at some revisions and takes hours to compile at the others, so a
    # system update must not be able to move it.
    nixpkgs-ailab.url = "github:NixOS/nixpkgs/9ac0edc06bfb33e6c0000be79d98ef8d89e26503";

    # Source of the NixOS wrappers module only (autoimport/modules/security.nix),
    # slightly newer than `nixpkgs`.
    # TODO: remove both once `nixpkgs` is bumped past this revision.
    nixpkgs-wrappers = {
      url = "github:NixOS/nixpkgs/4291810955bda270551e82d461480abf4aa7bc01";
      flake = false;
    };
  };

  outputs = inputs: let
    config = {inherit inputs;};
    modules = inputs.import-tree ./autoimport;
  in
    inputs.flake-parts.lib.mkFlake config modules;
}
