import { createClient } from '@supabase/supabase-js';

/** Désinscription des mails maison (lien en bas de chaque mail). Public. Un GET ne désinscrit pas
 * tout seul (les antivirus de messagerie ouvrent les liens) : il faut cliquer sur le bouton. */
export default async function DesinscriptionPage({
  searchParams,
}: {
  searchParams: Promise<{ jeton?: string; fait?: string }>;
}) {
  const sp = await searchParams;
  const jetonValide = !!sp.jeton && /^[0-9a-f-]{36}$/i.test(sp.jeton);

  async function desinscrire(formData: FormData) {
    'use server';
    const jeton = String(formData.get('jeton') ?? '');
    if (!/^[0-9a-f-]{36}$/i.test(jeton)) return;
    const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
      auth: { persistSession: false },
    });
    await supabase.rpc('mail_desinscrire', { p_jeton: jeton });
    const { redirect } = await import('next/navigation');
    redirect('/desinscription?fait=1');
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
      <div className="w-full max-w-md rounded-2xl bg-white p-8 text-center shadow-sm">
        <p className="mb-4 text-2xl font-black tracking-wide">PIMP-IT</p>
        {sp.fait ? (
          <>
            <h1 className="mb-2 text-xl font-bold">C&apos;est fait 👋</h1>
            <p className="text-sm text-slate-600">Tu ne recevras plus nos mails. Tu peux te réinscrire quand tu veux sur pimpitstore.com.</p>
          </>
        ) : jetonValide ? (
          <form action={desinscrire}>
            <input type="hidden" name="jeton" value={sp.jeton} />
            <h1 className="mb-2 text-xl font-bold">Se désinscrire ?</h1>
            <p className="mb-6 text-sm text-slate-600">Tu ne recevras plus aucun mail de Pimp-It.</p>
            <button className="rounded-full bg-black px-6 py-3 font-semibold text-white">Oui, me désinscrire</button>
          </form>
        ) : (
          <p className="text-sm text-slate-600">Lien invalide.</p>
        )}
      </div>
    </main>
  );
}
