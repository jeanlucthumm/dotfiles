# The Mac side of `ios`. ios.sh sends this file over ssh on every call, so there
# is no installed copy to go stale. Runs under macOS's own bash 3.2.
#
# Each project gets ~/work/<id>/: its source, its build output, and the id of
# its own simulator. Nothing is shared between projects except the build lock.
set -euo pipefail
export PATH=/run/current-system/sw/bin:$HOME/.local/bin:/opt/homebrew/bin:$PATH
export AGENT_DEVICE_NO_UPDATE_NOTIFIER=1

work=$HOME/work
max_booted=${IOS_MAX_BOOTED:-3}
keep_days=3

die() {
  echo "ios: $*" >&2
  exit 1
}

enter() {
  id=$1
  dir=$work/$id
  export AGENT_DEVICE_SESSION=$id
  mkdir -p "$dir"
  cd "$dir"
  touch used
}

# Sets $flags and $scheme for xcodebuild.
project() {
  cd "$dir/src"
  [[ ! -f project.yml ]] || xcodegen generate --quiet --use-cache
  local found
  found=$(find . -maxdepth 1 -name '*.xcworkspace' | head -1)
  flags=(-workspace "$found")
  if [[ -z $found ]]; then
    found=$(find . -maxdepth 1 -name '*.xcodeproj' | head -1)
    flags=(-project "$found")
  fi
  [[ -n $found ]] || die "no project.yml, .xcodeproj or .xcworkspace at the top of the project"
  scheme=${IOS_SCHEME:-$(xcodebuild -list -json "${flags[@]}" 2>/dev/null | jq -r '(.project // .workspace).schemes[0]')}
  flags+=(-scheme "$scheme" -derivedDataPath "$dir/derived" -skipMacroValidation -skipPackagePluginValidation)
  cd "$dir"
}

# Sets $udid to this project's own simulator, and starts it. It boots while the
# build runs; launch waits for it.
simulator() {
  udid=$(cat udid 2>/dev/null || true)
  if [[ -z $udid || $(xcrun simctl list devices) != *"$udid"* ]]; then
    udid=$(xcrun simctl create "$id" "${IOS_DEVICE:-iPhone 17}")
    echo "$udid" >udid
  fi
  local booted
  booted=$(xcrun simctl list devices booted)
  [[ $booted != *"$udid"* ]] || return 0
  (($(grep -c '(Booted)' <<<"$booted") < max_booted)) ||
    die "$max_booted simulators are already running. Try again later, or \`ios status\` to see whose."
  xcrun simctl boot "$udid"
}

# One build at a time: parallel ones only slow each other down on a small Mac.
xcode() {
  local log=$dir/build.log
  if (cd src && lockf -k "$work/.build.lock" xcodebuild "$@" "${flags[@]}") >"$log" 2>&1; then
    return 0
  fi
  echo "Failed. Errors:"
  # Swift repeats each error in a drawing, and once more inside macros. Neither helps.
  grep -E '(error|fatal error): |: error -|Testing failed|\*\* .* FAILED' "$log" |
    grep -vE '^ |^macro expansion' | sed "s|$dir/src/||g" | awk '!seen[$0]++' | head -40
  echo "(full output: ios log-build)"
  return 1
}

build() {
  project
  simulator
  xcode build -destination "platform=iOS Simulator,id=$udid" || exit 65
  app=$(find "$dir/derived/Build/Products" -maxdepth 2 -path '*-iphonesimulator/*.app' ! -name '*-Runner.app' | head -1)
  bundle=$(/usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$app/Info.plist")
  binary=$(/usr/libexec/PlistBuddy -c 'Print CFBundleExecutable' "$app/Info.plist")
  printf '%s\n%s\n' "$bundle" "$binary" >app
}

launch() {
  xcrun simctl bootstatus "$udid" >/dev/null
  xcrun simctl install "$udid" "$app"
  xcrun simctl terminate "$udid" "$bundle" 2>/dev/null || true
  date '+%Y-%m-%d %H:%M:%S' >launched
  : >stdout.log
  : >stderr.log
  SIMCTL_CHILD_NSUnbufferedIO=YES xcrun simctl launch --stdout="$dir/stdout.log" --stderr="$dir/stderr.log" "$udid" "$bundle" >/dev/null
  # Its helper app is built on first use, and the first connection to it can fail.
  agent-device prepare ios-runner --platform ios --udid "$udid" --timeout 300000 >prepare.log 2>&1 || cat prepare.log
  local screen
  screen=$(agent-device open "$bundle" --platform ios --udid "$udid")
  # Until its fast reader is ready it uses a slower one, which lists elements
  # differently. Wait, so that what works now also works later.
  for _ in $(seq 24); do
    [[ $screen == *preparation-pending* ]] || break
    sleep 5
    screen=$(agent-device snapshot -i)
  done
  echo "$screen"
}

# This user has never logged in at the screen, so it has no login keychain and
# nobody can click "Allow". It gets one of its own, opened with a password kept
# in its home, and codesign may use the keys in it without asking.
keychain() {
  local chain=$HOME/Library/Keychains/ios-dev.keychain-db pass=$HOME/.ios-dev-keychain
  if [[ ! -f $chain ]]; then
    (umask 077 && openssl rand -hex 24 >"$pass")
    mkdir -p "${chain%/*}"
    security create-keychain -p "$(cat "$pass")" "$chain"
    security set-keychain-settings "$chain" # never locks by itself
    security list-keychains -d user -s "$chain"
    security default-keychain -d user -s "$chain"
  fi
  security unlock-keychain -p "$(cat "$pass")" "$chain"
  # Fails while the keychain is still empty.
  security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$(cat "$pass")" "$chain" >/dev/null 2>&1 || true
}

# Archive and upload to TestFlight, for internal testers only. ios.sh puts the
# App Store Connect key in $asc_*; it is on this Mac only while this runs.
ship() {
  project
  keychain
  trap 'rm -f "$dir/asc.p8"' EXIT
  # A key pasted into a one-line field has lost its line breaks.
  (umask 077 && {
    echo "-----BEGIN PRIVATE KEY-----"
    sed 's/-----[A-Z ]*-----//g' <<<"$asc_key" | tr -d ' \n\r' | fold -w 64
    printf '\n-----END PRIVATE KEY-----\n'
  } >asc.p8)
  local auth=(-allowProvisioningUpdates -authenticationKeyPath "$dir/asc.p8"
    -authenticationKeyID "$asc_key_id" -authenticationKeyIssuerID "$asc_issuer")
  local number
  number=$(date +%Y%m%d%H%M)
  rm -rf app.xcarchive
  xcode archive -destination generic/platform=iOS -archivePath "$dir/app.xcarchive" "${auth[@]}" \
    DEVELOPMENT_TEAM="$asc_team" CODE_SIGN_STYLE=Automatic CURRENT_PROJECT_VERSION="$number" || exit 65
  cat >export.plist <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>upload</string>
  <key>teamID</key><string>$asc_team</string>
  <key>signingStyle</key><string>automatic</string>
  <key>testFlightInternalTestingOnly</key><true/>
  <key>manageAppVersionAndBuildNumber</key><false/>
</dict></plist>
EOF
  if ! xcodebuild -exportArchive -archivePath app.xcarchive -exportOptionsPlist export.plist "${auth[@]}" >ship.log 2>&1; then
    tail -30 ship.log
    exit 65
  fi
  echo "Build $number is uploaded. TestFlight shows it once Apple has processed it."
}

logs() {
  udid=$(cat udid)
  { read -r bundle && read -r binary; } <app
  echo "== print"
  grep -hv '^objc\[' stdout.log stderr.log || true
  echo "== os_log"
  xcrun simctl spawn "$udid" log show --start "$(cat launched)" --style compact --info --debug \
    --predicate "process == \"$binary\" AND (subsystem BEGINSWITH \"$bundle\" OR subsystem == \"\" OR messageType == fault)" |
    grep -E '^[0-9]{4}-' | grep -v '<compose failure' | tail -80 || true
  # macOS keeps the full crash report where only admins can read it, but Swift
  # prints the reason itself, so it is in the output above.
  [[ $(xcrun simctl spawn "$udid" launchctl list) == *"UIKitApplication:${bundle}["* ]] ||
    echo "== the app is not running: it crashed or quit"
}

remove() {
  agent-device close >/dev/null 2>&1 || true
  if [[ -s udid ]]; then
    xcrun simctl shutdown "$(cat udid)" 2>/dev/null || true
    xcrun simctl delete "$(cat udid)" 2>/dev/null || true
  fi
  cd "$work"
  rm -rf "${dir:?}"
}

case $1 in
  status)
    df -h "$HOME" | awk 'NR == 2 {print "disk free: " $4}'
    for used in "$work"/*/used; do
      [[ -e $used ]] || continue
      d=${used%/used}
      state=off
      [[ ! -s $d/udid || $(xcrun simctl list devices booted) != *"$(cat "$d/udid")"* ]] || state=running
      echo "$(basename "$d")  simulator $state, last used $(stat -f %Sm "$used"), $(du -sh "$d" | cut -f1)"
    done
    ;;
  doctor)
    echo "$(sysctl -n machdep.cpu.brand_string), $(($(sysctl -n hw.memsize) / 1073741824)) GB, macOS $(sw_vers -productVersion)"
    df -h "$HOME" | awk 'NR == 2 {print "disk free: " $4}'
    xcodebuild -version | paste -sd ' ' -
    xcrun simctl list runtimes | grep iOS || echo "MISSING: an iOS simulator runtime"
    for tool in xcodegen agent-device jq; do command -v "$tool" || echo "MISSING: $tool"; done
    # This user must not be able to do or read anything as the Mac's owner.
    ! sudo -n true 2>/dev/null || echo "WRONG: $USER can use sudo"
    ! curl -s -o /dev/null http://127.0.0.1:8384 || echo "WRONG: Syncthing's page is open to every user on this Mac"
    for home in /Users/*; do
      [[ $home == "$HOME" || $home == /Users/Shared ]] || ! ls "$home" >/dev/null 2>&1 || echo "WRONG: $USER can read $home"
    done
    ;;
  clean)
    # Daily, from launchd: drop projects nobody has touched for a while.
    find "$work" -mindepth 2 -maxdepth 2 -name used -mtime "+$keep_days" | while read -r used; do
      enter "$(basename "$(dirname "$used")")"
      remove
    done
    xcrun simctl delete unavailable
    ;;
  *)
    enter "$1"
    command=$2
    shift 2
    case $command in
      build) build ;;
      run)
        build
        launch
        ;;
      test)
        project
        simulator
        rm -rf tests.xcresult
        ok=0
        xcode test -destination "platform=iOS Simulator,id=$udid" -parallel-testing-enabled NO -resultBundlePath "$dir/tests.xcresult" || ok=65
        xcrun xcresulttool get test-results summary --path tests.xcresult |
          jq -r '"\(.passedTests) passed, \(.failedTests) failed", (.testFailures[]? | "\(.testName): \(.failureText)")'
        exit "$ok"
        ;;
      shot)
        xcrun simctl io "$(cat udid)" screenshot shot.png >/dev/null 2>&1
        # Plenty to read, and a third of the size to look at.
        sips -Z 1200 shot.png >/dev/null
        ;;
      logs) logs ;;
      log-build) tail -200 build.log ;;
      ship) ship ;;
      down) remove ;;
      *) agent-device "$command" "$@" ;;
    esac
    ;;
esac
