# CTF de l'Avent

## Démarrage

    npm install
    npm start                # production : respecte les dates (10h, fuseau Europe/Paris)
    CTF_TEST=1 npm start     # test : tous les jours sont déverrouillés

PowerShell : `$env:CTF_TEST=1; npm start`

## Ajouter un challenge

Créer le dossier `challenges/<jour>/` (ex: `challenges/08/`) contenant :

- `config.json` : `{ "title": "Mon titre", "flag": "XMAS{...}" }`
- `README.md`   : l'énoncé affiché aux participants
- tout autre fichier : proposé en téléchargement

Les jours actifs sont définis dans `server.js` (`CHALLENGE_DAYS`).

## Scoring

1er solve du jour : 100 points, 2e : 99, 3e : 98... (minimum 1).
Les scores sont stockés dans `solves.json`.
