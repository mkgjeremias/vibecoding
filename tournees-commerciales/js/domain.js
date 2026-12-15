/*
 * Règles métier : libellés, paramètres, statuts calculés, comptes « à voir », priorité, indicateurs du pilotage.
 * Fonctions pures, sans accès au stockage.
 *
 * Modèle de données (objets simples) :
 *   Secteur     { id, nom, departements[], couleur, type }
 *   Commercial  { id, prenom, nom, secteurId, couleur, domicile: { adresse, commune, lat, lng } }
 *   Compte      { id, crmId?, nature: client|prospect, raisonSociale, type, activites[], adresse, codePostal, commune,
 *                 departement, lat, lng, contact{}, commercialId, secteurId, potentiel: A|B|C, important,
 *                 prochaineAction?, creeLe, etape? (prospect), score? (prospect 0-100), etapeModifieeLe?, motifPerte? }
 *   Visite      { id, compteId, commercialId, debut, dureeMin, resultat? (absent = visite sans compte-rendu),
 *                 prochaineAction?, dateRelance?, note?, tourneeId? }
 *   Echange     { id, compteId, commercialId, date, canal: appel|email|salon|autre, resume }
 *   Devis       { id, compteId, commercialId, date, montantHT, statut: en_cours|accepte|refuse, objet }
 *   Commande    { id, compteId, date, montantHT, devisId? }
 *   Tournee     { id, commercialId, nom?, date (1er jour), departements[], multiJours, decoupageRefuse,
 *                 prospection: [n° de jour], etapes: [{ compteId, dureeMin?, confirme?, visiteId? }], creeLe, modifieeLe }
 */
window.TC = window.TC || {};
(function (TC) {
  'use strict';
  const U = TC.util;
  const D = {};

  D.PARAMETRES_DEFAUT = {
    // calcul des trajets
    coefRoutier: 1.3,
    vitesseMoyenneKmh: 60,
    margeTrajetPct: 15,
    // journée type
    heureDepart: '08:00',
    dureeRdvMin: 60,
    pauseActive: true,
    pauseDebut: '12:00',
    pauseDureeMin: 60,
    heureLimiteRetour: '18:30',
    tempsLibreMin: 60,
    // tournées sur plusieurs jours
    seuilAllerMultiJoursMin: 120,
    // limites logiques d'une tournée
    minVisitesParJour: 3,
    kmParVisiteAttention: 80,
    kmParVisiteMax: 120,
    rayonTrajetKm: 15,
    // fréquence de visite par potentiel (jours) : A 6 semaines, B 3 mois, C 6 mois
    frequenceAJours: 42,
    frequenceBJours: 91,
    frequenceCJours: 182,
    // prospection
    dureeProspectionMin: 60,
    rayonProspectionKm: 15,
    // pilotage
    objectifVisitesSemaine: 10,
    // bilan carbone : kg de CO2 par km (ordre de grandeur ADEME, voiture thermique moyenne)
    co2KgParKm: 0.2,
    // statuts
    seuilRisqueJours: 120,
    seuilBaisseCAPct: 30,
    seuilCAReferenceBaisse: 3000,
    seuilScoreChaud: 60,
    seuilCAImportant: 40000,
    // CRM (Dynamics 365) : adresse de l'instance, ex. https://nom-instance.crm4.dynamics.com ; vide = pas de lien
    urlCrm: '',
  };

  D.TYPE_LABEL = { installateur: 'Installateur', fumiste: 'Fumiste', bureau_etudes: "Bureau d'études", distributeur: 'Distributeur' };
  D.TYPES = Object.keys(D.TYPE_LABEL);
  D.ACTIVITES = ['fumisterie_individuelle', 'fumisterie_tertiaire', 'ventilation', 'industrie'];
  D.ACTIVITE_LABEL = { fumisterie_individuelle: 'Fumisterie individuelle', fumisterie_tertiaire: 'Fumisterie tertiaire', ventilation: 'Ventilation', industrie: 'Industrie' };
  D.POTENTIEL_LABEL = { A: 'A · fort', B: 'B · moyen', C: 'C · faible' };
  D.ETAPES = ['identifie', 'contacte', 'rdv_obtenu', 'devis_envoye', 'gagne', 'perdu'];
  D.ETAPE_LABEL = { identifie: 'Identifié', contacte: 'Contacté', rdv_obtenu: 'Rendez-vous obtenu', devis_envoye: 'Devis envoyé', gagne: 'Gagné', perdu: 'Perdu' };
  D.RESULTATS = ['positif', 'neutre', 'devis_demande', 'commande', 'negatif', 'absent'];
  D.RESULTAT_LABEL = { positif: 'Positif', neutre: 'Neutre', negatif: 'Négatif', devis_demande: 'Devis demandé', commande: 'Commande', absent: 'Absent' };
  D.CANAL_LABEL = { appel: 'Appel', email: 'E-mail', salon: 'Salon', autre: 'Autre' };
  D.STATUT_DEVIS_LABEL = { en_cours: 'En cours', accepte: 'Accepté', refuse: 'Refusé' };
  D.STATUTS = ['client_actif', 'client_risque', 'prospect_chaud', 'prospect_froid'];
  D.STATUT_LABEL = { client_actif: 'Client actif', client_risque: 'Client à risque', prospect_chaud: 'Prospect chaud', prospect_froid: 'Prospect froid' };
  /**
   * Bleu / orange / sarcelle / gris. Le rouge est réservé à ce qui bloque :
   * un client à risque est « à vérifier » (orange), un prospect chaud est une opportunité.
   */
  D.STATUT_COULEUR = { client_actif: '#004f9f', client_risque: '#f18825', prospect_chaud: '#009fe3', prospect_froid: '#7d8a9c' };

  D.DEPARTEMENTS = {
    '01': 'Ain', '02': 'Aisne', '03': 'Allier', '04': 'Alpes-de-Haute-Provence', '05': 'Hautes-Alpes', '06': 'Alpes-Maritimes',
    '07': 'Ardèche', '08': 'Ardennes', '09': 'Ariège', '10': 'Aube', '11': 'Aude', '12': 'Aveyron', '13': 'Bouches-du-Rhône',
    '14': 'Calvados', '15': 'Cantal', '16': 'Charente', '17': 'Charente-Maritime', '18': 'Cher', '19': 'Corrèze',
    '2A': 'Corse-du-Sud', '2B': 'Haute-Corse', '21': "Côte-d'Or", '22': "Côtes-d'Armor", '23': 'Creuse', '24': 'Dordogne',
    '25': 'Doubs', '26': 'Drôme', '27': 'Eure', '28': 'Eure-et-Loir', '29': 'Finistère', '30': 'Gard', '31': 'Haute-Garonne',
    '32': 'Gers', '33': 'Gironde', '34': 'Hérault', '35': 'Ille-et-Vilaine', '36': 'Indre', '37': 'Indre-et-Loire',
    '38': 'Isère', '39': 'Jura', '40': 'Landes', '41': 'Loir-et-Cher', '42': 'Loire', '43': 'Haute-Loire',
    '44': 'Loire-Atlantique', '45': 'Loiret', '46': 'Lot', '47': 'Lot-et-Garonne', '48': 'Lozère', '49': 'Maine-et-Loire',
    '50': 'Manche', '51': 'Marne', '52': 'Haute-Marne', '53': 'Mayenne', '54': 'Meurthe-et-Moselle', '55': 'Meuse',
    '56': 'Morbihan', '57': 'Moselle', '58': 'Nièvre', '59': 'Nord', '60': 'Oise', '61': 'Orne', '62': 'Pas-de-Calais',
    '63': 'Puy-de-Dôme', '64': 'Pyrénées-Atlantiques', '65': 'Hautes-Pyrénées', '66': 'Pyrénées-Orientales', '67': 'Bas-Rhin',
    '68': 'Haut-Rhin', '69': 'Rhône', '70': 'Haute-Saône', '71': 'Saône-et-Loire', '72': 'Sarthe', '73': 'Savoie',
    '74': 'Haute-Savoie', '75': 'Paris', '76': 'Seine-Maritime', '77': 'Seine-et-Marne', '78': 'Yvelines', '79': 'Deux-Sèvres',
    '80': 'Somme', '81': 'Tarn', '82': 'Tarn-et-Garonne', '83': 'Var', '84': 'Vaucluse', '85': 'Vendée', '86': 'Vienne',
    '87': 'Haute-Vienne', '88': 'Vosges', '89': 'Yonne', '90': 'Territoire de Belfort', '91': 'Essonne', '92': 'Hauts-de-Seine',
    '93': 'Seine-Saint-Denis', '94': 'Val-de-Marne', '95': "Val-d'Oise",
  };

  /** Statut calculé, jamais saisi. */
  D.computeStatut = function (c, info, p, today) {
    if (c.nature === 'prospect') {
      if (c.etape === 'gagne') return 'client_actif';
      const chaud = (c.score || 0) >= p.seuilScoreChaud || c.etape === 'rdv_obtenu' || c.etape === 'devis_envoye';
      return chaud ? 'prospect_chaud' : 'prospect_froid';
    }
    const jours = U.joursDepuis(info.derniereVisite, today);
    if (jours > p.seuilRisqueJours || D.baisseCA(info, p) > p.seuilBaisseCAPct / 100) return 'client_risque';
    return 'client_actif';
  };

  /** Baisse du CA des 6 derniers mois par rapport aux 6 précédents (0 si la référence est trop faible). */
  D.baisseCA = (info, p) => (info.caPrec6m >= p.seuilCAReferenceBaisse ? (info.caPrec6m - info.ca6m) / info.caPrec6m : 0);

  /** Informations dérivées de chaque compte (dernière visite, CA, devis en cours, statut, important, à voir). */
  D.derive = function (data, today) {
    const p = data.parametres;
    const d12 = U.isoDay(U.addDays(today, -365));
    const d6 = U.isoDay(U.addDays(today, -182));
    const auj = U.isoDay(today);

    const visitesParCompte = new Map();
    for (const v of data.visites) {
      if (v.debut.slice(0, 10) > auj) continue; // une visite future n'est pas encore faite
      if (!visitesParCompte.has(v.compteId)) visitesParCompte.set(v.compteId, []);
      visitesParCompte.get(v.compteId).push(v);
    }
    for (const l of visitesParCompte.values()) l.sort((a, b) => a.debut.localeCompare(b.debut));

    const ca = new Map();
    for (const o of data.commandes) {
      if (o.date < d12 || o.date > auj) continue; // une commande future ne compte pas encore
      const e = ca.get(o.compteId) || { a12: 0, a6: 0, p6: 0 };
      e.a12 += o.montantHT;
      if (o.date >= d6) e.a6 += o.montantHT;
      else e.p6 += o.montantHT;
      ca.set(o.compteId, e);
    }
    const devisEnCours = new Map();
    for (const dv of data.devis) {
      if (dv.statut !== 'en_cours') continue;
      if (!devisEnCours.has(dv.compteId)) devisEnCours.set(dv.compteId, []);
      devisEnCours.get(dv.compteId).push(dv);
    }

    const infos = new Map();
    for (const c of data.comptes) {
      const vs = visitesParCompte.get(c.id) || [];
      const last = vs.length ? vs[vs.length - 1].debut.slice(0, 10) : undefined;
      const e = ca.get(c.id) || { a12: 0, a6: 0, p6: 0 };
      const info = {
        compte: c,
        derniereVisite: last,
        nbVisites12m: vs.filter((v) => v.debut >= d12).length,
        ca12m: e.a12,
        ca6m: e.a6,
        caPrec6m: e.p6,
        devisEnCours: devisEnCours.get(c.id) || [],
      };
      info.statut = D.computeStatut(c, info, p, today);
      info.important = c.nature === 'client' && (c.important || e.a12 >= p.seuilCAImportant);
      info.aVoir = D.aVoir(info, p, today);
      infos.set(c.id, info);
    }
    return { today, infos, visitesParCompte };
  };

  // ---------- fréquence de visite et comptes « à voir »
  D.frequenceJours = (c, p) => p['frequence' + c.potentiel + 'Jours'];

  /** "3 semaines", "5 mois". */
  D.dureeEnClair = function (jours) {
    if (jours < 60) return Math.max(1, Math.round(jours / 7)) + ' semaine' + (Math.round(jours / 7) > 1 ? 's' : '');
    return Math.round(jours / 30.4) + ' mois';
  };

  /**
   * Pourquoi aller voir ce compte, en clair.
   * À voir si : client en retard sur sa fréquence, client à risque, devis en attente ou prospect chaud.
   */
  D.aVoir = function (info, p, today) {
    const c = info.compte;
    // raisons : textes en clair ; details : mêmes textes avec leur type (pour l'icône affichée)
    const r = { retard: false, risque: false, devis: false, chaud: false, raisons: [], details: [] };
    const ajouter = (type, texte) => {
      r.raisons.push(texte);
      r.details.push({ type, texte });
    };
    const actif = c.etape !== 'perdu' && c.etape !== 'gagne';
    if (!actif) return Object.assign(r, { est: false });
    const j = U.joursDepuis(info.derniereVisite, today);
    if (c.nature === 'client') {
      if (j > D.frequenceJours(c, p)) {
        r.retard = true;
        ajouter('retard', j === Infinity ? 'jamais vu' : 'pas vu depuis ' + D.dureeEnClair(j));
      }
      if (info.statut === 'client_risque') {
        r.risque = true;
        const b = D.baisseCA(info, p);
        if (b > p.seuilBaisseCAPct / 100) ajouter('risque', 'CA en baisse de ' + Math.round(b * 100) + ' %');
        else if (!r.retard) ajouter('risque', 'client à risque');
      }
    }
    if (info.devisEnCours.length) {
      r.devis = true;
      const total = info.devisEnCours.reduce((s, d) => s + d.montantHT, 0);
      ajouter('devis', (info.devisEnCours.length > 1 ? info.devisEnCours.length + ' devis' : 'devis') + ' de ' + U.fmtEuro(total) + ' en attente');
    }
    if (info.statut === 'prospect_chaud') {
      r.chaud = true;
      ajouter('chaud', c.etape === 'rdv_obtenu' ? 'prospect chaud, rendez-vous obtenu' : 'prospect chaud');
    }
    r.est = r.retard || r.risque || r.devis || r.chaud;
    return r;
  };

  // ---------- priorité interne (non affichée) : somme de quatre critères
  D.POIDS = {
    anciennete: 40, // proportionnel à l'ancienneté de la dernière visite, plafonné à 180 jours
    devisEnCours: 30,
    potentiel: { A: 25, B: 12, C: 0 },
    statutAlerte: 10, // client à risque ou prospect chaud
  };
  D.prioriser = function (info, today) {
    const c = info.compte;
    const j = U.joursDepuis(info.derniereVisite, today);
    let score = Math.min(1, (j === Infinity ? 180 : j) / 180) * D.POIDS.anciennete;
    if (info.devisEnCours.length) score += D.POIDS.devisEnCours;
    score += c.nature === 'client' ? D.POIDS.potentiel[c.potentiel] : ((c.score || 0) / 100) * D.POIDS.potentiel.A;
    if (info.statut === 'client_risque' || info.statut === 'prospect_chaud') score += D.POIDS.statutAlerte;
    return { score: Math.round(score) };
  };
  /** Clé de tri : les comptes à voir d'abord, puis la priorité. */
  D.priorite = (info, today) => (info.aVoir && info.aVoir.est ? 1000 : 0) + D.prioriser(info, today).score;
  D.trierParPriorite = (infos, today) => infos.slice().sort((a, b) => D.priorite(b, today) - D.priorite(a, today) || a.compte.raisonSociale.localeCompare(b.compte.raisonSociale));

  /*
   * Objectifs du moment, choisis par le commercial pour obtenir une tournée suggérée.
   * Chaque objectif fait passer en tête les comptes à voir pour cette raison ; les autres comptes à voir suivent.
   */
  D.OBJECTIFS = ['equilibre', 'risque', 'devis', 'prospects', 'retard'];
  D.OBJECTIF_LABEL = {
    equilibre: 'Un peu de tout, au plus urgent',
    risque: 'Reprendre contact avec les clients à risque',
    devis: 'Transformer les devis en attente',
    prospects: 'Prospecter : prospects chauds en priorité',
    retard: 'Rattraper les visites en retard',
  };
  /** Le compte correspond-il à l'objectif ? (toujours vrai pour « un peu de tout ») */
  D.correspondObjectif = function (info, objectif) {
    const a = info.aVoir || {};
    if (objectif === 'risque') return !!a.risque;
    if (objectif === 'devis') return !!a.devis;
    if (objectif === 'prospects') return !!a.chaud || (info.compte.nature === 'prospect' && !!a.est);
    if (objectif === 'retard') return !!a.retard;
    return true;
  };
  /** Comptes à voir triés pour un objectif : ceux qui y répondent d'abord, puis les autres, chacun par priorité. */
  D.trierSelonObjectif = function (infos, objectif, today) {
    const tri = D.trierParPriorite(infos.filter((i) => i.aVoir && i.aVoir.est), today);
    return [...tri.filter((i) => D.correspondObjectif(i, objectif)), ...tri.filter((i) => !D.correspondObjectif(i, objectif))];
  };
  /** Département du secteur où l'objectif a le plus de comptes (à égalité : le plus de comptes à voir). */
  D.departementPourObjectif = function (infos, departements, objectif) {
    const score = (d) => {
      const l = infos.filter((i) => i.compte.departement === d && i.aVoir && i.aVoir.est);
      return [l.filter((i) => D.correspondObjectif(i, objectif)).length, l.length];
    };
    return departements
      .map((d) => ({ d, s: score(d) }))
      .sort((a, b) => b.s[0] - a.s[0] || b.s[1] - a.s[1] || a.d.localeCompare(b.d))[0].d;
  };

  /** Longueur maximale du nom d'une tournée (même limite dans la base). */
  D.NOM_TOURNEE_MAX = 60;
  /** Nom affiché d'une tournée : celui donné par le commercial, sinon les départements visités. */
  D.nomTournee = function (t) {
    const nom = String(t.nom || '').trim();
    if (nom) return nom;
    const deps = (t.departements || []).map((d) => D.DEPARTEMENTS[d] || d);
    return deps.length ? deps.join(', ') : 'Tournée';
  };

  /*
   * Liens directs vers le CRM (Dynamics 365) : simples adresses, aucun échange de données.
   * L'adresse du CRM est un paramètre ; vide, il n'y a pas de lien (boutons grisés).
   * Le compte est retrouvé par son identifiant CRM (crmId), à défaut par son identifiant dans l'application.
   * @param a { base, compte, debut ('AAAA-MM-JJTHH:MM'), dureeMin }
   * @returns { fiche, rendezVous, mail } ou null
   */
  D.liensCrm = function (a) {
    const base = String(a.base || '').trim().replace(/\/+$/, '');
    if (!/^https?:\/\/\S+$/i.test(base)) return null;
    const c = a.compte;
    const id = c.crmId || c.id;
    const enregistrement = (etn, extra) => base + '/main.aspx?pagetype=entityrecord&etn=' + etn + (extra ? '&extraqs=' + encodeURIComponent(extra) : '');
    const concerne = 'regardingobjectid=' + id + '&regardingobjectidname=' + c.raisonSociale + '&regardingobjectidtype=account';
    let rdv = 'subject=Visite ' + c.raisonSociale + '&location=' + [c.adresse, c.codePostal, c.commune].filter(Boolean).join(' ') + '&' + concerne;
    if (a.debut) {
      const fin = new Date(new Date(a.debut).getTime() + (a.dureeMin || 60) * 60000);
      const f = (n) => String(n).padStart(2, '0');
      rdv += '&scheduledstart=' + a.debut + '&scheduledend=' + fin.getFullYear() + '-' + f(fin.getMonth() + 1) + '-' + f(fin.getDate()) + 'T' + f(fin.getHours()) + ':' + f(fin.getMinutes());
    }
    return {
      fiche: base + '/main.aspx?pagetype=entityrecord&etn=account&id=' + encodeURIComponent(id),
      rendezVous: enregistrement('appointment', rdv),
      mail: enregistrement('email', 'subject=Notre rendez-vous – ' + c.raisonSociale + '&' + concerne),
    };
  };

  /** Comptes à voir par département pour une liste de comptes. */
  D.chargeParDepartement = function (infos) {
    const out = new Map();
    for (const i of infos) {
      const d = i.compte.departement;
      if (!out.has(d)) out.set(d, { departement: d, comptes: 0, aVoir: 0, retard: 0, risque: 0, devis: 0, chaud: 0 });
      const e = out.get(d);
      e.comptes += 1;
      const a = i.aVoir;
      if (!a || !a.est) continue;
      e.aVoir += 1;
      if (a.retard) e.retard += 1;
      if (a.risque) e.risque += 1;
      if (a.devis) e.devis += 1;
      if (a.chaud) e.chaud += 1;
    }
    return [...out.values()].sort((a, b) => b.aVoir - a.aVoir || a.departement.localeCompare(b.departement));
  };

  /** Prospects proches d'un point (fin de journée), les plus prioritaires d'abord. */
  D.prospectsProches = function (a) {
    const out = [];
    for (const info of a.candidats) {
      const c = info.compte;
      if (c.nature !== 'prospect' || c.etape === 'perdu' || c.etape === 'gagne' || a.exclus.has(c.id)) continue;
      const d = TC.geo.haversineKm(a.point, c);
      if (d > a.rayonKm) continue;
      out.push({ info, distanceKm: d * (a.coefRoutier || 1.3), score: D.prioriser(info, a.today).score });
    }
    return out.sort((x, y) => y.score - x.score || x.distanceKm - y.distanceKm).slice(0, a.max || 5);
  };

  // ---------- limites logiques d'une tournée
  /**
   * Contrôle une tournée : au moins `minVisitesParJour` visites chaque jour, au plus `kmParVisiteMax` km par visite.
   * @param a { totalKm, visitesParJour: [nombre de visites du jour 1, du jour 2, …] }
   * @returns { visites, kmParVisite, niveauKm: ok|attention|bloquant, joursIncomplets: [{ jour, visites, manque }],
   *            kmBloquant, bloquant }
   */
  D.controleLimites = function (a, p) {
    const visites = a.visitesParJour.reduce((s, n) => s + n, 0);
    const kmParVisite = visites ? a.totalKm / visites : 0;
    const niveauKm = !visites ? 'ok' : kmParVisite > p.kmParVisiteMax ? 'bloquant' : kmParVisite > p.kmParVisiteAttention ? 'attention' : 'ok';
    const joursIncomplets = a.visitesParJour
      .map((n, jour) => ({ jour, visites: n, manque: Math.max(0, (p.minVisitesParJour || 0) - n) }))
      .filter((x) => x.manque > 0);
    const kmBloquant = niveauKm === 'bloquant';
    return { visites, kmParVisite, niveauKm, joursIncomplets, kmBloquant, bloquant: kmBloquant || joursIncomplets.length > 0 };
  };

  /**
   * Comptes à voir situés près du trajet (à moins de `rayonKm` à vol d'oiseau de la ligne domicile → visites → domicile),
   * les plus proches du trajet d'abord.
   * @param a { trajet: [{ lat, lng }], candidats: infos, exclus: Set d'ids, rayonKm }
   */
  D.comptesSurTrajet = function (a) {
    const out = [];
    for (const info of a.candidats) {
      const c = info.compte;
      if (a.exclus.has(c.id) || !info.aVoir || !info.aVoir.est) continue;
      const d = TC.geo.distancePointPolylineKm(c, a.trajet);
      if (d <= a.rayonKm) out.push({ info, distanceKm: d });
    }
    return out.sort((x, y) => x.distanceKm - y.distanceKm);
  };

  // ---------- indicateurs du pilotage (direction)
  D.RESULTATS_PILOTAGE = ['commande', 'devis_demande', 'positif', 'neutre', 'negatif', 'absent', 'sans'];

  /**
   * Calcule les indicateurs à partir des visites déclarées et des tournées prévues uniquement.
   * Période courante : [today − période, today[. Période précédente : la même durée juste avant.
   * Les indicateurs « instantanés » (clients A et B dans leur fréquence, CA à risque) sont calculés
   * à la fin de chaque période : aujourd'hui, puis au début de la période courante.
   * @param a { data, der, today, periodeJours, secteurId ('tous' ou id), activite ('toutes' ou id) }
   * @returns { synthese, lignes, precedent: { synthese, lignes } | null, semaines, objectifEquipe,
   *            resultats, activites, parActivite, parSecteur }
   */
  D.pilotage = function (a) {
    const { data, der, today } = a;
    const p = data.parametres;
    const auj = U.isoDay(today);
    const commerciaux = data.commerciaux.filter((c) => a.secteurId === 'tous' || c.secteurId === a.secteurId);
    const idsCom = new Set(commerciaux.map((c) => c.id));
    const comptes = new Map(data.comptes.map((c) => [c.id, c]));
    const okActivite = (c) => a.activite === 'toutes' || (c.activites || []).includes(a.activite);
    const visitesEntre = (debutIso, finIso) =>
      data.visites.filter((v) => {
        const d = v.debut.slice(0, 10);
        const c = comptes.get(v.compteId);
        return d >= debutIso && d < finIso && c && okActivite(c) && idsCom.has(v.commercialId);
      });

    // comptes prévus dans une tournée à venir
    const prevus = new Set();
    for (const t of data.tournees) {
      if (t.date >= auj || (t.multiJours && U.daysBetween(U.parseDay(t.date), today) < 7)) t.etapes.forEach((e) => prevus.add(e.compteId));
    }

    const courant = D.indicateursPeriode({ data, der, fin: today, periodeJours: a.periodeJours, commerciaux, comptes, okActivite, visitesEntre, prevus, p });

    // période précédente : seulement si l'historique la couvre (une semaine de tolérance)
    const finPrec = U.addDays(today, -a.periodeJours);
    const debutPrec = U.isoDay(U.addDays(finPrec, -a.periodeJours + 7));
    const premiere = data.visites.reduce((m, v) => (v.debut < m ? v.debut : m), '9999');
    let precedent = null;
    if (premiere.slice(0, 10) <= debutPrec) {
      // « visite prévue » à cette date : visite effectivement faite dans les 4 semaines suivantes
      const finPrecIso = U.isoDay(finPrec);
      const dans4sem = U.isoDay(U.addDays(finPrec, 28));
      const prevusPrec = new Set(data.visites.filter((v) => v.debut.slice(0, 10) >= finPrecIso && v.debut.slice(0, 10) < dans4sem).map((v) => v.compteId));
      precedent = D.indicateursPeriode({ data, der: D.derive(data, finPrec), fin: finPrec, periodeJours: a.periodeJours, commerciaux, comptes, okActivite, visitesEntre, prevus: prevusPrec, p });
    }

    // 8 dernières semaines complètes (lundi → dimanche), toute l'équipe sélectionnée
    const jour0 = U.startOfDay(today);
    const lundi = U.addDays(jour0, -((jour0.getDay() + 6) % 7));
    const semaines = [];
    for (let k = 8; k >= 1; k--) {
      const d = U.addDays(lundi, -7 * k);
      semaines.push({ debut: U.isoDay(d), visites: visitesEntre(U.isoDay(d), U.isoDay(U.addDays(d, 7))).length });
    }

    // résultat des visites de la période
    const resultats = {};
    for (const r of D.RESULTATS_PILOTAGE) resultats[r] = 0;
    for (const v of courant.visites) resultats[v.resultat || 'sans'] += 1;

    // activités : part du portefeuille et part des visites (un compte peut avoir plusieurs activités)
    const portefeuille = data.comptes.filter((c) => idsCom.has(c.commercialId) && okActivite(c) && c.etape !== 'perdu');
    const parActivite = {};
    for (const act of D.ACTIVITES) parActivite[act] = 0;
    for (const v of courant.visites) for (const act of comptes.get(v.compteId).activites || []) parActivite[act] += 1;
    const activites = D.ACTIVITES.map((act) => ({
      activite: act,
      partPortefeuille: portefeuille.length ? portefeuille.filter((c) => (c.activites || []).includes(act)).length / portefeuille.length : 0,
      partVisites: courant.visites.length ? parActivite[act] / courant.visites.length : 0,
    }));

    const parSecteur = data.secteurs.map((s) => {
      const infos = [...der.infos.values()].filter((i) => i.compte.secteurId === s.id && okActivite(i.compte) && i.compte.etape !== 'perdu' && i.compte.etape !== 'gagne');
      const n = infos.length || 1;
      return {
        secteur: s,
        comptes: infos.length,
        aVoir: infos.filter((i) => i.aVoir.est).length,
        partAVoir: infos.filter((i) => i.aVoir.est).length / n,
        lat: infos.reduce((x, i) => x + i.compte.lat, 0) / n,
        lng: infos.reduce((x, i) => x + i.compte.lng, 0) / n,
      };
    });

    return {
      synthese: courant.synthese,
      lignes: courant.lignes,
      precedent: precedent && { synthese: precedent.synthese, lignes: precedent.lignes },
      semaines,
      objectifEquipe: p.objectifVisitesSemaine * commerciaux.length,
      resultats,
      activites,
      parActivite,
      parSecteur,
    };
  };

  /**
   * Indicateurs d'une période [fin − période, fin[ pour une liste de commerciaux.
   * - km : chaque journée = domicile → visites dans l'ordre de l'heure → domicile (vol d'oiseau × coefficient) ;
   * - temps chez les clients = durée des visites ÷ (durée des visites + temps de route, sans marge) ;
   * - taux de transformation = visites ayant donné un devis ou une commande ÷ visites ;
   * - CA à risque = CA 12 mois des clients à risque sans visite prévue (statuts calculés à la date de fin) ;
   * - CA = montant HT des commandes datées dans la période ; CO₂ = km × facteur d'émission (paramètre).
   */
  D.indicateursPeriode = function (o) {
    const { data, der, fin, p, comptes, okActivite, prevus } = o;
    const debutIso = U.isoDay(U.addDays(fin, -o.periodeJours)), finIso = U.isoDay(fin);
    const visites = o.visitesEntre(debutIso, finIso);
    const semaines = o.periodeJours / 7;
    // CA : commandes de la période, pour les comptes des commerciaux et de l'activité filtrés
    const caParCom = new Map(o.commerciaux.map((c) => [c.id, 0]));
    for (const cmd of data.commandes || []) {
      const c = comptes.get(cmd.compteId);
      if (cmd.date >= debutIso && cmd.date < finIso && c && okActivite(c) && caParCom.has(c.commercialId)) caParCom.set(c.commercialId, caParCom.get(c.commercialId) + cmd.montantHT);
    }

    const parCom = new Map(o.commerciaux.map((c) => [c.id, { km: 0, routeMin: 0, rdvMin: 0 }]));
    const jours = new Map();
    for (const v of visites) {
      const k = v.commercialId + '|' + v.debut.slice(0, 10);
      if (!jours.has(k)) jours.set(k, []);
      jours.get(k).push(v);
    }
    for (const [k, vs] of jours) {
      const com = data.commerciaux.find((c) => c.id === k.split('|')[0]);
      vs.sort((x, y) => x.debut.localeCompare(y.debut));
      const pts = [com.domicile, ...vs.map((v) => comptes.get(v.compteId)), com.domicile];
      let km = 0;
      for (let i = 0; i < pts.length - 1; i++) km += TC.geo.haversineKm(pts[i], pts[i + 1]) * p.coefRoutier;
      const e = parCom.get(com.id);
      e.km += km;
      e.routeMin += (km / p.vitesseMoyenneKmh) * 60;
      e.rdvMin += vs.reduce((s, v) => s + (v.dureeMin || p.dureeRdvMin), 0);
    }

    const infos = [...der.infos.values()];
    const transformee = (v) => v.resultat === 'devis_demande' || v.resultat === 'commande';
    const lignes = o.commerciaux.map((com) => {
      const vs = visites.filter((v) => v.commercialId === com.id);
      const e = parCom.get(com.id);
      const clientsAB = infos.filter((i) => i.compte.commercialId === com.id && i.compte.nature === 'client' && ['A', 'B'].includes(i.compte.potentiel) && okActivite(i.compte));
      const dansFreq = clientsAB.filter((i) => U.joursDepuis(i.derniereVisite, fin) <= D.frequenceJours(i.compte, p)).length;
      const risquesSans = infos.filter((i) => i.compte.commercialId === com.id && i.statut === 'client_risque' && okActivite(i.compte) && !prevus.has(i.compte.id));
      const visitesSemaine = vs.length / semaines;
      return {
        commercial: com,
        visites: vs.length,
        visitesSemaine,
        alerteVisites: visitesSemaine < p.objectifVisitesSemaine,
        km: e.km,
        co2Kg: e.km * (p.co2KgParKm || 0),
        ca: caParCom.get(com.id),
        kmParVisite: vs.length ? e.km / vs.length : 0,
        routeMin: e.routeMin,
        rdvMin: e.rdvMin,
        clientsAB: clientsAB.length,
        clientsABDansFrequence: dansFreq,
        partABDansFrequence: clientsAB.length ? dansFreq / clientsAB.length : 0,
        risquesSansVisitePrevue: risquesSans.length,
        caRisqueSansVisitePrevue: risquesSans.reduce((s, i) => s + i.ca12m, 0),
        partCompteRendu: vs.length ? vs.filter((v) => v.resultat).length / vs.length : 0,
        partTransformation: vs.length ? vs.filter(transformee).length / vs.length : 0,
        devis: vs.filter((v) => v.resultat === 'devis_demande').length,
        commandes: vs.filter((v) => v.resultat === 'commande').length,
      };
    });

    const somme = (k) => lignes.reduce((s, l) => s + l[k], 0);
    const route = somme('routeMin'), rdv = somme('rdvMin'), ab = somme('clientsAB');
    return {
      visites,
      lignes,
      synthese: {
        visites: visites.length,
        visitesSemaineParCommercial: lignes.length ? visites.length / semaines / lignes.length : 0,
        kmParVisite: visites.length ? somme('km') / visites.length : 0,
        km: somme('km'),
        co2Kg: somme('co2Kg'),
        ca: somme('ca'),
        devis: somme('devis'),
        commandes: somme('commandes'),
        partCompteRendu: visites.length ? visites.filter((v) => v.resultat).length / visites.length : 0,
        partTransformation: visites.length ? visites.filter(transformee).length / visites.length : 0,
        partABDansFrequence: ab ? somme('clientsABDansFrequence') / ab : 0,
        caRisqueSansVisitePrevue: somme('caRisqueSansVisitePrevue'),
        risquesSansVisitePrevue: somme('risquesSansVisitePrevue'),
        partTempsClients: rdv + route ? rdv / (rdv + route) : 0,
      },
    };
  };

  TC.domain = D;
})(window.TC);
