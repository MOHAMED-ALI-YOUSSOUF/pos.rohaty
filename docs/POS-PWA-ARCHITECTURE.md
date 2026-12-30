# Rohaty POS : installation, fonctionnement et dépannage

Rohaty POS est la caisse de Rohaty QRMenu (`https://pos.rohaty.com/pos`). C'est le même site web que le tableau de bord, mais il s'installe comme une application, fonctionne avec un ou deux écrans et continue de vendre quand Internet est coupé.

Ce document s'adresse à deux lecteurs :

- **le gérant ou l'installateur** : parties 1 à 8 ;
- **le développeur** : parties 9 à 12.

**Sommaire**

1. [L'essentiel](#1-lessentiel)
2. [Installer l'application](#2-installer-lapplication)
3. [Caisse à un écran](#3-caisse-à-un-écran)
4. [Caisse à deux écrans](#4-caisse-à-deux-écrans)
5. [Travailler sans Internet](#5-travailler-sans-internet)
6. [La synchronisation](#6-la-synchronisation)
7. [Impression et tiroir-caisse](#7-impression-et-tiroir-caisse)
8. [Dépannage](#8-dépannage)
9. [Limites du matériel et du logiciel](#9-limites-du-matériel-et-du-logiciel)
10. [Sécurité et isolation des restaurants](#10-sécurité-et-isolation-des-restaurants)
11. [Architecture du code](#11-architecture-du-code)
12. [Essais et mise en ligne](#12-essais-et-mise-en-ligne)

---

## 1. L'essentiel

- **Première ouverture avec Internet, toujours.** Ouvrez la caisse une fois en ligne et attendez que « Caisse 1 » (ou 2, 3…) s'affiche en haut. Sans ce numéro, l'appareil ne peut pas vendre hors connexion.
- **Une coupure n'arrête pas les ventes.** Elles sont gardées sur l'appareil, puis envoyées toutes seules au retour d'Internet.
- **N'effacez jamais les données de navigation d'une caisse** tant que des ventes attendent leur envoi. Elles n'existent que sur cet appareil : personne ne pourrait les retrouver.
- **Le second écran est facultatif.** Tout se fait avec un seul.
- **Les tickets partent à l'imprimante thermique grâce à QZ Tray**, un programme gratuit à installer sur l'ordinateur. Un navigateur seul ne sait pas le faire.

## 2. Installer l'application

L'installation est facultative. Elle donne une icône, une fenêtre sans barre d'adresse et un lancement plus rapide. Les données sont les mêmes que dans le navigateur.

| Appareil | Comment faire |
| --- | --- |
| Windows 10 ou 11, **Chrome** | Ouvrir `pos.rohaty.com/pos`, puis cliquer sur **Installer** en haut de la caisse. Sinon : menu ⋮ > *Caster, enregistrer et partager* > *Installer la page en tant qu'application*. |
| Windows 10 ou 11, **Edge** | Même bouton **Installer**. Sinon : menu ⋯ > *Applications* (parfois sous *Plus d'outils*) > *Installer ce site en tant qu'application*. |
| **Android** (téléphone, tablette, terminal) | Dans Chrome, même bouton **Installer**. Sinon : menu ⋮ > *Ajouter à l'écran d'accueil*. |

Les intitulés des menus changent un peu selon la version du navigateur. Le bouton **Installer** de la caisse n'apparaît que si le navigateur le permet et si l'application n'est pas déjà installée.

Un clic droit (ou un appui long) sur l'icône donne deux raccourcis : **Écran client** et **Tableau de bord**.

**Gardez toujours le même navigateur sur une caisse.** Chaque navigateur a son propre stockage : pour Rohaty, Chrome et Edge sur le même ordinateur sont deux caisses différentes, avec deux numéros.

### Mises à jour

Il n'y a rien à télécharger. La caisse cherche une nouvelle version chaque heure. Quand elle est prête, le bouton **Mettre à jour** apparaît en haut, uniquement en ligne, sur « Nouvelle » et avec un panier vide : une mise à jour ne coupe jamais une vente. Fermer puis rouvrir la caisse suffit aussi.

## 3. Caisse à un écran

Convient à un ordinateur, un portable, une tablette ou un terminal tactile.

1. Avec Internet, ouvrir `https://pos.rohaty.com` et se connecter.
2. Ouvrir la caisse (`/pos`) et attendre **Caisse N** en haut à gauche.
3. Installer l'application (partie 2).
4. Régler l'impression (partie 7), si l'appareil a une imprimante.
5. Dans **Paramètres**, vérifier les modes de paiement, le plafond de remise des caissiers et le tiroir-caisse.
6. **Essayer une coupure** : couper le Wi-Fi, faire une vente, le rétablir, vérifier que « Vente C1-001 envoyée » s'affiche.

Sur un petit écran, le panier et les produits se partagent la place : le bouton avec le ticket, en haut à droite, passe de l'un à l'autre. Les montants se saisissent au clavier ou sur le pavé tactile affiché à l'écran.

### Qui peut faire quoi

| | Gérant | Caissier | Serveur |
| --- | :---: | :---: | :---: |
| Prendre une commande, l'envoyer en cuisine | ✓ | ✓ | ✓ |
| Encaisser, annuler, sortie de caisse | ✓ | ✓ | |
| Accorder une remise | sans plafond | jusqu'au plafond réglé | |
| Tableau de bord, produits, paramètres | ✓ | | |

Le plafond des caissiers est à 0 % au départ : ils ne voient pas les remises tant que le gérant ne l'a pas relevé. Aucun écran ne permet encore de créer un compte caissier ou serveur.

## 4. Caisse à deux écrans

L'écran client montre le nom et le logo du restaurant, les produits, les quantités, les prix, la remise, le total, puis « Paiement confirmé » et un remerciement. Il est en lecture seule : aucun appui ne peut modifier la commande.

**Installation, une seule fois**

1. Brancher le second écran, puis dans Windows appuyer sur `Windows` + `P` et choisir **Étendre**. En mode « Dupliquer », les deux écrans montrent la même chose et rien ne peut être placé.
2. Dans la caisse, appuyer sur **Écran client**, puis **Ouvrir l'écran client**.
3. Si le navigateur demande l'autorisation de gérer les fenêtres sur tous les écrans, **l'accepter**.
4. Appuyer sur **Mettre en plein écran**.

**Chaque jour** : refaire les étapes 2 et 4. Un site ne peut pas ouvrir une fenêtre tout seul au démarrage.

| Ce que dit la caisse | Que faire |
| --- | --- |
| « Écran client ouvert sur le second écran » | Rien, tout est en place. |
| « Fenêtre ouverte. Faites-la glisser… » | Le navigateur n'a pas pu la placer (autorisation refusée, écrans dupliqués, autre navigateur). La glisser à la main, puis plein écran ou `F11`. |
| « Le navigateur a bloqué la fenêtre » | Autoriser les fenêtres pop-up du site dans la barre d'adresse, puis recommencer. |

Fermer l'écran client n'arrête rien : la vente continue, et la fenêtre rouverte retrouve la commande en cours. Il fonctionne aussi sans Internet, sans le logo.

L'écran client doit être ouvert **depuis la caisse, dans le même navigateur**. Une tablette séparée ne peut pas servir d'écran client. Sur un téléphone, le bouton **Écran client** est masqué, faute de place.

## 5. Travailler sans Internet

La caisse ne se fie pas à l'icône Wi-Fi : elle interroge le serveur toutes les 20 secondes, et toutes les 5 secondes pendant une coupure. Un Wi-Fi allumé mais sans Internet est donc bien détecté.

| Indicateur | Signification |
| --- | --- |
| Pastille **verte**, « En ligne » | Connectée au serveur. |
| Pastille **orange**, bandeau « Hors connexion » | Fonctionnement local. Le bandeau compte les ventes gardées. |
| « Envoi en cours… » | Synchronisation. |
| « 3 ventes hors connexion à envoyer » | Ventes en attente, avec un bouton **Envoyer**. |
| Même bandeau avec une explication | Dernier envoi échoué. Un nouvel essai se fait tout seul. |

| Sans Internet, on peut | On ne peut pas |
| --- | --- |
| Ouvrir ou rouvrir la caisse | Se connecter ou se déconnecter |
| Vendre, modifier le panier, choisir une table | Annuler une commande |
| Accorder les remises autorisées | Enregistrer une sortie de caisse |
| Envoyer en cuisine | Ouvrir le tableau de bord |
| Encaisser par tous les modes du restaurant | Encaisser une commande prise sur **une autre caisse** |
| Imprimer les tickets | Recevoir les nouveaux prix et produits |

**Numéros provisoires.** Une vente hors connexion reçoit un numéro comme `C1-007` : caisse 1, septième vente hors connexion. À l'envoi, elle prend son numéro officiel (`#45`). L'historique et les tickets réimprimés montrent les deux.

**Paiements électroniques.** Rohaty n'est relié ni à D-Money, ni à Waafi, ni aux terminaux de carte : en ligne comme hors ligne, c'est **le vendeur** qui constate le paiement. Hors connexion, la caisse le lui rappelle : « assurez-vous que le client a bien reçu la confirmation de son paiement ».

**Coupure de courant.** Chaque vente est écrite sur le disque avant que la caisse n'annonce « encaissée ». Elle est retrouvée au redémarrage, comme le panier en cours.

## 6. La synchronisation

Elle est automatique : au retour d'Internet, à l'ouverture de la caisse, quand on revient sur sa fenêtre, et depuis le tableau de bord du même appareil. Le bouton **Envoyer** la lance tout de suite.

```mermaid
flowchart LR
    A[Vente hors connexion] --> B[(Stockage de la caisse)]
    B --> C{"Serveur joignable ?"}
    C -- non --> D["Nouvel essai : 5 s, 10 s, 20 s… puis toutes les 5 min environ"]
    D --> C
    C -- oui --> E[Le serveur vérifie et enregistre]
    E -- confirmé --> F[La vente quitte la caisse]
    E -- quelque chose a changé --> G["Enregistrée et signalée au gérant"]
    G --> F
```

**Règles qui ne changent jamais**

- Une vente ne quitte la caisse qu'après la confirmation du serveur.
- Chaque vente porte un identifiant unique créé par la caisse. Envoyée deux fois, elle n'est comptée qu'une fois.
- Les ventes partent dans l'ordre. Une vente refusée ne bloque pas les suivantes.
- Une vente ne part que vers le restaurant où elle a été faite.

**Rohaty n'utilise pas** la fonction *Background Sync* des navigateurs : la caisse doit être ouverte pour envoyer. Avant d'éteindre, vérifiez que le bandeau orange a disparu. Sinon, les ventes partiront à la prochaine ouverture.

### Quand quelque chose a changé pendant la coupure

La vente a eu lieu et l'argent est reçu : elle n'est donc pas refusée, mais enregistrée et **signalée au gérant** (encadré « À vérifier », sur le Dashboard et dans Commandes).

| Situation | Ce que fait le serveur |
| --- | --- |
| Prix modifié | Garde le prix encaissé. |
| Produit épuisé ou supprimé | Garde la vente complète. |
| Table supprimée | Garde la commande, sans table. |
| Remise au-delà du plafond | Garde la remise accordée. |
| Heure de la caisse fausse | Enregistre à l'heure de l'envoi. |
| Commande **déjà payée** sur une autre caisse | N'écrase rien. La somme reçue ici **n'est pas comptée** dans les recettes : à rembourser ou à régler avec le client. |
| Commande **annulée** entre-temps | Elle reste annulée. Même règle pour la somme reçue. |

En ligne, c'est différent : un prix ou un produit modifié est refusé avant l'encaissement, et le panier se met à jour.

## 7. Impression et tiroir-caisse

### Ce qu'un navigateur sait faire, et ce qu'il ne sait pas faire

| Matériel | Navigateur seul | Avec QZ Tray (Windows, macOS, Linux) |
| --- | --- | --- |
| Imprimante thermique **USB** | Seulement par la fenêtre d'impression, avec un clic. Pas d'accès direct : le pilote de Windows garde l'imprimante pour lui. | ✓ Ticket direct, sans fenêtre. |
| Imprimante thermique **réseau** (Ethernet, Wi-Fi) | Pareil | ✓ Une fois ajoutée comme imprimante dans Windows. |
| Imprimante thermique **Bluetooth** | Pareil | ✓ Si Windows la présente comme une imprimante. |
| **Tiroir-caisse** | ✗ Impossible | ✓ Branché sur l'imprimante des reçus (prise RJ11 ou RJ12). |
| **Lecteur de codes-barres** | Il écrit comme un clavier, mais Rohaty n'a ni code-barres sur les produits ni champ pour le recevoir : **pas utilisable aujourd'hui**. | Sans objet |
| Tablette ou téléphone **Android** | Seulement par la fenêtre d'impression d'Android. | ✗ QZ Tray n'existe pas sur Android. |

### Régler une imprimante thermique

Il faut une imprimante **ESC/POS** avec du papier de **80 mm**, ce qui est le cas de la plupart des imprimantes de caisse.

1. Installer le pilote de l'imprimante, puis imprimer une page de test depuis Windows.
2. Installer **QZ Tray** depuis `https://qz.io/download/` et le lancer. Son icône apparaît près de l'horloge. Vérifier qu'il démarre avec Windows.
3. Dans Rohaty : **Paramètres** > **Impression** > **Détecter les imprimantes**.
4. Si le navigateur demande l'accès aux « Applis sur l'appareil », **l'autoriser**. Si QZ Tray demande une confirmation, choisir *Allow*.
5. Choisir l'imprimante cuisine et l'imprimante reçu, puis **Tester cuisine** et **Tester reçu**.
6. **Enregistrer les imprimantes**, puis recharger la caisse.

**Avec plusieurs caisses** : ce réglage est commun à tout le restaurant. L'imprimante doit donc porter **exactement le même nom** dans Windows sur chaque ordinateur (Paramètres Windows > Imprimantes > Renommer).

### Le tiroir-caisse

Le brancher sur l'imprimante des reçus, activer **Tiroir-caisse branché sur l'imprimante reçu**, essayer avec **Ouvrir le tiroir**, puis enregistrer. Il s'ouvre aux paiements en espèces et aux sorties de caisse, jamais pour un autre paiement ni pour une réimpression.

### Ce qui se passe à chaque ticket

Tout ticket part directement à l'imprimante, réimpressions comprises, avec ou sans Internet. La fenêtre du navigateur ne s'ouvre seule que si l'imprimante ne pourra **jamais** sortir le ticket : aucune imprimante réglée, texte en arabe, ou paiement introuvable. En cas de panne, la vente reste enregistrée et la caisse propose **Réessayer** ou **Ouvrir le ticket**.

### Les confirmations de QZ Tray

QZ Tray est gratuit, mais il demande une confirmation à chaque impression tant que le site n'a pas de certificat reconnu. Deux moyens de les supprimer : un certificat acheté à QZ Industries, ou un certificat créé par vous et installé sur chaque caisse (`override.crt`). Aucun des deux n'est en place aujourd'hui.

## 8. Dépannage

### Ventes et connexion

| Problème | Solution |
| --- | --- |
| « Hors connexion » alors que le Wi-Fi est allumé | Le serveur ne répond pas. Continuer à vendre, vérifier la box. La caisse se reconnecte seule en quelques secondes. |
| Des ventes restent « à envoyer » | Lire l'explication du bandeau, puis **Envoyer**. Si elle dit « Session expirée », se reconnecter **sur cette caisse** : les ventes y sont toujours. |
| « Un caissier ou le gérant doit se connecter pour l'envoyer » | Un serveur ne peut pas envoyer un encaissement. Connecter un compte autorisé sur cette caisse. |
| « Des ventes d'un autre restaurant attendent sur cet appareil » | Normal si l'appareil a servi ailleurs. Elles partiront quand un compte de ce restaurant s'y connectera. |
| « Cette caisse n'a pas encore de numéro » | L'ouvrir une fois avec Internet et attendre « Caisse N ». |
| « Réponse du serveur non reçue » | Appuyer sur **Vérifier la commande**, ou **Continuer hors connexion**. Ne pas refaire la vente à la main : elle ne sera pas comptée deux fois. |
| « La caisse est déjà ouverte dans un autre onglet » | Fermer l'autre onglet. La vente fonctionne, mais ce panier-ci ne sera pas conservé. |
| « Cet appareil ne peut pas conserver le panier » | Navigation privée, stockage refusé ou disque plein. Ne pas utiliser la navigation privée pour une caisse. |
| « Pas de connexion Internet » à la place de la caisse | Cet appareil n'a jamais ouvert la caisse en ligne, ou quelqu'un s'est déconnecté. Attendre Internet. |
| L'ordinateur s'est éteint, et la caisse demande de se connecter | Possible si la connexion datait de moins de 30 secondes. Se reconnecter : les ventes sont toujours là. |
| Le gérant voit « À vérifier » | Lire l'explication (partie 6), régler le cas, puis **Marquer comme vérifiée**. |
| Appareil perdu ou volé | Changer le mot de passe du compte avec **Mot de passe oublié ?** sur la page de connexion : cela déconnecte tous les appareils de ce compte. |

### Impression

| Problème | Solution |
| --- | --- |
| « QZ Tray non disponible » | Lancer QZ Tray (icône près de l'horloge), puis **Réessayer**. |
| « Le navigateur interdit à ce site de joindre QZ Tray » | Cliquer sur l'icône à gauche de l'adresse, autoriser **Applis sur l'appareil**, puis réessayer. L'autorisation vaut pour une seule adresse de site. |
| « Imprimante introuvable : … » | Le nom n'est pas le même dans Windows sur cet ordinateur. La renommer ou refaire **Détecter les imprimantes**. |
| « Ticket envoyé à l'imprimante », mais rien ne sort | Imprimante éteinte, sans papier ou hors réseau. Windows a gardé le ticket et le sortira ensuite : regarder la file d'impression **avant** de réimprimer. |
| « L'imprimante ne répond pas » | Souvent une confirmation de QZ Tray cachée derrière la caisse. Regarder dans la barre des tâches. |
| Le tiroir ne s'ouvre pas | Vérifier le câble vers l'imprimante, l'option dans Paramètres, puis **Ouvrir le tiroir**. |
| Les accents manquent | Voulu : seules les lettres de base sortent bien sur toutes les imprimantes. |

### Écran client et mises à jour

| Problème | Solution |
| --- | --- |
| L'écran client reste sur « Bienvenue » | Il doit venir du même navigateur et du même compte que la caisse. Le fermer et le rouvrir depuis la caisse. |
| Pas de plein écran | Bouton **Plein écran** de la fenêtre client, ou `F11`. |
| « Mettre à jour » n'apparaît pas | Revenir sur « Nouvelle » avec un panier vide, en ligne ; ou fermer et rouvrir la caisse. |

### À ne pas faire sur une caisse

- Effacer les données de navigation ou désinstaller le navigateur quand des ventes attendent.
- Utiliser la navigation privée.
- Refaire une vente « pour être sûr » : vérifier d'abord dans **Commandes**.

## 9. Limites du matériel et du logiciel

**Jamais essayé sur du vrai matériel.** Les tickets et le tiroir ont été vérifiés avec une imprimante simulée et avec QZ Tray vers une imprimante PDF. Aucune imprimante thermique ni aucun tiroir-caisse réel n'a encore été branché. Faire les essais de la partie 7 avant le premier service.

| Sujet | Limite |
| --- | --- |
| Papier | 80 mm seulement. Le papier de 58 mm n'est pas géré. |
| Langue des tickets | Accents retirés. L'arabe passe par la fenêtre du navigateur. |
| État de l'imprimante | « Envoyé » veut dire « remis à Windows », pas « imprimé ». |
| Placement automatique du second écran | Chrome et Edge sur ordinateur. Ailleurs, à la main. |
| iPhone et iPad | Non visés, et jamais essayés. |
| Taxes | Les prix sont toutes taxes comprises. Il n'existe pas de réglage de taxe, donc la ligne « Taxes » de l'écran client ne s'affiche jamais. |
| Commandes d'une autre caisse | Encaissables seulement en ligne : sans serveur, deux caisses pourraient encaisser la même. |
| Appareil perdu ou cassé pendant une coupure | Les ventes non envoyées sont perdues avec lui. |

## 10. Sécurité et isolation des restaurants

La règle : **le serveur ne croit jamais la caisse sur parole.**

- **Isolation.** Chaque table est protégée par les règles d'accès de PostgreSQL (RLS). Le restaurant est déduit du compte connecté, jamais de ce que la caisse envoie.
- **Ventes.** Commande, articles et paiement passent par des fonctions de la base (`create_order`, `pay_order`, `cancel_order`, `sync_sale`) : tout ou rien. Personne, gérant compris, ne peut écrire directement dans ces tables.
- **Synchronisation.** `sync_sale` refuse une vente d'un autre restaurant (`OTHER_RESTAURANT`), revérifie le rôle, recalcule les totaux et n'enregistre qu'une fois. Un même identifiant avec un autre contenu n'est jamais confirmé (`OPERATION_MISMATCH`).
- **Terminaux.** Chaque navigateur reçoit un identifiant et un numéro propres au restaurant (`register_terminal`). Chaque vente retient sa caisse et son vendeur.
- **Rôles.** Vérifiés par la base, pas seulement cachés à l'écran. Un compte désactivé n'accède plus à rien.
- **Journal.** Chaque envoi laisse une ligne dans `sync_operations`, lisible par le restaurant seul et modifiable par personne. Le gérant peut seulement marquer « vérifiée ».
- **Sur l'appareil.** Une déconnexion efface le catalogue, le panier et les commandes gardées. Elle conserve les ventes à envoyer, après avoir prévenu. Elle ne concerne que cet appareil : les autres caisses du même compte continuent.
- **Service Worker.** Il ne garde que la page hors ligne et les fichiers du programme, jamais une donnée du restaurant.
- **Écran client.** `BroadcastChannel` relie deux fenêtres d'un même navigateur. Ce n'est ni une protection, ni un moyen de synchroniser des appareils. Seuls les noms, quantités, prix et totaux y passent.

**Points connus**

- Les ventes gardées sur l'appareil ne sont pas chiffrées. Protéger la session Windows par un mot de passe.
- Le plafond de remise fait partie de la fiche publique du restaurant : quelqu'un de technique peut le lire, mais pas le modifier.
- Dans Supabase, la protection contre les mots de passe déjà volés est désactivée. Elle s'active dans *Authentication* ; vérifier qu'elle est comprise dans l'offre souscrite.

## 11. Architecture du code

Next.js 16 (App Router), Supabase, Zustand, Tailwind. Une seule bibliothèque ajoutée pour le hors connexion : `idb`.

```mermaid
flowchart TB
    subgraph Appareil
        POS["Caisse (/pos)"] -- BroadcastChannel --> CD[Écran client]
        POS --> IDB[("IndexedDB rohaty-pos")]
        SW[Service Worker] --> OFF["Page /offline"]
        OFF --> IDB
        POS -- WebSocket local --> QZ[QZ Tray] --> IMP["Imprimante, tiroir"]
    end
    POS -- fonctions SQL --> DB[(Supabase)]
    IDB -- sync_sale --> DB
```

| Dossier ou fichier | Rôle |
| --- | --- |
| `src/app/pos/` | Caisse, panneau des commandes, sortie de caisse, écran client. |
| `src/app/offline/` | Seule page gardée par le Service Worker. Rouvre la caisse, l'écran client ou un ticket depuis la copie locale. |
| `src/app/sw.js/` | Service Worker, régénéré à chaque build avec un numéro de version. |
| `src/lib/pwa/` | Installation du Service Worker, retour à la vraie page quand Internet revient. |
| `src/stores/connection-store.ts` | État de la connexion : interroge Supabase, pas `navigator.onLine`. |
| `src/lib/offline/db.ts` | Base locale. **Le seul endroit** qui lit et écrit IndexedDB. |
| `src/lib/offline/sync.ts` | File d'envoi : ordre, verrou entre onglets, nouveaux essais. |
| `src/lib/offline/cart.ts` | Panier conservé, déconnexion. |
| `src/lib/services/` | Appels aux fonctions de vente, tri entre refus et réponse perdue. |
| `src/lib/sync-issues.ts` | Explications des ventes « À vérifier ». |
| `src/lib/customer-display/` | Diffusion du panier, placement de la fenêtre. |
| `src/lib/printing/` | `escpos.ts` met en forme, `qz.ts` envoie, `use-print-ticket.ts` gère les échecs. |
| `src/lib/discount.ts` | Seul calcul des totaux, pour la caisse, l'écran client et les tickets. |
| `supabase/migrations/` | Structure, règles d'accès et fonctions de vente. |

### La base locale (`rohaty-pos`, version 3)

| Magasin | Contenu | Effacé à la déconnexion |
| --- | --- | :---: |
| `register` | Catalogue, tables, réglages du dernier restaurant ouvert | oui |
| `carts` | Un panier par vendeur | oui, sauf une vente sans réponse du serveur |
| `openOrders` | Commandes de cette caisse à encaisser | oui |
| `terminals` | Identifiant et numéro de la caisse, dernier numéro provisoire | non |
| `sales` | Ventes à envoyer, dans l'ordre | non |

Les ventes s'écrivent en mode `strict` : la caisse n'annonce rien tant que le disque n'a pas répondu.

### Trois cas à ne jamais confondre

1. **Refus** (code `P0001`) : la base a répondu, rien n'est enregistré.
2. **Réponse perdue** (pas de code, ou base coupée) : la vente est peut-être enregistrée. On renvoie **le même identifiant**, jamais un nouveau.
3. **Compte en cause** (`42501`, `PGRST3…`) : session expirée ou droit manquant. La file s'arrête et garde tout.

### Règles pour modifier ce code

- Ne jamais retirer une vente de `sales` avant la réponse du serveur.
- Tout changement de `sync_sale` doit rester compatible avec les ventes gardées par la version précédente.
- Changer la structure d'IndexedDB : augmenter la version et ajouter un cas dans `upgrade`, sans toucher aux anciens.
- Changer les messages de l'écran client : changer aussi `v1` dans `displayChannelName`.
- Ne jamais mettre en cache une page de la caisse ou une réponse de Supabase.

## 12. Essais et mise en ligne

```bash
npx tsc --noEmit     # types
npm run lint
npm test             # calculs, tickets, base de données (PostgreSQL embarqué)
npm run test:e2e     # vrai build de production, dans Chrome et Edge
```

Les essais navigateur utilisent un faux Supabase local (`tests/e2e/mock-supabase.mjs`), avec les vraies migrations et les vraies règles d'accès. Ils ne touchent jamais la base de production et échouent s'ils la contactent. Chrome et Edge doivent être installés.

Les essais de caisses simultanées (`tests/db/concurrency.test.ts`) demandent un vrai PostgreSQL 17 : donner son dossier `bin` dans la variable `PG_BIN`. Sans elle, ils sont ignorés.

### Ce que demandait le cahier des charges

| Domaine | Points vérifiés | Fichiers |
| --- | --- | --- |
| PWA | Installable dans Chrome et Edge, fenêtre sans barre d'adresse, mise à jour, cache | `pwa`, `installed-app` |
| Hors connexion | Ouverture, commande, espèces, fermeture et arrêt net, retour, 150 ventes d'affilée, doublons, erreurs | `offline`, `offline-sales`, `installed-app` |
| Deux écrans | Ouverture, suivi du panier, paiement, fermeture, aucun second écran | `customer-display` |
| Sécurité | Restaurants, comptes, rôles, ventes hors connexion | `isolation`, `sales`, `offline-sales`, `roles` |
| Plusieurs caisses | Encaissements simultanés, annulations croisées, déconnexion | `concurrency`, `sales` |
| Impression et tactile | Tickets, réimpression, pannes, tiroir, taille des boutons | `printing`, `escpos`, `touch` |

**Pas automatisé** : le clic sur « Installer » jusqu'à l'icône de Windows, les appareils Android, le vrai matériel d'impression.

### Mettre en ligne

Le site est publié par **Netlify** : fusionner dans `main` met en ligne en une minute environ. Une pull request publie un aperçu **relié à la vraie base** ; `[skip netlify]` dans son titre l'évite.

1. Appliquer d'abord les nouvelles migrations. Elles sont écrites pour que la version en ligne continue de fonctionner.
2. Fusionner la pull request.
3. Faire une vente, puis une vente hors connexion, et vérifier les deux dans **Commandes**.

### Revenir en arrière

Les ventes gardées sur les caisses survivent à un retour en arrière, mais :

- **avant les remises (lot 6)** : l'ancienne version enverrait les ventes remisées **sans leur remise**. Attendre qu'aucune caisse n'ait de vente en attente ;
- **avant les ventes hors connexion (lot 5)** : l'ancienne version ne sait plus ouvrir la base locale. Elle vend en ligne, sans numéro de caisse ni panier conservé. Les ventes en attente partent au retour de la nouvelle version.
