# OddsChain

Protocole de **marchés prédictifs binaires (Oui / Non) sur Solana**, avec un AMM à fonction de coût **LMSR** (Logarithmic Market Scoring Rule).

Un utilisateur crée un marché sur un événement futur (« Le BTC dépassera-t-il 150k$ le 31/03 ? »), les autres achètent des parts « Oui » ou « Non » en USDC, et le prix d'une part reflète la probabilité estimée par le marché.

> Projet Hub Epitech : suivi sur le [GitHub Project](https://github.com/users/Creariax5/projects/8).

## Périmètre actuel (projet Hub, 10 jours)

| US | Fonctionnalité | Statut |
|----|----------------|--------|
| [#1](https://github.com/Creariax5/oddschain/issues/1) | Workspace Anchor, tests, CI | ✅ |
| [#2](https://github.com/Creariax5/oddschain/issues/2) | Création d'un marché binaire | ✅ |
| [#3](https://github.com/Creariax5/oddschain/issues/3) | AMM LMSR en virgule fixe | ✅ |
| [#4](https://github.com/Creariax5/oddschain/issues/4) | Achat / vente de parts | ✅ |

Résolution par oracle (Pyth), claim, indexeur et interface web : prévus pour un prochain projet (colonne « Plus tard »).

## Stack

- Rust, [Anchor](https://www.anchor-lang.com/) 1.2.2, Solana (Agave) CLI
- SPL Token (collatéral USDC)
- Tests TypeScript (Mocha / Chai) sur validateur local

## Prérequis

- Rust (rustup) : la version est fixée par `rust-toolchain.toml`
- Solana CLI : `sh -c "$(curl -sSfL https://release.anza.xyz/stable/install)"`
- Anchor via avm : `cargo install --git https://github.com/coral-xyz/anchor avm && avm install 1.2.2 && avm use 1.2.2`
- Node 20+ et pnpm
- Un wallet local : `solana-keygen new`

## Utilisation

```bash
pnpm install
pnpm build      # anchor build
pnpm test       # anchor test sur solana-test-validator
pnpm demo       # scénario de démo commenté sur un validateur local
pnpm web        # front de démo sur http://localhost:5180
```

Guide de test, déroulé de la démo et préparation de la soutenance : [docs/DEMO.md](docs/DEMO.md).

## Architecture du programme

```
programs/oddschain/src/
├── lib.rs                  # points d'entrée du programme
├── constants.rs            # seeds des PDA
├── error.rs                # codes d'erreur
├── math.rs                 # arithmétique à virgule fixe du LMSR
├── state.rs                # comptes on-chain (Config, Market) et événements
└── instructions/
    ├── initialize_config.rs
    ├── create_market.rs
    └── trade.rs            # buy / sell
```

| Compte | Seeds | Rôle |
|--------|-------|------|
| `Config` | `["config"]` | admin, mint de collatéral (USDC), compteur de marchés |
| `Market` | `["market", id (u64 LE)]` | question, échéance, source de résolution, paramètre `b`, parts `q_yes` / `q_no`, statut |
| Vault | `["vault", market]` | compte SPL Token du marché, détenu par le PDA `Market` |
| `Position` | `["position", market, trader]` | parts Oui / Non détenues par un trader sur un marché |

### AMM LMSR (`math.rs`)

Fonction de coût à deux issues, sous sa forme log-sum-exp (stable numériquement) :

```
C(qOui, qNon) = max(qOui, qNon) + b · ln(1 + e^(-|qOui - qNon| / b))
prix(Oui)     = 1 / (1 + e^(-(qOui - qNon) / b))      prix(Non) = 1 - prix(Oui)
```

- Calcul entièrement en entiers : `u128` mis à l'échelle 1e18, `e^-x` par réduction d'argument + série de Taylor, `ln(1+y)` par la série d'atanh.
- Acheter `n` parts coûte `C(q+n) - C(q)` **arrondi au-dessus**, en vendre rapporte `C(q) - C(q-n)` **arrondi en dessous**, avec une marge qui couvre l'erreur d'approximation : les arrondis profitent toujours au protocole.
- Tests (`cargo test`) : comparaison à une référence f64, prix ∈ ]0,1[ et pOui + pNon = 1, coût initial = b·ln 2, perte max ≤ b·ln 2, aller-retour jamais gagnant, solvabilité du vault sur des séquences de trades aléatoires.

### Instructions

| Instruction | Rôle |
|-------------|------|
| `initialize_config` | Crée la configuration globale (une seule fois). |
| `create_market` | Crée un marché Oui/Non. Vérifie la question (1 à 200 octets), l'échéance future, `b` entre 1 et 1 000 000 USDC et la source de résolution (Pyth ou résolveur désigné). Le créateur dépose la **subvention LMSR** `⌈b · ln 2⌉`, la perte maximale du teneur de marché : le vault peut ainsi toujours payer les parts gagnantes. Émet `MarketCreated`. |
| `buy(side, shares, max_cost)` | Achète des parts Oui ou Non au prix LMSR. Refusé si le coût dépasse `max_cost` (protection contre le slippage), si le marché est fermé ou après l'échéance. Émet `Trade`. |
| `sell(side, shares, min_return)` | Revend des parts à l'AMM. Refusé si le trader n'a pas assez de parts ou si le montant reçu est inférieur à `min_return`. L'état est mis à jour avant le transfert depuis le vault. Émet `Trade`. |
