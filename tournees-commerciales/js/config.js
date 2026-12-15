/*
 * Configuration de la base de données (Supabase).
 *
 * Vide : l'application fonctionne avec les données de démonstration, stockées dans ce navigateur.
 * Remplie : les données sont lues et enregistrées dans Supabase.
 *
 * - url : « Project URL » (Supabase > Project Settings > API), ex. https://abcdefgh.supabase.co
 * - clePublique : clé « anon » / « publishable » (jamais la clé secrète « service_role » :
 *   elle ignore toutes les règles de sécurité et serait lisible par tout visiteur de la page).
 *
 * La clé publique ne convient qu'aux données fictives : avec elle, tout le monde peut lire la base (voir SPEC.md).
 */
window.TC = window.TC || {};
window.TC.config = {
  supabase: {
    url: 'https://euqzccocikmishkhlmyh.supabase.co',
    clePublique: 'sb_publishable_QeX9xfUd2HKjG3CkGs-57g_yYQWHNoe',
  },
};
