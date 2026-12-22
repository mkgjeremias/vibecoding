# SPEC — Tournées commerciales

## Objectif

Aider les commerciaux terrain de Jeremias France (installateurs, fumistes, bureaux d'études, distributeurs du bâtiment et du chauffage) à préparer leurs tournées simplement, et donner à la direction un tableau de pilotage.

Le retour sur la version précédente : elle était trop complexe, on ne savait pas par où commencer ni comment choisir les comptes à voir, et la direction n'avait pas de pilotage.

Itération actuelle : un prototype de démonstration, avec des données fictives enregistrées dans Supabase (ou dans le navigateur si la base n'est pas configurée). Services externes limités au fond de carte IGN et à Supabase ; le CRM n'est ouvert que par des liens directs.

## Utilisateurs

| Rôle | Qui | Écrans |
|---|---|---|
| **Commercial** | 11 itinérants, un par secteur | Préparer, Ma tournée |
| **Direction** | Directeur commercial | Pilotage, Paramètres |

- Les 2 commerciaux sédentaires ne sont pas concernés.
- Rythme : lundi au bureau, tournées du mardi au vendredi. Objectif : au moins 10 visites par semaine.
- Le commercial prépare d'abord sa tournée, puis prend ses rendez-vous aux heures proposées.

## Secteurs

| Secteur | Départements |
|---|---|
| AA | 60, 75, 78, 92, 93, 94, 95 |
| AB | 10, 28, 41, 45, 51, 77, 89, 91 |
| AC | 14, 27, 50, 61, 76 |
| AE | 02, 08, 59, 62, 80 |
| FB | 52, 54, 55, 57, 67, 68, 70, 88, 90 |
| FC | 18, 22, 23, 29, 35, 36, 37, 44, 49, 53, 56, 72, 79, 85, 86, 87, 2A, 2B |
| BA | 03, 07, 21, 42, 43, 58, 63, 71 |
| BB | 01, 25, 26, 38, 39, 69, 73, 74 |
| CA | 04, 05, 06, 13, 30, 34, 83, 84 |
| CB | 16, 17, 19, 24, 32, 33, 40, 46, 47, 64, 65 |
| CD | 09, 11, 12, 15, 31, 48, 66, 81, 82 |

FC est un découpage provisoire et très étendu. Il sert de démonstration des tournées sur plusieurs jours.

## Parcours commercial

**Tournée suggérée** (en tête de « Préparer ») : le commercial répond à trois questions sur ses objectifs du moment (priorité : un peu de tout, clients à risque, devis en attente, prospection, visites en retard ; activité ; département ou « là où il y a le plus à faire » ; date). L'application propose une tournée déjà ordonnée qui respecte les limites, avec les comptes de la priorité en tête et la raison principale de chaque visite. « Utiliser cette tournée » ouvre directement l'étape 3 (découpage en plusieurs jours déjà accepté s'il était annoncé) ; « Ajuster les comptes » ouvre l'étape 2 avec la sélection. Les réponses sont mémorisées sur l'appareil.

**Préparer**, en 3 étapes avec Suivant et Retour :
1. **Où aller ?** Les départements du secteur, avec le nombre de comptes à voir (en retard, à risque, devis en attente, prospects chauds) et une carte. Le commercial choisit les départements et la date.
2. **Qui voir ?** Les comptes triés par priorité, filtrables par activité et par type. Chaque ligne montre, dans cet ordre : le nom et le statut (avec la distance estimée au trajet ou au domicile), les raisons en clair sans score, puis la commune, le type et les activités en petit. Une présélection automatique remplit le temps disponible. Un compteur suit en direct les visites, les km et les jours.
3. **Caler les rendez-vous.** Nom de la tournée (facultatif, 60 caractères ; à défaut, les départements visités), repris dans « Mes tournées préparées » et dans « Ma tournée ». Itinéraire par jour, heure à proposer, téléphone et bouton « Rendez-vous confirmé ». Boutons « Créer le RDV dans le CRM » (rendez-vous prérempli : objet, lieu, heure, compte) et « Mail au client (CRM) ». Glisser-déposer possible, créneau prospection en option. La tournée est « prête » quand tous les rendez-vous sont confirmés.

**Alertes** : rouge seulement pour ce qui bloque, en un seul encart. Orange pour ce qui est à vérifier, regroupé dans un encart repliable « N points à vérifier ». Gris pour l'information. Les trajets par la mer ou à travers un estuaire sont signalés par une icône sur l'étape concernée, avec le détail au survol. Un rendez-vous décalé est signalé par un court texte orange sous l'étape. Les cartes utilisent une échelle de bleus.

**Ma tournée** (mobile) : les visites jour par jour, avec un bouton « Fiche CRM », puis un compte-rendu rapide (résultat, prochaine action, date de relance, note). La note se dicte avec le micro du clavier du téléphone (une aide le rappelle sous le champ) : pas de reconnaissance vocale dans l'application, qui enverrait le son à un service externe.

**Liens vers le CRM** (Dynamics 365) : simples liens qui ouvrent le CRM dans un nouvel onglet (fiche du compte, nouveau rendez-vous prérempli, nouveau mail lié au compte), aussi depuis la fiche compte. L'adresse du CRM se règle dans Paramètres ; tant qu'elle est vide, les boutons sont grisés. Aucune donnée n'est échangée avec le CRM.

## Pilotage direction

Dans l'ordre de l'écran :
1. **Filtres** : période, secteur, activité. Comparaison automatique avec la période précédente de même durée (indisponible pour 12 mois, l'historique de démonstration couvrant un an).
2. **Quatre tuiles** avec leur évolution :
   - visites par semaine et par commercial, par rapport à l'objectif ;
   - chiffre d'affaires : commandes HT datées dans la période, évolution en % ;
   - transformation : part des visites avec devis ou commande ;
   - km parcourus et émissions de CO₂ (km × facteur réglable, 0,2 kg/km par défaut, ordre de grandeur ADEME), avec les km par visite ; évolution en %.

   Les autres indicateurs (clients A et B vus dans leur fréquence, clients à risque sans visite prévue et leur CA, compte-rendus, temps chez les clients) restent dans le tableau détaillé par commercial, avec le CA et le CO₂.
3. **Visites par semaine de l'équipe** sur 8 semaines complètes, avec la ligne d'objectif.
4. **Résultat des visites** : barre empilée (commande, devis, positif, neutre, négatif, absent, sans compte-rendu).
5. **Activités** : part du portefeuille et part des visites.
6. **Visites par semaine par commercial** : barres horizontales triées, ligne d'objectif, orange sous l'objectif. Un clic affiche le tableau détaillé du commercial.
7. **Carte des secteurs** en échelle de bleus.

Pas de rouge sur cet écran : la couleur sert uniquement à la comparaison avec l'objectif. Les graphiques sont en SVG et HTML, sans bibliothèque. Les données viennent uniquement des visites déclarées et des tournées prévues.

## Données et règles

- Le modèle comprend : secteur, commercial, compte (type, une ou plusieurs activités : fumisterie individuelle, fumisterie tertiaire, ventilation, industrie), contact (une ou plusieurs personnes par compte, dont un contact principal), visite, échange, devis, commande et tournée.
- **Stockage** : base Supabase (tables et règles dans `supabase/schema.sql`), lue et écrite par son API REST avec de simples appels `fetch`, sans bibliothèque. L'adresse du projet et la clé publique se renseignent dans `js/config.js` ; vide, l'application garde les données de démonstration dans le navigateur (prototype, tests, page partagée).
  - Droits : tout le monde lit et ajoute. Modification seulement pour les tournées et leurs étapes, le compte-rendu d'une visite, les champs de la fiche compte (important, étape du prospect, prochaine action) et les contacts. Suppression seulement pour les tournées (et leurs étapes) et les contacts (RGPD). Les paramètres sont ajoutés à chaque enregistrement, le plus récent fait foi.
  - Les enregistrements partent dans l'ordre ; sans réseau, ils attendent sur l'appareil et partent au retour de la connexion. Une base vide propose de charger les données de démonstration. « Réinitialiser les données » n'existe qu'en stockage local.
  - Statuts, comptes à voir, priorité, CA 12 mois, km et horaires ne sont pas stockés : ils sont recalculés.
- **Fréquence de visite** réglable : A tous les 42 jours (6 semaines), B tous les 91 jours (3 mois), C tous les 182 jours (6 mois). Un compte est **à voir** s'il est en retard sur sa fréquence, s'il est client à risque, s'il a un devis en attente, ou si c'est un prospect chaud.
- **Statuts calculés** :
  - client à risque : aucune visite depuis 120 jours, ou CA des 6 derniers mois en baisse de plus de 30 % quand la référence atteint 3 000 € ;
  - prospect chaud : score ≥ 60, ou rendez-vous obtenu, ou devis envoyé ;
  - compte important : coché, ou CA 12 mois ≥ 40 000 €.
- **Paramètres** (direction) : chaque section commence par une explication en clair. La fréquence de visite et les statuts des comptes sont illustrés par un exemple calculé avec les réglages en cours (date à laquelle un client redevient à voir, statut par statut).
- **Priorité** : elle est calculée en interne pour trier les comptes et n'est jamais affichée.
- **Calcul des tournées** : vol d'oiseau × 1,3 à 60 km/h, plus proche voisin puis 2-opt. Départ 8h00, visite de 60 min, pause 12h00–13h00, alerte de retour après 18h30, trajets majorés de 15 %, 1 h de temps libre par jour.
- **Plusieurs jours** : proposé si une visite est à plus de 2 h de route ou si la journée finit trop tard, et seulement si chaque jour compte au moins 3 visites. Le commercial accepte ou refuse. La nuit se passe dans la commune de la dernière visite.
- **Limites logiques** (réglables par la direction) :
  - au moins 3 visites par jour de tournée ; en dessous, la tournée ne peut pas être « prête » ;
  - au plus 120 km par visite (km de la tournée ÷ nombre de visites) ; au-delà, l'étape « Qui voir ? » est bloquée avec le message « Tournée peu rentable : ajoutez des comptes sur le trajet (N disponibles) » et un bouton qui ajoute les comptes à voir situés à moins de 15 km de l'itinéraire ;
  - jauge « km par visite » visible en continu à l'étape « Qui voir ? » : vert jusqu'à 80 km, orange de 80 à 120 km, bloquant au-delà.

## Contraintes

- HTML, CSS et JavaScript **sans framework, sans build ni installation**. Seule bibliothèque : Leaflet, en copie locale.
- Appels réseau limités au fond de carte (Plan IGN) et aux applications de fonctionnement de l'entreprise (base de données Supabase, CRM Dynamics 365). Aucun autre service externe.
- **Données privées** : les données réelles (comptes, contacts, chiffre d'affaires) sont confidentielles. Elles ne doivent être accessibles qu'avec la clé secrète, jamais écrite dans la page. La clé publique est réservée aux données fictives de démonstration.
- Points de branchement préservés : DataService (stockage local ou Supabase ; Dynamics plus tard) et fournisseur d'itinéraire (future API routière).
- **Aucune géolocalisation** du commercial.
- Interface en français avec le vocabulaire du terrain.
- **Charte graphique** : design system Jeremias. Bleu `#004f9f` pour les titres, la barre du haut et les boutons principaux ; bleu clair `#009fe3`, vert clair `#a5c715`, orange `#f18825` et orange clair `#fbba00` pour les graphiques et les statuts ; filet jaune `#ffed00` sous la barre. Texte courant bleu-gris foncé, fond clair, boutons et étiquettes en pastilles arrondies. Police Gotham si elle est installée sur le poste (elle n'est pas copiée dans le projet, car elle est sous licence), sinon la police système. Seul le rouge, hors charte, signale un blocage.

## Hors périmètre et limites

- Hors périmètre : mode hors ligne complet, échange de données avec le CRM (seuls des liens directs existent), authentification.
- Sans authentification, la base ne sait pas qui écrit : toute personne qui a l'adresse de l'application peut lire et ajouter, et modifier ou supprimer les tournées et les contacts. Acceptable uniquement avec des données fictives ; avec des données réelles, il faudra des comptes (Supabase Auth) et des règles par commercial.
- Les identifiants CRM des comptes de démonstration sont fictifs : les liens n'ouvrent une vraie fiche qu'avec les données réelles.
- Le vol d'oiseau sous-estime les trajets en relief, autour des estuaires (seules la Gironde et la Loire sont signalées) et vers la Corse (ferry signalé, mais non compté).
- Les comptes sont positionnés au centre de leur commune.
