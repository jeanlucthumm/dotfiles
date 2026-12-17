# Limrun CLI (`lim`): cloud iOS simulators, Android emulators, and macOS and
# Windows VMs, created and driven from the terminal. Coding agents are its main
# user (`lim skills install` teaches them the commands), so it ships with the
# agents role. Log in once per machine with `lim login`.
#
# The npm tarball ships prebuilt JavaScript but no lockfile, so
# _package-lock.json is generated from it with the devDependencies removed.
# To bump the version, regenerate the lockfile and both hashes:
#   tar -xzf lim-<version>.tgz && cd package
#   jq 'del(.devDependencies)' package.json > p && mv p package.json
#   npm install --package-lock-only --ignore-scripts --registry=https://registry.npmjs.org/
#   nix run nixpkgs#prefetch-npm-deps -- package-lock.json   # npmDepsHash
{withSystem, ...}: {
  perSystem = {
    pkgs,
    lib,
    ...
  }: {
    packages.lim = pkgs.buildNpmPackage (finalAttrs: {
      pname = "lim";
      version = "0.84.0";

      src = pkgs.fetchurl {
        url = "https://registry.npmjs.org/lim/-/lim-${finalAttrs.version}.tgz";
        hash = "sha256-f31ReLvQa2N9cuNZ0lP6Qdqyv9b6BgQxz+s3RW5rO38=";
      };

      # npm refuses a lockfile that disagrees with package.json, so drop the
      # devDependencies here too. The npm-deps fetcher runs this patch without
      # the package's build inputs, hence jq by store path.
      postPatch = ''
        ${lib.getExe pkgs.jq} 'del(.devDependencies)' package.json > package.json.new
        mv package.json.new package.json
        cp ${./_package-lock.json} package-lock.json
      '';

      npmDepsHash = "sha256-edOc/vfsvnU66sRuwa1r75BmGxaTkFNECBoYffiHLhA=";
      dontNpmBuild = true;

      # Usage telemetry stays off unless the environment turns it back on.
      makeWrapperArgs = ["--set-default" "LIM_DISABLE_TELEMETRY" "1"];

      doInstallCheck = true;
      nativeInstallCheckInputs = [pkgs.versionCheckHook];

      meta = {
        description = "CLI for Limrun cloud devices: iOS, Android, macOS and Windows";
        homepage = "https://github.com/limrun-inc/typescript-sdk";
        license = lib.licenses.asl20;
        mainProgram = "lim";
        platforms = lib.platforms.all;
      };
    });
  };

  flake.modules.homeManager.agents = {system, ...}: {
    home.packages = [(withSystem system ({config, ...}: config.packages.lim))];
  };
}
