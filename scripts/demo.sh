#!/usr/bin/env bash
# Démo OddsChain en terminal sur un validateur Solana local.
#   pnpm demo            -> lance la démo puis arrête le validateur
#   KEEP=1 pnpm demo     -> garde le validateur ouvert (pour l'explorer)
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/validator.sh

start_validator
ANCHOR_PROVIDER_URL="$RPC" ANCHOR_WALLET="$WALLET" \
  pnpm exec ts-node -P tsconfig.json scripts/demo.ts
