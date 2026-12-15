# השקה ל-production

**מתי:** פעם אחת, בהשקה הראשונה. מכאן והלאה שחרור רגיל, לפי
[`pull-requests.md`](pull-requests.md#שחרור-ל-production).
**מי:**
- **הבעלים:** מחליט, מאשר כל צעד שנוגע ב-production, ומזין כל סוד בלוח הבקרה.
- **Claude:** מכין, בודק, ומבצע צעד ב-production **רק אחרי אישור מפורש לאותו צעד.**
  אישור לצעד אחד לא מכסה את הבא.

## לפני שמתחילים

**תנאים.** לא מתחילים בלעדיהם:
- כל הממצאים הקריטיים מהסקירה סגורים בקוד, ומוכחים על הלוח:
  - 1.5.0 שוחררה ב-OTA ל-dev ועברה את תקופת הניסיון ([`firmware-release.md`](firmware-release.md)).
  - בדיקת soak של 24 שעות: אין E015, וה-heap יציב.
  - ניתוק של הראוטר ל-5 דקות: פרטי הרשת נשמרים, והמכשיר חוזר לבד.
- התחברות בטלפון בלבד (החלטה 3) מוזגה לקוד, כולל הזמנה לבית לפי מספר טלפון.

**החלטות של הבעלים:**
1. **הדומיין של production.**
   - הוא נצרב בקושחה (`SCANCART_HOST`), ותמונה אף פעם לא מעבירה מכשיר לדומיין אחר
     ([`firmware-ota.md`](../firmware-ota.md)). כלומר מכשיר שיוצא עם דומיין נשאר איתו, עד
     צריבה בכבל.
   - **הוחלט (14.12.2026): `scan-home.vercel.app`.** התעודה שלו מגיעה ל-GTS Root R1, שכבר
     נמצא בשורשים שהקושחה סומכת עליהם (`firmware/src/platform/certs.h`).
2. **גיבוי לבסיס הנתונים.**
   - **הוחלט (14.12.2026): הגיבוי היומי של תוכנית Pro ב-Supabase.**
   - Supabase מגבה פרויקט Pro פעם ביום, ושומר 7 ימים אחורה (Database ← Backups).
   - שחזור מחזיר את כל בסיס הנתונים לגיבוי שנבחר: מה שנכתב אחריו, עד יום, אובד, והפרויקט
     לא זמין בזמן השחזור. PITR (שחזור לכל רגע) הוא תוספת יקרה יותר, ואפשר להוסיף אותו בהמשך.
   - התוכנית נקבעת לכל הארגון ב-Supabase. הבעלים רואה את המחיר במסך החיוב ומשדרג בעצמו;
     Claude לא רוכש ולא משנה תוכנית.
3. **שליחת מייל.**
   - **הוחלט (14.12.2026): התחברות בטלפון בלבד, בלי SMTP משלך.**
   - ה-SMTP המובנה של Supabase שולח רק לכתובות של חברי הצוות בארגון, ומוגבל לכמה הודעות
     בשעה. לכן ב-production לא נשלח מייל בכלל.
   - **מה זה דורש בקוד לפני ההשקה:**
     - מסך ההתחברות לא מציע מייל, ומסך החשבון לא מציע להוסיף מייל.
     - הזמנה לבית לפי מספר טלפון. היום קבלת הזמנה דורשת מייל מאושר שתואם להזמנה, ובלי
       מייל אף אחד לא יוכל להצטרף לבית של מישהו אחר.
   - אם יתווסף SMTP בהמשך, מחזירים את המייל בלי לשנות את ההזמנות לפי טלפון.

## צעדים

1. **Supabase prod פעיל** (הבעלים מאשר; Claude או הבעלים מבצעים):
   - מוציאים את `scan-home-prod` מהשהיה.
   - מחכים לסטטוס `ACTIVE_HEALTHY`.

2. **מיגרציות** (Claude, באישור מפורש):
   - מחילים את **כל הקבצים** ב-`supabase/migrations`, לפי הסדר, **מהמאגר**.
   - לא מעתיקים את ההיסטוריה של dev: שם `20261118000001_sms_sends` הוחלה מחוץ להיסטוריה,
     ולא מופיעה ברשימה.
   - **לעולם לא** את `supabase/test/supabase-shim.sql`.
   - אחר כך בודקים:
     - ברשימת המיגרציות של prod מופיעים כל הקבצים.
     - ה-Advisors (security) של prod לא מראים אזהרה שאין ב-dev.
     - מספר הטבלאות, הפונקציות וה-policies זהה ל-dev.

3. **Auth ב-prod** (הבעלים, בלוח הבקרה):
   - כל ההגדרות ב-[`auth-hardening.md`](../auth-hardening.md#הגדרות-ב-supabase-רק-הבעלים).
   - **URL Configuration:**
     - Site URL: `https://scan-home.vercel.app`.
     - Redirect: `https://scan-home.vercel.app/auth/callback`.
   - **Phone provider** מופעל.
   - **Hooks ← Send SMS:** הכתובת `https://scan-home.vercel.app/api/auth/send-sms`.
     - **סוד חדש,** לא זה של dev. אותו ערך נכנס ל-`SEND_SMS_HOOK_SECRET` ב-Vercel.
   - **Email provider כבוי** (החלטה 3). כך גם בקשה ישירה ל-API לא מנסה לשלוח מייל.
   - **Captcha:** רק יחד עם המפתח של Turnstile בצעד 4.

4. **משתני Production ב-Vercel** (הבעלים):
   - הרשימה וההסבר: [`environments.md`](environments.md#המשתנים).
   - **`DATABASE_URL`:** בודקים שהוא של prod, דרך ה-pooler בפורט 6543. Claude לא רואה ערכים,
     אז את זה בודק רק הבעלים.
   - **`DATABASE_CA_CERT`:** התעודה של prod, מ-Database settings ← SSL.
   - **כל סוד נוצר מחדש לסביבה הזו,** ואף אחד לא מועתק מ-dev:
     - `SEND_SMS_HOOK_SECRET`
     - `OTP_PEPPER`
     - `REQUEST_PEPPER`
   - **`NEXT_PUBLIC_SMS_LOGIN=true` נכנס אחרון,** אחרי שה-hook וה-019 מוגדרים.

5. **גיבוי** (הבעלים):
   - משדרגים את הארגון ב-Supabase ל-Pro (החלטה 2).
   - למחרת בודקים ב-Database ← Backups של `scan-home-prod` שהגיבוי היומי הראשון נוצר.

6. **הגנה על הענפים** (הבעלים, ב-GitHub Settings ← Branches), על `main` ועל `develop`:
   - PR חובה.
   - הבדיקות `Lint, typecheck, test, build` ו-`Firmware tests and build` חובה.
   - בלי force push ובלי מחיקה.

7. **שחרור** (Claude, אחרי אישור מפורש של ה-PR):
   - ממזגים PR מ-`develop` ל-`main`.
   - Vercel פורס את Production.
   - מחכים ש-CI על `main` יהיה ירוק.

8. **בדיקות עשן:**
   - **Claude:**
     - `https://scan-home.vercel.app/api/health` מחזיר `{"status":"ok","database":"ok"}`.
     - יש CSP ו-X-Frame-Options בתשובה.
     - `/login` נטען, ו-`/account` מפנה ל-login.
   - **הבעלים:**
     - מתחבר בטלפון שלו, ונוצרים לו בית ורשימה.
     - מוסיף פריט.

9. **קושחה ל-production:**
   - `SCANCART_HOST` של production הוא `https://scan-home.vercel.app` (`firmware/src/platform/config.h`).
   - אחרי המיזוג, **הבעלים** מריץ `ota-release.sh production`, ומפרסם רק אחרי שמכשיר ראשון עבר
     probation.
   - לכל מכשיר production יש כרטיס **מול prod** ([`device-card.md`](device-card.md)). הכרטיסים
     של dev לא קיימים שם.
   - הלוח של dev נשאר על dev.

10. **ניטור** (הבעלים מגדיר, Claude בודק):
    - בדיקת זמינות חיצונית על `/api/health`.
    - התראת יתרה נמוכה ב-019, ובדיקה שהודעות יוצאות גם בלילה ובשבת.
    - Advisors של prod אחרי כל מיגרציה.
    - שגיאות runtime ב-Vercel.

11. **E2E ב-CI** (הבעלים, ב-GitHub Settings):
    - ה-variable `E2E_ENABLED=true`.
    - ה-secrets `E2E_SUPABASE_URL` ו-`E2E_SUPABASE_ANON_KEY`, של dev.

## איך יודעים שזה עבד

- `/api/health` על הדומיין: ‏`{"status":"ok","database":"ok"}`.
- הבעלים התחבר ב-SMS ב-production.
- מכשיר production אומץ בכרטיס, ושלח סריקה שהופיעה ברשימה.
- ה-CI על `main` ירוק, וההגנה על הענפים פעילה.

## כשמשהו משתבש

| מה רואים | מה עושים |
|---|---|
| `/api/health` מחזיר שגיאת database | בודקים `DATABASE_URL` ו-`DATABASE_CA_CERT`, ושהפרויקט לא חזר להשהיה |
| SMS לא מגיע | הכתובת והסוד של ה-hook זהים ב-Supabase וב-Vercel; משתני 019; הלוג של Auth ב-Supabase |
| הפריסה שברה משהו | **Instant Rollback** ב-Vercel ([`ci-cd.md`](../ci-cd.md#גיבוי-ושחזור)) |
| מיגרציה שגויה | אין מיגרציות הפוכות: מתקנים במיגרציה חדשה |
| נתונים אבדו או נהרסו | שחזור לגיבוי היומי האחרון לפני התקלה (Database ← Backups). השחזור באישור הבעלים בלבד: מה שנכתב אחרי הגיבוי אובד. אם `DATABASE_URL` משתמש בתפקיד שנוצר ידנית, הגיבוי לא שומר את הסיסמה שלו: מאפסים אותה ומעדכנים ב-Vercel |
| קושחה פגומה | `yanked`, והמכשירים חוזרים לבד בתקופת הניסיון ([`firmware-release.md`](firmware-release.md)) |

## קשור
- [`environments.md`](environments.md), [`database-migrations.md`](database-migrations.md),
  [`auth-hardening.md`](../auth-hardening.md), [`ci-cd.md`](../ci-cd.md)
