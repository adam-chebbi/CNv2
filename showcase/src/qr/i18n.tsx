import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

// French by default, Arabic on request (right to left). The French text is the key.

type Lang = 'fr' | 'ar';
const KEY = 'cafenoir-qr-lang';

const AR: Record<string, string> = {
  Menu: 'القائمة',
  Commande: 'الطلب',
  Suivi: 'المتابعة',
  Addition: 'الحساب',
  Plus: 'المزيد',
  Table: 'طاولة',
  'Rechercher un produit': 'ابحث عن منتج',
  Ajouter: 'أضف',
  'Ajouter au panier': 'أضف إلى الطلب',
  Taille: 'الحجم',
  Suppléments: 'إضافات',
  'Note pour le bar': 'ملاحظة',
  Quantité: 'الكمية',
  Allergènes: 'مسببات الحساسية',
  'Contient :': 'يحتوي على:',
  'Non renseignés : demandez à notre équipe.': 'غير محددة: اسأل فريقنا.',
  Épuisé: 'نفد',
  'Voir la commande': 'عرض الطلب',
  'Votre commande est vide.': 'طلبك فارغ.',
  'Parcourir le menu': 'تصفح القائمة',
  'Envoyer la commande': 'أرسل الطلب',
  Total: 'المجموع',
  'Commande envoyée. Notre équipe la valide dans un instant.': 'تم إرسال الطلب. سيؤكده فريقنا بعد لحظات.',
  'Aucune commande pour le moment.': 'لا يوجد طلب حاليا.',
  'En attente de validation': 'في انتظار التأكيد',
  'À confirmer de votre part': 'بانتظار تأكيدك',
  Acceptée: 'مقبول',
  Refusée: 'مرفوض',
  Annulée: 'ملغى',
  'En préparation': 'قيد التحضير',
  Prête: 'جاهز',
  Servie: 'تم التقديم',
  Accepter: 'قبول',
  Refuser: 'رفض',
  'Reste à régler': 'المتبقي للدفع',
  'Déjà réglé': 'مدفوع',
  'En attente de validation :': 'في انتظار التأكيد:',
  'Demander l’addition': 'اطلب الحساب',
  'En espèces': 'نقدا',
  'Par carte': 'بالبطاقة',
  'Addition demandée. Un serveur arrive.': 'تم طلب الحساب. النادل في الطريق.',
  'Appeler un serveur': 'نادِ النادل',
  'Pourquoi ?': 'لماذا؟',
  Eau: 'ماء',
  Sucre: 'سكر',
  Serviettes: 'مناديل',
  'Passer commande': 'طلب',
  Autre: 'آخر',
  'Un serveur arrive.': 'النادل في الطريق.',
  'Mes points': 'نقاطي',
  'Votre numéro de téléphone': 'رقم هاتفك',
  'Prénom (facultatif)': 'الاسم (اختياري)',
  'Voir mes points': 'عرض نقاطي',
  points: 'نقطة',
  'Votre avis': 'رأيك',
  'Votre commentaire (facultatif)': 'تعليقك (اختياري)',
  Envoyer: 'إرسال',
  'Merci pour votre avis.': 'شكرا على رأيك.',
  'Publier aussi sur Google Maps': 'انشر أيضا على خرائط جوجل',
  'Copier mon avis': 'انسخ رأيي',
  'Copié': 'تم النسخ',
  'Votre avis est copié : collez-le sur Google.': 'تم نسخ رأيك: الصقه على جوجل.',
  Langue: 'اللغة',
  Thème: 'المظهر',
  'Mode clair': 'الوضع الفاتح',
  'Mode sombre': 'الوضع الداكن',
  'Commander depuis votre table': 'اطلب من طاولتك',
  'Pour commander, nous vérifions que vous êtes bien au café. Votre position sert uniquement à cette vérification et n’est pas conservée.':
    'للطلب، نتحقق من وجودك في المقهى. يستخدم موقعك لهذا التحقق فقط ولا يتم حفظه.',
  'Autoriser la localisation': 'السماح بتحديد الموقع',
  'Plus tard': 'لاحقا',
  'Localisation en cours…': 'جار تحديد الموقع…',
  'La localisation est bloquée. Autorisez-la pour ce site dans les réglages de votre navigateur, puis réessayez.':
    'تحديد الموقع محظور. اسمح به لهذا الموقع في إعدادات المتصفح ثم أعد المحاولة.',
  Réessayer: 'أعد المحاولة',
  Fermer: 'إغلاق',
  'Le menu est indisponible pour le moment.': 'القائمة غير متاحة حاليا.',
  'Ce QR code n’ouvre aucune table.': 'رمز QR هذا لا يفتح أي طاولة.',
  'Historique de mes achats': 'سجل مشترياتي',
  'Aucun achat pour le moment.': 'لا توجد مشتريات حاليا.',
  'Ce n’est pas mon numéro': 'هذا ليس رقمي',
  'Prochaine récompense :': 'المكافأة القادمة:',
  'Récompenses disponibles :': 'المكافآت المتاحة:',
  'encore': 'بقي',
};

interface LangValue {
  lang: Lang;
  t: (fr: string) => string;
  setLang: (l: Lang) => void;
}

const LangContext = createContext<LangValue | null>(null);

const initial = (): Lang => {
  const q = new URLSearchParams(window.location.search).get('lang');
  if (q === 'ar' || q === 'fr') return q;
  try {
    return localStorage.getItem(KEY) === 'ar' ? 'ar' : 'fr';
  } catch {
    return 'fr';
  }
};

export function LangProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(initial);
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    return () => {
      document.documentElement.lang = 'fr';
      document.documentElement.dir = 'ltr';
    };
  }, [lang]);
  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    try {
      localStorage.setItem(KEY, l);
    } catch {
      /* this visit only */
    }
  }, []);
  const value = useMemo<LangValue>(() => ({ lang, setLang, t: (fr) => (lang === 'ar' ? AR[fr] ?? fr : fr) }), [lang, setLang]);
  return <LangContext.Provider value={value}>{children}</LangContext.Provider>;
}

export function useT(): LangValue {
  const ctx = useContext(LangContext);
  if (!ctx) throw new Error('useT must be used inside <LangProvider>');
  return ctx;
}
