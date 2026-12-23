#!/bin/sh
# Claude's connector to this program (cli/mcp.ts). Bundles the checked-out code
# first (some 50 ms), so it always runs the app's current rules. stdout is the
# protocol's channel. Same file in every program: the original is conector/mcp.sh.
#
#   claude mcp add --scope user <name> -- /path/to/<program>/scripts/mcp.sh
#   scripts/mcp.sh call <tool> '<json>'      one call from a terminal
#
# Private settings (a document's path) go in .env.connector, which git ignores;
# what is already in the environment wins, to point it at a copy.
set -e
cd "$(dirname "$0")/.."
# Claude Code may start servers without the login shell's PATH.
export PATH="$HOME/google-cloud-sdk/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null 2>&1 && [ -s "$HOME/.nvm/nvm.sh" ]; then
  . "$HOME/.nvm/nvm.sh" >&2
fi
if [ -f .env.connector ]; then
  while IFS='=' read -r key value; do
    case "$key" in ''|\#*) continue ;; esac
    if [ -z "$(printenv "$key" || true)" ]; then export "$key=$value"; fi
  done < .env.connector
fi
# One file per process: two sessions starting at once never run a half-written bundle.
OUT=".tmp/mcp-$$.mjs"
node_modules/.bin/esbuild cli/mcp.ts --bundle --platform=node --format=esm --target=node20 --log-level=warning --outfile="$OUT" >&2
CONNECTOR_BUNDLE="$OUT" exec node "$OUT" "$@"
