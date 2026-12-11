import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

/** Rafraîchit la session Supabase à chaque requête et protège tout le Hub derrière /login — un
 * admin non connecté est redirigé, quelle que soit la page demandée. */
export async function middleware(request: NextRequest) {
  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesAEcrire: { name: string; value: string; options: CookieOptions }[]) {
          for (const { name, value } of cookiesAEcrire) request.cookies.set(name, value);
          response = NextResponse.next({ request });
          for (const { name, value, options } of cookiesAEcrire) response.cookies.set(name, value, options);
        },
      },
    },
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const surPageConnexion =
    request.nextUrl.pathname.startsWith('/login') || request.nextUrl.pathname.startsWith('/premiere-connexion');
  // /revendeurs (cf. app/revendeurs) : catalogue B2B public, remplace l'ancienne page Railway
  // "Espace Revendeur" — jamais derrière /login, accessible sans compte, aussi bien pour un
  // revendeur que pour un admin qui la prévisualise (pas de redirection dans un sens ni l'autre).
  const surPageRevendeurs = request.nextUrl.pathname.startsWith('/revendeurs');
  // Mails maison (2026-12-11, remplace Brevo) : l'inscription depuis le pop-up du site et le lien de
  // désinscription des mails sont ouverts aux visiteurs — ils passent par des fonctions SQL qui ne
  // renvoient rien de sensible (migration 0153).
  const surPageMailsPublique =
    request.nextUrl.pathname.startsWith('/api/mails/') ||
    request.nextUrl.pathname.startsWith('/desinscription') ||
    // Tâches planifiées : pas de session, protégées par CRON_SECRET (cf. app/api/taches-auto).
    request.nextUrl.pathname.startsWith('/api/taches-auto');

  if (!user && !surPageConnexion && !surPageRevendeurs && !surPageMailsPublique) {
    const url = request.nextUrl.clone();
    url.pathname = '/login';
    return NextResponse.redirect(url);
  }

  if (user && surPageConnexion) {
    const url = request.nextUrl.clone();
    url.pathname = '/';
    return NextResponse.redirect(url);
  }

  // Rôle Hub "comptable" (cf. lib/roles.ts, migration 0092) : accès restreint au Planning en
  // lecture seule (+ Profil pour se déconnecter) — bloqué ici, avant même le rendu de la page,
  // plutôt que de rajouter un exigerAdmin-like sur chacune des ~15 autres routes du Hub. Une seule
  // requête profiles de plus, uniquement pour une personne connectée qui vise une page hors de
  // cette liste.
  // Même principe pour le droit "voir les chiffres de tous les pop-ups" (migration 0128) : Ventes +
  // Profil seulement — sauf si la personne est aussi de l'équipe du local (rôle 'local', qui garde
  // ses pages habituelles, cf. lib/roles.ts).
  if (user && !surPageConnexion && !surPageRevendeurs && !surPageMailsPublique) {
    const chemin = request.nextUrl.pathname;
    if (!chemin.startsWith('/profil')) {
      const { data: profil } = await supabase
        .from('profiles')
        .select('role, hub_role_comptable, voir_chiffres_tous_popups')
        .eq('id', user.id)
        .maybeSingle();
      if (profil && profil.role !== 'admin' && profil.hub_role_comptable && !chemin.startsWith('/planning')) {
        const url = request.nextUrl.clone();
        url.pathname = '/planning';
        return NextResponse.redirect(url);
      }
      if (
        profil &&
        profil.role !== 'admin' &&
        !profil.hub_role_comptable &&
        profil.voir_chiffres_tous_popups &&
        !chemin.startsWith('/ventes')
      ) {
        const { data: popUpLocal } = await supabase.from('pop_ups').select('id').eq('est_local', true).maybeSingle();
        const { data: attributionLocal } = popUpLocal
          ? await supabase
              .from('profil_pop_ups')
              .select('pop_up_id')
              .eq('profile_id', user.id)
              .eq('pop_up_id', popUpLocal.id)
              .maybeSingle()
          : { data: null };
        if (!attributionLocal) {
          const url = request.nextUrl.clone();
          url.pathname = '/ventes';
          return NextResponse.redirect(url);
        }
      }
    }
  }

  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
