# Shared helpers: build the program and run a local validator with it preloaded.
# Source this file, then call `start_validator`. The validator is stopped on
# exit unless KEEP=1.

export PATH="$HOME/.cargo/bin:$HOME/.local/share/solana/install/active_release/bin:$HOME/.avm/bin:$PATH"
WALLET="${ANCHOR_WALLET:-$HOME/.config/solana/id.json}"
RPC="http://127.0.0.1:8899"

start_validator() {
  [ -f "$WALLET" ] || solana-keygen new --no-bip39-passphrase --silent -o "$WALLET" >/dev/null

  if solana cluster-version -u "$RPC" >/dev/null 2>&1; then
    echo "Un validateur tourne déjà sur $RPC : arrête-le d'abord." >&2
    exit 1
  fi

  echo "▶ Build du programme…"
  anchor build >/dev/null
  PROGRAM_ID=$(solana address -k target/deploy/oddschain-keypair.json)

  LEDGER=$(mktemp -d)
  echo "▶ Démarrage du validateur local (programme $PROGRAM_ID)…"
  # Dedicated ports: the default gossip port (8000) is often taken by a dev server.
  solana-test-validator --reset --quiet --ledger "$LEDGER" \
    --gossip-port "${GOSSIP_PORT:-18000}" --dynamic-port-range "${PORT_RANGE:-18001-18050}" \
    --mint "$(solana address -k "$WALLET")" \
    --bpf-program "$PROGRAM_ID" target/deploy/oddschain.so >/dev/null 2>&1 &
  VALIDATOR=$!
  trap stop_validator EXIT INT TERM

  for _ in $(seq 1 120); do
    solana cluster-version -u "$RPC" >/dev/null 2>&1 && return 0
    if ! kill -0 "$VALIDATOR" 2>/dev/null; then
      echo "Le validateur s'est arrêté. Fin de son log :" >&2
      grep -E "ERROR|panicked|in use" "$LEDGER/validator.log" | tail -5 >&2 || true
      exit 1
    fi
    sleep 0.5
  done
  echo "Le validateur ne répond pas." >&2
  exit 1
}

stop_validator() {
  if [ "${KEEP:-0}" = "1" ]; then
    echo
    echo "Validateur toujours actif (PID $VALIDATOR). Arrête-le avec : kill $VALIDATOR"
    return
  fi
  kill "$VALIDATOR" 2>/dev/null || true
  rm -rf "$LEDGER"
}
