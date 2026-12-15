# הקשחת תשתית (שלב 4)

**מה נכנס:**

| נושא | מה | איפה |
|---|---|---|
| headers | ‏CSP, ‏`X-Frame-Options: DENY`, ‏`frame-ancestors 'none'`, ‏nosniff, ‏Referrer-Policy, ‏Permissions-Policy (בלי מצלמה, מיקרופון ומיקום) ו-HSTS על כל תשובה | `src/lib/securityHeaders.ts`, `next.config.ts` |
| health | `/api/health` שואל את בסיס הנתונים (`SELECT 1`, ‏2 שניות לכל היותר, ותשובה שמורה ל-10 שניות). מחזיר 503 כשבסיס הנתונים לא עונה | `src/lib/health.ts` |
| הגבלת קצב | לנתיבים שלא דורשים חתימה, לכל כתובת IP (מגובבת): רישום מכשיר 30 בשעה, כרטיס 30 בשעה, העלאת קושחה 10 בשעה. מעבר לזה מחזירים 429 עם `Retry-After` | `take_request_budget`, `src/server/requestBudget.ts` |
| batch של סריקות | חיפוש שמות ב-Open Food Facts מקבל 8 שניות **לכל הבקשה**. אחרי זה הפריטים נרשמים לפי ברקוד, כדי שהבקשה לא תחרוג מזמן הפונקציה | `src/app/api/v1/scans/batch/route.ts` |
| שמות מוצרים | הבדיקה אם מוצר "כבר מוכר" שואלת רק את הקטלוג המשותף ואת השמות של הבית הזה, ולא את השמות הפרטיים של בתים אחרים | `src/server/openFoodFacts.ts` |
| TLS לבסיס הנתונים | אזהרה בלוג של production כשאין `DATABASE_CA_CERT`. את התעודה מגדיר הבעלים | `src/server/db.ts` |
| תלויות | `npm audit fix` בלי שינויים שוברים | `package-lock.json` |

**נשאר לשלב נפרד:**
- **שדרוגים גדולים:** ‏`vitest` 4 (חולשות critical, רק בכלי הפיתוח) ו-Next.js 16 (‏postcss בזמן build). אלה שדרוגי major, ודורשים PR משלהם.
- **CSP:** משאיר `'unsafe-inline'` לסקריפטים, כי Next.js מזריק סקריפטים inline. הסרה שלו דורשת nonce לכל בקשה.
- **החתימה של המכשיר לא כוללת method ו-path.** שינוי פרוטוקול שדורש קושחה, ולכן שייך לשלב 6.
