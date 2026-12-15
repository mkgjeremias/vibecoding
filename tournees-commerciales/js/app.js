/*
 * Interface de l'application (une seule page, navigation par #ancre).
 * Commercial : « Préparer » (parcours guidé en 3 étapes) et « Ma tournée » (mobile).
 * Direction : « Pilotage » et « Paramètres ». Fiche compte en fenêtre.
 */
(function (TC) {
  'use strict';
  const U = TC.util, R = TC.routing, D = TC.domain, esc = U.esc;
  const CLE_PROFIL = 'tournees-commerciales.profil';
  const COULEURS_JOURS = ['#004f9f', '#009fe3', '#f18825', '#7a9a0a', '#fbba00'];
  const ETAPES_PREP = ['Où aller ?', 'Qui voir ?', 'Caler les rendez-vous'];

  const A = {
    data: null,
    der: null,
    comptesParId: new Map(),
    today: U.startOfDay(new Date()),
    profil: null,
    route: null,
    prep: null, // parcours Préparer en cours : { etape, departements, date, selection, activite, type, aVoirSeulement, tourneeId }
    maTourneeId: null,
    maJour: 0,
    maJourPour: null,
    crOuvert: null,
    cr: null,
    pilotage: { periodeJours: 28, secteurId: 'tous', activite: 'toutes', commercialId: null },
    cartes: [],
    ficheId: null,
    drag: null,
    vue: {},
  };

  // ------------------------------------------------------------------ données
  function indexer() {
    A.comptesParId = new Map(A.data.comptes.map((c) => [c.id, c]));
    A.der = D.derive(A.data, A.today);
  }
  /** Données dans la base partagée (Supabase) plutôt que dans ce navigateur. */
  const enBase = () => TC.dataService.mode === 'supabase';
  const compte = (id) => A.comptesParId.get(id);
  const commercial = (id) => A.data.commerciaux.find((c) => c.id === id);
  const secteur = (id) => A.data.secteurs.find((s) => s.id === id);
  const tournee = (id) => A.data.tournees.find((t) => t.id === id);
  const P = () => A.data.parametres;
  const nomDep = (d) => d + ' · ' + (D.DEPARTEMENTS[d] || d);

  function lireProfil() {
    try {
      const p = JSON.parse(localStorage.getItem(CLE_PROFIL));
      if (p && (p.kind === 'manager' || (p.kind === 'commercial' && commercial(p.commercialId)))) return p;
    } catch (e) {
      /* rien */
    }
    const fc = A.data.commerciaux.find((c) => c.secteurId === 'FC') || A.data.commerciaux[0];
    return { kind: 'commercial', commercialId: fc.id };
  }
  function ecrireProfil() {
    try {
      localStorage.setItem(CLE_PROFIL, JSON.stringify(A.profil));
    } catch (e) {
      /* rien */
    }
  }

  // ------------------------------------------------------------------ calcul d'une tournée
  function calc(t) {
    const p = P();
    const com = commercial(t.commercialId);
    const comptes = t.etapes.map((e) => compte(e.compteId));
    const points = [
      { lat: com.domicile.lat, lng: com.domicile.lng, nom: com.domicile.commune + ' (domicile)' },
      ...comptes.map((c) => ({ lat: c.lat, lng: c.lng, nom: c.commune })),
    ];
    const m = R.matrix(points, p);
    const stops = t.etapes.map((e, i) => ({ index: i + 1, dureeMin: e.dureeMin || p.dureeRdvMin }));
    const prospection = (j) => (t.prospection || []).includes(j);
    const plan = R.planifierTournee({ m, stops, params: p, multiJours: !!t.multiJours, prospection });
    const analyse = !t.multiJours && stops.length ? R.analyserDecoupage(m, stops, p, prospection) : null;
    const confirmes = t.etapes.filter((e) => e.confirme).length;
    const limites = D.controleLimites({ totalKm: plan.totalKm, visitesParJour: plan.jours.map((j) => j.stops.length) }, p);
    const tousConfirmes = t.etapes.length > 0 && confirmes === t.etapes.length;
    return {
      com, comptes, points, m, plan, analyse, limites,
      alertes: R.alertes(plan, points, p),
      dates: R.datesJours(t.date, plan.jours.length),
      confirmes,
      tousConfirmes,
      prete: tousConfirmes && !limites.bloquant,
    };
  }

  /** Tournées dont le dernier jour n'est pas passé, triées par date. */
  function tourneesAVenir(commercialId) {
    const auj = U.isoDay(A.today);
    return A.data.tournees
      .filter((t) => t.commercialId === commercialId)
      .map((t) => ({ t, k: calc(t) }))
      .filter((x) => x.k.dates[x.k.dates.length - 1] >= auj)
      .sort((a, b) => a.t.date.localeCompare(b.t.date));
  }

  function enregistrerTournee(t) {
    t.modifieeLe = U.isoDateTime(new Date());
    if (!A.data.tournees.includes(t)) A.data.tournees.push(t);
    TC.dataService.saveTournee(t);
  }
  function majTournee(t, fn) {
    fn(t);
    enregistrerTournee(t);
    render();
  }
  function deplacer(t, de, vers) {
    if (!t || de === vers || vers < 0 || vers >= t.etapes.length) return;
    majTournee(t, (x) => {
      const [e] = x.etapes.splice(de, 1);
      x.etapes.splice(vers, 0, e);
    });
  }

  /** Ordre optimisé d'une liste de comptes depuis le domicile, avec estimation (visites, km, jours). */
  function estimer(com, ids) {
    const p = P();
    if (!ids.length) return { visites: 0, km: 0, jours: 0, ordre: [], visitesParJour: [], limites: D.controleLimites({ totalKm: 0, visitesParJour: [] }, p), trajet: [com.domicile] };
    const comptes = ids.map(compte);
    const m = R.matrix([com.domicile, ...comptes], p);
    const ordre = R.optimizeOrder(m.km);
    const stops = ordre.map((i) => ({ index: i, dureeMin: p.dureeRdvMin }));
    const un = R.planifierTournee({ m, stops, params: p, multiJours: false });
    const tient = un.jours[0].planning.finMin <= R.finUtileMin(p);
    const plan = tient ? un : R.planifierTournee({ m, stops, params: p, multiJours: true });
    const visitesParJour = plan.jours.map((j) => j.stops.length);
    return {
      visites: ids.length,
      km: plan.totalKm,
      jours: plan.jours.length,
      ordre: ordre.map((i) => ids[i - 1]),
      visitesParJour,
      limites: D.controleLimites({ totalKm: plan.totalKm, visitesParJour }, p),
      trajet: [com.domicile, ...ordre.map((i) => comptes[i - 1]), com.domicile],
    };
  }

  /** Comptes à voir du secteur situés sur le trajet de la sélection. */
  function surTrajet(com, ids, est) {
    return D.comptesSurTrajet({ trajet: (est || estimer(com, ids)).trajet, candidats: mesInfos(), exclus: new Set(ids), rayonKm: P().rayonTrajetKm });
  }
  /**
   * Ajoute des comptes situés sur le trajet, les plus proches de l'itinéraire d'abord,
   * jusqu'à repasser sous le maximum de km par visite. Renvoie la nouvelle liste d'ids.
   */
  function completerSurTrajet(com, ids) {
    const sel = [...ids];
    let est = estimer(com, sel);
    const cands = surTrajet(com, sel, est);
    for (const x of cands) {
      if (!est.limites.kmBloquant || sel.length - ids.length >= 10) break;
      sel.push(x.info.compte.id);
      est = estimer(com, sel);
    }
    return sel;
  }

  // ------------------------------------------------------------------ petits composants
  function badgeStatut(info) {
    if (!info) return '';
    return (
      '<span class="badge" style="--c:' + D.STATUT_COULEUR[info.statut] + '">' + D.STATUT_LABEL[info.statut] + '</span>' +
      (info.important ? ' <span class="badge important" title="Compte important">★ Important</span>' : '')
    );
  }
  function mentionEstimation() {
    const p = P();
    return (
      'Distances et horaires <b>estimés</b> (vol d’oiseau × ' + String(p.coefRoutier).replace('.', ',') + ', ' +
      p.vitesseMoyenneKmh + ' km/h, trajets majorés de ' + p.margeTrajetPct + ' %).'
    );
  }
  /*
   * Hiérarchie des alertes : rouge = bloquant (un seul encart, voir blocageTourneeHtml),
   * orange = à vérifier (un encart repliable), gris = information.
   * Les trajets par la mer ou à travers un estuaire sont signalés par une icône sur l'étape concernée.
   */
  const ALERTES_TRAJET = ['mer', 'estuaire', 'nuit-estuaire'];
  function aVerifierHtml(textes) {
    if (!textes.length) return '';
    return (
      '<details class="encart-a-verifier"><summary>' + U.nb(textes.length, 'point à vérifier', 'points à vérifier') + '</summary>' +
      '<ul>' + textes.map((t) => '<li>' + esc(t) + '</li>').join('') + '</ul></details>'
    );
  }
  function alertesHtml(alertes) {
    const generales = alertes.filter((a) => !ALERTES_TRAJET.includes(a.type));
    const infos = generales.filter((a) => a.niveau === 'info');
    return (
      aVerifierHtml(generales.filter((a) => a.niveau === 'verifier').map((a) => a.texte)) +
      (infos.length ? '<ul class="infos">' + infos.map((a) => '<li>' + esc(a.texte) + '</li>').join('') + '</ul>' : '')
    );
  }
  /** Icône ⚠ avec le détail au survol, pour un trajet ou une nuit à vérifier. */
  function iconesTrajet(alertes) {
    return alertes
      .map((a) => '<span class="icone-trajet" tabindex="0" role="img" title="' + esc(a.texte) + '" aria-label="' + esc(a.texte) + '">⚠</span>')
      .join('');
  }
  function libelleJour(iso) {
    const s = U.fmtDateLongue(iso);
    return s.charAt(0).toUpperCase() + s.slice(1);
  }
  const telLien = (t) => '<a href="tel:' + esc(t.replace(/\s/g, '')) + '">' + esc(t) + '</a>';
  const pct = (x) => Math.round(x * 100) + ' %';
  /** Raisons en texte neutre, chacune précédée d'une icône. */
  const ICONES_RAISON = { retard: '⏱', risque: '↘', devis: '€', chaud: '★' };
  const raisonIcone = (icone, texte) => '<span class="raison"><span class="icone" aria-hidden="true">' + icone + '</span>' + esc(texte) + '</span>';
  function raisonsHtml(info) {
    const a = info.aVoir;
    if (a && a.est) return '<span class="raisons">' + a.details.map((d) => raisonIcone(ICONES_RAISON[d.type], d.texte)).join('') + '</span>';
    return '<span class="raisons a-jour">' + raisonIcone('✓', 'à jour (vu ' + U.fmtAnciennete(info.derniereVisite, A.today) + ')') + '</span>';
  }
  function badgeStatutTournee(k) {
    if (k.prete) return '<span class="badge" style="--c:#5a7a00">Prête</span>';
    if (k.tousConfirmes) return '<span class="badge" style="--c:#b85c00">À compléter</span>';
    return '<span class="badge" style="--c:#5f6f84">' + k.confirmes + '/' + k.plan.nbVisites + ' RDV confirmés</span>';
  }
  /**
   * Boutons vers le CRM (liens directs, ouverts dans un nouvel onglet). Sans adresse du CRM dans les paramètres,
   * les boutons restent visibles mais grisés, avec l'explication au survol.
   * @param quoi liste parmi 'fiche', 'rendezVous', 'mail'
   */
  const LIBELLE_CRM = { fiche: 'Fiche CRM', rendezVous: 'Créer le RDV dans le CRM', mail: 'Mail au client (CRM)' };
  function crmBoutons(c, quoi, o) {
    const l = D.liensCrm(Object.assign({ base: P().urlCrm, compte: c }, o || {}));
    return (
      '<span class="crm-liens">' +
      quoi.map((q) => l
        ? '<a class="bouton-crm" data-crm="' + q + '" href="' + esc(l[q]) + '" target="_blank" rel="noopener">' + LIBELLE_CRM[q] + ' ↗</a>'
        : '<button class="bouton-crm" data-crm="' + q + '" disabled title="Adresse du CRM à renseigner dans Paramètres (direction commerciale)">' + LIBELLE_CRM[q] + '</button>').join('') +
      '</span>'
    );
  }
  function toast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.add('visible');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => el.classList.remove('visible'), 2500);
  }

  // ------------------------------------------------------------------ cartes Leaflet
  /*
   * Fond de carte : Plan IGN de la Géoplateforme (service public, gratuit, sans clé, Licence Ouverte Etalab).
   * Les serveurs d'OpenStreetMap refusent les pages ouvertes depuis un fichier local (pas d'en-tête Referer).
   */
  const FOND_DE_CARTE = {
    url: 'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2&STYLE=normal&TILEMATRIXSET=PM&FORMAT=image/png&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}',
    options: { minZoom: 2, maxZoom: 18, attribution: '© <a href="https://www.ign.fr/">IGN</a> – Géoplateforme' },
  };
  function nouvelleCarte(el) {
    const map = L.map(el, { preferCanvas: true, zoomSnap: 0.5 });
    const fond = L.tileLayer(FOND_DE_CARTE.url, FOND_DE_CARTE.options).addTo(map);
    // message seulement si aucune tuile ne se charge (pas de réseau, page intégrée qui bloque les images externes)
    let tuilesChargees = 0;
    let msg = null;
    fond.on('tileload', () => {
      tuilesChargees++;
      if (msg) {
        msg.remove();
        msg = null;
      }
    });
    fond.on('tileerror', () => {
      if (tuilesChargees || msg) return;
      msg = L.DomUtil.create('div', 'carte-sans-fond', el);
      msg.textContent = 'Fond de carte indisponible ici (réseau ou page intégrée) : les informations restent affichées.';
    });
    A.cartes.push(map);
    return map;
  }
  function detruireCartes() {
    A.cartes.forEach((m) => m.remove());
    A.cartes = [];
  }
  function popupCompte(c) {
    const info = A.der.infos.get(c.id);
    return (
      '<div class="popup"><b>' + esc(c.raisonSociale) + '</b><br>' + esc(c.commune) + ' · ' + D.STATUT_LABEL[info.statut] +
      '<div class="popup-actions"><button data-action="fiche" data-id="' + c.id + '">Fiche</button></div></div>'
    );
  }
  const ll = (p) => [p.lat, p.lng];
  function pinDomicile(map, com) {
    L.marker(ll(com.domicile), { icon: L.divIcon({ className: 'pin-domicile', html: '⌂', iconSize: [28, 28] }) })
      .addTo(map)
      .bindTooltip('Domicile · ' + esc(com.domicile.commune));
  }

  /** Centre de chaque département, calculé une fois depuis le référentiel des communes. */
  let centresDep = null;
  function centreDepartement(d) {
    if (!centresDep) {
      centresDep = new Map();
      for (const x of window.TC_COMMUNES || []) {
        const e = centresDep.get(x[1]) || { lat: 0, lng: 0, n: 0 };
        e.lat += x[2];
        e.lng += x[3];
        e.n += 1;
        centresDep.set(x[1], e);
      }
    }
    const e = centresDep.get(d);
    return e ? { lat: e.lat / e.n, lng: e.lng / e.n } : null;
  }
  /** Échelle de bleus (pâle → foncé) pour une part entre 0 et 1 : variables CSS --fond et --encre. */
  function styleCharge(t) {
    const pal = ['#e6eef7', '#9cc8ec', '#009fe3', '#004f9f', '#00305f'];
    const i = Math.min(pal.length - 1, Math.floor(Math.max(0, t) * pal.length));
    return '--fond:' + pal[i] + ';--encre:' + (i >= 2 ? '#fff' : '#1c2b40');
  }

  // ================================================================== PRÉPARER
  function nouvellePrep() {
    return {
      etape: 1,
      departements: new Set(),
      date: U.isoDay(U.prochainJourTournee(A.today, false)),
      selection: new Set(),
      activite: 'toutes',
      type: 'tous',
      aVoirSeulement: true,
      tourneeId: null,
    };
  }
  function ouvrirTournee(t) {
    A.prep = Object.assign(nouvellePrep(), {
      etape: 3,
      tourneeId: t.id,
      date: t.date,
      departements: new Set(t.departements && t.departements.length ? t.departements : t.etapes.map((e) => compte(e.compteId).departement)),
      selection: new Set(t.etapes.map((e) => e.compteId)),
    });
  }
  const mesInfos = () => [...A.der.infos.values()].filter((i) => i.compte.commercialId === A.profil.commercialId);

  function vuePreparer() {
    if (!A.prep) return accueilPreparer();
    const e = A.prep.etape;
    const stepper =
      '<ol class="etapes-parcours">' + ETAPES_PREP.map((lib, i) =>
        '<li class="' + (i + 1 === e ? 'en-cours' : i + 1 < e ? 'faite' : '') + '"' + (i + 1 === e ? ' aria-current="step"' : '') + '>' +
        '<span class="pastille-etape">' + (i + 1 < e ? '✓' : i + 1) + '</span>' + lib + '</li>').join('') +
      '</ol>';
    const corps = e === 1 ? prepEtape1() : e === 2 ? prepEtape2() : prepEtape3();
    return '<div class="parcours"><div class="titre-ligne">' + stepper +
      '<button class="lien" data-action="prep-quitter">← Mes tournées</button></div>' + corps + '</div>';
  }

  function accueilPreparer() {
    const tours = tourneesAVenir(A.profil.commercialId);
    const aVoir = mesInfos().filter((i) => i.aVoir.est).length;
    const items = tours.map(({ t, k }) => {
      const n = k.plan.jours.length;
      return (
        '<li><button class="tournee-item" data-action="prep-ouvrir" data-id="' + t.id + '">' +
        '<b>' + esc(D.nomTournee(t)) + '</b>' +
        '<span>' + esc(libelleJour(t.date)) + ' · ' + U.nb(k.plan.nbVisites, 'visite') + ' · ' + U.fmtKm(k.plan.totalKm) + (n > 1 ? ' · ' + n + ' jours' : '') + '</span>' +
        '<span class="meta">' + esc((t.departements || []).map((d) => D.DEPARTEMENTS[d] || d).join(', ')) + '</span>' +
        badgeStatutTournee(k) + '</button></li>'
      );
    }).join('');
    return (
      suggestionHtml(aVoir) +
      '<section class="panneau accueil"><h2>Ou préparer une tournée vous-même</h2>' +
      '<p class="aide">Trois étapes : choisir où aller, choisir qui voir, puis caler les rendez-vous aux heures proposées.</p>' +
      '<button class="grand" data-action="prep-nouvelle">Préparer une nouvelle tournée</button></section>' +
      '<section class="panneau"><h2>Mes tournées préparées</h2>' +
      (items ? '<ul class="liste-tournees">' + items + '</ul>' : '<p class="aide">Aucune tournée à venir.</p>') + '</section>'
    );
  }

  // ---------- tournée suggérée selon les objectifs du moment
  const CLE_OBJECTIF = 'tournees-commerciales.objectif';
  function objectif() {
    if (!A.objectif) {
      let o = null;
      try {
        o = JSON.parse(localStorage.getItem(CLE_OBJECTIF));
      } catch (e) {
        /* rien */
      }
      A.objectif = Object.assign({ objectif: 'equilibre', activite: 'toutes', departement: 'auto', date: null }, o || {});
    }
    const sec = secteur(commercial(A.profil.commercialId).secteurId);
    if (A.objectif.departement !== 'auto' && !sec.departements.includes(A.objectif.departement)) A.objectif.departement = 'auto';
    if (!A.objectif.date || A.objectif.date < U.isoDay(A.today)) A.objectif.date = U.isoDay(U.prochainJourTournee(A.today, false));
    return A.objectif;
  }
  function changerObjectif(cle, v) {
    const o = objectif();
    o[cle] = v;
    try {
      localStorage.setItem(CLE_OBJECTIF, JSON.stringify({ objectif: o.objectif, activite: o.activite, departement: o.departement }));
    } catch (e) {
      /* rien */
    }
    A.vue.suggestion = null;
    render();
  }
  /**
   * Tournée suggérée : comptes à voir d'un département, ceux de l'objectif en tête.
   * « Là où il y a le plus à faire » : chaque département est essayé ; on garde la tournée qui respecte
   * les limites (visites par jour, km par visite) avec le plus de comptes pour l'objectif, puis le moins de km par visite.
   * Résultat mis en cache tant que les données et les réponses ne changent pas.
   */
  function suggestion() {
    const o = objectif();
    const cle = JSON.stringify([A.profil.commercialId, o.objectif, o.activite, o.departement, JSON.stringify(P())]);
    if (A.cacheSuggestion && A.cacheSuggestion.cle === cle && A.cacheSuggestion.der === A.der) return A.cacheSuggestion.s;
    const com = commercial(A.profil.commercialId);
    const sec = secteur(com.secteurId);
    const infos = mesInfos().filter((i) => {
      const c = i.compte;
      if (c.etape === 'perdu' || c.etape === 'gagne') return false;
      return o.activite === 'toutes' || (c.activites || []).includes(o.activite);
    });
    const essai = (dep) => {
      const cands = D.trierSelonObjectif(infos.filter((i) => i.compte.departement === dep), o.objectif, A.today);
      const est = estimer(com, selectionAuto(com, cands, []));
      return { dep, est, ids: est.ordre, pourObjectif: est.ordre.filter((id) => D.correspondObjectif(A.der.infos.get(id), o.objectif)).length };
    };
    let s;
    if (o.departement !== 'auto') s = essai(o.departement);
    else {
      const essais = sec.departements.map(essai).filter((x) => x.ids.length);
      const valides = essais.filter((x) => !x.est.limites.bloquant)
        .sort((a, b) => b.pourObjectif - a.pourObjectif || a.est.limites.kmParVisite - b.est.limites.kmParVisite);
      s = valides[0] || essai(D.departementPourObjectif(infos, sec.departements, o.objectif));
    }
    A.cacheSuggestion = { cle, der: A.der, s };
    return s;
  }
  function suggestionHtml(aVoir) {
    const o = objectif();
    const com = commercial(A.profil.commercialId);
    const sec = secteur(com.secteurId);
    const s = suggestion();
    A.vue.suggestion = s;
    const lim = s.est.limites;
    const liste = s.ids.map((id, n) => {
      const info = A.der.infos.get(id);
      const c = info.compte;
      return (
        '<li><span class="num">' + (n + 1) + '</span><div class="compte-corps">' +
        '<div class="compte-titre"><button class="lien titre" data-action="fiche" data-id="' + c.id + '">' + esc(c.raisonSociale) + '</button> ' + badgeStatut(info) + '</div>' +
        '<div class="raison-principale">' + raisonPrincipale(info) + '</div>' +
        '<div class="meta">' + esc(c.commune) + ' · ' + D.TYPE_LABEL[c.type] + '</div></div></li>'
      );
    }).join('');
    const choix = (nom, val, lib) =>
      '<label class="choix' + (o[nom] === val ? ' actif' : '') + '"><input type="radio" name="obj-' + nom + '" data-action="obj-' + nom + '" value="' + val + '"' + (o[nom] === val ? ' checked' : '') + '>' + esc(lib) + '</label>';
    return (
      '<section class="panneau suggestion"><h2>Votre tournée suggérée</h2>' +
      '<p>Vous avez <b>' + U.nb(aVoir, 'compte') + ' à voir</b> dans votre secteur. Dites quelle est votre priorité du moment : une tournée prête à caler vous est proposée, que vous pouvez ensuite ajuster.</p>' +
      '<div class="questions">' +
      '<fieldset><legend>1. Votre priorité du moment ?</legend><div class="choix-liste">' + D.OBJECTIFS.map((x) => choix('objectif', x, D.OBJECTIF_LABEL[x])).join('') + '</div></fieldset>' +
      '<div class="questions-ligne">' +
      '<label>2. Quelle activité ? <select data-action="obj-activite"><option value="toutes">Toutes</option>' +
      D.ACTIVITES.map((a) => '<option value="' + a + '"' + (o.activite === a ? ' selected' : '') + '>' + D.ACTIVITE_LABEL[a] + '</option>').join('') + '</select></label>' +
      '<label>3. Où ? <select data-action="obj-departement"><option value="auto">Là où il y a le plus à faire</option>' +
      sec.departements.map((d) => '<option value="' + d + '"' + (o.departement === d ? ' selected' : '') + '>' + esc(nomDep(d)) + '</option>').join('') + '</select></label>' +
      '<label>Quand ? <input type="date" data-action="obj-date" value="' + o.date + '"></label></div></div>' +
      (s.ids.length
        ? '<div class="proposition-tournee"><h3>' + esc(libelleJour(o.date)) + ' · ' + esc(nomDep(s.dep)) + '</h3>' +
          '<p class="resume"><span><b>' + U.nb(s.ids.length, 'visite') + '</b></span><span><b>' + U.fmtKm(s.est.km) + '</b> estimés</span><span><b>' + U.nb(s.est.jours, 'jour') + '</b></span>' +
          '<span>' + (o.objectif === 'equilibre' ? 'les comptes les plus urgents' : '<b>' + s.pourObjectif + '</b> pour votre priorité') + '</span></p>' +
          jaugeKmHtml(lim) +
          (lim.joursIncomplets.length ? '<p class="a-verifier-ligne">' + esc(joursIncompletsTexte(lim, s.est.jours > 1)) + '</p>' : '') +
          '<ol class="suggestion-liste">' + liste + '</ol>' +
          '<div class="actions"><button class="primaire grand" data-action="obj-utiliser">Utiliser cette tournée</button>' +
          '<button data-action="obj-ajuster">Ajuster les comptes</button></div></div>'
        : '<p class="bandeau discret">Aucun compte à voir pour cette priorité dans ce département. Choisissez une autre priorité ou un autre département.</p>') +
      '</section>'
    );
  }
  /** Ouvre le parcours avec la tournée suggérée : étape 3 (utiliser) ou étape 2 (ajuster). */
  function ouvrirSuggestion(etape) {
    const s = A.vue.suggestion || suggestion();
    const o = objectif();
    A.prep = Object.assign(nouvellePrep(), {
      date: o.date,
      activite: o.activite,
      departements: new Set([s.dep, ...s.ids.map((id) => compte(id).departement)]),
      selection: new Set(s.ids),
    });
    if (etape === 3) {
      creerOuMajTournee();
      // la suggestion annonçait déjà le nombre de jours : pas besoin de reproposer le découpage
      if (s.est.jours > 1) {
        const t = tournee(A.prep.tourneeId);
        t.multiJours = true;
        enregistrerTournee(t);
      }
      toast('Tournée créée : appelez les comptes pour caler les rendez-vous');
    }
    allerEtape(etape);
  }
  /** La raison la plus forte, en clair (une ligne). */
  function raisonPrincipale(info) {
    const a = info.aVoir;
    if (!a || !a.est || !a.details.length) return raisonIcone('✓', 'à jour (vu ' + U.fmtAnciennete(info.derniereVisite, A.today) + ')');
    const d = a.details[0];
    return raisonIcone(ICONES_RAISON[d.type], d.texte) + (a.details.length > 1 ? ' <span class="meta">+ ' + (a.details.length - 1) + ' autre' + (a.details.length > 2 ? 's' : '') + '</span>' : '');
  }

  // ---------- étape 1 : où aller ?
  function prepEtape1() {
    const com = commercial(A.profil.commercialId);
    const sec = secteur(com.secteurId);
    const charges = D.chargeParDepartement(mesInfos());
    const parDep = new Map(charges.map((c) => [c.departement, c]));
    const lignes = sec.departements
      .map((d) => parDep.get(d) || { departement: d, comptes: 0, aVoir: 0, retard: 0, risque: 0, devis: 0, chaud: 0 })
      .sort((a, b) => b.aVoir - a.aVoir || a.departement.localeCompare(b.departement));
    A.vue.charges = lignes;
    const max = lignes.length ? lignes[0].aVoir : 0;
    const p = A.prep;
    const detail = (c) => [
      c.retard ? U.nb(c.retard, 'en retard', 'en retard') : '',
      c.risque ? U.nb(c.risque, 'client à risque', 'clients à risque') : '',
      c.devis ? U.nb(c.devis, 'devis en attente', 'devis en attente') : '',
      c.chaud ? U.nb(c.chaud, 'prospect chaud', 'prospects chauds') : '',
    ].filter(Boolean).join(' · ');
    return (
      '<div class="grille-prep"><section class="panneau"><h2>1. Où aller ?</h2>' +
      '<p class="aide">Nombre de comptes à voir par département. Choisissez un ou plusieurs départements.</p>' +
      '<ul class="departements">' + lignes.map((c, i) =>
        '<li class="' + (p.departements.has(c.departement) ? 'choisi' : '') + (i === 0 && c.aVoir ? ' plus-charge' : '') + '">' +
        '<label><input type="checkbox" data-action="prep-dep" value="' + c.departement + '"' + (p.departements.has(c.departement) ? ' checked' : '') + '>' +
        '<span class="dep-nom">' + esc(nomDep(c.departement)) + (i === 0 && c.aVoir ? ' <span class="badge" style="--c:#004f9f">Le plus chargé</span>' : '') + '</span>' +
        '<span class="dep-total" style="' + styleCharge(max ? c.aVoir / max : 0) + '">' + c.aVoir + '</span></label>' +
        '<div class="dep-detail">' + (c.aVoir ? esc(detail(c)) : 'Rien d’urgent') + ' <span class="meta">· ' + U.nb(c.comptes, 'compte') + '</span></div></li>').join('') +
      '</ul>' +
      '<label class="champ-date">Date de début <input type="date" data-action="prep-date" value="' + p.date + '"></label>' +
      (U.estJourTournee(U.parseDay(p.date)) ? '' : '<p class="a-verifier-ligne">Les tournées ont lieu du mardi au vendredi (lundi au bureau).</p>') +
      '<div class="navigation-parcours"><span></span><button class="primaire" data-action="prep-suivant"' + (p.departements.size ? '' : ' disabled') + '>Suivant : qui voir ? →</button></div>' +
      '</section><div id="carte-prep" class="carte-map haute"></div></div>'
    );
  }
  function apresEtape1() {
    const el = document.getElementById('carte-prep');
    const map = nouvelleCarte(el);
    const com = commercial(A.profil.commercialId);
    pinDomicile(map, com);
    const lignes = A.vue.charges;
    const max = lignes.length ? Math.max(1, lignes[0].aVoir) : 1;
    const bornes = [ll(com.domicile)];
    for (const c of lignes) {
      const ctr = centreDepartement(c.departement);
      if (!ctr) continue;
      // la Corse n'entre dans le cadrage que si elle est choisie (sinon la carte dézoome trop)
      if (!TC.geo.estCorse(ctr) || A.prep.departements.has(c.departement)) bornes.push(ll(ctr));
      const taille = 34 + Math.round(26 * Math.sqrt(c.aVoir / max));
      const choisi = A.prep.departements.has(c.departement);
      L.marker(ll(ctr), {
        icon: L.divIcon({
          className: 'pin-dep' + (choisi ? ' choisi' : ''),
          html: '<span style="' + styleCharge(c.aVoir / max) + '"><b>' + c.aVoir + '</b><small>' + c.departement + '</small></span>',
          iconSize: [taille, taille],
        }),
      })
        .addTo(map)
        .bindTooltip(esc(nomDep(c.departement)) + ' : ' + c.aVoir + ' à voir')
        .on('click', () => {
          A.prep.departements.has(c.departement) ? A.prep.departements.delete(c.departement) : A.prep.departements.add(c.departement);
          render();
        });
    }
    map.fitBounds(bornes, { padding: [30, 30] });
  }

  // ---------- étape 2 : qui voir ?
  function candidatsEtape2() {
    const p = A.prep;
    return D.trierParPriorite(
      mesInfos().filter((i) => {
        const c = i.compte;
        if (p.selection.has(c.id)) return true;
        if (!p.departements.has(c.departement)) return false;
        if (c.etape === 'perdu' || c.etape === 'gagne') return false;
        if (p.activite !== 'toutes' && !(c.activites || []).includes(p.activite)) return false;
        if (p.type !== 'tous' && c.type !== p.type) return false;
        if (p.aVoirSeulement && !i.aVoir.est) return false;
        return true;
      }),
      A.today,
    );
  }
  function prepEtape2() {
    const p = A.prep;
    const com = commercial(A.profil.commercialId);
    const liste = candidatsEtape2();
    const est = estimer(com, [...p.selection]);
    const message = !est.visites
      ? 'Cochez des comptes, ou utilisez la présélection automatique.'
      : est.jours > 1
        ? 'La sélection dépasse une journée : la tournée passera sur ' + est.jours + ' jours (nuit sur place). Vous pourrez accepter ou refuser à l’étape suivante.'
        : 'La sélection tient sur une journée.';
    const lim = est.limites;
    const blocage = est.visites && lim.kmBloquant ? blocageKmHtml(surTrajet(com, [...p.selection], est).length, 'ajouter-trajet') : '';
    const incomplets = est.visites ? joursIncompletsTexte(lim, est.jours > 1) : '';
    return (
      '<section class="panneau"><h2>2. Qui voir ?</h2>' +
      '<p class="aide">Départements : ' + esc([...p.departements].map(nomDep).join(', ')) + '. Les comptes les plus urgents sont en haut.</p>' +
      '<div class="filtres-ligne">' +
      '<label>Activité <select data-action="prep-activite"><option value="toutes">Toutes</option>' +
      D.ACTIVITES.map((a) => '<option value="' + a + '"' + (p.activite === a ? ' selected' : '') + '>' + D.ACTIVITE_LABEL[a] + '</option>').join('') + '</select></label>' +
      '<label>Type <select data-action="prep-type"><option value="tous">Tous</option>' +
      D.TYPES.map((t) => '<option value="' + t + '"' + (p.type === t ? ' selected' : '') + '>' + D.TYPE_LABEL[t] + '</option>').join('') + '</select></label>' +
      '<label class="case"><input type="checkbox" data-action="prep-a-voir"' + (p.aVoirSeulement ? ' checked' : '') + '> Seulement les comptes à voir</label>' +
      '<div class="actions"><button class="primaire" data-action="prep-preselection">Présélection automatique</button>' +
      (p.selection.size ? '<button data-action="prep-vider">Tout décocher</button>' : '') + '</div></div>' +
      '<div class="compteur-direct' + (est.jours > 1 ? ' multi' : '') + '" role="status" aria-live="polite">' +
      '<span><b>' + U.nb(est.visites, 'visite') + '</b></span><span><b>' + U.fmtKm(est.km) + '</b> estimés</span><span><b>' + U.nb(est.jours, 'jour') + '</b></span>' +
      jaugeKmHtml(lim) +
      '<span class="message">' + message + (incomplets ? ' <span class="a-verifier">' + esc(incomplets) + '</span>' : '') + '</span></div>' +
      blocage +
      (liste.length
        ? '<ul class="comptes-choix">' + liste.map((i) => {
            const c = i.compte;
            const coche = p.selection.has(c.id);
            return (
              '<li class="' + (coche ? 'choisi' : '') + '"><label><input type="checkbox" data-action="prep-compte" value="' + c.id + '"' + (coche ? ' checked' : '') + '>' +
              '<span class="compte-corps"><span class="compte-ligne"><span class="compte-titre">' + esc(c.raisonSociale) + '</span>' + badgeStatut(i) +
              (coche ? '' : '<span class="distance">' + distanceTexte(c, est) + '</span>') + '</span>' +
              raisonsHtml(i) +
              '<span class="meta">' + esc(c.commune) + ' (' + c.departement + ') · ' + D.TYPE_LABEL[c.type] + ' · ' + (c.activites || []).map((a) => D.ACTIVITE_LABEL[a]).join(', ') + '</span></span></label>' +
              '<button class="lien" data-action="fiche" data-id="' + c.id + '">Fiche</button></li>'
            );
          }).join('') + '</ul>'
        : '<p class="aide">Aucun compte ne correspond à ces filtres.</p>') +
      '<p class="estimation">' + mentionEstimation() + '</p>' +
      '<div class="navigation-parcours"><button data-action="prep-retour">← Retour</button>' +
      '<button class="primaire" data-action="prep-suivant"' + (p.selection.size && !lim.kmBloquant ? '' : ' disabled') + '>Suivant : caler les rendez-vous →</button></div>' +
      '</section>'
    );
  }

  /** Distance estimée d'un compte au trajet de la sélection (ou au domicile si rien n'est choisi). */
  function distanceTexte(c, est) {
    const coef = P().coefRoutier;
    if (est.visites) return '≈ ' + U.fmtKm(TC.geo.distancePointPolylineKm(c, est.trajet) * coef) + ' du trajet';
    return '≈ ' + U.fmtKm(TC.geo.haversineKm(c, est.trajet[0]) * coef) + ' de chez vous';
  }
  /** Jauge « km par visite » : vert jusqu'au seuil d'attention, orange jusqu'au maximum, bloquant au-delà. */
  function jaugeKmHtml(lim) {
    const p = P();
    const echelle = p.kmParVisiteMax * 1.4;
    const pos = (x) => Math.min(100, (x / echelle) * 100).toFixed(1) + '%';
    const lib = { ok: 'rentable', attention: 'à surveiller', bloquant: 'trop de route' }[lim.niveauKm];
    return (
      '<div class="jauge-km niveau-' + lim.niveauKm + '" title="Km de la tournée divisés par le nombre de visites. Vert jusqu’à ' + p.kmParVisiteAttention + ' km, orange jusqu’à ' + p.kmParVisiteMax + ' km, bloquant au-delà.">' +
      '<span class="jauge-km-lib">Km par visite</span>' +
      '<span class="jauge-km-piste"><span class="jauge-km-val" style="width:' + pos(lim.kmParVisite) + '"></span>' +
      '<i style="left:' + pos(p.kmParVisiteAttention) + '"></i><i style="left:' + pos(p.kmParVisiteMax) + '"></i></span>' +
      '<b>' + (lim.visites ? U.fmtKm(lim.kmParVisite) : '–') + '</b>' + (lim.visites ? '<small>' + lib + '</small>' : '') + '</div>'
    );
  }
  /** Message bloquant (rouge) quand la tournée dépasse le maximum de km par visite. */
  function blocageKmHtml(dispo, action) {
    return (
      '<div class="bloquant" role="alert"><b>Tournée peu rentable : ajoutez des comptes sur le trajet (' + U.nb(dispo, 'disponible', 'disponibles') + ').</b> ' +
      (dispo
        ? '<button class="primaire" data-action="' + action + '">Proposer les comptes sur le trajet</button>'
        : '<span>Aucun compte à voir près du trajet : retirez les visites les plus éloignées.</span>') +
      '</div>'
    );
  }
  function joursIncompletsTexte(lim, multi) {
    const min = P().minVisitesParJour;
    return lim.joursIncomplets
      .map((x) => (multi ? 'Jour ' + (x.jour + 1) + ' : ' : '') + U.nb(x.visites, 'visite') + ', minimum ' + min + ' pour que la tournée soit prête.')
      .join(' ');
  }

  /** Remplit la sélection avec les comptes à voir les plus urgents, tant que la tournée tient dans le temps disponible. */
  function preselectionner() {
    const p = A.prep;
    const com = commercial(A.profil.commercialId);
    const cands = candidatsEtape2().filter((i) => i.aVoir.est && !p.selection.has(i.compte.id));
    const fin = selectionAuto(com, cands, [...p.selection]);
    p.selection = new Set(fin);
    toast(U.nb(fin.length, 'compte présélectionné', 'comptes présélectionnés'));
  }
  /**
   * Ajoute à la sélection les candidats (dans l'ordre donné) tant que la tournée tient dans le temps disponible :
   * une journée, deux si le premier compte est loin. Complète avec les comptes sur le trajet si trop de route.
   */
  function selectionAuto(com, cands, sel) {
    sel = sel.slice();
    // une journée ; deux si le premier compte est à plus du seuil de route aller (on dort sur place)
    let cible = 1;
    const ancre = sel.length ? compte(sel[0]) : cands.length ? cands[0].compte : null;
    if (ancre) {
      const m = R.matrix([com.domicile, ancre], P());
      if (m.minutesBrutes[0][1] > P().seuilAllerMultiJoursMin || estimer(com, [ancre.id]).jours > 1) cible = 2;
    }
    if (sel.length) cible = Math.max(cible, estimer(com, sel).jours);
    let essais = 0;
    for (const i of cands) {
      if (sel.length >= 12 || essais >= 30) break;
      essais++;
      const test = [...sel, i.compte.id];
      if (estimer(com, test).jours <= cible) sel.push(i.compte.id);
    }
    if (!sel.length && cands.length) sel.push(cands[0].compte.id);
    // trop de route pour peu de visites : on complète avec les comptes à voir sur le trajet
    return estimer(com, sel).limites.kmBloquant ? completerSurTrajet(com, sel) : sel;
  }

  /** Crée ou met à jour la tournée à partir de la sélection (étape 2 → étape 3). */
  function creerOuMajTournee() {
    const p = A.prep;
    const com = commercial(A.profil.commercialId);
    const ids = [...p.selection];
    const deps = [...new Set(ids.map((id) => compte(id).departement))].sort();
    let t = p.tourneeId ? tournee(p.tourneeId) : null;
    if (!t) {
      const now = U.isoDateTime(new Date());
      t = { id: U.uid('t'), commercialId: com.id, date: p.date, departements: deps, multiJours: false, decoupageRefuse: false, prospection: [], etapes: estimer(com, ids).ordre.map((id) => ({ compteId: id, confirme: false })), creeLe: now, modifieeLe: now };
      p.tourneeId = t.id;
    } else {
      // on garde l'ordre et les rendez-vous déjà confirmés, on insère les nouveaux au moindre détour
      t.date = p.date;
      t.departements = deps;
      t.etapes = t.etapes.filter((e) => p.selection.has(e.compteId));
      for (const id of ids) {
        if (t.etapes.some((e) => e.compteId === id)) continue;
        const pts = [com.domicile, ...t.etapes.map((e) => compte(e.compteId)), compte(id)];
        const m = R.matrix(pts, P());
        const pos = R.meilleureInsertion(t.etapes.map((_, i) => i + 1), pts.length - 1, m.km);
        t.etapes.splice(pos, 0, { compteId: id, confirme: false });
      }
    }
    enregistrerTournee(t);
  }

  // ---------- étape 3 : caler les rendez-vous
  function prepEtape3() {
    const t = tournee(A.prep.tourneeId);
    if (!t) {
      A.prep.etape = 2;
      return prepEtape2();
    }
    const k = calc(t);
    A.vue = { t, k };
    const n = k.plan.jours.length;
    const fin = k.plan.jours[n - 1].planning.finMin;
    return (
      '<div class="grille-prep"><section class="panneau"><h2>3. Caler les rendez-vous</h2>' +
      '<p class="aide">Appelez chaque compte en proposant l’heure indiquée, puis cliquez sur « Rendez-vous confirmé ». Glissez les visites pour changer l’ordre : horaires et kilomètres sont recalculés.</p>' +
      '<label class="champ-nom">Nom de la tournée <input type="text" maxlength="' + D.NOM_TOURNEE_MAX + '" value="' + esc(t.nom || '') + '"' +
      ' placeholder="' + esc(D.nomTournee({ departements: t.departements })) + '" data-action="nom-tournee"></label>' +
      '<div class="titre-ligne"><label class="champ-date">' + (n > 1 ? 'Premier jour' : 'Date') + ' <input type="date" value="' + t.date + '" data-action="date-tournee"></label>' +
      '<div class="actions"><button data-action="optimiser"' + (t.etapes.length < 2 ? ' disabled' : '') + '>Recalculer le meilleur ordre</button>' +
      '<button class="lien danger" data-action="supprimer-tournee">Supprimer la tournée</button></div></div>' +
      '<div class="resume"><span><b>' + k.plan.nbVisites + '</b> visite' + (k.plan.nbVisites > 1 ? 's' : '') + '</span><span><b>' + U.fmtKm(k.plan.totalKm) + '</b></span>' +
      '<span><b>' + n + '</b> jour' + (n > 1 ? 's' : '') + '</span>' + (t.etapes.length ? '<span>retour prévu <b>' + U.fmtHeure(fin) + '</b></span>' : '') + '</div>' +
      (t.etapes.length ? blocageTourneeHtml(t, k) : '') +
      (k.prete
        ? '<div class="bandeau pret">✓ Tournée prête : tous les rendez-vous sont confirmés.</div>'
        : '<div class="bandeau discret">' + k.confirmes + ' rendez-vous confirmés sur ' + k.plan.nbVisites + '. La tournée sera prête quand tous seront confirmés' +
          (k.limites.bloquant ? ' et les limites respectées' : '') + '.</div>') +
      '<p class="estimation">' + mentionEstimation() + '</p>' +
      blocDecoupage(t, k) + alertesHtml(k.alertes) +
      (t.etapes.length ? k.plan.jours.map((j, i) => jourHtml(t, k, j, i)).join('') : '<p class="aide">Tournée vide : revenez à l’étape 2 pour choisir des comptes.</p>') +
      '<div class="navigation-parcours"><button data-action="prep-retour">← Retour : qui voir ?</button>' +
      '<button class="primaire" data-action="prep-quitter">Terminer</button></div>' +
      '</section><div id="carte-tournee" class="carte-map haute"></div></div>'
    );
  }

  /** Un seul encart rouge : ce qui empêche la tournée d'être prête. */
  function blocageTourneeHtml(t, k) {
    const lim = k.limites;
    if (!lim.bloquant) return '';
    const ids = t.etapes.map((e) => e.compteId);
    const lignes = [];
    if (lim.kmBloquant) {
      const dispo = surTrajet(k.com, ids).length;
      lignes.push(
        '<li><b>Tournée peu rentable : ajoutez des comptes sur le trajet (' + U.nb(dispo, 'disponible', 'disponibles') + ').</b> ' +
        U.fmtKm(lim.kmParVisite) + ' par visite, maximum ' + U.fmtKm(P().kmParVisiteMax) + '. ' +
        (dispo ? '<button class="primaire" data-action="ajouter-trajet-tournee">Proposer les comptes sur le trajet</button>' : 'Retirez les visites les plus éloignées.') + '</li>',
      );
    }
    const incomplets = joursIncompletsTexte(lim, k.plan.jours.length > 1);
    if (incomplets) lignes.push('<li>' + esc(incomplets) + (t.multiJours ? ' Ajoutez des comptes ou revenez à une seule journée.' : ' Ajoutez des comptes à l’étape 2.') + '</li>');
    return '<div class="bloquant" role="alert"><b>La tournée ne peut pas encore être prête</b><ul>' + lignes.join('') + '</ul></div>';
  }

  function blocDecoupage(t, k) {
    const p = P();
    const n = k.plan.jours.length;
    if (t.multiJours) {
      return (
        '<div class="bandeau info">Tournée sur ' + n + ' jour' + (n > 1 ? 's' : '') + ' : chaque soir, nuit dans la commune de la dernière visite ; ' +
        'le lendemain repart de ce point. Le dernier jour se termine au domicile. ' +
        '<button class="lien" data-action="un-jour">Revenir à une seule journée</button></div>'
      );
    }
    const a = k.analyse;
    if (a && a.bloqueParMinimum) {
      return (
        '<div class="bandeau info">Cette tournée pourrait passer sur ' + a.nbJours + ' jours, mais au moins un jour aurait moins de ' + p.minVisitesParJour +
        ' visites : la nuit sur place n’est proposée que si chaque jour en compte au moins ' + p.minVisitesParJour + '. Ajoutez des comptes à l’étape 2.</div>'
      );
    }
    if (!a || !a.propose) return '';
    if (t.decoupageRefuse) {
      return '<div class="bandeau discret">Passage à ' + a.nbJours + ' jours refusé. <button class="lien" data-action="revoir-decoupage">Revoir la proposition</button></div>';
    }
    const raisons = a.raisons.map((r) => {
      if (r.type === 'eloigne') {
        const noms = r.indices.map((i) => esc(k.comptes[i - 1].commune)).join(', ');
        return r.indices.length + ' visite' + (r.indices.length > 1 ? 's' : '') + ' à plus de ' + U.fmtDuree(p.seuilAllerMultiJoursMin) + ' de route du domicile (' + noms + ')';
      }
      return 'sur une seule journée, retour prévu à ' + U.fmtHeure(r.finMin) + ', après ' + U.fmtHeure(U.hhmmToMin(p.heureLimiteRetour));
    });
    return (
      '<div class="bandeau proposition"><b>Proposition : faire cette tournée sur ' + a.nbJours + ' jours.</b>' +
      '<ul>' + raisons.map((r) => '<li>' + r + '</li>').join('') + '</ul>' +
      '<p>L’ordre des visites est conservé. Chaque soir, nuit dans la commune de la dernière visite ; le dernier jour se termine au domicile.</p>' +
      '<div class="actions"><button class="primaire" data-action="accepter-decoupage">Accepter (' + a.nbJours + ' jours)</button>' +
      '<button data-action="refuser-decoupage">Refuser, garder une journée</button></div></div>'
    );
  }

  function jourHtml(t, k, j, n) {
    const p = P();
    const multi = k.plan.jours.length > 1;
    const depuis = j.planning.depuis === 0 ? 'du domicile' : 'de ' + esc(k.points[j.planning.depuis].nom);
    const trajets = k.alertes.filter((a) => ALERTES_TRAJET.includes(a.type) && a.jour === n);
    let html =
      '<div class="jour"' + (multi ? ' style="--jour:' + COULEURS_JOURS[n % COULEURS_JOURS.length] + '"' : '') + '>' +
      '<h3>' + (multi ? 'Jour ' + (n + 1) + ' · ' : '') + esc(libelleJour(k.dates[n])) + '</h3>' +
      '<p class="meta">Départ ' + U.fmtHeure(U.hhmmToMin(p.heureDepart)) + ' ' + depuis + ' · ' + U.nb(j.stops.length, 'visite') + ' · ' + U.fmtKm(j.planning.totalKm) + '</p>' +
      '<ol class="etapes">';
    for (const s of j.planning.stops) {
      const i = s.index - 1;
      const e = t.etapes[i];
      const c = compte(e.compteId);
      const info = A.der.infos.get(c.id);
      if (s.pauseAvantMin) {
        html += '<li class="pause">Pause déjeuner ' + U.fmtHeure(s.arriveeMin) + ' – ' + U.fmtHeure(s.arriveeMin + s.pauseAvantMin) + '</li>';
      }
      const decale = e.confirme && e.heureConfirmee != null && e.heureConfirmee !== s.debutRdvMin;
      html +=
        '<li class="etape' + (e.confirme ? ' confirmee' : '') + '" draggable="true" data-i="' + i + '">' +
        '<span class="poignee" title="Glisser pour déplacer" aria-hidden="true">⠿</span>' +
        '<span class="num">' + (i + 1) + '</span>' +
        '<div class="heure"><b>' + U.fmtHeure(e.confirme && e.heureConfirmee != null ? e.heureConfirmee : s.debutRdvMin) + '</b><small>' + (e.confirme ? 'RDV confirmé' : 'heure à proposer') + '</small></div>' +
        '<div class="corps"><button class="lien titre" data-action="fiche" data-id="' + c.id + '">' + esc(c.raisonSociale) + '</button>' +
        '<div class="meta">' + esc(c.commune) + ' · ' + esc(c.contact.prenom + ' ' + c.contact.nom) + ' · ' + telLien(c.contact.telephone) + '</div>' +
        '<div class="meta">' + raisonsHtml(info) + ' · trajet ' + U.fmtKm(s.legKm) + ', ' + U.fmtDuree(s.legMin) + iconesTrajet(trajets.filter((a) => a.vers === s.index)) + '</div>' +
        (decale ? '<div class="decale">Heure convenue ' + U.fmtHeure(e.heureConfirmee) + ', heure calculée maintenant ' + U.fmtHeure(s.debutRdvMin) + ' : rappelez le client ou remettez la visite à sa place.</div>' : '') +
        crmBoutons(c, ['rendezVous', 'mail'], { debut: k.dates[n] + 'T' + U.minToHhmm(e.confirme && e.heureConfirmee != null ? e.heureConfirmee : s.debutRdvMin), dureeMin: e.dureeMin || p.dureeRdvMin }) +
        '</div>' +
        '<label class="duree" title="Durée de la visite"><input type="number" min="15" max="480" step="15" value="' + (e.dureeMin || p.dureeRdvMin) + '" data-action="duree" data-i="' + i + '"> min</label>' +
        '<div class="boutons">' +
        '<button class="' + (e.confirme ? 'ok' : '') + '" data-action="confirmer-rdv" data-i="' + i + '">' + (e.confirme ? '✓ Confirmé' : 'Rendez-vous confirmé') + '</button>' +
        '<span class="fleches"><button data-action="monter" data-i="' + i + '" title="Monter" aria-label="Monter" ' + (i === 0 ? 'disabled' : '') + '>↑</button>' +
        '<button data-action="descendre" data-i="' + i + '" title="Descendre" aria-label="Descendre" ' + (i === t.etapes.length - 1 ? 'disabled' : '') + '>↓</button>' +
        '<button data-action="retirer" data-i="' + i + '" title="Retirer de la tournée" aria-label="Retirer">✕</button></span></div></li>';
    }
    html += '</ol>';

    const actif = (t.prospection || []).includes(n);
    html +=
      '<label class="case"><input type="checkbox" data-action="prospection" data-jour="' + n + '" ' + (actif ? 'checked' : '') + (j.stops.length ? '' : ' disabled') +
      '> Ajouter un créneau prospection en fin de journée (' + U.fmtDuree(p.dureeProspectionMin) + ')</label>';
    if (actif && j.planning.prospection) {
      const point = k.points[j.stops.at(-1).index];
      const liste = D.prospectsProches({ point, candidats: mesInfos(), exclus: new Set(t.etapes.map((e) => e.compteId)), rayonKm: p.rayonProspectionKm, today: A.today, coefRoutier: p.coefRoutier, max: 5 });
      html +=
        '<div class="prospection"><b>Prospection ' + U.fmtHeure(j.planning.prospection.debutMin) + ' – ' + U.fmtHeure(j.planning.prospection.finMin) + '</b> autour de ' + esc(point.nom) + '.' +
        (liste.length
          ? '<ul>' + liste.map((x) =>
              '<li><div><button class="lien titre" data-action="fiche" data-id="' + x.info.compte.id + '">' + esc(x.info.compte.raisonSociale) + '</button>' +
              '<div class="meta">' + esc(x.info.compte.commune) + ' · environ ' + U.fmtKm(x.distanceKm) + ' · ' + raisonsHtml(x.info) + '</div></div>' +
              '<button data-action="ajouter-prospect" data-id="' + x.info.compte.id + '" data-jour="' + n + '">Ajouter</button></li>').join('') + '</ul>'
          : '<p class="aide">Aucun prospect à moins de ' + p.rayonProspectionKm + ' km de la dernière visite.</p>') +
        '</div>';
    }
    if (j.planning.retour) {
      html += '<p class="fin-jour">Retour au domicile vers <b>' + U.fmtHeure(j.planning.retour.arriveeMin) + '</b> (' + U.fmtKm(j.planning.retour.legKm) + ', ' + U.fmtDuree(j.planning.retour.legMin) + ')' + iconesTrajet(trajets.filter((a) => a.vers === 0)) + '</p>';
    } else if (j.stops.length) {
      html += '<p class="fin-jour nuit">Nuit à <b>' + esc(k.points[j.stops.at(-1).index].nom) + '</b> · fin de journée vers ' + U.fmtHeure(j.planning.finMin) + iconesTrajet(trajets.filter((a) => a.type === 'nuit-estuaire')) + '</p>';
    }
    return html + '</div>';
  }

  function apresEtape3() {
    const el = document.getElementById('carte-tournee');
    if (!el || !A.vue.t) return;
    const map = nouvelleCarte(el);
    const { k } = A.vue;
    pinDomicile(map, k.com);
    const bornes = [ll(k.com.domicile)];
    k.plan.jours.forEach((j, n) => {
      const pts = [k.points[j.planning.depuis], ...j.stops.map((s) => k.points[s.index])];
      if (j.planning.retour) pts.push(k.points[0]);
      L.polyline(pts.map(ll), { color: COULEURS_JOURS[n % COULEURS_JOURS.length], weight: 4, opacity: 0.85, dashArray: n % 2 ? '8 6' : null }).addTo(map);
      j.stops.forEach((s) => {
        const c = k.comptes[s.index - 1];
        bornes.push(ll(c));
        L.marker(ll(c), { icon: L.divIcon({ className: 'pin-etape', html: String(s.index), iconSize: [24, 24] }) })
          .addTo(map)
          .bindTooltip(U.fmtHeure(s.debutRdvMin) + ' · ' + esc(c.raisonSociale))
          .bindPopup(popupCompte(c));
      });
    });
    if (bornes.length > 1) map.fitBounds(bornes, { padding: [30, 30] });
    else map.setView(bornes[0], 9);
  }

  // ================================================================== MA TOURNÉE (mobile)
  function vueMaTournee() {
    const tours = tourneesAVenir(A.profil.commercialId);
    if (!tours.length) return '<section class="panneau vide">Aucune tournée prévue. Préparez-la dans « Préparer ».</section>';
    const auj = U.isoDay(A.today);
    const x = tours.find((y) => y.t.id === A.maTourneeId) || tours.find((y) => y.k.dates.includes(auj)) || tours[0];
    A.maTourneeId = x.t.id;
    const { t, k } = x;
    if (A.maJourPour !== t.id) {
      A.maJour = Math.max(0, k.dates.indexOf(auj));
      A.maJourPour = t.id;
    }
    A.maJour = Math.min(A.maJour, k.plan.jours.length - 1);
    const j = k.plan.jours[A.maJour];
    const p = P();
    const depuis = j.planning.depuis === 0 ? 'du domicile' : 'de ' + esc(k.points[j.planning.depuis].nom);
    let html =
      '<div class="mobile"><label class="selecteur">Tournée <select data-action="ma-tournee">' +
      tours.map((y) => '<option value="' + y.t.id + '"' + (y.t.id === t.id ? ' selected' : '') + '>' + esc(D.nomTournee(y.t)) + ' · ' + esc(U.fmtDateCourte(y.t.date)) +
        (y.k.plan.jours.length > 1 ? ' (' + y.k.plan.jours.length + ' jours)' : '') + ' · ' + U.nb(y.k.plan.nbVisites, 'visite') + '</option>').join('') +
      '</select></label>';
    if (k.plan.jours.length > 1) {
      html += '<div class="onglets" role="tablist">' + k.plan.jours.map((_, n) =>
        '<button role="tab" class="' + (n === A.maJour ? 'actif' : '') + '" data-action="ma-jour" data-jour="' + n + '">Jour ' + (n + 1) + '<small>' + esc(U.fmtDateCourte(k.dates[n])) + '</small></button>').join('') + '</div>';
    }
    html +=
      '<section class="resume-jour"><h2>' + esc(libelleJour(k.dates[A.maJour])) + '</h2>' +
      '<p>' + U.nb(j.stops.length, 'visite') + ' · ' + U.fmtKm(j.planning.totalKm) + ' · départ ' + U.fmtHeure(U.hhmmToMin(p.heureDepart)) + ' ' + depuis + '</p>' +
      '<p class="estimation">' + mentionEstimation() + '</p></section><ol class="visites">';
    for (const s of j.planning.stops) {
      const i = s.index - 1;
      const e = t.etapes[i];
      const c = compte(e.compteId);
      const info = A.der.infos.get(c.id);
      const v = e.visiteId ? A.data.visites.find((y) => y.id === e.visiteId) : null;
      const heure = e.confirme && e.heureConfirmee != null ? e.heureConfirmee : s.debutRdvMin;
      if (s.pauseAvantMin) html += '<li class="pause">Pause déjeuner ' + U.fmtHeure(s.arriveeMin) + ' – ' + U.fmtHeure(s.arriveeMin + s.pauseAvantMin) + '</li>';
      html +=
        '<li class="visite' + (v ? ' faite' : '') + '">' +
        '<div class="ligne1"><span class="heure">' + U.fmtHeure(heure) + '</span><span>' + (e.confirme ? '<span class="badge" style="--c:#5a7a00">RDV confirmé</span> ' : '') + badgeStatut(info) + '</span></div>' +
        '<h3><button class="lien titre" data-action="fiche" data-id="' + c.id + '">' + esc(c.raisonSociale) + '</button></h3>' +
        '<p>' + esc(c.adresse) + ', ' + esc(c.codePostal) + ' ' + esc(c.commune) + '</p>' +
        '<p>' + esc(c.contact.prenom + ' ' + c.contact.nom) + ' (' + esc(c.contact.fonction) + ') · ' + telLien(c.contact.telephone) + '</p>' +
        '<p class="meta">' + raisonsHtml(info) + (c.prochaineAction ? ' · À faire : ' + esc(c.prochaineAction.libelle) : '') + '</p>' +
        '<p>' + crmBoutons(c, ['fiche']) + '</p>' +
        (v
          ? '<p class="cr-ok">✓ Compte-rendu enregistré : ' + D.RESULTAT_LABEL[v.resultat] + '</p><button data-action="cr-ouvrir" data-i="' + i + '">Modifier le compte-rendu</button>'
          : '<button class="primaire large" data-action="cr-ouvrir" data-i="' + i + '">Compte-rendu</button>') +
        (A.crOuvert === i ? formulaireCR(v) : '') +
        '</li>';
    }
    html += '</ol>';
    if (j.planning.prospection) html += '<p class="fin-jour">Prospection ' + U.fmtHeure(j.planning.prospection.debutMin) + ' – ' + U.fmtHeure(j.planning.prospection.finMin) + '</p>';
    html += j.planning.retour
      ? '<p class="fin-jour">Retour au domicile vers <b>' + U.fmtHeure(j.planning.retour.arriveeMin) + '</b></p>'
      : '<p class="fin-jour nuit">Nuit à <b>' + esc(k.points[j.stops.at(-1).index].nom) + '</b></p>';
    return html + '</div>';
  }

  function formulaireCR(v) {
    A.cr = { resultat: v ? v.resultat : null };
    const relances = [['1 sem.', 7], ['2 sem.', 14], ['1 mois', 30], ['3 mois', 91]];
    const actions = ['Envoyer le chiffrage', 'Relancer le devis', 'Envoyer la documentation', 'Planifier une démo'];
    return (
      '<form class="cr" data-action="cr-form">' +
      '<fieldset><legend>Résultat</legend><div class="resultats">' +
      D.RESULTATS.map((r) => '<button type="button" class="res-' + r + (A.cr.resultat === r ? ' actif' : '') + '" data-action="cr-resultat" data-v="' + r + '">' + D.RESULTAT_LABEL[r] + '</button>').join('') +
      '</div></fieldset>' +
      '<label>Prochaine action <input name="action" id="cr-action" value="' + esc(v && v.prochaineAction ? v.prochaineAction : '') + '"></label>' +
      '<div class="puces">' + actions.map((a) => '<button type="button" data-action="cr-puce-action" data-v="' + esc(a) + '">' + esc(a) + '</button>').join('') + '</div>' +
      '<label>Date de relance <input type="date" name="relance" id="cr-relance" value="' + esc(v && v.dateRelance ? v.dateRelance : '') + '"></label>' +
      '<div class="puces">' + relances.map((r) => '<button type="button" data-action="cr-puce-relance" data-v="' + U.isoDay(U.addDays(A.today, r[1])) + '">' + r[0] + '</button>').join('') + '</div>' +
      '<label>Note <textarea name="note" id="cr-note" rows="5" autocapitalize="sentences" spellcheck="true" placeholder="Ce qui a été dit, les besoins, les suites…">' + esc(v && v.note ? v.note : '') + '</textarea></label>' +
      '<p class="dictee"><span aria-hidden="true">🎤</span> <b>Pour dicter</b> : touchez la note, puis le micro du clavier de votre téléphone. Le texte s’écrit tout seul, il ne reste qu’à relire.</p>' +
      '<p class="aide">' + (enBase() ? 'Envoyé à la base ; sans réseau, il attend sur cet appareil et part dès que la connexion revient.' : 'Enregistré sur cet appareil, même sans réseau.') + '</p>' +
      '<div class="actions"><button type="submit" class="primaire">Enregistrer</button><button type="button" data-action="cr-fermer">Annuler</button></div>' +
      '</form>'
    );
  }

  function enregistrerCR(form) {
    if (!A.cr || !A.cr.resultat) {
      toast('Choisissez un résultat');
      return;
    }
    const t = tournee(A.maTourneeId);
    const i = A.crOuvert;
    const e = t.etapes[i];
    const c = compte(e.compteId);
    const k = calc(t);
    let date = k.dates[0], s = null;
    k.plan.jours.forEach((j, n) => j.planning.stops.forEach((x) => {
      if (x.index === i + 1) {
        s = x;
        date = k.dates[n];
      }
    }));
    const action = form.elements.action.value.trim();
    const relance = form.elements.relance.value;
    const note = form.elements.note.value.trim();
    const heure = e.confirme && e.heureConfirmee != null ? e.heureConfirmee : s ? s.debutRdvMin : 540;
    const v = { id: e.visiteId || U.uid('v'), compteId: c.id, commercialId: t.commercialId, debut: date + 'T' + U.minToHhmm(heure) + ':00', dureeMin: e.dureeMin || P().dureeRdvMin, resultat: A.cr.resultat, tourneeId: t.id };
    if (action) v.prochaineAction = action;
    if (relance) v.dateRelance = relance;
    if (note) v.note = note;
    TC.dataService.saveVisite(v);
    A.data.visites = A.data.visites.filter((x) => x.id !== v.id).concat(v);
    e.visiteId = v.id;
    enregistrerTournee(t);
    if (action) {
      const c2 = Object.assign({}, c, { prochaineAction: { libelle: action, date: relance || U.isoDay(U.addDays(A.today, 14)) } });
      TC.dataService.saveCompte(c2);
      A.data.comptes = A.data.comptes.map((x) => (x.id === c2.id ? c2 : x));
    }
    indexer();
    A.crOuvert = null;
    render();
    toast('Compte-rendu enregistré');
  }

  // ================================================================== PILOTAGE (direction)
  /*
   * Pilotage : pas de rouge. La couleur ne sert qu'à la comparaison à l'objectif (orange = sous l'objectif) ;
   * les évolutions par rapport à la période précédente restent en gris.
   * Graphiques en SVG et HTML simples, sans bibliothèque.
   */
  const COULEUR_SOUS_OBJECTIF = '#f18825';
  const COULEUR_NEUTRE = '#5f6f84';
  const COULEURS_RESULTAT = { commande: '#004f9f', devis_demande: '#009fe3', positif: '#a5c715', neutre: '#c3d3e6', negatif: '#5f6f84', absent: '#a3adba', sans: '#e6ebf1' };
  const LIBELLE_RESULTAT = Object.assign({}, D.RESULTAT_LABEL, { sans: 'Sans compte-rendu' });
  const virgule = (x, d) => x.toFixed(d === undefined ? 1 : d).replace('.', ',');
  const signe = (d, txt) => (d > 0 ? '+' : d < 0 ? '−' : '') + txt;

  function evolution(cur, prev, fmt) {
    if (prev == null) return '<small class="evol">— historique insuffisant pour comparer</small>';
    const d = cur - prev;
    const fleche = Math.abs(d) < 1e-9 ? '=' : d > 0 ? '▲' : '▼';
    return '<small class="evol"><span aria-hidden="true">' + fleche + '</span> ' + signe(d, fmt(Math.abs(d))) + ' vs période précédente</small>';
  }
  /** Évolution en pourcentage de la valeur précédente (CA, km). */
  function evolutionPct(cur, prev) {
    if (prev == null) return evolution(cur, null);
    if (!prev) return '<small class="evol">— pas de base de comparaison</small>';
    const r = (cur - prev) / prev;
    const txt = Math.abs(r) < 0.1 ? virgule(Math.abs(r) * 100) : U.fmtNombre(Math.round(Math.abs(r) * 100));
    return '<small class="evol"><span aria-hidden="true">' + (Math.abs(r) < 0.0005 ? '=' : r > 0 ? '▲' : '▼') + '</span> ' + signe(r, txt + ' %') + ' vs période précédente</small>';
  }
  /** Émissions en kg (moins d'une tonne) ou en tonnes. */
  const fmtCo2 = (kg) => (kg < 1000 ? U.fmtNombre(Math.round(kg)) + ' kg' : virgule(kg / 1000) + ' t') + ' de CO₂';

  /** Barres verticales (visites par semaine) avec ligne d'objectif ; orange sous l'objectif. */
  function graphiqueSemaines(semaines, objectif) {
    const W = 640, H = 220, g = 36, d = 10, h = 22, b = 26;
    const max = Math.max(objectif, ...semaines.map((s) => s.visites)) * 1.12 || 1;
    const y = (v) => h + (H - h - b) * (1 - v / max);
    const pas = (W - g - d) / semaines.length;
    const larg = Math.min(44, pas * 0.6);
    let svg = '<svg class="graphique" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Visites par semaine de l’équipe sur 8 semaines, objectif ' + objectif + '">';
    for (const t of [0, 0.5, 1]) {
      const v = Math.round(max * t);
      svg += '<line class="grille" x1="' + g + '" x2="' + (W - d) + '" y1="' + y(v) + '" y2="' + y(v) + '"/><text class="axe" x="' + (g - 6) + '" y="' + (y(v) + 4) + '" text-anchor="end">' + v + '</text>';
    }
    semaines.forEach((s, i) => {
      const x = g + i * pas + (pas - larg) / 2;
      const sous = s.visites < objectif;
      const haut = Math.max(0, y(0) - y(s.visites));
      const date = U.fmtDate(s.debut).slice(0, 5);
      svg +=
        '<g class="marque"><title>Semaine du ' + esc(date) + ' : ' + s.visites + ' visites (objectif ' + objectif + ')</title>' +
        '<rect x="' + (x - 4) + '" y="' + h + '" width="' + (larg + 8) + '" height="' + (H - h - b) + '" fill="transparent"/>' +
        '<path d="' + barreArrondie(x, y(0), larg, haut) + '" fill="' + (sous ? COULEUR_SOUS_OBJECTIF : COULEUR_NEUTRE) + '"/>' +
        (haut > 22 ? '<text class="valeur dans-barre" x="' + (x + larg / 2) + '" y="' + (y(s.visites) + 15) + '" text-anchor="middle">' : '<text class="valeur" x="' + (x + larg / 2) + '" y="' + (y(s.visites) - 5) + '" text-anchor="middle">') + s.visites + '</text>' +
        '<text class="axe" x="' + (x + larg / 2) + '" y="' + (H - 8) + '" text-anchor="middle">' + esc(date) + '</text></g>';
    });
    svg += '<line class="objectif" x1="' + g + '" x2="' + (W - d) + '" y1="' + y(objectif) + '" y2="' + y(objectif) + '"/>' +
      '<text class="axe objectif-lib" x="' + (W - d) + '" y="' + (y(objectif) - 5) + '" text-anchor="end">objectif ' + objectif + '</text></svg>';
    return svg;
  }
  /** Rectangle aux coins supérieurs arrondis (4 px), posé sur la ligne de base. */
  function barreArrondie(x, base, l, h) {
    if (h <= 0) return '';
    const r = Math.min(4, h, l / 2);
    return 'M' + x + ' ' + base + 'V' + (base - h + r) + 'Q' + x + ' ' + (base - h) + ' ' + (x + r) + ' ' + (base - h) +
      'H' + (x + l - r) + 'Q' + (x + l) + ' ' + (base - h) + ' ' + (x + l) + ' ' + (base - h + r) + 'V' + base + 'Z';
  }

  /** Une barre empilée à 100 % (résultat des visites), avec légende chiffrée. */
  function barreResultats(res) {
    const total = D.RESULTATS_PILOTAGE.reduce((s, k) => s + res[k], 0);
    if (!total) return '<p class="aide">Aucune visite sur la période.</p>';
    const segs = D.RESULTATS_PILOTAGE.filter((k) => res[k]).map((k) =>
      '<span class="segment" style="flex-grow:' + res[k] + ';background:' + COULEURS_RESULTAT[k] + '" title="' + esc(LIBELLE_RESULTAT[k]) + ' : ' + res[k] + ' (' + pct(res[k] / total) + ')"></span>').join('');
    const legende = D.RESULTATS_PILOTAGE.map((k) =>
      '<li><span class="pastille" style="--c:' + COULEURS_RESULTAT[k] + '"></span>' + esc(LIBELLE_RESULTAT[k]) + ' <b>' + pct(res[k] / total) + '</b> <span class="meta">(' + res[k] + ')</span></li>').join('');
    return '<div class="barre-empilee" role="img" aria-label="Répartition des ' + total + ' visites par résultat">' + segs + '</div><ul class="legende">' + legende + '</ul>';
  }

  /** Activités : part du portefeuille et part des visites, côte à côte. */
  function graphiqueActivites(activites) {
    const max = Math.max(0.01, ...activites.flatMap((a) => [a.partPortefeuille, a.partVisites]));
    const barre = (cls, v, titre) => '<span class="piste-h"><span class="' + cls + '" style="width:' + ((v / max) * 100).toFixed(1) + '%" title="' + esc(titre) + '"></span></span><span class="val">' + pct(v) + '</span>';
    return (
      '<ul class="legende"><li><span class="pastille" style="--c:#c3cfdd"></span>Part du portefeuille</li><li><span class="pastille" style="--c:#004f9f"></span>Part des visites</li></ul>' +
      '<ul class="activites-graph">' + activites.map((a) => {
        const lib = D.ACTIVITE_LABEL[a.activite];
        return '<li><span class="lib">' + lib + '</span><div class="paire">' +
          '<div class="ligne-barre">' + barre('b-portefeuille', a.partPortefeuille, lib + ' : ' + pct(a.partPortefeuille) + ' des comptes') + '</div>' +
          '<div class="ligne-barre">' + barre('b-visites', a.partVisites, lib + ' : ' + pct(a.partVisites) + ' des visites') + '</div></div></li>';
      }).join('') + '</ul>'
    );
  }

  /** Visites par semaine par commercial : barres horizontales triées, ligne d'objectif, clic = détail. */
  function graphiqueCommerciaux(lignes, objectif, choisi) {
    const tri = lignes.slice().sort((a, b) => b.visitesSemaine - a.visitesSemaine);
    const max = Math.max(objectif, ...tri.map((l) => l.visitesSemaine)) * 1.1 || 1;
    const pos = (v) => ((v / max) * 100).toFixed(1) + '%';
    return (
      '<ul class="commerciaux-graph" style="--objectif:' + pos(objectif) + '">' + tri.map((l) => {
        const sous = l.visitesSemaine < objectif;
        const nom = l.commercial.prenom + ' ' + l.commercial.nom;
        return '<li><button class="ligne-commercial' + (choisi === l.commercial.id ? ' actif' : '') + '" data-action="pil-commercial" data-id="' + l.commercial.id + '" ' +
          'title="' + esc(nom) + ' : ' + virgule(l.visitesSemaine) + ' visites par semaine (objectif ' + objectif + ')">' +
          '<span class="lib">' + esc(nom) + ' <span class="meta">' + esc(l.commercial.secteurId) + '</span></span>' +
          '<span class="piste-h"><span style="width:' + pos(l.visitesSemaine) + ';background:' + (sous ? COULEUR_SOUS_OBJECTIF : COULEUR_NEUTRE) + '"></span><i class="ligne-objectif"></i></span>' +
          '<span class="val">' + virgule(l.visitesSemaine) + '</span></button></li>';
      }).join('') + '</ul>' +
      '<p class="aide">Trait vertical : objectif de ' + objectif + ' visites par semaine. En orange : sous l’objectif. Cliquez sur un commercial pour voir son détail.</p>'
    );
  }

  function tableauDetail(lignes) {
    const p = P();
    return (
      '<div class="tableau-defilant"><table class="equipe"><thead><tr>' +
      '<th>Commercial</th><th class="nombre">Visites / semaine</th><th class="nombre">CA commandé (HT)</th><th class="nombre">Km / visite</th><th class="nombre">CO₂</th><th class="nombre">Clients A et B vus dans leur fréquence</th>' +
      '<th class="nombre">Clients à risque sans visite prévue</th><th class="nombre">CA 12 mois de ces clients</th><th class="nombre">Visites avec compte-rendu</th>' +
      '<th class="nombre">Visites avec devis ou commande</th><th class="nombre">Devis demandés</th><th class="nombre">Commandes</th>' +
      '</tr></thead><tbody>' + lignes.map((l) =>
        '<tr><td><b>' + esc(l.commercial.prenom + ' ' + l.commercial.nom) + '</b><div class="meta">' + esc(secteur(l.commercial.secteurId).nom) + '</div></td>' +
        '<td class="nombre">' + (l.alerteVisites ? '<span class="sous-objectif">' : '<span>') + virgule(l.visitesSemaine) + '</span></td>' +
        '<td class="nombre">' + U.fmtEuro(l.ca) + '</td>' +
        '<td class="nombre">' + U.fmtNombre(l.kmParVisite) + '</td>' +
        '<td class="nombre">' + fmtCo2(l.co2Kg).replace(' de CO₂', '') + '</td>' +
        '<td class="nombre">' + pct(l.partABDansFrequence) + '</td>' +
        '<td class="nombre">' + l.risquesSansVisitePrevue + '</td>' +
        '<td class="nombre">' + U.fmtEuro(l.caRisqueSansVisitePrevue) + '</td>' +
        '<td class="nombre">' + pct(l.partCompteRendu) + '</td>' +
        '<td class="nombre">' + pct(l.partTransformation) + '</td>' +
        '<td class="nombre">' + l.devis + '</td><td class="nombre">' + l.commandes + '</td></tr>').join('') +
      '</tbody></table></div><p class="aide">En orange : moins de ' + p.objectifVisitesSemaine + ' visites par semaine.</p>'
    );
  }

  function vuePilotage() {
    const f = A.pilotage;
    const r = D.pilotage({ data: A.data, der: A.der, today: A.today, periodeJours: f.periodeJours, secteurId: f.secteurId, activite: f.activite });
    A.vue.pilotage = r;
    const p = P();
    const s = r.synthese;
    const ps = r.precedent ? r.precedent.synthese : null;
    const prev = (k) => (ps ? ps[k] : null);
    const objectif = p.objectifVisitesSemaine;

    const debut = U.addDays(A.today, -f.periodeJours);
    const veille = U.addDays(A.today, -1);
    const periodeTexte = 'Du ' + U.fmtDate(U.isoDay(debut)) + ' au ' + U.fmtDate(U.isoDay(veille)) +
      (r.precedent
        ? ', comparé au ' + U.fmtDate(U.isoDay(U.addDays(debut, -f.periodeJours))) + ' – ' + U.fmtDate(U.isoDay(U.addDays(debut, -1))) + '.'
        : '. Pas de comparaison : l’historique ne couvre pas la période précédente.');

    const tuile = (etiquette, val, lib, evol, cls) =>
      '<div class="tuile' + (cls || '') + '"><span class="etiquette">' + etiquette + '</span><b>' + val + '</b><span>' + lib + '</span>' + evol + '</div>';
    const pts = (d) => Math.round(d * 100) + ' pts';
    const sousObjectif = s.visitesSemaineParCommercial < objectif;

    const choisi = f.commercialId && r.lignes.some((l) => l.commercial.id === f.commercialId) ? f.commercialId : null;
    const detail = f.commercialId === 'tous' ? r.lignes : choisi ? r.lignes.filter((l) => l.commercial.id === choisi) : [];

    return (
      '<div class="pilotage">' +
      // 1. filtres
      '<section class="panneau"><div class="filtres-ligne">' +
      '<label>Période <select data-action="pil-periode">' + [[28, '4 dernières semaines'], [91, '3 derniers mois'], [365, '12 derniers mois']].map(([v, l]) =>
        '<option value="' + v + '"' + (f.periodeJours === v ? ' selected' : '') + '>' + l + '</option>').join('') + '</select></label>' +
      '<label>Secteur <select data-action="pil-secteur"><option value="tous">Tous les secteurs</option>' + A.data.secteurs.map((x) =>
        '<option value="' + x.id + '"' + (f.secteurId === x.id ? ' selected' : '') + '>' + esc(x.nom) + '</option>').join('') + '</select></label>' +
      '<label>Activité <select data-action="pil-activite"><option value="toutes">Toutes</option>' + D.ACTIVITES.map((a) =>
        '<option value="' + a + '"' + (f.activite === a ? ' selected' : '') + '>' + D.ACTIVITE_LABEL[a] + '</option>').join('') + '</select></label>' +
      '</div><p class="aide periode">' + esc(periodeTexte) + '</p></section>' +
      // 2. quatre tuiles : activité, chiffre d'affaires, efficacité, impact
      '<div class="tuiles">' +
      tuile('Visites', virgule(s.visitesSemaineParCommercial), 'par semaine et par commercial · objectif ' + objectif,
        evolution(s.visitesSemaineParCommercial, prev('visitesSemaineParCommercial'), (d) => virgule(d)), sousObjectif ? ' sous-objectif' : ' objectif-atteint') +
      tuile('Chiffre d’affaires', U.fmtEuro(s.ca), 'commandes HT de la période', evolutionPct(s.ca, prev('ca')), ' tuile-ca') +
      tuile('Transformation', pct(s.partTransformation), 'des visites avec devis ou commande', evolution(s.partTransformation, prev('partTransformation'), pts)) +
      tuile('Km et CO₂', U.fmtKm(s.km), '≈ ' + fmtCo2(s.co2Kg) + ' · ' + U.fmtKm(s.kmParVisite) + ' par visite', evolutionPct(s.km, prev('km')), ' tuile-co2') +
      '</div>' +
      // 3. visites par semaine de l'équipe
      '<section class="panneau"><h2>Visites par semaine de l’équipe</h2>' +
      '<p class="aide">8 dernières semaines complètes. Objectif d’équipe : ' + r.objectifEquipe + ' visites (' + objectif + ' par commercial). En orange : sous l’objectif.</p>' +
      graphiqueSemaines(r.semaines, r.objectifEquipe) + '</section>' +
      '<div class="grille-pilotage">' +
      // 4. résultat des visites
      '<section class="panneau"><h2>Résultat des visites</h2>' + barreResultats(r.resultats) + '</section>' +
      // 5. activités
      '<section class="panneau"><h2>Activités : portefeuille et visites</h2>' + graphiqueActivites(r.activites) +
      '<p class="aide">Un compte peut avoir plusieurs activités : les parts ne totalisent pas 100 %.</p></section>' +
      '</div>' +
      // 6. visites par semaine par commercial, puis détail
      '<section class="panneau"><div class="titre-ligne"><h2>Visites par semaine par commercial</h2>' +
      (f.commercialId === 'tous' ? '' : '<button class="lien" data-action="pil-commercial" data-id="tous">Voir le tableau de toute l’équipe</button>') + '</div>' +
      graphiqueCommerciaux(r.lignes, objectif, choisi) +
      (detail.length
        ? '<div class="titre-ligne"><h3>Détail ' + (detail.length === 1 ? 'de ' + esc(detail[0].commercial.prenom + ' ' + detail[0].commercial.nom) : 'de l’équipe') + '</h3>' +
          '<button class="lien" data-action="pil-commercial" data-id="">Masquer le détail</button></div>' + tableauDetail(detail)
        : '') +
      '</section>' +
      // 7. carte des secteurs
      '<section class="panneau"><h2>Part des comptes à voir par secteur</h2><div id="carte-secteurs" class="carte-map"></div>' +
      '<p class="aide">Comptes en retard sur leur fréquence, à risque, avec un devis en attente ou prospects chauds. Plus le bleu est foncé, plus la part est forte par rapport aux autres secteurs.</p></section>' +
      '<p class="aide">Données issues uniquement des visites déclarées et des tournées prévues ; kilomètres et temps de route estimés à vol d’oiseau corrigé.</p></div>'
    );
  }
  function apresPilotage() {
    const el = document.getElementById('carte-secteurs');
    if (!el) return;
    const map = nouvelleCarte(el);
    const bornes = [];
    // échelle relative aux secteurs affichés, pour distinguer des parts proches
    const parts = A.vue.pilotage.parSecteur.filter((s) => s.comptes).map((s) => s.partAVoir);
    const pMin = Math.min(...parts), pMax = Math.max(...parts);
    const relatif = (v) => (pMax > pMin ? ((v - pMin) / (pMax - pMin)) * 0.999 : 0.5);
    for (const s of A.vue.pilotage.parSecteur) {
      if (!s.comptes) continue;
      bornes.push([s.lat, s.lng]);
      const choisi = A.pilotage.secteurId === s.secteur.id;
      L.marker([s.lat, s.lng], {
        icon: L.divIcon({ className: 'pin-dep' + (choisi ? ' choisi' : ''), html: '<span style="' + styleCharge(relatif(s.partAVoir)) + '"><b>' + pct(s.partAVoir) + '</b><small>' + s.secteur.id + '</small></span>', iconSize: [54, 54] }),
      })
        .addTo(map)
        .bindTooltip(esc(s.secteur.nom) + ' : ' + s.aVoir + ' comptes à voir sur ' + s.comptes);
    }
    if (bornes.length) map.fitBounds(bornes, { padding: [40, 40] });
    else map.setView([46.6, 2.4], 5);
  }

  // ================================================================== PARAMÈTRES (direction)
  /*
   * Paramètres de la direction, par section. Chaque section commence par une explication en clair,
   * avec un exemple calculé à partir des réglages en cours.
   */
  const dans = (jours) => U.fmtDate(U.isoDay(U.addDays(A.today, jours)));
  const CHAMPS = [
    ['Fréquence de visite', (p) =>
      '<p>Chaque client a un <b>potentiel</b> (A fort, B moyen, C faible). La fréquence dit <b>tous les combien de jours</b> il doit être vu. ' +
      'Passé ce délai, le client est <b>en retard</b> : il remonte en tête de la liste « À voir » du commercial, avec la mention « ⏱ pas vu depuis… ».</p>' +
      '<p class="exemple">Exemple avec les réglages actuels : un client A vu aujourd’hui redevient à voir le <b>' + dans(p.frequenceAJours + 1) + '</b>, ' +
      'un client B le <b>' + dans(p.frequenceBJours + 1) + '</b>, un client C le <b>' + dans(p.frequenceCJours + 1) + '</b>.</p>',
    [
      ['frequenceAJours', 'Clients A : une visite au moins tous les (jours)', 'number', 1],
      ['frequenceBJours', 'Clients B : une visite au moins tous les (jours)', 'number', 1],
      ['frequenceCJours', 'Clients C : une visite au moins tous les (jours)', 'number', 1],
    ]],
    ['Statuts des comptes', (p) =>
      '<p>L’application donne à chaque compte un <b>statut</b>, recalculé chaque jour. Il ne se saisit pas : il sert à repérer les comptes à voir en priorité.</p>' +
      '<ul class="statuts-expliques">' +
      '<li>' + badge('client_actif') + ' le cas normal : client vu récemment, chiffre d’affaires stable.</li>' +
      '<li>' + badge('client_risque') + ' aucune visite depuis plus de <b>' + p.seuilRisqueJours + ' jours</b>, ou CA des 6 derniers mois en baisse de plus de <b>' + p.seuilBaisseCAPct + ' %</b> ' +
      '(seulement si le CA des 6 mois d’avant atteignait ' + U.fmtEuro(p.seuilCAReferenceBaisse) + ', pour ignorer les petits clients). Il remonte dans « À voir » avec « ↘ ».</li>' +
      '<li>' + badge('prospect_chaud') + ' prospect avec un rendez-vous obtenu, un devis envoyé, ou un score de qualification du CRM d’au moins <b>' + p.seuilScoreChaud + '/100</b>. Il remonte dans « À voir » avec « ★ ».</li>' +
      '<li>' + badge('prospect_froid') + ' les autres prospects : visités seulement s’ils sont sur le trajet ou en prospection.</li>' +
      '<li><span class="badge important">★ Important</span> coché sur la fiche, ou CA 12 mois d’au moins <b>' + U.fmtEuro(p.seuilCAImportant) + '</b> : passe avant les autres à urgence égale.</li></ul>',
    [
      ['seuilRisqueJours', 'Client à risque : aucune visite depuis plus de (jours)', 'number', 1],
      ['seuilBaisseCAPct', '… ou baisse du CA sur 6 mois de plus de (%)', 'number', 1],
      ['seuilCAReferenceBaisse', '… si le CA des 6 mois précédents atteint (€)', 'number', 100],
      ['seuilScoreChaud', 'Prospect chaud : score à partir de (/100)', 'number', 1],
      ['seuilCAImportant', 'Compte important : CA 12 mois à partir de (€)', 'number', 1000],
    ]],
    ['Objectif et bilan carbone', (p) =>
      '<p>L’objectif de visites sert de ligne de référence dans le Pilotage. Le facteur d’émission convertit les km des tournées en CO₂ : ' +
      'par défaut 0,2 kg par km, ordre de grandeur ADEME pour une voiture thermique moyenne.</p>' +
      '<p class="exemple">Exemple : une tournée de 300 km émet environ <b>' + U.fmtNombre(Math.round(300 * p.co2KgParKm)) + ' kg de CO₂</b>.</p>',
    [
      ['objectifVisitesSemaine', 'Objectif de visites par semaine et par commercial', 'number', 1],
      ['co2KgParKm', 'Émissions par km parcouru (kg de CO₂)', 'number', 0.01],
    ]],
    ['Journée type', () => '<p>Sert à calculer les heures de rendez-vous à proposer et l’heure de retour.</p>', [
      ['heureDepart', 'Heure de départ', 'time'],
      ['dureeRdvMin', 'Durée de visite par défaut (min)', 'number', 5],
      ['pauseActive', 'Pause déjeuner', 'checkbox'],
      ['pauseDebut', 'Début de la pause', 'time'],
      ['pauseDureeMin', 'Durée de la pause (min)', 'number', 5],
      ['heureLimiteRetour', 'Heure limite de retour (alerte)', 'time'],
      ['tempsLibreMin', 'Temps libre réservé par jour (min)', 'number', 5],
    ]],
    ['Limites des tournées', (p) =>
      '<p>Une tournée n’est « prête » que si chaque jour compte au moins ' + p.minVisitesParJour + ' visites et si la route reste raisonnable : ' +
      'km de la tournée divisés par le nombre de visites, vert jusqu’à ' + p.kmParVisiteAttention + ' km, orange jusqu’à ' + p.kmParVisiteMax + ' km, bloquant au-delà.</p>', [
      ['minVisitesParJour', 'Visites minimum par jour de tournée', 'number', 1],
      ['kmParVisiteAttention', 'Km par visite : orange au-delà de', 'number', 1],
      ['kmParVisiteMax', 'Km par visite : bloquant au-delà de', 'number', 1],
      ['rayonTrajetKm', 'Comptes « sur le trajet » : à moins de (km)', 'number', 1],
    ]],
    ['Trajets', () => '<p>Les distances sont estimées à vol d’oiseau, corrigées par le coefficient routier, puis majorées de la marge.</p>', [
      ['margeTrajetPct', 'Marge sur les temps de trajet (%)', 'number', 1],
      ['coefRoutier', 'Coefficient routier (× vol d’oiseau)', 'number', 0.05],
      ['vitesseMoyenneKmh', 'Vitesse moyenne (km/h)', 'number', 1],
      ['seuilAllerMultiJoursMin', 'Proposer plusieurs jours au-delà de (min de route aller)', 'number', 5],
      ['dureeProspectionMin', 'Durée du créneau prospection (min)', 'number', 5],
      ['rayonProspectionKm', 'Rayon de recherche des prospects (km)', 'number', 1],
    ]],
    ['CRM', (p) =>
      '<p>Adresse de Dynamics 365. Elle active les boutons « Fiche CRM », « Créer le RDV dans le CRM » et « Mail au client ». ' +
      (D.liensCrm({ base: p.urlCrm, compte: { id: 'x', raisonSociale: '' } }) ? 'Boutons actifs.' : '<b>Vide pour l’instant : les boutons sont grisés.</b>') + '</p>', [
      ['urlCrm', 'Adresse du CRM (Dynamics 365)', 'url'],
    ]],
  ];
  function badge(statut) {
    return '<span class="badge" style="--c:' + D.STATUT_COULEUR[statut] + '">' + D.STATUT_LABEL[statut] + '</span>';
  }
  function vueParametres() {
    const p = P();
    return (
      '<div class="parametres">' +
      CHAMPS.map(([titre, explication, champs]) =>
        '<section class="panneau"><h2>' + titre + '</h2><div class="explication">' + explication(p) + '</div>' + champs.map(([cle, lib, type, pas]) =>
          type === 'checkbox'
            ? '<label class="case"><input type="checkbox" id="param-' + cle + '" data-param="' + cle + '"' + (p[cle] ? ' checked' : '') + '> ' + lib + '</label>'
            : '<label class="param">' + lib + ' <input type="' + type + '" id="param-' + cle + '" data-param="' + cle + '" value="' + esc(p[cle]) + '"' + (pas ? ' step="' + pas + '" min="0"' : '') + (type === 'url' ? ' placeholder="https://nom-instance.crm4.dynamics.com"' : '') + '></label>').join('') +
        '</section>').join('') +
      (enBase()
        ? '<section class="panneau"><h2>Données</h2><p class="aide">Données enregistrées dans la base Supabase, partagées par toute l’équipe' +
          (TC.dataService.enAttente() ? ' · ' + U.nb(TC.dataService.enAttente(), 'enregistrement') + ' en attente d’envoi sur cet appareil' : '') + '.</p></section>'
        : '<section class="panneau"><h2>Données de démonstration</h2><p class="aide">Données fictives générées le ' + U.fmtDate(A.data.dateDonnees) +
          '. Les modifications sont stockées dans ce navigateur uniquement.</p>' +
          '<button class="danger" data-action="reinitialiser">Réinitialiser les données</button></section>') +
      '</div>'
    );
  }
  function changerParametre(el) {
    const cle = el.dataset.param;
    const p = Object.assign({}, P());
    if (el.type === 'checkbox') p[cle] = el.checked;
    else if (el.type === 'number') {
      const n = parseFloat(el.value);
      if (!isFinite(n) || n < 0) return;
      p[cle] = n;
    } else if (el.value || el.type === 'url') p[cle] = el.value.trim();
    A.data.parametres = p;
    TC.dataService.saveParametres(p);
    indexer();
    render(); // les explications et exemples suivent les nouveaux réglages
    toast('Paramètre enregistré');
  }

  // ================================================================== FICHE COMPTE
  function ficheHtml() {
    const c = compte(A.ficheId);
    if (!c) return '';
    const info = A.der.infos.get(c.id);
    const vs = (A.der.visitesParCompte.get(c.id) || []).slice().reverse();
    const ech = A.data.echanges.filter((e) => e.compteId === c.id).sort((a, b) => b.date.localeCompare(a.date));
    const dv = A.data.devis.filter((d) => d.compteId === c.id).sort((a, b) => b.date.localeCompare(a.date));
    const com = commercial(c.commercialId);
    const freq = c.nature === 'client' ? D.frequenceJours(c, P()) : null;
    let html =
      '<div class="modale-fond" data-action="fermer-fiche"></div><div class="modale" role="dialog" aria-modal="true" aria-label="Fiche compte">' +
      '<div class="titre-ligne"><h2>' + esc(c.raisonSociale) + '</h2><button class="fermer" data-action="fermer-fiche" aria-label="Fermer">✕</button></div>' +
      '<p>' + badgeStatut(info) + ' <span class="badge" style="--c:#3d4f66">' + (c.nature === 'client' ? 'Client' : 'Prospect') + ' · ' + D.TYPE_LABEL[c.type] + '</span>' +
      ' <span class="badge" style="--c:#3d4f66">Potentiel ' + D.POTENTIEL_LABEL[c.potentiel] + '</span></p>' +
      '<p>' + crmBoutons(c, ['fiche', 'rendezVous', 'mail']) + '</p>' +
      '<p><b>Activités :</b> ' + esc((c.activites || []).map((a) => D.ACTIVITE_LABEL[a]).join(', ')) + '</p>' +
      '<p><b>À voir :</b> ' + raisonsHtml(info) + '</p>' +
      '<div class="fiche-grille"><div><h3>Contact</h3><p>' + esc(c.contact.prenom + ' ' + c.contact.nom) + ' · ' + esc(c.contact.fonction) + '<br>' +
      telLien(c.contact.telephone) + '<br><a href="mailto:' + esc(c.contact.email) + '">' + esc(c.contact.email) + '</a></p>' +
      '<p>' + esc(c.adresse) + '<br>' + esc(c.codePostal + ' ' + c.commune) + '</p>' +
      '<p class="meta">Suivi par ' + esc(com.prenom + ' ' + com.nom) + '</p></div>' +
      '<div><h3>Suivi</h3><p>Dernière visite : <b>' + U.fmtAnciennete(info.derniereVisite, A.today) + '</b>' + (info.derniereVisite ? ' (' + U.fmtDate(info.derniereVisite) + ')' : '') + '</p>' +
      (freq ? '<p>Fréquence attendue : une visite tous les ' + D.dureeEnClair(freq) + '</p>' : '') +
      '<p>Prochaine action : ' + (c.prochaineAction ? '<b>' + esc(c.prochaineAction.libelle) + '</b> · ' + U.fmtDate(c.prochaineAction.date) : '—') + '</p>';
    if (c.nature === 'client') {
      html +=
        '<p>CA 12 mois : <b>' + U.fmtEuro(info.ca12m) + '</b><br><span class="meta">6 derniers mois ' + U.fmtEuro(info.ca6m) + ' · 6 mois précédents ' + U.fmtEuro(info.caPrec6m) + '</span></p>' +
        '<label class="case"><input type="checkbox" data-action="fiche-important"' + (c.important ? ' checked' : '') + '> Compte important</label>';
    } else {
      html += '<label class="param">Étape <select data-action="fiche-etape">' + D.ETAPES.map((e) => '<option value="' + e + '"' + (c.etape === e ? ' selected' : '') + '>' + D.ETAPE_LABEL[e] + '</option>').join('') + '</select></label>';
    }
    html += '</div></div>';
    html += '<h3>Devis</h3>' + (dv.length ? '<ul class="historique">' + dv.map((d) =>
      '<li><b>' + U.fmtDate(d.date) + '</b> · ' + esc(d.objet) + ' · ' + U.fmtEuro(d.montantHT) + ' HT · ' + D.STATUT_DEVIS_LABEL[d.statut] + '</li>').join('') + '</ul>' : '<p class="aide">Aucun devis.</p>');
    html += '<h3>Visites (' + vs.length + ')</h3>' + (vs.length ? '<ul class="historique">' + vs.slice(0, 12).map((v) =>
      '<li><b>' + U.fmtDate(v.debut) + '</b> · ' + (v.resultat ? D.RESULTAT_LABEL[v.resultat] : '<i>sans compte-rendu</i>') + (v.note ? ' · ' + esc(v.note) : '') + (v.prochaineAction ? ' <span class="meta">→ ' + esc(v.prochaineAction) + '</span>' : '') + '</li>').join('') + '</ul>' : '<p class="aide">Aucune visite.</p>');
    html += '<h3>Échanges</h3>' + (ech.length ? '<ul class="historique">' + ech.map((e) =>
      '<li><b>' + U.fmtDate(e.date) + '</b> · ' + D.CANAL_LABEL[e.canal] + ' · ' + esc(e.resume) + '</li>').join('') + '</ul>' : '<p class="aide">Aucun échange enregistré.</p>');
    return html + '</div>';
  }
  function majCompte(c, champs) {
    const c2 = Object.assign({}, c, champs);
    TC.dataService.saveCompte(c2);
    A.data.comptes = A.data.comptes.map((x) => (x.id === c2.id ? c2 : x));
    indexer();
    render();
  }

  // ================================================================== RENDU ET NAVIGATION
  function routes() {
    return A.profil.kind === 'manager'
      ? [['pilotage', 'Pilotage'], ['parametres', 'Paramètres']]
      : [['preparer', 'Préparer'], ['tournee', 'Ma tournée']];
  }
  function routeCourante() {
    const r = location.hash.replace(/^#\/?/, '');
    const ok = routes().map((x) => x[0]);
    return ok.includes(r) ? r : ok[0];
  }
  function enTete() {
    const opts = A.data.commerciaux.map((c) =>
      '<option value="c:' + c.id + '"' + (A.profil.kind === 'commercial' && A.profil.commercialId === c.id ? ' selected' : '') + '>' +
      esc(c.prenom + ' ' + c.nom + ' · ' + c.secteurId) + '</option>').join('');
    document.getElementById('profil').innerHTML =
      '<optgroup label="Commerciaux">' + opts + '</optgroup><option value="manager"' + (A.profil.kind === 'manager' ? ' selected' : '') + '>Direction commerciale</option>';
    document.getElementById('nav').innerHTML = routes()
      .map((r) => '<a href="#' + r[0] + '"' + (r[0] === A.route ? ' class="actif" aria-current="page"' : '') + '>' + r[1] + '</a>')
      .join('');
  }
  function render() {
    A.route = routeCourante();
    A.vue = {};
    detruireCartes();
    enTete();
    const main = document.getElementById('vue');
    const scroll = window.scrollY;
    const vues = { preparer: vuePreparer, tournee: vueMaTournee, pilotage: vuePilotage, parametres: vueParametres };
    main.innerHTML = vues[A.route]();
    if (A.route === 'preparer' && A.prep && A.prep.etape === 1) apresEtape1();
    if (A.route === 'preparer' && A.prep && A.prep.etape === 3) apresEtape3();
    if (A.route === 'pilotage') apresPilotage();
    document.getElementById('fiche').innerHTML = A.ficheId ? ficheHtml() : '';
    window.scrollTo(0, scroll);
  }
  function allerEtape(n) {
    A.prep.etape = n;
    render();
    window.scrollTo(0, 0);
  }

  // ------------------------------------------------------------------ événements
  /**
   * Confirmation en deux clics, sans fenêtre du navigateur (bloquée dans certaines pages intégrées) :
   * le premier clic change le libellé du bouton, le second (dans les 5 s) valide.
   */
  function confirmer(el, libelle) {
    if (el.dataset.confirme === '1') return true;
    const initial = el.textContent;
    el.dataset.confirme = '1';
    el.textContent = libelle + ' ?';
    el.classList.add('a-confirmer');
    setTimeout(() => {
      if (!el.isConnected) return;
      el.dataset.confirme = '';
      el.textContent = initial;
      el.classList.remove('a-confirmer');
    }, 5000);
    return false;
  }

  function surClic(ev) {
    const el = ev.target.closest('[data-action]');
    if (!el) return;
    const a = el.dataset.action;
    const t = A.prep && A.prep.tourneeId ? tournee(A.prep.tourneeId) : null;
    const i = el.dataset.i != null ? Number(el.dataset.i) : null;
    switch (a) {
      case 'obj-utiliser':
        ouvrirSuggestion(3);
        break;
      case 'obj-ajuster':
        ouvrirSuggestion(2);
        break;
      case 'prep-nouvelle':
        A.prep = nouvellePrep();
        render();
        break;
      case 'prep-ouvrir':
        ouvrirTournee(tournee(el.dataset.id));
        render();
        break;
      case 'prep-quitter':
        A.prep = null;
        render();
        break;
      case 'prep-retour':
        if (A.prep.etape === 3 && t) A.prep.selection = new Set(t.etapes.map((e) => e.compteId));
        allerEtape(A.prep.etape - 1);
        break;
      case 'prep-suivant':
        if (A.prep.etape === 1 && !A.prep.departements.size) break;
        if (A.prep.etape === 2) {
          if (!A.prep.selection.size) break;
          if (estimer(commercial(A.profil.commercialId), [...A.prep.selection]).limites.kmBloquant) break;
          creerOuMajTournee();
        }
        allerEtape(A.prep.etape + 1);
        break;
      case 'prep-preselection':
        preselectionner();
        render();
        break;
      case 'ajouter-trajet':
      case 'ajouter-trajet-tournee': {
        const com = commercial(A.profil.commercialId);
        const avant = A.prep.etape === 3 && tournee(A.prep.tourneeId) ? tournee(A.prep.tourneeId).etapes.map((e) => e.compteId) : [...A.prep.selection];
        const apres = completerSurTrajet(com, avant);
        A.prep.selection = new Set(apres);
        if (A.prep.etape === 3) creerOuMajTournee();
        toast(U.nb(apres.length - avant.length, 'compte ajouté sur le trajet', 'comptes ajoutés sur le trajet'));
        render();
        break;
      }
      case 'prep-vider':
        A.prep.selection = new Set();
        render();
        break;
      case 'confirmer-rdv': {
        const k = calc(t);
        let heure = null;
        k.plan.jours.forEach((j) => j.planning.stops.forEach((s) => {
          if (s.index === i + 1) heure = s.debutRdvMin;
        }));
        majTournee(t, (x) => {
          const e = x.etapes[i];
          e.confirme = !e.confirme;
          e.heureConfirmee = e.confirme ? heure : null;
        });
        break;
      }
      case 'supprimer-tournee':
        if (t && confirmer(el, 'Confirmer la suppression')) {
          TC.dataService.deleteTournee(t.id);
          A.data.tournees = A.data.tournees.filter((x) => x.id !== t.id);
          A.prep = null;
          render();
          toast('Tournée supprimée');
        }
        break;
      case 'optimiser':
        if (t) {
          const ordre = R.optimizeOrder(calc(t).m.km);
          majTournee(t, (x) => {
            x.etapes = ordre.map((n) => x.etapes[n - 1]);
          });
          toast('Meilleur ordre recalculé');
        }
        break;
      case 'monter':
        deplacer(t, i, i - 1);
        break;
      case 'descendre':
        deplacer(t, i, i + 1);
        break;
      case 'retirer':
        majTournee(t, (x) => x.etapes.splice(i, 1));
        A.prep.selection = new Set(t.etapes.map((e) => e.compteId));
        break;
      case 'ajouter-prospect': {
        const k = calc(t);
        const jour = Number(el.dataset.jour);
        majTournee(t, (x) => {
          x.etapes.splice(k.plan.jours[jour].stops.at(-1).index, 0, { compteId: el.dataset.id, confirme: false });
        });
        A.prep.selection.add(el.dataset.id);
        toast('Prospect ajouté à la tournée');
        break;
      }
      case 'accepter-decoupage':
        majTournee(t, (x) => {
          x.multiJours = true;
          x.decoupageRefuse = false;
        });
        break;
      case 'refuser-decoupage':
        majTournee(t, (x) => (x.decoupageRefuse = true));
        break;
      case 'revoir-decoupage':
        majTournee(t, (x) => (x.decoupageRefuse = false));
        break;
      case 'un-jour':
        majTournee(t, (x) => {
          x.multiJours = false;
          x.decoupageRefuse = true;
          x.prospection = (x.prospection || []).filter((n) => n === 0);
        });
        break;
      case 'pil-commercial':
        A.pilotage.commercialId = el.dataset.id || null;
        render();
        break;
      case 'fiche':
        A.ficheId = el.dataset.id;
        document.getElementById('fiche').innerHTML = ficheHtml();
        break;
      case 'fermer-fiche':
        A.ficheId = null;
        document.getElementById('fiche').innerHTML = '';
        break;
      case 'ma-jour':
        A.maJour = Number(el.dataset.jour);
        A.crOuvert = null;
        render();
        break;
      case 'cr-ouvrir':
        A.crOuvert = i;
        render();
        break;
      case 'cr-fermer':
        A.crOuvert = null;
        render();
        break;
      case 'cr-resultat':
        A.cr.resultat = el.dataset.v;
        el.parentNode.querySelectorAll('button').forEach((b) => b.classList.toggle('actif', b === el));
        break;
      case 'cr-puce-action':
        el.closest('form').elements.action.value = el.dataset.v;
        break;
      case 'cr-puce-relance':
        el.closest('form').elements.relance.value = el.dataset.v;
        break;
      case 'reinitialiser':
        if (confirmer(el, 'Confirmer : tout effacer et régénérer')) {
          A.data = TC.dataService.reset();
          indexer();
          A.prep = null;
          A.maTourneeId = A.ficheId = null;
          render();
          toast('Données réinitialisées');
        }
        break;
      default:
    }
  }

  function surChangement(ev) {
    const el = ev.target;
    if (el.id === 'profil') {
      A.profil = el.value === 'manager' ? { kind: 'manager' } : { kind: 'commercial', commercialId: el.value.slice(2) };
      ecrireProfil();
      A.prep = null;
      A.maTourneeId = A.ficheId = A.crOuvert = null;
      history.replaceState(null, '', '#' + routes()[0][0]);
      render();
      return;
    }
    if (el.dataset.param) {
      changerParametre(el);
      return;
    }
    const a = el.dataset.action;
    const t = A.prep && A.prep.tourneeId ? tournee(A.prep.tourneeId) : null;
    switch (a) {
      case 'obj-objectif':
      case 'obj-activite':
      case 'obj-departement':
        changerObjectif(a.slice(4), el.value);
        break;
      case 'obj-date':
        if (el.value) changerObjectif('date', el.value);
        break;
      case 'prep-dep':
        el.checked ? A.prep.departements.add(el.value) : A.prep.departements.delete(el.value);
        render();
        break;
      case 'prep-date':
        if (el.value) {
          A.prep.date = el.value;
          render();
        }
        break;
      case 'prep-compte':
        el.checked ? A.prep.selection.add(el.value) : A.prep.selection.delete(el.value);
        render();
        break;
      case 'prep-activite':
        A.prep.activite = el.value;
        render();
        break;
      case 'prep-type':
        A.prep.type = el.value;
        render();
        break;
      case 'prep-a-voir':
        A.prep.aVoirSeulement = el.checked;
        render();
        break;
      case 'nom-tournee':
        if (t) {
          const nom = el.value.trim().slice(0, D.NOM_TOURNEE_MAX);
          majTournee(t, (x) => {
            if (nom) x.nom = nom;
            else delete x.nom;
          });
        }
        break;
      case 'date-tournee':
        if (el.value && t) {
          A.prep.date = el.value;
          majTournee(t, (x) => (x.date = el.value));
        }
        break;
      case 'duree': {
        const n = parseInt(el.value, 10);
        if (n >= 5 && t) majTournee(t, (x) => (x.etapes[Number(el.dataset.i)].dureeMin = n));
        break;
      }
      case 'prospection': {
        const n = Number(el.dataset.jour);
        majTournee(t, (x) => {
          const s = new Set(x.prospection || []);
          if (el.checked) s.add(n);
          else s.delete(n);
          x.prospection = [...s].sort();
        });
        break;
      }
      case 'ma-tournee':
        A.maTourneeId = el.value;
        A.crOuvert = null;
        render();
        break;
      case 'pil-periode':
        A.pilotage.periodeJours = Number(el.value);
        render();
        break;
      case 'pil-secteur':
        A.pilotage.secteurId = el.value;
        render();
        break;
      case 'pil-activite':
        A.pilotage.activite = el.value;
        render();
        break;
      case 'fiche-important':
        majCompte(compte(A.ficheId), { important: el.checked });
        break;
      case 'fiche-etape':
        majCompte(compte(A.ficheId), { etape: el.value, etapeModifieeLe: U.isoDay(A.today) });
        break;
      default:
    }
  }

  // glisser-déposer des visites (ordinateur ; boutons ↑ ↓ sur mobile)
  function surDebutGlisser(ev) {
    const li = ev.target.closest && ev.target.closest('li.etape');
    if (!li) return;
    A.drag = Number(li.dataset.i);
    ev.dataTransfer.effectAllowed = 'move';
    ev.dataTransfer.setData('text/plain', li.dataset.i);
    li.classList.add('glisse');
  }
  function surSurvol(ev) {
    const li = ev.target.closest && ev.target.closest('li.etape');
    if (A.drag == null || !li) return;
    ev.preventDefault();
    document.querySelectorAll('li.etape.cible').forEach((x) => x !== li && x.classList.remove('cible'));
    li.classList.add('cible');
  }
  function surDepot(ev) {
    const li = ev.target.closest && ev.target.closest('li.etape');
    if (A.drag == null || !li) return;
    ev.preventDefault();
    const de = A.drag;
    A.drag = null;
    deplacer(tournee(A.prep.tourneeId), de, Number(li.dataset.i));
  }
  function surFinGlisser() {
    A.drag = null;
    document.querySelectorAll('li.etape.glisse, li.etape.cible').forEach((x) => x.classList.remove('glisse', 'cible'));
  }

  /*
   * Démarrage. Stockage local : données disponibles tout de suite.
   * Supabase : lecture asynchrone, avec un écran d'attente, d'erreur ou de base vide.
   */
  function demarrer() {
    const vue = document.getElementById('vue');
    let r;
    try {
      r = TC.dataService.load();
    } catch (e) {
      r = Promise.reject(e);
    }
    if (!r || typeof r.then !== 'function') return lancer(r);
    vue.innerHTML = '<section class="panneau vide">Chargement des données…</section>';
    r.then(
      (data) => (data.vide ? baseVide() : lancer(data)),
      (e) => {
        vue.innerHTML =
          '<section class="panneau vide"><h2>Impossible de lire la base de données</h2><p>' + esc(e.message) + '</p>' +
          '<p class="aide">Vérifiez la connexion, puis l’adresse et la clé publique dans js/config.js.</p>' +
          '<button class="primaire" onclick="location.reload()">Réessayer</button></section>';
      },
    );
  }
  /** Base Supabase sans données : proposer d'y charger les données de démonstration. */
  function baseVide() {
    const vue = document.getElementById('vue');
    vue.innerHTML =
      '<section class="panneau accueil"><h2>La base de données est vide</h2>' +
      '<p>Les tables existent mais ne contiennent encore aucun compte. Chargez les données de démonstration (fictives) pour commencer.</p>' +
      '<button class="primaire grand" id="charger-demo">Charger les données de démonstration</button><p class="aide" id="progression"></p></section>';
    document.getElementById('charger-demo').addEventListener('click', async (ev) => {
      ev.target.disabled = true;
      const prog = document.getElementById('progression');
      try {
        await TC.dataService.chargerDemo((table, i, n) => (prog.textContent = 'Envoi : ' + table + ' (' + i + ' / ' + n + ')…'));
        prog.textContent = 'Terminé. Rechargement…';
        location.reload();
      } catch (e) {
        prog.textContent = 'Échec : ' + e.message;
        ev.target.disabled = false;
      }
    });
  }
  function lancer(data) {
    A.data = data;
    indexer();
    A.profil = lireProfil();
    document.addEventListener('tc-donnees', (ev) => toast(ev.detail.message));
    document.addEventListener('click', surClic, true); // phase de capture : fonctionne aussi dans les popups de la carte
    document.addEventListener('change', surChangement);
    document.addEventListener('submit', (ev) => {
      if (ev.target.matches('form.cr')) {
        ev.preventDefault();
        enregistrerCR(ev.target);
      }
    });
    document.addEventListener('dragstart', surDebutGlisser);
    document.addEventListener('dragover', surSurvol);
    document.addEventListener('drop', surDepot);
    document.addEventListener('dragend', surFinGlisser);
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape' && A.ficheId) {
        A.ficheId = null;
        document.getElementById('fiche').innerHTML = '';
      }
    });
    window.addEventListener('hashchange', () => {
      A.ficheId = null;
      A.crOuvert = null;
      render();
    });
    render();
  }

  TC.app = { demarrer, render, etat: A };
  document.addEventListener('DOMContentLoaded', demarrer);
})(window.TC);
