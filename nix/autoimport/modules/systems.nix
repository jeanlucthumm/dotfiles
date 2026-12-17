# The systems this flake publishes `perSystem` outputs for (`nix build .#lim`).
# Hosts don't depend on it: they reach packages through `withSystem`, which
# works for any system.
{
  systems = ["x86_64-linux" "aarch64-darwin"];
}
