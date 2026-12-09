# מיגרציה לבסיס הנתונים

**מתי:** כל שינוי בטבלאות, בפונקציות, ב-RLS או בהרשאות.
**מי:**
- **dev** (`scan-home-dev`): Claude או הבעלים, כחלק מה-PR.
- **production** (`scan-home-prod`): **רק בהחלטת הבעלים**, כחלק משחרור.

## כללים

- **מיגרציה היא קובץ חדש,** `supabase/migrations/YYYYMMDDHHMMSS_name.sql`. לא עורכים
  מיגרציה שכבר הוחלה.
- **הרשאות:** Supabase נותן לכל טבלה ופונקציה חדשה הרשאות ל-`anon` ול-`authenticated`
  כברירת מחדל. לכן:
  - כל טבלה חדשה: `ENABLE ROW LEVEL SECURITY` ו-`REVOKE ALL … FROM PUBLIC, anon, authenticated`.
  - כל פונקציה חדשה: `REVOKE`, ואחר כך `GRANT` רק למי שצריך.
- **כל פונקציה מגדירה `SET search_path = ''`.** ‏`SECURITY DEFINER` רק כשצריך, ואז היא
  בודקת `auth.uid()`, חברות בבית ותפקיד בעצמה.
- **מיגרציה לא שוברת את הקוד שכבר רץ.** היא מוחלת על dev לפני שהקוד החדש עולה.
  - שינוי חתימה של פונקציה בשימוש: שומרים את החתימה הישנה (פרמטר שמתעלמים ממנו).
    מורידים אותה ב-PR הבא.
- **`supabase/test/supabase-shim.sql` לבדיקות בלבד.** אף פעם לא מריצים אותו על פרויקט
  Supabase אמיתי.
- **אסור לקרוא או לייצא** את `devices.secret_hash`, את `devices.pairing_code`, ואת
  הקודים של הכרטיסים והטוקנים.

## בסיס נתונים לבדיקות

Postgres מקומי ריק על פורט 5433. כל קובץ בדיקה יוצר לעצמו DB ומחיל את כל המיגרציות.

```bash
P=/opt/homebrew/opt/postgresql@16/bin
D=$HOME/.scan-home-test-pg
[ -d "$D" ] || LC_ALL=en_US.UTF-8 $P/initdb -D "$D" -U postgres -A trust --locale=en_US.UTF-8
LC_ALL=en_US.UTF-8 $P/pg_ctl -D "$D" -o "-p 5433 -k /tmp" -l "$D.log" start
TEST_DATABASE_URL=postgres://postgres@localhost:5433/postgres npx vitest run
```

- `initdb` נכשל עם "invalid locale settings" כשלא מוגדר locale. זו הסיבה ל-`LC_ALL`.
- אל תשתמשו בתיקייה זמנית בשביל `D`: ניקוי אוטומטי משאיר cluster שבור.

## צעדים

1. כותבים את המיגרציה ובדיקות שמכסות אותה, בתבנית של `src/server/*.test.ts` עם
   `FakeDevice`, ‏`asUser` ו-`commitAsUser`.
2. מריצים את כל הבדיקות מול ה-DB המקומי.
3. **dev:** מחילים את אותו SQL בדיוק.
   - Claude: ‏Supabase MCP ‏`apply_migration`, על פרויקט dev בלבד.
   - הבעלים: SQL Editor בפרויקט `scan-home-dev`.
4. **בדיקה על dev,** קריאה בלבד:
   ```sql
   select p.proname,
          has_function_privilege('anon', p.oid, 'execute') as anon,
          has_function_privilege('authenticated', p.oid, 'execute') as authed
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('…');
   ```
   ומריצים Supabase Advisors (security). מוודאים שלא נוספה אזהרה שלא הייתה.
5. כותבים ב-PR שהמיגרציה כבר על dev.
6. **production:** בשחרור, באישור הבעלים, אותו SQL על `scan-home-prod`. אם הפרויקט
   מושהה, מעירים אותו קודם (Supabase dashboard).

## כשמשהו משתבש

| מה רואים | מה עושים |
|---|---|
| `permission denied` בבדיקה שאמורה לעבור | חסר `GRANT` |
| פונקציה זמינה ל-anon בלי כוונה | `REVOKE ALL ON FUNCTION … FROM PUBLIC, anon` |
| המיגרציה נכשלה באמצע על dev | `apply_migration` רץ בטרנזקציה: מתקנים ומריצים שוב |

## קשור
- [`supabase.md`](../supabase.md), [`architecture.md`](../architecture.md)
