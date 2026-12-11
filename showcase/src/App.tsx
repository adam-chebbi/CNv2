import { useEffect, useState } from 'react';
import { Ambiance } from './components/Ambiance';
import { Features } from './components/Features';
import { Footer } from './components/Footer';
import { FloatingContactButtons } from './components/FloatingContactButtons';
import { Header } from './components/Header';
import { Hero } from './components/Hero';
import { IntroAnimation } from './components/IntroAnimation';
import { MenuSection } from './components/MenuSection';
import { Story } from './components/Story';
import { applySeo } from './lib/seoClient';
import { Link, useRouter } from './lib/router';
import { MenuPage } from './pages/MenuPage';
import { LoyaltyPage } from './pages/LoyaltyPage';
import { ReservePage } from './pages/ReservePage';
import { ReceiptPage } from './pages/ReceiptPage';
import { LegacyTableRedirect, QrApp } from './qr/QrApp';

function Home() {
  return (
    <>
      <Hero />
      <Features />
      <MenuSection />
      <Story />
      <Ambiance />
    </>
  );
}

function NotFound() {
  return (
    <div className="mx-auto max-w-[1240px] px-5 py-28 text-center sm:px-8">
      <p className="font-serif text-7xl text-accent">404</p>
      <p className="mt-3 font-serif text-3xl text-ink">Cette page n’existe pas.</p>
      <Link to="/" className="mt-7 inline-flex rounded-full bg-brand px-6 py-3 text-[13px] font-semibold text-on-brand hover:brightness-95">
        Retour à l’accueil
      </Link>
    </div>
  );
}

// Two pages: the one-page home (sections reached by anchors) and the dedicated menu page.
const SITE_PAGES = ['/', '/menu', '/reserver', '/fidelite'];

export default function App() {
  const { path } = useRouter();
  const [logoRevealed, setLogoRevealed] = useState(false);

  useEffect(() => {
    applySeo(path);
  }, [path]);

  // A table's QR code: its own full-screen pages (menu, commande, suivi, addition, plus).
  if (path.startsWith('/q/')) return <QrApp />;
  if (path.startsWith('/t/')) return <LegacyTableRedirect />;
  // A printed ticket's QR code: the ticket, how it was ordered and its points.
  if (path.startsWith('/r/')) return <ReceiptPage token={decodeURIComponent(path.slice(3))} />;

  return (
    <div className="flex min-h-screen flex-col bg-page text-ink">
      <IntroAnimation onLogoRevealChange={setLogoRevealed} />
      <Header logoHidden={!logoRevealed} />
      <main className="flex-1">
        {path === '/' && <Home />}
        {path === '/menu' && <MenuPage />}
        {path === '/reserver' && <ReservePage />}
        {path === '/fidelite' && <LoyaltyPage />}
        {!SITE_PAGES.includes(path) && <NotFound />}
      </main>
      {/* Reserves room for the fixed mobile Menu/WhatsApp bar so it never covers the last bit of
          real content (footer credit line, page bottom) — the bar has no footprint in normal flow. */}
      <Footer />
      <div aria-hidden className="h-[calc(env(safe-area-inset-bottom)+5.5rem)] lg:hidden" />
      <FloatingContactButtons />
    </div>
  );
}
