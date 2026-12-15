# טיפול בחשבונות: השעיה, שחזור, ניתוק

**מתי:** משתמש מדווח שאיבד גישה, חשבון צריך השעיה או החזרה, או שיש חשד לגניבת סשן.
**מי:** הבעלים, ב-Supabase SQL Editor של הפרויקט המתאים (רץ כ-postgres). Claude
לא מבצע את הפעולות האלה על חשבונות אמיתיים בלי אישור מפורש לכל חשבון.

ההסבר המלא: [`auth-hardening.md`](../auth-hardening.md).

## לפני שמתחילים

- מזהים את החשבון לפי ה-`user_id`, מ-Authentication ← Users.
- **לא מעתיקים** מייל, טלפון או קודים לצ'אט, לטיקט או ללוג.

## השעיה והחזרה

```sql
select public.set_account_status('<user-id>', 'suspended');   -- גם: 'disabled', 'deleted'
select public.set_account_status('<user-id>', 'active');      -- החזרה
```

- **השעיה** מוחקת מיד את כל הסשנים של החשבון, בכל המכשירים. מאותו רגע כל בקשה
  נחסמת. אם ה-hook מופעל, החשבון גם לא יקבל token חדש.
- **החזרה** לא מחזירה את הסשנים הישנים. המשתמש נכנס שוב עם קוד.

## ניתוק מכל המכשירים (חשד לסשן גנוב)

```sql
select public.revoke_user_sessions('<user-id>');
```

כל המכשירים מתנתקים מיד. מכאן, כל כניסה חדשה דורשת קוד למייל או לטלפון של החשבון.

## משתמש שאיבד גישה

1. **יש לו את המייל או את הטלפון:** נכנס עם הקוד, ואין מה לעשות. כדאי להמליץ לו
   להוסיף בעמוד החשבון את הדרך השנייה.
2. **החליף מספר טלפון, ואין לו מייל בחשבון:** **אין שחזור אוטומטי.** מאמתים בעלות
   מחוץ למערכת: מי הזמין, מתי, אילו מכשירים יש לו (לפי serial). ואז, ב-Authentication
   ← Users ← המשתמש, מעדכנים את הטלפון. השינוי נרשם ב-`security_events` (‏`phone_changed`).
3. **חשבון שנמחק ומבקש לחזור:** ‏`set_account_status('<user-id>', 'active')` מחזיר את
   כל הנתונים שלו.

## איך יודעים שזה עבד

```sql
select event, at, meta from public.security_events
 where user_id = '<user-id>' order by at desc limit 10;
select count(*) from auth.sessions where user_id = '<user-id>';   -- 0 אחרי השעיה או ניתוק
```

## קשור
- [`auth-hardening.md`](../auth-hardening.md), [`environments.md`](environments.md)
