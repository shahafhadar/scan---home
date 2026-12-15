# scan-home: הוראות עבודה

לכל מי שעובד במאגר: Claude, מפתחים, והבעלים עצמו.

## שפה

- **לבעלים:** כל הכתוב בעברית.
- **קוד, commits ו-PRs:** באנגלית.

## תהליכים: `docs/processes/`

- **לפני כל תהליך שחוזר על עצמו** קוראים את המדריך שלו ועובדים לפיו:

  | תהליך | מדריך |
  |---|---|
  | PR ומיזוג | [`pull-requests.md`](docs/processes/pull-requests.md) |
  | מיגרציה | [`database-migrations.md`](docs/processes/database-migrations.md) |
  | שחרור קושחה | [`firmware-release.md`](docs/processes/firmware-release.md) |
  | secure boot והצפנה | [`secure-boot.md`](docs/processes/secure-boot.md) |
  | השקה ל-production | [`launch.md`](docs/processes/launch.md) |
  | כרטיס לסורק | [`device-card.md`](docs/processes/device-card.md) |
  | עבודה עם הלוח | [`board-bench.md`](docs/processes/board-bench.md) |
  | סביבות וסודות | [`environments.md`](docs/processes/environments.md) |
  | טיפול בחשבונות | [`account-support.md`](docs/processes/account-support.md) |
  | מנוי Plus | [`plans.md`](docs/processes/plans.md) |
  | סקירה | [`system-review.md`](docs/processes/system-review.md) |

- **תהליך חדש, או תהליך שהשתנה,** מתועד באותו PR שבו הוא נעשה. אם המציאות שונה
  מהמדריך, עוצרים ומתקנים את המדריך.

## כללים שלא עוקפים

- **סודות לא עוברים בצ'אט ולא נכתבים בקוד.** זה כולל את `DATABASE_URL`, פרטי 019,
  סוד ה-hook, `OTP_PEPPER` ו-bypass של Vercel. הבעלים מזין אותם ישירות ב-Vercel או
  ב-Supabase. Claude רואה רק שמות של משתנים.
- **אין מספרי טלפון** בצ'אט או בלוגים.
- **לא קוראים ולא מייצאים** את `devices.secret_hash`, את `devices.pairing_code`, את
  `claim_tokens.token` ואת קודי הכרטיסים.
- **`supabase/test/supabase-shim.sql` לבדיקות על Postgres רגיל בלבד,** אף פעם לא על
  פרויקט Supabase.
- **production** (ענף `main`, ‏`scan-home-prod`, ומשתני Production ב-Vercel) משתנה רק
  בהסכמה מפורשת של הבעלים.
- **מיזוג PR רק אחרי שהבעלים אישר את אותו PR.** ל-`develop` ול-`main` מגיעים רק דרך PR
  עם CI ירוק.
- **לא מוחקים בלי אישור לכל פריט:** ענפים, צילומי מסך, פרויקטים מושהים, גרסאות קושחה,
  נתונים. גרסת קושחה פגומה מסומנת `yanked`, ומספר גרסה שכבר שוחרר לא חוזר.
- **מפתחות החתימה** (`~/.scancart-signing`, כולל `secure-boot/`): לא קוראים ולא מעתיקים.
  הבעלים מריץ את `ota-release.sh`, ‏`device-card.sh`, ‏`secure-keygen.sh`, ‏`secure-sign.sh`
  ו-`secure-first-flash.sh`.
- **eFuse:** ‏Claude לא צורב. ‏`efuse-report.sh` רק קורא, ומותר.
- **`~/barcode-scanner/config.json`** (טוקן של Home Assistant): לא נוגעים ולא מעתיקים.
- **אין רכישות ואין פתיחת חשבונות.**
- **המאגר ציבורי.** אין בו סודות, serials של מכשירים אמיתיים, או רשימה של חולשות פתוחות.

## מפה

| איפה | מה |
|---|---|
| `src/app` | Next.js: דפים, ו-API תחת `api/v1/*` למכשירים |
| `src/server` | לוגיקת שרת, ובדיקות מול Postgres (`FakeDevice`, `asUser`) |
| `supabase/migrations` | הסכמה, RLS ופונקציות |
| `firmware/` | ESP32-S3 (PlatformIO), כלים ב-`firmware/tools` |
| `docs/` | מסמכי נושא, ו-`docs/processes` |

## בדיקות לפני PR

```bash
npm run typecheck && npm run lint && npm run build
TEST_DATABASE_URL=postgres://postgres@localhost:5433/postgres npx vitest run
firmware/run-tests.sh
```

בלי `TEST_DATABASE_URL`, בדיקות ה-DB מדולגות בשקט. הקמת ה-DB המקומי:
[`database-migrations.md`](docs/processes/database-migrations.md#בסיס-נתונים-לבדיקות).
