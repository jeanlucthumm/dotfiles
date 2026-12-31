# leak-scan < text: would publishing this give away something personal?
#
# Prints what it finds. Exits 0 when clean, 1 with findings, 2 if it couldn't
# scan. gitleaks finds keys and tokens; Haiku finds what no pattern can, like
# an address, a health detail or somebody's name. leak-scan.md says what counts.
# Takes plain text or a diff. Built by live.nix, which sets the variables.

unscanned() {
  echo "leak-scan: $*, so this wasn't scanned" >&2
  exit 2
}

text=$(cat)
[[ -n $text ]] || exit 0
if [[ ${#text} -gt 200000 ]]; then
  echo "possible leak: over 200 KB of new text, too much to check"
  exit 1
fi
[[ -r $facts ]] || unscanned "can't read $facts"

keys=$(gitleaks stdin --no-banner --log-level error --redact --exit-code 0 \
  --report-format json --report-path - <<<"$text" |
  jq -r '.[]? | "\(.Description) (line \(.StartLine))"') || unscanned "gitleaks failed"

binaries=$(sed -nE 's/^Binary files .* and b\/(.*) differ$/a binary file, which this can'\''t read: \1/p' <<<"$text")

schema='{"type":"object","required":["findings"],"properties":{"findings":{"type":"array","items":
  {"type":"object","required":["quote","why"],"properties":{"quote":{"type":"string"},"why":{"type":"string"}}}}}}'
# No tools, settings or connectors: the text is somebody's input, and all this
# may do is answer.
personal=$(
  cd /
  {
    echo "<known_facts>"
    cat "$facts"
    printf '</known_facts>\n<text>\n%s\n</text>\n' "$text"
  } | "$claude" -p --model haiku --tools "" --setting-sources "" --strict-mcp-config \
    --no-session-persistence --system-prompt-file "$prompt" \
    --output-format json --json-schema "$schema" |
    jq -er '.structured_output.findings | map("\(.why): \(.quote)") | join("\n")'
) || unscanned "Claude didn't answer"

[[ -n $keys$binaries$personal ]] || exit 0
printf '%s\n' "$keys" "$binaries" "$personal" | sed '/^$/d; s/^/possible leak: /'
exit 1
