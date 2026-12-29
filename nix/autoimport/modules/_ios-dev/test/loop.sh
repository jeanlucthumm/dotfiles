#!/usr/bin/env bash
# One full round of what an agent does with `ios`, on a real Mac: write an app,
# hit a compile error, fix it, run it, tap and type through it, look at it, read
# its logs, find a crash. Needs $files and $mac exported, like ios.sh. Leaves
# pictures in $out.
set -euo pipefail

ios() {
  echo "+ ios $*" >&2
  bash -euo pipefail "${files:?}/ios.sh" "$@"
}
# A tap can be refused (agent-device wasn't sure what it would hit, and says so)
# or lost (it was sent, and nothing on the screen changed). Either way look again
# and retry once, as an agent would, and count it.
refused=0
lost=0
touch_() {
  local said
  if ! said=$(ios "$@" --settle 2>&1); then
    refused=$((refused + 1))
  elif [[ $said == *"+0 -0"* ]]; then
    lost=$((lost + 1))
  else
    echo "$said"
    return
  fi
  echo "$said"
  ios snapshot -i >/dev/null
  ios "$@" --settle
}
expect() { # expect "what" "text" <<< output
  local output
  output=$(tee /dev/stderr)
  grep -qF -- "$2" <<<"$output" || { echo "FAILED: $1 (no \"$2\")" >&2; exit 1; }
  echo "ok: $1 (${SECONDS}s)" >&2
}

mkdir -p "${out:?}"
cd "$(mktemp -d)"
doctor=$(ios doctor | tee /dev/stderr)
[[ $doctor != *MISSING* && $doctor != *WRONG* ]]

ios new Groceries
cd Groceries
sed 's/draft = ""$/draft = nil/' "$files/test/ContentView.swift" >Sources/ContentView.swift
{ ios run 2>&1 || true; } | expect "a compile error names the file and line" "Sources/ContentView.swift:"

cp "$files/test/ContentView.swift" Sources/ContentView.swift
ios run | expect "the app runs and its screen is readable" "Add an item"

touch_ fill 'id="draft"' "Oat milk"
touch_ press 'role=button label="Add"' | expect "typing and tapping work" "Oat milk"
touch_ fill 'id="draft"' "Eggs"
touch_ press 'role=button label="Add"'
ios wait text "2 to buy"
# The row and the switch inside it are both listed; only the inner one flips.
switch=$(ios snapshot -i | tee /dev/stderr | grep -A1 'switch] "Eggs"' | grep -o '@e[0-9]*' | tail -1)
ios press "$switch" --settle | expect "a switch flips" "1 to buy"
ios shot "$out/list.png"
ios logs | tee "$out/logs.txt" | expect "print shows up in the logs" "added Oat milk"
expect "os_log shows up too" "list has 2 items" <"$out/logs.txt"

ios video start
touch_ press 'role=button label="Clear"' | expect "clearing works" "0 to buy"
ios video stop "$out/clear.mp4"

ios press 'role=button label="Clear"' --settle || true
ios logs | tee "$out/crash.txt" | expect "a crash is explained" "Index out of range"
expect "and noticed" "the app is not running" <"$out/crash.txt"

sed -i 's/print("clearing, first was .*/print("clearing \\(items.count)")/' Sources/ContentView.swift
ios run >/dev/null
touch_ press 'role=button label="Clear"'
ios logs | expect "the fix holds" "clearing 0"

# Is it reliable? 40 more actions; every one has to land for the count to be right.
refused=0
lost=0
started=$SECONDS
for n in $(seq 20); do
  touch_ fill 'id="draft"' "Item number $n" >/dev/null
  touch_ press 'role=button label="Add"' >/dev/null
done
ios wait text "20 to buy"
echo "ok: 40 actions in $((SECONDS - started))s, all landed; $refused were refused and $lost lost on the first try"
ios shot "$out/many.png"

ios test | expect "unit tests run" "1 passed, 0 failed"
# `ios ship` needs an Apple key. What can be tested without one: this user, with
# no login keychain and nobody to click "Allow", can sign with a key it was given.
{
  sed '/^case \$1 in/,$d' "$files/host.sh"
  cat <<'EOF'
keychain
cd "$(mktemp -d)"
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=Loop Test" -keyout key -out cert \
  -addext "keyUsage=critical,digitalSignature" -addext "extendedKeyUsage=critical,codeSigning" 2>/dev/null
/usr/bin/openssl pkcs12 -export -inkey key -in cert -passout pass:x -out id.p12
security import id.p12 -P x -k ~/Library/Keychains/ios-dev.keychain-db -T /usr/bin/codesign
keychain
cp /bin/echo signed
codesign --force --sign "$(openssl x509 -in cert -noout -fingerprint -sha1 | sed 's/.*=//; s/://g')" signed
codesign -dvv signed 2>&1
EOF
} | ssh -o BatchMode=yes "${mac:?}" /bin/bash -s 2>&1 | expect "signing works over ssh" "Authority=Loop Test"

ios status
ios down
ios status
echo "All good in ${SECONDS}s"
