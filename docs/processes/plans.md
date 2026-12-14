# מנוי Plus: הענקה, הארכה וסיום

**מתי:** בית שצריך Plus (בודק, מתנה, פיצוי), Plus שצריך להאריך או לסיים, או שינוי במגבלות
של מנוי.
**מי:**
- **production:** רק הבעלים, ב-SQL Editor של `scan-home-prod` (רץ כ-postgres).
- **dev:** הבעלים, או Claude לצורך בדיקה.
- אף אחד לא יכול לשנות מנוי מתוך האפליקציה. `set_household_plan` חסומה לכל משתמש מחובר.

ההסבר המלא: [`plans.md`](../plans.md).

## לפני שמתחילים

- **מוצאים את ה-`user_id`** של מי שמבקש, ב-Authentication ← Users.
- **לא מעתיקים** מייל, טלפון או מזהים לצ'אט, לטיקט או ללוג.
- **מוצאים את משק הבית שלו:**
  ```sql
  select m.household_id, m.role, h.name
    from public.household_members m join public.households h on h.id = m.household_id
   where m.user_id = '<user-id>';
  ```
  - **מי שחבר בכמה בתים:** מעניקים Plus לבית שהוא רוצה לשדרג. Plus שייך לבית, לא לאדם.

## צעדים

1. **הענקה:**
   ```sql
   -- עד שמשנים:
   select public.set_household_plan('<household-id>', 'plus', null, 'tester');
   -- לתקופה:
   select public.set_household_plan('<household-id>', 'plus', now() + interval '3 months', 'tester');
   ```
   - הסיבה (המילה האחרונה) נשמרת. מילה אחת מספיקה: `tester`, ‏`gift`, ‏`support`.
2. **הארכה:** אותה פקודה, עם תאריך סיום חדש.
3. **סיום מיידי:**
   ```sql
   select public.set_household_plan('<household-id>', 'free', null, 'ended');
   ```
   - בלי `ends_at` אין צורך בצעד הזה: הבית חוזר לחינמי לבד בתאריך.
   - שום דבר לא נמחק. מה שמעבר למגבלה ממשיך לעבוד, ורק הוספה חדשה נחסמת.
4. **שינוי מגבלה של מנוי** (החלטה מוצרית של הבעלים בלבד):
   ```sql
   update public.plan_limits set value = 40 where tier = 'plus' and key = 'sms_per_month';
   ```
   - `NULL` הוא בלי הגבלה.
   - **באותו יום** מעדכנים את הטבלה ב-[`plans.md`](../plans.md) ב-PR.
   - חל מיד על כל הבתים במנוי הזה.

## איך יודעים שזה עבד

```sql
select tier, ends_at, reason, changed_at from public.household_plans where household_id = '<household-id>';
select at, meta from public.security_events
 where event = 'plan_changed' and meta->>'household' = '<household-id>' order by at desc limit 5;
```

- באפליקציה, מי שבבית רואה ב-`/plan` (מעמוד החשבון) את המנוי החדש, בטעינה הבאה של העמוד.

## כשמשהו משתבש

| מה רואים | מה עושים |
|---|---|
| `permission denied for function set_household_plan` | הפקודה רצה לא כ-postgres. מריצים ב-SQL Editor של Supabase |
| `no such household` | המזהה שגוי. מוצאים אותו שוב, בשאילתה למעלה |
| המשתמש עדיין רואה "חינמי" | הוא עובד בבית אחר מזה ששודרג (בורר הבתים בעמוד "בני הבית"), או ש-`ends_at` כבר עבר |
| בית שירד ל-free ויש בו יותר מהמגבלה | זה צפוי: מה שקיים נשאר. רק הוספה חדשה נחסמת |

## קשור
- [`plans.md`](../plans.md), [`account-support.md`](account-support.md),
  [`database-migrations.md`](database-migrations.md)
