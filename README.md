# Sillage V2

Lecteur de playlists Spotify dans le navigateur, avec une file d’attente, des repères de début de lecture et six morceaux de démonstration. La lecture utilise le Web Playback SDK dans l’onglet ouvert.

## Essayer la démo

Depuis la racine du dépôt, avec Python 3, lance le serveur local.

```sh
python3 -m http.server 8000 --bind 127.0.0.1 --directory dist
```

Ouvre [la démo](http://127.0.0.1:8000/) dans ton navigateur. La démo fonctionne sans compte. Le dossier `dist/` contient les fichiers prêts à servir.

## Connecter Spotify

1. Dans le [tableau de bord Spotify](https://developer.spotify.com/dashboard), ouvre ton application et vérifie que Web API et Web Playback SDK sont activés. La lecture Spotify requiert un compte Premium.
2. Ajoute l’adresse de retour exacte affichée par Sillage, barre oblique finale comprise. Pour la démo locale, utilise `http://127.0.0.1:8000/`. Conserve les adresses des autres installations.
3. Dans Sillage, choisis **Se connecter**. Saisis le Client ID public et continue sur la page officielle de Spotify. Sillage utilise OAuth avec PKCE. Ne place ni mot de passe, ni Client Secret, ni jeton dans le dépôt.
4. Choisis une playlist et lance un titre. Sur iPhone, ouvre Sillage directement dans Safari, puis touche **Lire ici** si le navigateur demande un geste supplémentaire.

## Développer et tester

Avec Node.js 24, depuis la racine du dépôt, exécute les deux commandes suivantes. Aucune installation de dépendances npm n’est nécessaire.

```sh
node build.mjs
node --test tests/*.test.mjs
```

Modifie `src/playback.ts` et `src/account.ts` pour changer la lecture et le compte. Le script régénère uniquement `dist/playback.js` et `dist/account.js`. Les autres fichiers de `dist/` sont aussi des sources du projet. Conserve ce dossier lors des compilations.

Les tests simulent les réponses de Spotify et les interactions du navigateur. Pour valider le son sur un appareil, lance un titre avec Spotify, écoute le démarrage et vérifie que le compteur avance, puis essaie la pause et la reprise.

## Hébergement

Sers le contenu de `dist/` à la racine d’un domaine HTTPS. La copie GitHub est indépendante du site en ligne. Aucun déploiement automatique n’est configuré dans ce dépôt.
