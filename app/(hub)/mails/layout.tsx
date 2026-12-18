import { Onglets } from './Onglets';

export default function MailsLayout({ children }: { children: React.ReactNode }) {
  return (
    <div>
      <h1 className="text-2xl font-bold text-slate-900">Mails</h1>
      <p className="mb-4 text-sm text-slate-400">Remplace Brevo : contacts, pop-up du site, mails automatiques et campagnes.</p>
      <Onglets />
      {children}
    </div>
  );
}
