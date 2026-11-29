import React, { useEffect, useState } from 'react';
import { Loading } from '../pos/ui';
import { AccountPage } from './AccountPage';
import { clientApi, type Me } from './clientApi';
import { ReservePage } from './ReservePage';
import { TablePage } from './TablePage';
import { CustomerDisplayPage, ReadyBoardPage } from './DisplayPages';
import { LangProvider, LangSwitch, useT } from './i18n';

// Customer pages, served by the same application under public paths (no staff login):
//   /t/<code-table>  menu, ordering and services from the table's QR code
//   /compte          optional customer account
//   /reserver        online booking request

export const ClientApp: React.FC = () => {
  const path = window.location.pathname;
  // Customer-facing screens (amélioration 07): full screen, no account.
  if (path.startsWith('/commandes-pretes')) return <ReadyBoardPage />;
  const displayRegister = /^\/ecran-client\/([^/]+)/.exec(path)?.[1];
  if (displayRegister) return <CustomerDisplayPage registerId={decodeURIComponent(displayRegister)} />;
  return (
    <LangProvider>
      <ClientPages path={path} />
    </LangProvider>
  );
};

const ClientPages: React.FC<{ path: string }> = ({ path }) => {
  const { t, lang } = useT();
  const [me, setMe] = useState<Me | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    void clientApi.me().then(setMe).catch(() => setMe(null)).finally(() => setReady(true));
  }, []);
  const tableToken = /^\/t\/([^/]+)/.exec(path)?.[1];
  return (
    <div className={`min-h-screen bg-[#faf7f2] text-gray-900 ${lang === 'ar' ? 'font-[Tahoma,Arial,sans-serif]' : ''}`}>
      <main className="max-w-2xl mx-auto p-4">
        {/* The table page never waits for the account check: on weak 4G the menu shows first. */}
        {tableToken ? (
          <TablePage token={decodeURIComponent(tableToken)} me={me} />
        ) : !ready ? (
          <Loading />
        ) : path.startsWith('/reserver') ? (
          <ReservePage me={me} />
        ) : (
          <>
            <div className="flex items-center justify-between mb-4">
              <p className="font-serif text-2xl font-bold">{t('Café Noir')}</p>
              <LangSwitch />
            </div>
            <AccountPage me={me} onChange={setMe} />
          </>
        )}
      </main>
    </div>
  );
};
