# סביבות וסודות

**מתי:** משתנה סביבה חדש, הגדרה חדשה ב-Vercel או ב-Supabase, או שחרור ל-production.
**מי:** **הבעלים מזין כל ערך סודי, ישירות בלוח הבקרה.** ערכים לא עוברים בצ'אט, במייל,
ב-commit או בלוג. Claude רשאי לראות רק שמות של משתנים, לא ערכים.

## הסביבות

| | Development | Production |
|---|---|---|
| ענף | `develop` (ו-PRs) | `main` |
| Vercel | Preview | Production |
| Supabase | `scan-home-dev` | `scan-home-prod` |
| מי משנה | Claude או הבעלים, דרך PR | הבעלים בלבד, בהחלטה מפורשת |

**מצב נוכחי (15.12.2026): עובדים על Development בלבד.** `scan-home-prod` מושהה (`INACTIVE`), וב-Vercel
ה-Production (`main`) מגיש רק דף "בקרוב" פשוט (PR 50), לא את האפליקציה. האפליקציה האמיתית רצה רק
מ-`develop`. ב-`main` אין CI, ולכן כל שינוי בו הוא החלטה מפורשת של הבעלים. לא מחזירים את `scan-home-prod` לפעולה ולא ממזגים ל-`main`
בלי החלטה מפורשת של הבעלים, וראו קודם [`pull-requests.md`](pull-requests.md#שחרור-ל-production).
**שימו לב:** ה-Preview של `develop` ו-Production הם אותו פרויקט Vercel (`scan-home`), ולכן השהיה
של הפרויקט ב-Vercel מכבה גם את ה-Preview.

## המשתנים

הרשימה המלאה, עם הסבר לכל משתנה, ב-[`.env.example`](../../.env.example). בקצרה:

| משתנה | סוג | איפה |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | ציבורי | Vercel, לכל סביבה ה-Supabase שלה |
| `DATABASE_URL` | **סוד** | Vercel. ה-transaction pooler, פורט 6543 |
| `DATABASE_CA_CERT` | תעודה | Vercel. מאמת את ה-TLS לבסיס הנתונים. מורידים אותה מ-Supabase: Database settings ← SSL. בלעדיה, ב-production נכתבת אזהרה ללוג |
| `SMS019_USERNAME`, `SMS019_TOKEN`, `SMS019_SOURCE` | **סוד** | Vercel |
| `SEND_SMS_HOOK_SECRET` | **סוד** | Vercel, ואותו ערך ב-hook של Supabase Auth |
| `OTP_PEPPER` | **סוד** | Vercel. רשות: בלעדיו ה-pepper נגזר מסוד ה-hook |
| `NEXT_PUBLIC_OTP_LENGTH` | הגדרה | Vercel. אורך הקוד (6–10). חייב להיות שווה להגדרה ב-Supabase |
| `NEXT_PUBLIC_SMS_LOGIN` | דגל | Vercel |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | ציבורי | Vercel. הסוד המתאים ב-Supabase Auth ← Captcha |
| `OPEN_FOOD_FACTS` | דגל | Vercel |
| `REQUEST_PEPPER` | **סוד**, רשות | Vercel. לגיבוב כתובות IP בהגבלת הקצב. בלעדיו נגזר מ-`DATABASE_URL` |
| `VERCEL_BYPASS`, `SCAN_HOME_URL` | כלים מקומיים | רק במחשב (`dev.sh`, `fake-device`) |
| `TEST_DATABASE_URL` | בדיקות | רק במחשב |

## הגדרות בלוח הבקרה של Supabase

- **Authentication ← Rate Limits:** מגבלת שליחת SMS לשעה.
- **Authentication ← Hooks ← Send SMS:** כתובת `/api/auth/send-sms` של הסביבה, והסוד.
- **Authentication ← Attack Protection:** ‏captcha (‏Turnstile). מפעילים **רק יחד** עם
  `NEXT_PUBLIC_TURNSTILE_SITE_KEY`. אחד בלי השני שובר את ההתחברות.
- **Authentication ← URL Configuration:** ה-Site URL וה-redirect URLs של הסביבה.
- **תוקף הקודים, האורך שלהם, הסשנים, וה-hook שחוסם חשבון לא פעיל:** הרשימה עם
  הערכים ב-[`auth-hardening.md`](../auth-hardening.md#הגדרות-ב-supabase-רק-הבעלים).

## הוספת משתנה חדש

1. בקוד: `process.env.NAME`, עם התנהגות ברורה כשהמשתנה חסר.
2. ב-`.env.example`: השם והסבר, **בלי ערך.**
3. בטבלה כאן: השם, הסוג ואיפה הוא מוגדר.
4. **הבעלים** מגדיר אותו ב-Vercel, לכל סביבה בנפרד. משתנה סודי מסומן **Sensitive**.
5. משתנה חדש תופס רק מהפריסה הבאה. מוזגים PR או עושים Redeploy.

## ערך אקראי לסוד, בלי להציג אותו

```bash
openssl rand -hex 32 | pbcopy      # ללוח, ומשם להדבקה ב-Vercel
```

## קשור
- [`ci-cd.md`](../ci-cd.md), [`sms-login.md`](../sms-login.md),
  [`auth-production-checklist.md`](../auth-production-checklist.md)
