# Tester et présenter OddsChain

## 1. Tester

### Prérequis (une seule fois)

Voir le [README](../README.md#prérequis) : Rust (rustup), Solana CLI, Anchor 1.2.2 (avm), Node 20 + pnpm, puis :

```bash
pnpm install
```

### Les trois niveaux de tests

| Commande | Ce qui est testé | Durée |
|----------|------------------|-------|
| `cargo test -p oddschain --lib` | **Maths du LMSR** (15 tests) : comparaison à une référence f64, prix ∈ ]0,1[, pOui + pNon = 1, perte max ≤ b·ln 2, aller-retour jamais gagnant, solvabilité sur 4 000 trades aléatoires | ~1 s |
| `pnpm test` | **Programme on-chain** (24 tests d'intégration sur un validateur local) : config, création de marché, achat/vente, slippage, échéance, comptes d'un autre utilisateur, budget de compute | ~30 s |
| CI GitHub Actions | `cargo fmt`, prettier, build, tous les tests, type-check TypeScript à chaque push | ~5 min |

`pnpm test` lance aussi `cargo test` (anchor build exécute les tests unitaires).

### Lancer un seul fichier de tests

```bash
anchor test --validator legacy --run tests/03_trade.ts
```

### Tester à la main avec la démo

```bash
pnpm demo
```

Le script build le programme, démarre un validateur local avec le programme préchargé, déroule un scénario complet puis arrête le validateur.

Pour explorer les transactions après coup :

```bash
KEEP=1 pnpm demo
```

Le validateur reste ouvert : clique sur les liens `explorer.solana.com/...customUrl=127.0.0.1:8899` affichés, ils ouvrent la transaction (instructions, logs, événements, comptes) dans Solana Explorer. Arrête ensuite le validateur avec la commande `kill` affichée.

> Le validateur utilise les ports 8899 (RPC) et 18000+ (gossip). Si le port 8000 par défaut est pris par un serveur de dev, c'est déjà géré. Pour d'autres ports : `GOSSIP_PORT=19000 PORT_RANGE=19001-19050 pnpm demo`.

### Le front de démo

```bash
pnpm web
```

Le script build le programme, démarre un validateur local, prépare l'état de démo (USDC de test ; Alice, Bob et Charlie avec 10 SOL et 1000 USDC chacun ; un premier marché), puis sert le front sur <http://localhost:5180>. `Ctrl+C` arrête tout.

Dans le front :

- choisir le persona en haut à droite (« Jouer en tant que ») ; `+ 100 USDC` recharge son solde ;
- **acheter / revendre** des parts Oui ou Non, avec une estimation du coût, du prix moyen, du gain potentiel et de la probabilité après le trade ;
- suivre la probabilité en direct (barre, graphe de l'historique) et l'activité du marché ; chaque trade a un lien vers Solana Explorer ;
- vérifier la **solvabilité** : vault ≥ montant à payer au pire ;
- **créer un marché** (question, échéance, liquidité b ; la subvention b·ln 2 est affichée avant de signer).

> Les clés des personas sont générées à chaque lancement et écrites dans `app/public/localnet.json` (ignoré par git) pour que le navigateur puisse signer. C'est réservé au validateur local : le script de préparation refuse de tourner ailleurs. Une version publique utiliserait un wallet (Phantom…) sur devnet.

Autre port : `WEB_PORT=5190 pnpm web`.

## 2. Ce que montre la démo

| Étape | Ce qui se passe | Ce qu'il faut faire remarquer |
|-------|-----------------|-------------------------------|
| 1. Protocole | USDC de test, config globale, 3 utilisateurs | Le collatéral est un vrai SPL Token |
| 2. Création | Charlie crée « Le BTC dépassera-t-il 150k$ le 31/03 ? » avec b = 100 USDC | Il dépose **69,31 USDC = b·ln 2**, la perte maximale du market maker : le vault ne peut jamais être insolvable |
| 3. Alice achète 60 Oui | Coût 34,43 USDC, probabilité 50 % → 64,6 % | Le prix d'une part = la probabilité estimée par le marché |
| 4. Bob achète 100 Non | Coût 47,55 USDC, Oui → 40,1 % | Le marché se réajuste à chaque trade |
| 5. Alice rachète 40 Oui | Coût 18,01 USDC, retour à 50 % | Les parts sont moins chères quand le marché leur donne tort |
| 6. Bob revend 50 Non | Il récupère 21,91 USDC, Oui → 62,2 % | On peut sortir d'une position avant l'échéance |
| 7. Protections | Slippage et sur-vente refusés | Erreurs explicites (`SlippageExceeded`, `InsufficientShares`) |
| 8. Bilan | Vault 147,41 USDC ≥ 100 USDC à payer au pire | **Solvabilité vérifiée** quel que soit le résultat |

## 3. Déroulé de soutenance (≈ 10 min)

1. **Le problème (1 min)** : un marché prédictif agrège des opinions en une probabilité. Sur Solana, il faut un teneur de marché automatique : pas de carnet d'ordres, toujours de la liquidité.
2. **Le LMSR (2 min)** : fonction de coût `C(q) = b·ln(e^(qOui/b) + e^(qNon/b))`, prix = dérivée = fonction logistique. `b` règle la profondeur du marché. Perte bornée à `b·ln 2`, d'où la subvention du créateur.
3. **Architecture on-chain (2 min)** : comptes `Config`, `Market`, vault SPL, `Position` (PDA par trader et par marché) ; instructions `create_market`, `buy`, `sell` (tableaux du README).
4. **Démo live (3 min)** : `pnpm web`, et rejouer le scénario du tableau ci-dessus en changeant de persona. Montrer un refus (revendre plus que ce qu'on a, ou un trade après échéance) et un lien explorer. Garder `pnpm demo` en secours.
5. **Sécurité et qualité (1 min)** : arrondis en faveur du protocole, maths en entiers sans flottants, mise à jour de l'état avant les transferts, contraintes PDA, 39 tests, CI.
6. **Suite (1 min)** : colonne « Plus tard » du GitHub Project : résolution Pyth et résolveur, claim, indexeur, interface web, devnet.

## 4. Questions probables

**Pourquoi un LMSR plutôt qu'un AMM à produit constant (x·y = k) ?**
Le LMSR est conçu pour les marchés prédictifs : les prix des issues somment toujours à 1 (ce sont des probabilités), la perte du teneur de marché est bornée et connue à l'avance (b·ln 2), et il fonctionne dès le premier trade sans apport de liquidité des deux côtés.

**Comment calculer exp et ln sans flottants on-chain ?**
En entiers `u128` à l'échelle 1e18 : `e^-x` par réduction d'argument (`x = k·ln 2 + r`, donc `e^-x = 2^-k / e^r`) puis série de Taylor ; `ln(1+y)` par la série d'atanh, qui converge vite car `z = y/(2+y) ≤ 1/3`. Précision vérifiée contre une référence f64.

**Et les erreurs d'arrondi ?**
Le coût d'un achat est arrondi au-dessus, le montant d'une vente en dessous, avec une marge qui couvre l'erreur des séries. Un test vérifie qu'un aller-retour achat/vente ne rapporte jamais rien et qu'acheter même une seule unité coûte au moins 1.

**Le vault peut-il être vidé ?**
Non : à tout moment, vault ≥ subvention + coûts encaissés − ventes payées ≥ C(q) ≥ max(qOui, qNon), le montant à payer au pire. Testé sur des séquences de trades aléatoires (Rust) et on-chain.

**Quelles attaques sont couvertes ?**
Vendre depuis la position d'un autre (contrainte de seeds), utiliser le vault d'un autre marché (`has_one`), trader après l'échéance, sur-vendre, sandwich / variation de prix (`max_cost`, `min_return`), mauvais mint de collatéral, double initialisation de la config.

**Combien coûte un trade ?**
Environ 85 000 compute units par achat (sous la limite par défaut de 200 000). Les divisions `u128` sont coûteuses sur SBF ; une optimisation possible est de réduire le nombre de termes des séries.

**Pourquoi la résolution n'est-elle pas faite ?**
Le projet Hub couvrait 10 jours, consacrés au cœur du protocole (création, AMM, trading) et à ses tests. La résolution (Pyth / résolveur), le claim, l'indexeur et l'interface sont planifiés et estimés dans le GitHub Project pour un prochain projet. Le modèle de données les prévoit déjà (`resolution_source`, `status`, `outcome`).
