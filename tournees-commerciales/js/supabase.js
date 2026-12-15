/*
 * Stockage dans Supabase (base PostgreSQL), par son API REST : simples appels fetch, sans bibliothèque.
 * Tables et règles de sécurité : supabase/schema.sql.
 *
 * - Conversion entre les objets de l'application (js/domain.js) et les lignes des tables : fonctions pures,
 *   testées dans js/tests.js.
 * - DataService Supabase : même contrat que le stockage local (js/data.js). Il remplace celui-ci seulement
 *   si js/config.js contient l'adresse du projet et la clé publique.
 * - Enregistrements : appliqués tout de suite dans l'application, puis envoyés dans l'ordre. Sans réseau,
 *   ils attendent sur l'appareil (file d'envoi) et partent quand la connexion revient.
 */
window.TC = window.TC || {};
(function (TC) {
  'use strict';
  const U = TC.util;

  // ------------------------------------------------------------------ conversions (pures)
  /** Supprime les valeurs null (l'application teste l'absence des champs facultatifs). */
  function sansNull(o) {
    const r = {};
    for (const [k, v] of Object.entries(o)) if (v !== null && v !== undefined) r[k] = v;
    return r;
  }
  const jour = (x) => (x ? String(x).slice(0, 10) : null);
  const heure = (x) => (x ? String(x).slice(0, 19) : null); // AAAA-MM-JJTHH:MM:SS, heure locale

  const secteurVersLigne = (s) => ({ id: s.id, nom: s.nom, type: s.type || 'standard', departements: s.departements, couleur: s.couleur || null });
  const commercialVersLigne = (c) => ({
    id: c.id, prenom: c.prenom, nom: c.nom, secteur_id: c.secteurId, couleur: c.couleur || null,
    domicile_adresse: c.domicile.adresse || null, domicile_commune: c.domicile.commune, domicile_lat: c.domicile.lat, domicile_lng: c.domicile.lng,
  });
  const compteVersLigne = (c) => ({
    id: c.id, crm_id: c.crmId || null, nature: c.nature, raison_sociale: c.raisonSociale, type: c.type, activites: c.activites || [],
    adresse: c.adresse || null, code_postal: c.codePostal || null, commune: c.commune, departement: c.departement, lat: c.lat, lng: c.lng,
    commercial_id: c.commercialId, secteur_id: c.secteurId, potentiel: c.potentiel, important: !!c.important,
    prochaine_action_libelle: c.prochaineAction ? c.prochaineAction.libelle : null,
    prochaine_action_date: c.prochaineAction ? jour(c.prochaineAction.date) : null,
    etape: c.etape || null, etape_modifiee_le: jour(c.etapeModifieeLe), score: c.score == null ? null : c.score, motif_perte: c.motifPerte || null, cree_le: jour(c.creeLe),
  });
  /** Champs d'un compte que l'application peut modifier (fiche compte, compte-rendu). */
  const compteModifiable = (c) => {
    const l = compteVersLigne(c);
    return { important: l.important, etape: l.etape, etape_modifiee_le: l.etape_modifiee_le, prochaine_action_libelle: l.prochaine_action_libelle, prochaine_action_date: l.prochaine_action_date };
  };
  const contactVersLigne = (c) => ({
    id: 'ct_' + c.id, compte_id: c.id, principal: true,
    prenom: c.contact.prenom || null, nom: c.contact.nom, fonction: c.contact.fonction || null, telephone: c.contact.telephone || null, email: c.contact.email || null,
  });
  const visiteVersLigne = (v) => ({
    id: v.id, compte_id: v.compteId, commercial_id: v.commercialId, tournee_id: v.tourneeId || null, debut: heure(v.debut), duree_min: v.dureeMin,
    resultat: v.resultat || null, prochaine_action: v.prochaineAction || null, date_relance: jour(v.dateRelance), note: v.note || null,
  });
  /** Champs d'une visite modifiables : le compte-rendu. */
  const compteRendu = (v) => {
    const l = visiteVersLigne(v);
    return { resultat: l.resultat, prochaine_action: l.prochaine_action, date_relance: l.date_relance, note: l.note, duree_min: l.duree_min };
  };
  const tourneeVersLignes = (t) => ({
    tournee: {
      id: t.id, commercial_id: t.commercialId, nom: (t.nom && t.nom.trim()) || null, date_debut: t.date, departements: t.departements || [], multi_jours: !!t.multiJours,
      decoupage_refuse: !!t.decoupageRefuse, prospection: t.prospection || [], cree_le: heure(t.creeLe), modifie_le: heure(t.modifieeLe || t.creeLe),
    },
    etapes: t.etapes.map((e, i) => ({
      tournee_id: t.id, ordre: i + 1, compte_id: e.compteId, duree_min: e.dureeMin || null, confirme: !!e.confirme,
      heure_confirmee: e.heureConfirmee == null ? null : e.heureConfirmee, visite_id: e.visiteId || null,
    })),
  });

  /** Toutes les lignes à insérer pour un jeu de données complet (chargement des données de démonstration). */
  function versLignes(data) {
    const tournees = data.tournees.map(tourneeVersLignes);
    return {
      secteurs: data.secteurs.map(secteurVersLigne),
      commerciaux: data.commerciaux.map(commercialVersLigne),
      comptes: data.comptes.map(compteVersLigne),
      contacts: data.comptes.filter((c) => c.contact && c.contact.nom).map(contactVersLigne),
      tournees: tournees.map((x) => x.tournee),
      visites: data.visites.map(visiteVersLigne),
      tournee_etapes: tournees.flatMap((x) => x.etapes),
      echanges: data.echanges.map((e) => ({ id: e.id, compte_id: e.compteId, commercial_id: e.commercialId, date: jour(e.date), canal: e.canal, resume: e.resume || null })),
      devis: data.devis.map((d) => ({ id: d.id, compte_id: d.compteId, commercial_id: d.commercialId, date: jour(d.date), objet: d.objet || null, montant_ht: d.montantHT, statut: d.statut })),
      commandes: data.commandes.map((o) => ({ id: o.id, compte_id: o.compteId, devis_id: o.devisId || null, date: jour(o.date), montant_ht: o.montantHT })),
    };
  }

  /** Reconstruit les objets de l'application à partir des lignes lues dans les tables. */
  function depuisLignes(l) {
    const contacts = new Map();
    for (const c of l.contacts) if (c.principal || !contacts.has(c.compte_id)) contacts.set(c.compte_id, c);
    const etapes = new Map();
    for (const e of l.tournee_etapes.slice().sort((a, b) => a.ordre - b.ordre)) {
      if (!etapes.has(e.tournee_id)) etapes.set(e.tournee_id, []);
      etapes.get(e.tournee_id).push(sansNull({ compteId: e.compte_id, dureeMin: e.duree_min, confirme: e.confirme || null, heureConfirmee: e.heure_confirmee, visiteId: e.visite_id }));
    }
    return {
      secteurs: l.secteurs.map((s) => sansNull({ id: s.id, nom: s.nom, type: s.type, departements: s.departements || [], couleur: s.couleur })),
      commerciaux: l.commerciaux.map((c) => sansNull({
        id: c.id, prenom: c.prenom, nom: c.nom, secteurId: c.secteur_id, couleur: c.couleur,
        domicile: sansNull({ adresse: c.domicile_adresse, commune: c.domicile_commune, lat: c.domicile_lat, lng: c.domicile_lng }),
      })),
      comptes: l.comptes.map((c) => {
        const k = contacts.get(c.id);
        return sansNull({
          id: c.id, crmId: c.crm_id, nature: c.nature, raisonSociale: c.raison_sociale, type: c.type, activites: c.activites || [],
          adresse: c.adresse, codePostal: c.code_postal, commune: c.commune, departement: c.departement, lat: c.lat, lng: c.lng,
          contact: k ? sansNull({ prenom: k.prenom, nom: k.nom, fonction: k.fonction, telephone: k.telephone, email: k.email }) : { nom: '', prenom: '', fonction: '', telephone: '', email: '' },
          commercialId: c.commercial_id, secteurId: c.secteur_id, potentiel: c.potentiel, important: !!c.important,
          prochaineAction: c.prochaine_action_libelle ? { libelle: c.prochaine_action_libelle, date: jour(c.prochaine_action_date) } : null,
          etape: c.etape, etapeModifieeLe: jour(c.etape_modifiee_le), score: c.score, motifPerte: c.motif_perte, creeLe: jour(c.cree_le),
        });
      }),
      visites: l.visites.map((v) => sansNull({
        id: v.id, compteId: v.compte_id, commercialId: v.commercial_id, tourneeId: v.tournee_id, debut: heure(v.debut), dureeMin: v.duree_min,
        resultat: v.resultat, prochaineAction: v.prochaine_action, dateRelance: jour(v.date_relance), note: v.note,
      })).sort((a, b) => a.debut.localeCompare(b.debut)),
      echanges: l.echanges.map((e) => sansNull({ id: e.id, compteId: e.compte_id, commercialId: e.commercial_id, date: jour(e.date), canal: e.canal, resume: e.resume })),
      devis: l.devis.map((d) => sansNull({ id: d.id, compteId: d.compte_id, commercialId: d.commercial_id, date: jour(d.date), objet: d.objet, montantHT: Number(d.montant_ht), statut: d.statut })),
      commandes: l.commandes.map((o) => sansNull({ id: o.id, compteId: o.compte_id, devisId: o.devis_id, date: jour(o.date), montantHT: Number(o.montant_ht) }))
        .sort((a, b) => a.date.localeCompare(b.date)),
      tournees: l.tournees.map((t) => ({
        id: t.id, commercialId: t.commercial_id, ...(t.nom ? { nom: t.nom } : {}), date: jour(t.date_debut), departements: t.departements || [], multiJours: !!t.multi_jours,
        decoupageRefuse: !!t.decoupage_refuse, prospection: t.prospection || [], etapes: etapes.get(t.id) || [], creeLe: heure(t.cree_le), modifieeLe: heure(t.modifie_le),
      })),
    };
  }

  const TABLES = ['secteurs', 'commerciaux', 'comptes', 'contacts', 'tournees', 'visites', 'tournee_etapes', 'echanges', 'devis', 'commandes'];
  TC.supabase = { versLignes, depuisLignes, tourneeVersLignes, visiteVersLigne, compteRendu, compteModifiable, TABLES };

  // ------------------------------------------------------------------ service
  const conf = (TC.config && TC.config.supabase) || {};
  if (!conf.url || !conf.clePublique) return; // pas configuré : on garde le stockage local
  const base = conf.url.replace(/\/+$/, '') + '/rest/v1/';
  const CLE_ENVOIS = 'tournees-commerciales.envois';
  const PAGE = 1000; // nombre maximum de lignes renvoyées par Supabase en une fois

  function signaler(type, message) {
    document.dispatchEvent(new CustomEvent('tc-donnees', { detail: { type, message } }));
  }
  async function requete(methode, chemin, corps, prefer) {
    const rep = await fetch(base + chemin, {
      method: methode,
      headers: Object.assign(
        { apikey: conf.clePublique, Authorization: 'Bearer ' + conf.clePublique, 'Content-Type': 'application/json' },
        prefer ? { Prefer: prefer } : {},
      ),
      body: corps === undefined ? undefined : JSON.stringify(corps),
    });
    if (!rep.ok) {
      const err = new Error('Supabase ' + rep.status + ' : ' + (await rep.text()).slice(0, 300));
      err.statut = rep.status;
      throw err;
    }
    return methode === 'GET' ? rep.json() : null;
  }
  /** Lit une table entière, page par page. */
  async function lireTable(table) {
    const out = [];
    for (let debut = 0; ; debut += PAGE) {
      const page = await requete('GET', table + '?select=*&order=id&limit=' + PAGE + '&offset=' + debut);
      out.push(...page);
      if (page.length < PAGE) return out;
    }
  }

  // ---------- file d'envoi : conservée sur l'appareil tant que l'envoi n'a pas réussi
  let envois = [];
  try {
    envois = JSON.parse(localStorage.getItem(CLE_ENVOIS)) || [];
  } catch (e) {
    envois = [];
  }
  const memoriser = () => {
    try {
      localStorage.setItem(CLE_ENVOIS, JSON.stringify(envois));
    } catch (e) {
      /* stockage plein ou indisponible : la file reste en mémoire */
    }
  };
  let enCours = false;
  async function vider() {
    if (enCours) return;
    enCours = true;
    try {
      while (envois.length) {
        const op = envois[0];
        try {
          await requete(op.methode, op.chemin, op.corps, op.prefer);
        } catch (e) {
          if (e.statut === 409 && op.methode === 'POST') {
            /* déjà enregistré (envoi répété après une coupure) */
          } else if (e.statut) {
            signaler('erreur', 'Enregistrement refusé par la base : ' + e.message);
          } else {
            signaler('attente', 'Pas de réseau : ' + envois.length + ' enregistrement(s) en attente sur cet appareil.');
            return;
          }
        }
        envois.shift();
        memoriser();
      }
    } finally {
      enCours = false;
    }
  }
  function envoyer(...ops) {
    envois.push(...ops);
    memoriser();
    vider();
    return true;
  }
  window.addEventListener('online', vider);
  setInterval(() => envois.length && vider(), 30000);

  const visitesConnues = new Set();
  const ajout = (table, lignes) => ({ methode: 'POST', chemin: table, corps: lignes, prefer: 'return=minimal' });
  const eq = (v) => 'eq.' + encodeURIComponent(v);

  TC.dataService = {
    mode: 'supabase',
    /** Lit toutes les tables. Renvoie une promesse ; { vide: true } si la base n'a pas encore de données. */
    async load() {
      await vider();
      const lignes = {};
      await Promise.all(TABLES.map(async (t) => (lignes[t] = await lireTable(t))));
      const derniers = await requete('GET', 'parametres?select=valeurs&order=id.desc&limit=1');
      if (!lignes.secteurs.length) return { vide: true };
      const data = depuisLignes(lignes);
      data.parametres = Object.assign({}, TC.domain.PARAMETRES_DEFAUT, derniers.length ? derniers[0].valeurs : {});
      data.dateDonnees = U.isoDay(new Date());
      visitesConnues.clear();
      data.visites.forEach((v) => visitesConnues.add(v.id));
      return data;
    },
    saveCompte(c) {
      return envoyer({ methode: 'PATCH', chemin: 'comptes?id=' + eq(c.id), corps: compteModifiable(c), prefer: 'return=minimal' });
    },
    saveVisite(v) {
      if (visitesConnues.has(v.id)) return envoyer({ methode: 'PATCH', chemin: 'visites?id=' + eq(v.id), corps: compteRendu(v), prefer: 'return=minimal' });
      visitesConnues.add(v.id);
      return envoyer(ajout('visites', [visiteVersLigne(v)]));
    },
    saveTournee(t) {
      const l = tourneeVersLignes(t);
      const ops = [
        { methode: 'POST', chemin: 'tournees', corps: [l.tournee], prefer: 'resolution=merge-duplicates,return=minimal' },
        { methode: 'DELETE', chemin: 'tournee_etapes?tournee_id=' + eq(t.id), prefer: 'return=minimal' },
      ];
      if (l.etapes.length) ops.push(ajout('tournee_etapes', l.etapes));
      return envoyer(...ops);
    },
    deleteTournee(id) {
      return envoyer({ methode: 'DELETE', chemin: 'tournees?id=' + eq(id), prefer: 'return=minimal' });
    },
    saveParametres(p) {
      return envoyer(ajout('parametres', [{ valeurs: p }]));
    },
    reset() {
      throw new Error('Réinitialisation impossible : la base Supabase ne permet pas de tout supprimer.');
    },
    /** Envoie les données de démonstration dans une base vide, table par table. */
    async chargerDemo(progression) {
      const p = Object.assign({}, TC.domain.PARAMETRES_DEFAUT);
      const lignes = versLignes(TC.seed.generer(U.startOfDay(new Date()), p));
      const ordre = ['secteurs', 'commerciaux', 'comptes', 'contacts', 'tournees', 'visites', 'tournee_etapes', 'echanges', 'devis', 'commandes'];
      for (const t of ordre) {
        for (let i = 0; i < lignes[t].length; i += 500) {
          if (progression) progression(t, i, lignes[t].length);
          await requete('POST', t, lignes[t].slice(i, i + 500), 'return=minimal');
        }
      }
      await requete('POST', 'parametres', [{ valeurs: p }], 'return=minimal');
    },
    /** Nombre d'enregistrements pas encore envoyés. */
    enAttente: () => envois.length,
  };
})(window.TC);
