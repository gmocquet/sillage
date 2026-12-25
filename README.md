# Sillage V2

[Ouvrir le lecteur](https://gmocquet.github.io/sillage/) · [Voir les vérifications et les déploiements](https://github.com/gmocquet/sillage/actions)

Écoute les six morceaux de démonstration sans compte. Pour lire tes playlists dans cet onglet, choisis **Se connecter**. La lecture Spotify requiert un compte Premium et une application Spotify autorisée pour le Web Playback SDK et la Web API.

Touche un titre : la lecture démarre aussitôt à son point de départ. Pour cela, Sillage affiche une playlist une fois le lecteur Spotify prêt, garde ce même lecteur tant que la page est ouverte et se reconnecte seul après une coupure, puis reprend le titre demandé. Le bouton **Lire ici** n’apparaît que si le navigateur réclame un nouveau geste pour autoriser le son, ou si Spotify joue déjà sur un autre appareil.

Un titre choisi plus loin dans **À suivre** est une parenthèse : après lui, **Titre suivant** reprend la playlist là où elle en était.

Dans le [tableau de bord Spotify](https://developer.spotify.com/dashboard), ajoute une seule fois cette adresse de retour à ton application, barre oblique finale comprise. Les **Réglages Spotify** de la bibliothèque la rappellent sous **Première utilisation ? Configurer Spotify**.

```text
https://gmocquet.github.io/sillage/
```

Saisis ton mot de passe uniquement chez Spotify : sa page s’ouvre à côté de Sillage et se referme après la connexion. Sillage emploie le flux OAuth avec PKCE. Les playlists viennent du compte connecté et les jetons restent dans la session du navigateur. Les repères de lecture de Hockey Castors – Match sont publics et s’appliquent à cette playlist seulement. Les ajustements personnels restent dans ton navigateur jusqu’à la déconnexion.

## Déconnexion

**Se déconnecter** efface toutes les données de Sillage dans ce navigateur : la session, le profil, les playlists et les ajustements personnels des repères. Les autres onglets de Sillage sont déconnectés aussi.

Sillage ouvre ensuite la [page de déconnexion de Spotify](https://accounts.spotify.com/logout), seule capable de fermer la session Spotify de ce navigateur. Elle s’ouvre à côté de Sillage et se referme une fois la session terminée. Si elle reste ouverte, ferme-la. Le lecteur web de Spotify est déconnecté lui aussi. Les autres appareils et l’app Spotify restent connectés.

## Écoute sur plusieurs appareils

[Spotify permet une écoute à la fois par compte](https://support.spotify.com/fr/article/supported-devices-for-spotify/). Sillage vérifie l’état du compte avant chaque commande, y compris les reprises et les changements de titre. Une reconnexion peut être nécessaire pour autoriser cette vérification (`user-read-playback-state`).

Si une écoute est active ailleurs ou si la vérification échoue, Sillage bloque la commande. **Vérifier et lire ici** refait le contrôle avant de lancer le titre. Pour écouter deux playlists en parallèle, choisis **Changer de compte Spotify** et vérifie que tu autorises un autre compte Premium ayant accès à la playlist. Sillage ne demande aucun transfert d’appareil.

La vérification et le lancement sont deux requêtes distinctes. Si un autre appareil démarre exactement entre les deux ou si Spotify tarde à signaler une écoute, la protection peut manquer ce changement. Pour une séparation complète, utilise deux comptes distincts.

## Publication

GitHub Actions vérifie les modules JavaScript et lance les tests sous Node.js 24 à chaque proposition de modification et à chaque mise à jour de la branche principale. Seul le contenu de `dist/` est déployé sur Pages après succès. Le déploiement utilise l’environnement GitHub `production`, réservé à la branche `main`.

Le Client ID de l’application Spotify vient du secret `SPOTIFY_CLIENT_ID` de cet environnement. Il n’est ni dans le dépôt ni dans les journaux. Il reste lisible dans le site publié et dans l’adresse de connexion à Spotify, comme pour toute application web : ce n’est pas un secret. Sillage n’utilise jamais le Client Secret. Pour changer de valeur :

```sh
gh secret set SPOTIFY_CLIENT_ID --env production
```

Relance ensuite la publication depuis l’onglet Actions. Les tests simulent les échanges avec Spotify. Ils ne valident pas la sortie audio d’un appareil réel.

## Développement local

Avec Node.js 24, depuis la racine du dépôt, exécute les deux commandes suivantes. Aucune installation de dépendances npm n’est nécessaire.

```sh
node build.mjs
node --test tests/*.test.mjs
```

Modifie `src/playback.ts` et `src/account.ts` pour changer la lecture et le compte. Le script régénère uniquement `dist/playback.js` et `dist/account.js`. Les autres fichiers de `dist/` sont aussi des sources du projet. Conserve ce dossier lors des compilations.

Les tests simulent les réponses de Spotify et les interactions du navigateur. Pour valider le son sur un appareil, lance un titre avec Spotify, écoute le démarrage et vérifie que le compteur avance, puis essaie la pause et la reprise.

Pour ouvrir la démo, lance `python3 -m http.server 8000 --bind 127.0.0.1 --directory dist` et ouvre [le lecteur local](http://127.0.0.1:8000/). Pour tester Spotify en local, ajoute aussi cette adresse de retour à ton application Spotify et compile avec `SPOTIFY_CLIENT_ID=ton_client_id node build.mjs`. Git ignore le fichier produit, `dist/config.js`.
