#!/usr/bin/env bash
# Démo OddsChain de bout en bout sur un validateur Solana local.
#   pnpm demo            -> lance la démo puis arrête le validateur
#   KEEP=1 pnpm demo     -> garde le validateur ouvert (pour l'explorer)
set -euo pipefail
cd "$(dirname "$0")/.."

export PATH="$HOME/.cargo/bin:$HOME/.local/share/solana/install/active_release/bin:$HOME/.avm/bin:$PATH"
WALLET="${ANCHOR_WALLET:-$HOME/.config/solana/id.json}"
RPC="http://127.0.0.1:8899"

[ -f "$WALLET" ] || solana-keygen new --no-bip39-passphrase --silent -o "$WALLET" >/dev/null

if solana cluster-version -u "$RPC" >/dev/null 2>&1; then
  echo "Un validateur tourne déjà sur $RPC : arrête-le avant de lancer la démo." >&2
  exit 1
fi

echo "▶ Build du programme…"
anchor build >/dev/null
PROGRAM_ID=$(solana address -k target/deploy/oddschain-keypair.json)

LEDGER=$(mktemp -d)
echo "▶ Démarrage du validateur local (programme $PROGRAM_ID)…"
# Ports dédiés : le port gossip par défaut (8000) est souvent pris par un serveur de dev.
solana-test-validator --reset --quiet --ledger "$LEDGER" \
  --gossip-port "${GOSSIP_PORT:-18000}" --dynamic-port-range "${PORT_RANGE:-18001-18050}" \
  --mint "$(solana address -k "$WALLET")" \
  --bpf-program "$PROGRAM_ID" target/deploy/oddschain.so >/dev/null 2>&1 &
VALIDATOR=$!
cleanup() {
  if [ "${KEEP:-0}" != "1" ]; then
    kill "$VALIDATOR" 2>/dev/null || true
    rm -rf "$LEDGER"
  fi
}
trap cleanup EXIT

for _ in $(seq 1 120); do
  solana cluster-version -u "$RPC" >/dev/null 2>&1 && break
  if ! kill -0 "$VALIDATOR" 2>/dev/null; then
    echo "Le validateur s'est arrêté. Fin de son log :" >&2
    grep -E "ERROR|panicked|in use" "$LEDGER/validator.log" | tail -5 >&2 || true
    exit 1
  fi
  sleep 0.5
done
solana cluster-version -u "$RPC" >/dev/null 2>&1 || { echo "Le validateur ne répond pas." >&2; exit 1; }

ANCHOR_PROVIDER_URL="$RPC" ANCHOR_WALLET="$WALLET" \
  pnpm exec ts-node -P tsconfig.json scripts/demo.ts

if [ "${KEEP:-0}" = "1" ]; then
  echo
  echo "Validateur toujours actif (PID $VALIDATOR). Arrête-le avec : kill $VALIDATOR"
  trap - EXIT
fi
