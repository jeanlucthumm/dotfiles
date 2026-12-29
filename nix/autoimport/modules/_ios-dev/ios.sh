# Build, run and drive an iOS app on the Mac from here. ios-dev.nix sets
# $files (this folder) and $mac (user@host); host.sh is the other half.

usage() {
  cat <<'EOF'
Usage: ios <command>, from anywhere inside an iOS project.

  new NAME            start an app in ./NAME
  run                 build, start it in this project's own simulator, print the screen
  test                run the unit and UI tests
  shot [FILE]         screenshot (default: /tmp/<project>.png)
  video start         record the screen
  video stop [FILE]   ... and save it (default: /tmp/<project>.mp4)
  logs                what the app printed since `run`, and whether it crashed
  ship                upload to TestFlight, for internal testers only
  down                delete the simulator and everything on the Mac for this project

  Anything else goes to agent-device, which reads and touches the screen:
  snapshot -i | press @e3 --settle | fill @e5 "text" --settle | scroll down |
  back | wait text "Done" | help workflow

  status              every project on the Mac, and free disk
  doctor              what the Mac has, and what's missing
  build, log-build    build only; the last build's full output

Set IOS_SCHEME or IOS_DEVICE ("iPhone 17") to change the defaults, or IOS_MAC
to an ssh host to use a rented Mac (it needs xcodegen and agent-device; no ship).
EOF
}

die() {
  echo "ios: $*" >&2
  exit 1
}

# ssh joins its arguments into one string for a shell, so quote each one.
# $secrets goes in with the script: on the command line, other users could see it.
secrets=
on_mac() {
  { printf '%s' "$secrets" && cat "$files/host.sh"; } |
    ssh -o BatchMode=yes "$mac" \
      "$(printf '%q ' env IOS_SCHEME="${IOS_SCHEME:-}" IOS_DEVICE="${IOS_DEVICE:-}" bash -s -- "$@")"
}

fetch() {
  ssh -o BatchMode=yes "$mac" "cat work/$id/$1" >"$2"
  echo "$2"
}

# The nearest folder up from here that holds an Xcode project.
find_project() {
  root=$PWD
  until [[ -n $(find "$root" -maxdepth 1 \( -name project.yml -o -name '*.xcodeproj' -o -name '*.xcworkspace' \) -print -quit) ]]; do
    [[ $root != / ]] || die "not inside an iOS project (no project.yml, .xcodeproj or .xcworkspace)"
    root=$(dirname "$root")
  done
  # Same name in two worktrees is two projects.
  id=$(basename "$root" | tr -c 'A-Za-z0-9\n' -)-$(sha1sum <<<"$root" | cut -c1-6)
}

# Copy the source over. rsync on the Mac then touches only what changed, which
# keeps incremental builds, and leaves the project file xcodegen made there.
sync_source() {
  tar -C "$root" -cf - --exclude=.git --exclude=.jj --exclude=.build --exclude=DerivedData --exclude=node_modules . |
    ssh -o BatchMode=yes "$mac" "mkdir -p work/$id/src && cd work/$id && rm -rf new && mkdir new && tar -xf - -C new &&
      rsync -a --delete $([[ ! -f $root/project.yml ]] || echo "--exclude='/*.xcodeproj'") new/ src/ && rm -rf new"
}

command=${1:-help}
[[ $# -eq 0 ]] || shift

case $command in
  help | -h | --help)
    # `ios help workflow` is agent-device's.
    if [[ $# -eq 0 ]]; then usage; else on_mac help help "$@"; fi
    ;;
  status | doctor) on_mac "$command" ;;
  new)
    name=${1:?ios new NAME}
    [[ $name =~ ^[A-Z][A-Za-z0-9]*$ ]] || die "the name must be letters and digits, starting with a capital"
    [[ ! -e $name ]] || die "./$name already exists"
    cp -r "$files/template" "$name"
    chmod -R u+w "$name"
    grep -rl APPNAME "$name" | xargs sed -i "s/APPNAME/$name/g"
    echo "./$name is ready. Start in Sources/ContentView.swift, then \`ios run\`."
    ;;
  build | run | test)
    find_project
    sync_source
    on_mac "$id" "$command"
    ;;
  ship)
    [[ -z ${IOS_MAC:-} ]] || die "ship only works on the Mac Mini, so the Apple key never reaches a rented Mac"
    find_project
    # An API Credential item in 1Password. See ios-dev.nix for what goes in it.
    for pair in key=credential key_id=key-id issuer=issuer-id team=team-id; do
      value=$(get-key "app-store-connect/${pair#*=}")
      secrets+=$(printf 'asc_%s=%q' "${pair%%=*}" "$value")$'\n'
    done
    sync_source
    on_mac "$id" ship
    ;;
  shot)
    find_project
    on_mac "$id" shot
    fetch shot.png "${1:-/tmp/$id.png}"
    ;;
  video)
    find_project
    case ${1:-} in
      # Drawing the touches in takes over a minute afterwards.
      start) on_mac "$id" record start video.mp4 --hide-touches ;;
      stop)
        on_mac "$id" record stop
        fetch video.mp4 "${2:-/tmp/$id.mp4}"
        ;;
      *) die "video start | video stop [FILE]" ;;
    esac
    ;;
  *)
    find_project
    on_mac "$id" "$command" "$@"
    ;;
esac
