---
name: get-key
description: API keys and website logins for agents on `server`. Use when a script, API call or MCP server needs a key, or a site needs a login. Not for Anthropic/Claude auth.
allowed-tools: Bash(get-key:*)
---

`get-key NAME` prints the key, `get-key NAME/FIELD` another field (a login's `username`, `password`); `get-key --list` shows what exists. Pass it inline, e.g. `EXA_API_KEY=$(get-key exa) cmd`; don't write keys to files or echo them into the transcript.

A missing key is an item Jean-Luc adds to the "Server" 1Password vault (API Credential item titled NAME, or a copy of one of his logins). `get-key --help` for the rest.
