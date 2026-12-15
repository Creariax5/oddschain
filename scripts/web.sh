#!/usr/bin/env bash
# Front de démo OddsChain : validateur local + état initial + app web.
#   pnpm web   -> ouvre http://localhost:5180 (Ctrl+C arrête tout)
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/validator.sh

[ -d app/node_modules ] || (echo "▶ Installation des dépendances du front…" && cd app && pnpm install --silent)

start_validator

echo "▶ Préparation de l'état de démo (USDC, personas, premier marché)…"
mkdir -p app/src/idl
cp target/idl/oddschain.json app/src/idl/oddschain.json
cp target/types/oddschain.ts app/src/idl/oddschain.ts
ANCHOR_PROVIDER_URL="$RPC" ANCHOR_WALLET="$WALLET" \
  pnpm exec ts-node -P tsconfig.json scripts/bootstrap-localnet.ts app/public/localnet.json

PORT="${WEB_PORT:-5180}"
echo "▶ Front : http://localhost:$PORT  (Ctrl+C pour tout arrêter)"
cd app && pnpm exec vite --port "$PORT" --strictPort
