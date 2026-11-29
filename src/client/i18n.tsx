import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';

// Customer pages in French or Arabic (right to left). The French text is the key: a sentence
// without an Arabic translation simply stays in French. The choice is kept on the phone; the first
// visit follows the phone's language. Staff screens never use the provider: t() is then identity.

export type Lang = 'fr' | 'ar';

const AR: Record<string, string> = {
  // Shell and table page
  'Café Noir': 'كافي نوار',
  'Table {name}': 'الطاولة {name}',
  'Mon compte': 'حسابي',
  Français: 'Français',
  'العربية': 'العربية',
  'Pour commander depuis la table': 'للطلب من الطاولة',
  'Saisissez le code à 4 chiffres que notre équipe vous a donné.': 'أدخل الرمز المكوّن من 4 أرقام الذي أعطاك إياه فريقنا.',
  'Code de la table': 'رمز الطاولة',
  Valider: 'تأكيد',
  "La table n'est pas encore ouverte : un membre de l'équipe va vous accueillir. Vous pouvez consulter le menu.": 'الطاولة لم تُفتح بعد: سيستقبلك أحد أفراد الفريق. يمكنك تصفح القائمة.',
  'Appeler un serveur': 'نداء النادل',
  'Serveur prévenu': 'تم إعلام النادل',
  'Un serveur a été prévenu, il arrive avec le code de la table.': 'تم إعلام النادل، سيأتي برمز الطاولة.',
  'Un serveur a été prévenu.': 'تم إعلام النادل.',
  'Votre commande n°{n} a été modifiée': 'تم تعديل طلبك رقم {n}',
  'Nouveau total : ': 'المجموع الجديد: ',
  'Je confirme': 'أؤكد',
  'Je ne veux plus': 'لم أعد أريده',
  Tout: 'الكل',
  Indisponible: 'غير متوفر',
  'Indisponible pour le moment.': 'غير متوفر حاليًا.',
  'Ma commande': 'طلبي',
  'La commande par téléphone est fermée pour le moment. Appelez un serveur, il prendra votre commande.': 'الطلب عبر الهاتف مغلق حاليًا. اطلب النادل وسيأخذ طلبك.',
  Réductions: 'التخفيضات',
  Total: 'المجموع',
  "Votre commande sera vérifiée par l'équipe avant préparation. Le paiement se fait auprès de l'équipe.": 'سيتحقق الفريق من طلبك قبل التحضير. الدفع يتم لدى الفريق.',
  "Envoyer à l'équipe": 'إرسال إلى الفريق',
  "Commande envoyée. L'équipe va la valider.": 'تم إرسال الطلب. سيؤكده الفريق.',
  'Saisissez le code de la table pour suivre vos commandes.': 'أدخل رمز الطاولة لمتابعة طلباتك.',
  'Aucune commande envoyée depuis ce téléphone.': 'لم يُرسل أي طلب من هذا الهاتف.',
  'Commande n°{n}': 'الطلب رقم {n}',
  'Envoyée — en attente de validation': 'أُرسل — بانتظار التأكيد',
  'À confirmer par vous': 'بانتظار تأكيدك',
  Validée: 'مؤكَّد',
  Refusée: 'مرفوض',
  Annulée: 'ملغى',
  'En préparation': 'قيد التحضير',
  Prête: 'جاهز',
  Servie: 'تم التقديم',
  'Addition de la table': 'حساب الطاولة',
  "Saisissez le code de la table pour consulter l'addition.": 'أدخل رمز الطاولة للاطلاع على الحساب.',
  'Déjà réglé': 'مدفوع مسبقًا',
  "En attente de l’accord de l’équipe (pas encore dans le total) :": 'بانتظار موافقة الفريق (غير محسوب في المجموع):',
  'Je souhaite régler': 'أريد الدفع',
  "L'équipe arrive pour le règlement": 'الفريق قادم للدفع',
  'Pour régler, appelez un serveur avec le bouton ci-dessous.': 'للدفع، اطلب النادل بالزر أدناه.',
  "Le règlement se fait auprès de l'équipe (espèces, carte, ticket restaurant). Aucun paiement en ligne.": 'الدفع لدى الفريق (نقدًا، بالبطاقة، تذكرة مطعم). لا يوجد دفع عبر الإنترنت.',
  'Votre avis': 'رأيك',
  'Merci pour votre retour !': 'شكرًا على رأيك!',
  'Note': 'التقييم',
  '{n} étoile(s)': '{n} نجمة',
  'Un commentaire pour Café Noir (facultatif)': 'تعليق لكافي نوار (اختياري)',
  'Envoyer à Café Noir': 'إرسال إلى كافي نوار',
  'Laisser aussi un avis sur Google': 'اترك أيضًا تقييمًا على Google',
  'Questions fréquentes': 'أسئلة شائعة',
  'Demandez à notre équipe, elle vous renseignera.': 'اسأل فريقنا وسيجيبك.',
  "Vos préférences ne remplacent pas une confirmation auprès de l'équipe pour une demande particulière.": 'تفضيلاتك لا تغني عن تأكيد الفريق لأي طلب خاص.',
  'Réserver une table pour une autre fois': 'احجز طاولة لمرة أخرى',
  'Ajouté : {name}': 'أُضيف: {name}',
  'Voir ma commande · {n} article(s)': 'عرض طلبي · {n} منتج',
  Menu: 'القائمة',
  Commande: 'الطلب',
  Suivi: 'المتابعة',
  Addition: 'الحساب',
  Plus: 'المزيد',
  Allergènes: 'مسببات الحساسية',
  'Contient : {list}': 'يحتوي على: {list}',
  'Ne contient pas (vérifié) : {list}': 'لا يحتوي على (تم التحقق): {list}',
  "Information non disponible — demandez à l'équipe.": 'المعلومة غير متوفرة — اسأل الفريق.',
  "Informations fournies par Café Noir. En cas d'allergie, demandez confirmation à l'équipe.": 'معلومات مقدمة من كافي نوار. في حال الحساسية، اطلب تأكيد الفريق.',
  'Ajouter à ma commande': 'أضف إلى طلبي',
  'Saisissez le code de la table pour commander.': 'أدخل رمز الطاولة للطلب.',
  'Ajouter aux favoris': 'أضف إلى المفضلة',
  'Chargement du menu…': 'جارٍ تحميل القائمة…',
  'Connexion lente : menu enregistré sur ce téléphone, mis à jour dès que possible.': 'اتصال بطيء: القائمة المحفوظة على هذا الهاتف، ستُحدَّث في أقرب وقت.',
  'Table introuvable. Scannez à nouveau le QR code.': 'الطاولة غير موجودة. امسح رمز QR مرة أخرى.',
  // Call with a reason
  'Que souhaitez-vous ?': 'ماذا تريد؟',
  Eau: 'ماء',
  Sucre: 'سكر',
  Serviettes: 'مناديل',
  Commander: 'أريد الطلب',
  'Addition — espèces': 'الحساب — نقدًا',
  'Addition — carte': 'الحساب — بالبطاقة',
  'Autre demande': 'طلب آخر',
  'Un serveur arrive : {reason}.': 'النادل قادم: {reason}.',
  Annuler: 'إلغاء',
  // Loyalty without account
  'Fidélité': 'الوفاء',
  'Gagnez des points avec votre numéro de téléphone, sans créer de compte.': 'اربح نقاطًا برقم هاتفك، دون إنشاء حساب.',
  'Votre numéro': 'رقمك',
  'Prénom (facultatif)': 'الاسم (اختياري)',
  'Gagner des points': 'اربح النقاط',
  '{n} points': '{n} نقطة',
  'Plus que {n} points pour : {reward}': 'تبقّى {n} نقطة لـ: {reward}',
  'Récompense disponible : {reward} — demandez-la à la caisse.': 'مكافأة متاحة: {reward} — اطلبها عند الدفع.',
  'Les points de cette table sont crédités au règlement.': 'تُضاف نقاط هذه الطاولة عند الدفع.',
  "Ce n'est pas mon numéro": 'ليس رقمي',
  'Le programme de fidélité est en pause.': 'برنامج الوفاء متوقف مؤقتًا.',
  // Cart and options (shared with the till, translated only here)
  Ajouter: 'أضف',
  Suppléments: 'إضافات',
  'Instruction (facultatif)': 'ملاحظة (اختياري)',
  'ex. sans sucre': 'مثال: بدون سكر',
  Moins: 'أقل',
  Retirer: 'حذف',
  'Touchez un produit pour l’ajouter au ticket.': 'المس منتجًا لإضافته.',
  'Incompatible avec un supplément choisi': 'غير متوافق مع إضافة مختارة',
  Quantité: 'الكمية',
  // Account
  'Se connecter': 'تسجيل الدخول',
  'Créer un compte': 'إنشاء حساب',
  Prénom: 'الاسم',
  Nom: 'اللقب',
  Email: 'البريد الإلكتروني',
  'Mot de passe': 'كلمة المرور',
  'Nouveau mot de passe': 'كلمة مرور جديدة',
  '8 caractères minimum.': '8 أحرف على الأقل.',
  'Téléphone (facultatif)': 'الهاتف (اختياري)',
  'Anniversaire (facultatif)': 'تاريخ الميلاد (اختياري)',
  'Pour une éventuelle attention le mois de votre anniversaire.': 'لمفاجأة محتملة في شهر ميلادك.',
  "J'accepte de recevoir des nouvelles de Café Noir": 'أوافق على تلقي أخبار كافي نوار',
  "Si un compte existe avec cet email, un lien de réinitialisation vient d'être envoyé (valable une heure).": 'إذا وُجد حساب بهذا البريد، فقد أُرسل رابط لإعادة التعيين (صالح لمدة ساعة).',
  'Créer mon compte': 'إنشاء حسابي',
  'Envoyer le lien': 'إرسال الرابط',
  'Enregistrer le mot de passe': 'حفظ كلمة المرور',
  'Mot de passe oublié ?': 'نسيت كلمة المرور؟',
  'Le compte est facultatif : vous pouvez commander depuis votre table sans compte.': 'الحساب اختياري: يمكنك الطلب من طاولتك دون حساب.',
  'Bonjour {name}': 'مرحبًا {name}',
  '{n} point(s) disponibles': '{n} نقطة متاحة',
  Déconnexion: 'تسجيل الخروج',
  Commandes: 'الطلبات',
  Favoris: 'المفضلة',
  Réservations: 'الحجوزات',
  Profil: 'الملف الشخصي',
  Téléphone: 'الهاتف',
  Anniversaire: 'تاريخ الميلاد',
  Préférences: 'التفضيلات',
  "Elles ne remplacent pas une confirmation auprès de l'équipe.": 'لا تغني عن تأكيد الفريق.',
  'Recevoir des nouvelles de Café Noir': 'تلقي أخبار كافي نوار',
  Enregistrer: 'حفظ',
  'Profil enregistré.': 'تم حفظ الملف.',
  'Changer de mot de passe': 'تغيير كلمة المرور',
  'Mot de passe actuel': 'كلمة المرور الحالية',
  'Nouveau mot de passe (8 caractères min.)': 'كلمة مرور جديدة (8 أحرف على الأقل)',
  Modifier: 'تعديل',
  'Mot de passe modifié. Vos autres appareils ont été déconnectés.': 'تم تغيير كلمة المرور. تم فصل أجهزتك الأخرى.',
  'Fermer mon compte': 'إغلاق حسابي',
  'Vos informations personnelles sont effacées. Les ventes restent dans la comptabilité du café sans vous identifier. Vos points sont perdus.': 'تُحذف بياناتك الشخصية. تبقى المبيعات في محاسبة المقهى دون تحديد هويتك. تفقد نقاطك.',
  'Mot de passe pour confirmer': 'كلمة المرور للتأكيد',
  'Fermer définitivement votre compte ?': 'إغلاق حسابك نهائيًا؟',
  points: 'نقطة',
  "{n} point(s) par dinar payé, crédités une fois l'addition entièrement réglée.": '{n} نقطة لكل دينار مدفوع، تُضاف بعد دفع الحساب كاملًا.',
  ' Valables {n} jours.': ' صالحة {n} يومًا.',
  'Prochaine récompense : ': 'المكافأة القادمة: ',
  Récompenses: 'المكافآت',
  'Aucune récompense pour le moment.': 'لا توجد مكافآت حاليًا.',
  "À utiliser en caisse : présentez-vous à l'équipe au moment de régler.": 'تُستعمل عند الدفع: قدّم نفسك للفريق.',
  'Vos offres': 'عروضك',
  Historique: 'السجل',
  'Pas encore de points.': 'لا نقاط بعد.',
  'Points gagnés': 'نقاط مكتسبة',
  'Récompense utilisée': 'مكافأة مستعملة',
  'Points expirés': 'نقاط منتهية',
  Ajustement: 'تعديل',
  'Points repris': 'نقاط مسترجعة',
  'Points restitués': 'نقاط مُعادة',
  'Retirés car indisponibles : ': 'حُذفت لعدم توفرها: ',
  "Pour recommander, scannez d'abord le QR code de votre table.": 'لإعادة الطلب، امسح أولًا رمز QR لطاولتك.',
  'Aucune commande rattachée à votre compte.': 'لا توجد طلبات مرتبطة بحسابك.',
  'Recommander (prix actuels)': 'أعد الطلب (الأسعار الحالية)',
  Justificatifs: 'الإيصالات',
  'Aucun ticket rattaché.': 'لا توجد إيصالات مرتبطة.',
  'Ajoutez des favoris depuis le menu de votre table (icône cœur).': 'أضف المفضلة من قائمة طاولتك (أيقونة القلب).',
  'Aucun favori.': 'لا توجد مفضلة.',
  'Nouvelle réservation': 'حجز جديد',
  'Aucune réservation.': 'لا توجد حجوزات.',
  'En attente de confirmation': 'بانتظار التأكيد',
  Confirmée: 'مؤكَّد',
  'Vous étiez là': 'كنت حاضرًا',
  'Non présenté': 'لم يحضر',
  Terminée: 'منتهٍ',
  'Modification demandée : « {msg} »': 'تعديل مطلوب: « {msg} »',
  'Demander une modification': 'طلب تعديل',
  'Quelle modification souhaitez-vous ? (date, heure, nombre de personnes…)': 'ما التعديل الذي تريده؟ (التاريخ، الساعة، عدد الأشخاص…)',
  'Annuler cette réservation ?': 'إلغاء هذا الحجز؟',
  '{date} à {time}': '{date} على الساعة {time}',
  '{n} pers.': '{n} أشخاص',
  // Booking
  'Réserver une table': 'احجز طاولة',
  'Nous vous appellerons si besoin.': 'سنتصل بك عند الحاجة.',
  'Email (facultatif)': 'البريد الإلكتروني (اختياري)',
  Date: 'التاريخ',
  Heure: 'الساعة',
  Personnes: 'الأشخاص',
  'Commentaire (facultatif)': 'تعليق (اختياري)',
  'ex. anniversaire, chaise bébé': 'مثال: عيد ميلاد، كرسي رضيع',
  'Envoyer la demande': 'إرسال الطلب',
  'Demande envoyée': 'تم إرسال الطلب',
  "Votre réservation n'est pas encore confirmée.": 'حجزك لم يُؤكَّد بعد.',
  ' Suivez-la dans votre compte.': ' تابعه في حسابك.',
  '{n} personne(s), le {date} à {time}.': '{n} شخص، يوم {date} على الساعة {time}.',
};

const KEY = 'cn_lang';
const initialLang = (): Lang => {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'ar' || saved === 'fr') return saved;
  } catch {
    /* private mode */
  }
  return typeof navigator !== 'undefined' && navigator.language?.toLowerCase().startsWith('ar') ? 'ar' : 'fr';
};

type T = (text: string, params?: Record<string, string | number>) => string;
const fill = (s: string, params?: Record<string, string | number>) => (params ? s.replace(/\{(\w+)\}/g, (m, k) => (k in params ? String(params[k]) : m)) : s);

const Ctx = createContext<{ lang: Lang; setLang: (l: Lang) => void; t: T }>({ lang: 'fr', setLang: () => undefined, t: fill });

export const LangProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLangState] = useState<Lang>(initialLang);
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    return () => {
      document.documentElement.lang = 'fr';
      document.documentElement.dir = 'ltr';
    };
  }, [lang]);
  const value = useMemo(
    () => ({
      lang,
      setLang: (l: Lang) => {
        setLangState(l);
        try {
          localStorage.setItem(KEY, l);
        } catch {
          /* not kept */
        }
      },
      t: ((text, params) => fill(lang === 'ar' ? (AR[text] ?? text) : text, params)) as T,
    }),
    [lang]
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
};

export const useT = () => useContext(Ctx);

export const LangSwitch: React.FC<{ className?: string }> = ({ className }) => {
  const { lang, setLang } = useT();
  return (
    <button
      onClick={() => setLang(lang === 'ar' ? 'fr' : 'ar')}
      lang={lang === 'ar' ? 'fr' : 'ar'}
      className={`min-h-[40px] px-3 rounded-full border border-gray-300 bg-white text-sm font-semibold ${className ?? ''}`}
      aria-label={lang === 'ar' ? 'Passer en français' : 'التبديل إلى العربية'}
    >
      {lang === 'ar' ? 'Français' : 'العربية'}
    </button>
  );
};
