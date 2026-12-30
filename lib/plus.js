// مهامي بلس: دفعة واحدة على إنستاباي، والتفعيل بإيد من الأدمن.
// السعر واللينك بيتغيّروا من صفحة الأدمن (جدول app_settings) من غير نشر.
export const PLUS_DEFAULTS = {
  price: 1000,
  payUrl: 'https://ipn.eg/S/fatmakarora/instapay/5A5pHJ',
  payHandle: 'fatmakarora@instapay',
  freeChildren: 2,
  freeTasksPerChild: 5,
};

export const PLUS_FEATURES = [
  { title: 'عدد الأطفال', free: '٢ أطفال', plus: 'بلا حد' },
  { title: 'المهام لكل طفل', free: '٥ مهام', plus: 'بلا حد' },
  { title: 'تقرير الأسبوع', free: '—', plus: 'لكل طفل' },
];

export function premiumActive(user) {
  if (!user || !user.premium) return false;
  if (!user.premium_until) return true;
  return new Date(user.premium_until).getTime() > Date.now();
}

export async function plusConfig(q) {
  const cfg = { ...PLUS_DEFAULTS };
  try {
    const rows = await q(`SELECT key, value FROM app_settings WHERE key IN ('plus_price','plus_pay_url','plus_pay_handle')`);
    for (const r of rows) {
      if (r.key === 'plus_price') cfg.price = Number(r.value) || cfg.price;
      if (r.key === 'plus_pay_url') cfg.payUrl = r.value || cfg.payUrl;
      if (r.key === 'plus_pay_handle') cfg.payHandle = r.value || cfg.payHandle;
    }
  } catch { /* لو الجدول لسه مش موجود، نرجع الافتراضي */ }
  return cfg;
}

export const DURATIONS = { month: '1 month', year: '1 year', life: null };
