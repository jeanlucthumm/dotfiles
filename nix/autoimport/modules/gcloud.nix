# Google Cloud CLI (gcloud, gsutil, bq) for the dev role.
#
# Exactly one google-cloud-sdk may land in home.packages: two builds collide
# on bin/gcloud in buildEnv. So extra components are a merge point, and other
# files (the private repo) add to `jl.gcloud.components` instead of
# installing their own SDK. The components carry no top-level bin, so
# withExtraComponents is the only way to get them on PATH.
#
#   jl.gcloud.components = [pkgs.google-cloud-sdk.components.gke-gcloud-auth-plugin];
{
  flake.modules.homeManager.dev = {
    config,
    lib,
    pkgs,
    ...
  }: {
    options.jl.gcloud.components = lib.mkOption {
      type = lib.types.listOf lib.types.package;
      default = [];
      description = "Extra google-cloud-sdk components bundled into the one installed SDK.";
    };

    config.home.packages = [
      (pkgs.google-cloud-sdk.withExtraComponents config.jl.gcloud.components)
    ];
  };
}
