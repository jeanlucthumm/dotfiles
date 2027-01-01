# CLAUDE.md

@CLAUDE-HOST.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Repository Overview

NixOS/nix-darwin/Home Manager flake managing every machine I own. Built on
**flake-parts** + **import-tree**: `flake.nix` is a stub, and everything under
`autoimport/` is loaded automatically as a flake-parts module.

See [`autoimport/README.md`](autoimport/README.md) for the authoritative
architecture notes — it is maintained alongside the code, this file is the
orientation layer.

## Architecture

### Directory structure

Everything real lives under `autoimport/`. Each file contributes to flake-parts
options; there is no central list of imports to update.

- **`autoimport/modules/`** — the meat. Reusable modules, grouped by topic
  (`cli.nix`, `graphical/`, `secrets/`, `storage/`, ...).
- **`autoimport/modules/hosts/`** — one file per machine, wiring role modules together.
- **`autoimport/packages/`** — custom derivations.
- **`autoimport/templates/`** — `nix flake init` templates.

**Directories and files prefixed with `_` are skipped by import-tree.** That is
how non-module data is stored next to modules: `_host-specific/` (hardware
configs, disko layouts), `_age/` (encrypted secrets), `_derivations/`,
`_pubkeys.nix`. If you add a file that is *not* a flake-parts module, it must be
`_`-prefixed or it will be imported and fail.

`_` is for data, not logic. Don't write a helper as `_foo/default.nix` and
`import` it by path from another module: that hides an edge the option system
can't see. Shared logic is a normal module contributing to an option (see
"Roles select, options carry data").

### Module classes

Modules are published under `flake.modules.<class>.<name>` and merged across
files — many files can contribute to the same module name.

- `generic` — shared between NixOS and Darwin
- `nixos`, `darwin` — system-level
- `homeManager` — user-level

Current NixOS roles: `base`, `agents`, `dev`, `graphical`, `homeServer`, `secrets`,
`syncthing`, `theme`, `amdGpu`, `ailab`.

Use `jlib.mkHomeManager { generic, nixos, darwin }` for Home Manager modules that
need per-platform branches — it does conditional imports via the `system`
specialArg, because `imports` cannot depend on `config`/`pkgs`.

### Roles select, options carry data

The dendritic pattern. A file is one narrow feature. A role is wide and says
what kind of machine this is: `base` every machine, `agents` runs coding
agents, `dev` a human develops here (always with `agents`), `graphical` has a
screen. Many files merge into one role, and a host gets everything in the roles
it lists. The NixOS reflex of `options.foo.enable` plus `mkIf` is wrong here.

- A feature goes in the widest role it naturally belongs to and is on for every
  host with that role. Ask what the feature is, not which hosts run it today.
- A file `foo.nix` is no reason for a role `foo`. A new role is the last
  resort, for a feature no existing role fits (`syncthing`: macmini runs it
  with only `base`).
- Hosts differ by data, never by an `enable` option. An option is a value a
  host supplies (`jl.system`, `jl.claude.rc.dirs`) or a merge point several
  files add to (`jl.overlays`, `jl.claude.settings`, `jl.stableExe`). (`opt-*`
  modules mirror upstream's shape and are exempt.)
- Declare it in the feature's file, in the evaluation that consumes it. There
  are three: flake-parts (file top level, `jl.overlays`), system (`jl.system`),
  Home Manager (the rest).
- `jl.` only marks an option as declared in this repo. It is not a module.
- No option whose default nobody overrides. Use a `let`.

### Invariants

- Every host must declare `jl.system`.
- Never set `nixpkgs.overlays`/`nixpkgs.config` in a host or module. NixOS configs
  import `readOnlyPkgs`, and `pkgs` comes from the central flake-parts registry via
  `withSystem` (see `autoimport/modules/pkgs-override.nix`). To add an overlay,
  append it to the flake-parts option `jl.overlays` from any file (see
  `sign-stable.nix`).
- All Home Manager modules get the `system` specialArg for use with `withSystem`.
- No leaking of work info in this repo. It is public.

### Hosts

| Host | Kind | Notes |
| --- | --- | --- |
| `desktop` | NixOS, x86_64 | Full graphical workstation (niri/hyprland), YubiKey-gated secrets |
| `server` | NixOS, x86_64 | Headless 24/7 `homeServer` + `agents`, deployed with deploy-rs |
| `server-mini` | NixOS, x86_64 | Second small server |
| `iso` | NixOS, x86_64 | Bootstrap installer ISO for nixos-anywhere |
| `macbook` | nix-darwin, aarch64 | Personal laptop |
| `macmini` | nix-darwin, aarch64 | Headless iCloud/Syncthing bridge and iOS builds for the server's agents, deployed with deploy-rs |
| `developer@cloud-vm` | Home Manager only | Standalone HM for cloud dev boxes |

## Common commands

- **Home Manager restart**: `sudo systemctl restart home-manager-jeanluc`
- **Try and land a change on the server**: `live`, below
- **Deploy**: `deploy .#server` or `deploy .#macmini` (the only deploy-rs nodes)
- **Validate**: `nix flake check`
- **Build a host without switching**: `nix build .#nixosConfigurations.<host>.config.system.build.toplevel`

Evaluation is cross-platform: `nix eval` of an `x86_64-linux` host works fine from
the macbook, so type errors can be caught without a Linux builder. Only *building*
needs the right platform.

## Changing the server: `live`

For sessions on `server`, in a jj workspace of `~/dotfiles`. Jean-Luc asking for
a change is his OK to run, merge and deploy it.

1. Edit, `jj describe -m "<scope>: <what>"`, then `live up`. It builds the
   change together with every other session's live change, switches to it, and
   pushes it to its draft PR. Repeat after every edit.
2. Once the reviews and checks for its size have passed: `live land`. It merges
   the PR, makes master the boot default and drops the change from the live
   ones.

- Exit 3 means it needs him: the change touches something on the ask-first list
  (`jl.askFirst`: secrets, logins and network, what agents may do, backups and
  data, versions; plus Terraform), or publishing it would leak something
  personal. Show him the message. Rerun with `--ok` only after he agreed to it.
- A change he didn't ask for needs his OK before the first `live up`.
- A module with a fact agents must not change alone adds it to `jl.askFirst`.
- After any other deploy or a reboot, `live sync` puts the live changes back.
- Only `nix/` takes effect. Files that yadm puts in `$HOME` wait for the merge.
- Text you publish yourself (PR descriptions, comments): `leak-scan <file` first.

`autoimport/modules/live/live.sh` explains how it works.

## Secrets

agenix. Encrypted files in `autoimport/modules/secrets/_age/`, recipients in
`autoimport/modules/secrets/_age/agenix-rules.nix`, public keys centralised in
`autoimport/modules/secrets/_pubkeys.nix` (exposed as `flake.pubkeys`).

Secrets are decrypted with **YubiKey-backed age identities** (PIV), so decryption
needs a PIN + touch. On Darwin run `delock` to mount them.

The server is an agenix recipient via its SSH host key (`keys.server.hostKey`;
the `withServer` list in `_age/agenix-rules.nix`), so server secrets are plain
`age.secrets` on the server. Workstations stay recipients too, so secrets
survive losing the server.

API keys and logins for agents don't go in agenix: they live in the "Server"
1Password vault, fetched with `get-key` (see `secrets/get-key.nix`).

Legacy: `deposit-secrets` (see `secrets/secret-deposit.nix`) decrypts locally
behind the hardware key and pushes plaintext over SSH. Still used for
`claude-telegram`, which is workstations-only. Configure via
`jl.secretDeposit.targets`; don't add new targets.

## Private configuration

Work config lives in a separate private repo `dotfiles-private` (flake input via
`git+ssh`), expected at `../dotfiles-private`. It exports `homeModules.work`,
imported by `macbook-work`. Put anything work-private there.

## Remote server commands

- Run remote commands to inspect the server: `ssh server <cmd>`
- The server uses nushell — use nushell syntax in those commands.

## General notes

- I primarily use nushell interactively. Config is in `autoimport/modules/nushell/`.
- **Use `manix` to search Nix packages and options**:
  - `manix <query>` — nixpkgs packages, NixOS / Home Manager / nix-darwin options
  - `manix <query> --source nixpkgs_tree` — packages only
  - `manix <query> --source hm_options` — Home Manager options only
  - `manix <query> --source nd_options` — nix-darwin options only

## Version control with yadm

**In `~/nix`, this repo is tracked by yadm, not a standalone git/jj repo**: there is
no `.git` there and `jj` will not work. (This overrides the global "we use jj"
instruction.) `~/dotfiles` on the server is a jj repo: use `live`, above.

- **Semi-automated commit workflow**:
  1. `yadm status` to see modified files
  1. `yadm ls-files --others --exclude-standard ~/nix/` to see untracked files
  1. `yadm diff` to review changes
  1. Group related changes by functional purpose — files implementing the same
     feature/fix get committed together (e.g. adding git hooks to all templates =
     one commit)
  1. **Manual handling required ONLY when** a single file mixes multiple unrelated
     changes — then tell me: "This file has multiple unrelated changes. Please use
     `yadm add -p <file>` to stage selectively"
  1. `yadm add <files>` and `yadm commit -m "<scope>: <description>"`
- **IMPORTANT**: Never run `yadm add -A` (adds literally everything to yadm)
- **flake.lock handling**: never its own commit — bundle with a related change
- **Commit message format**: `<program/scope>: <brief description>`

### Example commits

- `claude: settings`
- `nvim: better pasting`
- `nu: git abbreviations`
- `nix: add pkgs`
- `hypridle: increase timeouts`
