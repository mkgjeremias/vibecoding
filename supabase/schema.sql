-- =====================================================================
-- Tournées commerciales : schéma Supabase (PostgreSQL)
-- Modèle repris de SPEC.md (« Données et règles ») et de js/domain.js.
--
-- Sécurité (RLS activée sur toutes les tables) :
--   - tout le monde peut LIRE et AJOUTER ;
--   - MODIFIER et SUPPRIMER seulement ce dont l'app a besoin (voir section 5).
-- « Tout le monde » = les rôles anon (sans connexion) et authenticated.
-- La clé secrète (service_role) n'est pas concernée : elle ignore la RLS.
--
-- Ne sont PAS stockés, car recalculés par l'application :
--   statuts (client à risque, prospect chaud), comptes « à voir », priorité,
--   CA 12 mois, km et horaires des tournées.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Référentiel
-- ---------------------------------------------------------------------

-- Secteurs commerciaux (AA, AB, … FC), avec leurs départements.
create table public.secteurs (
  id            text primary key,                       -- ex. 'FC'
  nom           text not null,
  type          text not null default 'standard'
                check (type in ('standard', 'urbain', 'etendu')),
  departements  text[] not null default '{}',           -- ex. {'23','87','2A'}
  couleur       text,
  cree_le       timestamptz not null default now()
);

-- Commerciaux : un par secteur, avec le domicile (point de départ des tournées).
create table public.commerciaux (
  id                text primary key default gen_random_uuid()::text,
  prenom            text not null,
  nom               text not null,
  secteur_id        text not null references public.secteurs (id),
  couleur           text,
  domicile_adresse  text,
  domicile_commune  text not null,
  domicile_lat      double precision not null,
  domicile_lng      double precision not null,
  cree_le           timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- 2. Portefeuille
-- ---------------------------------------------------------------------

-- Comptes : clients et prospects (l'entreprise). Les personnes sont dans contacts.
create table public.comptes (
  id                        text primary key default gen_random_uuid()::text,
  crm_id                    text unique,                -- identifiant Dynamics 365 (liens CRM)
  nature                    text not null check (nature in ('client', 'prospect')),
  raison_sociale            text not null,
  type                      text not null
                            check (type in ('installateur', 'fumiste', 'bureau_etudes', 'distributeur')),
  activites                 text[] not null default '{}'
                            check (activites <@ array['fumisterie_individuelle', 'fumisterie_tertiaire', 'ventilation', 'industrie']),
  adresse                   text,
  code_postal               text,
  commune                   text not null,
  departement               text not null,
  lat                       double precision not null,
  lng                       double precision not null,
  commercial_id             text not null references public.commerciaux (id),
  secteur_id                text not null references public.secteurs (id),
  potentiel                 text not null default 'C' check (potentiel in ('A', 'B', 'C')),
  important                 boolean not null default false,   -- case « Compte important »
  prochaine_action_libelle  text,
  prochaine_action_date     date,
  etape                     text                              -- prospects seulement
                            check (etape in ('identifie', 'contacte', 'rdv_obtenu', 'devis_envoye', 'gagne', 'perdu')),
  etape_modifiee_le         date,
  score                     smallint check (score between 0 and 100),  -- qualification du prospect
  motif_perte               text,                              -- prospect perdu : pourquoi
  cree_le                   date not null default current_date
);
create index comptes_commercial_idx on public.comptes (commercial_id);
create index comptes_departement_idx on public.comptes (departement);

-- Contacts : les personnes d'un compte (données personnelles, RGPD).
-- Un compte peut en avoir plusieurs ; « principal » = celui affiché dans l'app.
create table public.contacts (
  id          text primary key default gen_random_uuid()::text,
  compte_id   text not null references public.comptes (id) on delete cascade,
  principal   boolean not null default false,
  prenom      text,
  nom         text not null,
  fonction    text,
  telephone   text,
  email       text,
  cree_le     timestamptz not null default now()
);
create index contacts_compte_idx on public.contacts (compte_id);
-- au plus un contact principal par compte
create unique index contacts_un_principal on public.contacts (compte_id) where principal;

-- ---------------------------------------------------------------------
-- 3. Activité commerciale
-- ---------------------------------------------------------------------

-- Tournées préparées. Le détail des visites prévues est dans tournee_etapes.
create table public.tournees (
  id                text primary key default gen_random_uuid()::text,
  commercial_id     text not null references public.commerciaux (id),
  nom               text check (char_length(nom) <= 60), -- donné par le commercial ; vide = départements visités
  date_debut        date not null,                      -- premier jour de la tournée
  departements      text[] not null default '{}',
  multi_jours       boolean not null default false,     -- découpage en plusieurs jours accepté
  decoupage_refuse  boolean not null default false,
  prospection       smallint[] not null default '{}',   -- n° des jours avec un créneau prospection (0 = 1er jour)
  cree_le           timestamp not null default localtimestamp,  -- heure locale
  modifie_le        timestamp not null default localtimestamp
);
create index tournees_commercial_idx on public.tournees (commercial_id, date_debut);

-- Visites (passées ou réalisées) et leur compte-rendu.
-- resultat vide = visite sans compte-rendu.
create table public.visites (
  id                text primary key default gen_random_uuid()::text,
  compte_id         text not null references public.comptes (id),
  commercial_id     text not null references public.commerciaux (id),
  tournee_id        text references public.tournees (id) on delete set null,  -- la visite reste si la tournée est supprimée
  debut             timestamp not null,                 -- heure locale du rendez-vous
  duree_min         smallint not null default 60 check (duree_min > 0),
  resultat          text check (resultat in ('positif', 'neutre', 'devis_demande', 'commande', 'negatif', 'absent')),
  prochaine_action  text,
  date_relance      date,
  note              text,
  cree_le           timestamptz not null default now()
);
create index visites_compte_idx on public.visites (compte_id, debut);
create index visites_commercial_idx on public.visites (commercial_id, debut);

-- Étapes d'une tournée : un compte à voir, dans l'ordre, avec le rendez-vous.
create table public.tournee_etapes (
  id                bigint generated always as identity primary key,
  tournee_id        text not null references public.tournees (id) on delete cascade,  -- supprimées avec la tournée
  ordre            smallint not null check (ordre >= 1),
  compte_id         text not null references public.comptes (id),
  duree_min         smallint check (duree_min > 0),     -- vide = durée par défaut des paramètres
  confirme          boolean not null default false,     -- « Rendez-vous confirmé »
  heure_confirmee   smallint check (heure_confirmee between 0 and 1439),  -- minutes depuis minuit
  visite_id         text references public.visites (id),
  -- différée : réordonner les étapes échange les numéros dans une même transaction
  unique (tournee_id, ordre) deferrable initially deferred
);

-- Échanges hors visite (appel, e-mail, salon).
create table public.echanges (
  id             text primary key default gen_random_uuid()::text,
  compte_id      text not null references public.comptes (id),
  commercial_id  text not null references public.commerciaux (id),
  date           date not null,
  canal          text not null check (canal in ('appel', 'email', 'salon', 'autre')),
  resume         text,
  cree_le        timestamptz not null default now()
);
create index echanges_compte_idx on public.echanges (compte_id, date);

-- Devis.
create table public.devis (
  id             text primary key default gen_random_uuid()::text,
  compte_id      text not null references public.comptes (id),
  commercial_id  text not null references public.commerciaux (id),
  date           date not null,
  objet          text,
  montant_ht     numeric(12, 2) not null check (montant_ht >= 0),
  statut         text not null default 'en_cours' check (statut in ('en_cours', 'accepte', 'refuse')),
  cree_le        timestamptz not null default now()
);
create index devis_compte_idx on public.devis (compte_id, date);

-- Commandes (servent au CA et à son évolution dans le Pilotage).
create table public.commandes (
  id          text primary key default gen_random_uuid()::text,
  compte_id   text not null references public.comptes (id),
  devis_id    text references public.devis (id),
  date        date not null,
  montant_ht  numeric(12, 2) not null check (montant_ht >= 0),
  cree_le     timestamptz not null default now()
);
create index commandes_date_idx on public.commandes (date);

-- ---------------------------------------------------------------------
-- 4. Réglages de la direction
-- ---------------------------------------------------------------------

-- Paramètres (fréquences, limites, CO₂, adresse du CRM…).
-- Une ligne par enregistrement : la plus récente fait foi. Cela respecte
-- la règle « ajout seulement » et garde l'historique des réglages.
create table public.parametres (
  id        bigint generated always as identity primary key,
  valeurs   jsonb not null,
  cree_le   timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- 5. Sécurité (RLS)
--   Toutes les tables : lecture et ajout pour tous.
--   Modification et suppression : seulement là où l'application en a besoin.
-- ---------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array['secteurs', 'commerciaux', 'comptes', 'contacts', 'tournees', 'visites',
                           'tournee_etapes', 'echanges', 'devis', 'commandes', 'parametres']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "lecture pour tous" on public.%I for select to anon, authenticated using (true)', t);
    execute format('create policy "ajout pour tous" on public.%I for insert to anon, authenticated with check (true)', t);
    -- par défaut : ni modification ni suppression. TRUNCATE échappe à la RLS : droits retirés aussi.
    execute format('revoke update, delete, truncate on public.%I from anon, authenticated', t);
    -- les projets récents ne donnent aucun droit par défaut sur les nouvelles tables : on les accorde.
    execute format('grant select, insert on public.%I to anon, authenticated', t);
  end loop;
end
$$;
grant usage on schema public to anon, authenticated;
grant usage on all sequences in schema public to anon, authenticated;

-- Tournées et leurs étapes : préparées et ajustées à l'étape 3 (ordre, durée, date,
-- rendez-vous confirmé, plusieurs jours, prospection), et supprimables.
grant update, delete on public.tournees, public.tournee_etapes to anon, authenticated;
create policy "modification pour tous" on public.tournees for update to anon, authenticated using (true) with check (true);
create policy "suppression pour tous" on public.tournees for delete to anon, authenticated using (true);
create policy "modification pour tous" on public.tournee_etapes for update to anon, authenticated using (true) with check (true);
create policy "suppression pour tous" on public.tournee_etapes for delete to anon, authenticated using (true);

-- Visites : correction d'un compte-rendu déjà enregistré. Pas de suppression (historique).
grant update (resultat, prochaine_action, date_relance, note, duree_min) on public.visites to anon, authenticated;
create policy "modification pour tous" on public.visites for update to anon, authenticated using (true) with check (true);

-- Comptes : seulement les champs que la fiche compte permet de changer. Pas de suppression.
grant update (important, etape, etape_modifiee_le, prochaine_action_libelle, prochaine_action_date) on public.comptes to anon, authenticated;
create policy "modification pour tous" on public.comptes for update to anon, authenticated using (true) with check (true);

-- Contacts : coordonnées à corriger ; suppression possible (droit à l'effacement, RGPD).
grant update (principal, prenom, nom, fonction, telephone, email), delete on public.contacts to anon, authenticated;
create policy "modification pour tous" on public.contacts for update to anon, authenticated using (true) with check (true);
create policy "suppression pour tous" on public.contacts for delete to anon, authenticated using (true);
