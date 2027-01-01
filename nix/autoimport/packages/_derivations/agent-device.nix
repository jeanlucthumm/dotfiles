{
  lib,
  stdenvNoCC,
  fetchurl,
  makeWrapper,
  nodejs,
}:
# The npm tarball is already built and has no dependencies.
stdenvNoCC.mkDerivation (finalAttrs: {
  pname = "agent-device";
  version = "0.22.21";

  src = fetchurl {
    url = "https://registry.npmjs.org/agent-device/-/agent-device-${finalAttrs.version}.tgz";
    hash = "sha256-1D9zi372Hgj6NLvkZCIxDLymDoX2hRKkwOP6Gz2YsXg=";
  };

  nativeBuildInputs = [makeWrapper];
  # It ships signed macOS helpers; touching them breaks the signatures.
  dontFixup = true;

  installPhase = ''
    runHook preInstall
    mkdir -p $out/lib/agent-device
    cp -r . $out/lib/agent-device
    makeWrapper ${lib.getExe nodejs} $out/bin/agent-device \
      --add-flags $out/lib/agent-device/bin/agent-device.mjs
    runHook postInstall
  '';

  meta = {
    description = "Lets agents read and touch apps on iOS simulators and other devices";
    homepage = "https://agent-device.dev";
    license = lib.licenses.mit;
    mainProgram = "agent-device";
  };
})
