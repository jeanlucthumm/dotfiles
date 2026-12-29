{
  # Desktop YubiKey lost 2026-11-11. Its age/fido2 keys are kept here for easy
  # re-adding if found, but nothing references them. Don't authorize them anywhere.
  desktop = {
    ssh = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIP66W+zH1wVKLB/fXdWF5VIHR5ggphdRMtWzd26uL7I3";
    # TODO: at cutover, agenix-rules.nix switches from desktop.ssh to desktop.age
    age = "age1yubikey1qghw2ekp6tcdxfjd6f43pz5dzwd3v6vlvpha38edtmw78ampyeglznchv5m";
    fido2 = {
      signing = "sk-ssh-ed25519@openssh.com AAAAGnNrLXNzaC1lZDI1NTE5QG9wZW5zc2guY29tAAAAIJEk+rWWR5oECawCCbJ6o4PQGFFztMKVJhTQcY8cIodlAAAAD3NzaDpnaXQtc2lnbmluZw== desktop-git-signing";
      auth = "sk-ssh-ed25519@openssh.com AAAAGnNrLXNzaC1lZDI1NTE5QG9wZW5zc2guY29tAAAAICh5QifgMvLbp0kG2l/0VCqolwMcZHa55MouJVb+oZLKAAAACHNzaDphdXRo desktop-ssh-auth";
    };
  };

  macbook = {
    ssh = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIPKSY9ngqsMwi97aC1GM6gTnChfUl22aXzE9wzt0TXJB";
    hostKey = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAILpMgsGP6xrS6XhcOufPajoYFmQdkOjG2Oe+AVGijQP1 macbook-host";
    age = "age1yubikey1qgnp293pa8mn6l8kls4scm88t73mf5cy5vc5g6e2mpk3wj5shvl5vm72q8y";
    fido2 = {
      signing = "sk-ssh-ed25519@openssh.com AAAAGnNrLXNzaC1lZDI1NTE5QG9wZW5zc2guY29tAAAAIIxoTw4UrTzsJCeIHFzRWvMQzwwmA8/X8ir125XZZhQLAAAAD3NzaDpnaXQtc2lnbmluZw== macbook-git-signing";
      auth = "sk-ssh-ed25519@openssh.com AAAAGnNrLXNzaC1lZDI1NTE5QG9wZW5zc2guY29tAAAAIKJOM+JH6oDE9i78P8vN652sCfQxO3j8LbgA1APCkTsKAAAACHNzaDphdXRo macbook-ssh-auth";
    };
  };

  # Read over the tailnet on 2026-12-28; the LAN address gave the same key.
  macmini.hostKey = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAILGD1V8G0MuI05q1Q5V3Tm2j7rd+DbAj4JJbEpMzM9Vu";

  phone = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAILASMv9zSPwIF9ihPRdzHCZSgYec9P2PlVceItWMjhuO";
  server = {
    ssh = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIIXzzsAaXcrCbDTYz4Yhv7D9rpkqnxI3qmBimZcEW1Pi";
    hostKey = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIONIto/RwMxrIm36BQMy/yNIfAwGgCl+0WZfH3WfcCbl";
  };
}
