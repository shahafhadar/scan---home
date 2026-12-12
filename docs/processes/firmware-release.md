# שחרור קושחה (OTA)

**מתי:** קושחה חדשה צריכה להגיע למכשירים.
**מי:**
- **חתימה והעלאה:** הבעלים בלבד. המפתח ב-`~/.scancart-signing` לא יוצא מהמק, ואף
  אחד אחר לא קורא אותו.
- **פרסום ב-dev:** Claude או הבעלים.
- **פרסום ב-production:** הבעלים בלבד.

ההסבר המלא: [`firmware-ota.md`](../firmware-ota.md).

## לפני שמתחילים

- **הגרסה עולה בכל שחרור:** `FIRMWARE_VERSION` ב-`firmware/src/platform/config.h`.
  **מספר גרסה שכבר שוחרר לא חוזר לעולם,** גם אם היא סומנה yanked.
- הקוד של הגרסה מוזג ל-`develop`, וה-CI ירוק.
- `firmware/src/local_config.h` מכוון לשרת הנכון. ‏`./dev.sh` כותב אותו, וברירת המחדל
  היא ה-preview של develop. **הוא חל רק על builds של פיתוח.** ‏`production` לא קורא
  אותו בכלל: השרת שלו הוא זה שב-`config.h`, והבנייה מדפיסה אותו
  ("production build for …"). ‏`ota-release.sh` מסרב לשרת ה-placeholder (`.example`).
- **אימג' לא מעביר מכשיר לשרת אחר.** מכשיר בודק שה-`host` בתווית שווה לשלו, ולכן
  שחרור ל-dev לא יגיע למכשיר של production, וההפך.

## צעדים

1. **הבעלים,** מ-`develop` מעודכן:
   ```bash
   firmware/tools/ota-release.sh usb
   ```
   הסקריפט בונה את התמונה, בודק את התווית מול `config.h`, חותם, מאמת ומעלה. הגרסה
   עולה כ-**draft** (‏rollout 0%) ומחזירה `id`.
2. **פרסום ב-dev,** עם ה-`id` מהשלב הקודם:
   ```sql
   update public.firmware_releases set rollout_percent = 100
    where id = '<id>' and version = '<version>';
   ```
   ב-production מתחילים ב-10, מחכים, ורק אחר כך 100.
3. **מעקב:** מכשיר מקוון מוריד את הגרסה תוך 1–3 דקות, אחרי 2 דקות בלי סריקה.
   ```sql
   select firmware_version, ota_state, ota_target_version, ota_rejected_version, ota_error, last_seen_at
     from public.devices where firmware_version is not null order by last_seen_at desc;
   ```

## איך יודעים שזה עבד

- `firmware_version` בשורת המכשיר מציג את הגרסה החדשה, ו-`ota_state = 'idle'`.
- בלוג הלוח: `confirmed` אחרי probation (5 דקות ו-3 שיחות עם השרת).
- סורק מחובר וסריקה מגיעה לרשימה.

## כשמשהו משתבש

| מה רואים | מה עושים |
|---|---|
| `ota_rejected_version` = הגרסה | המכשיר חזר לגרסה הקודמת, ולא יתקין אותה שוב. מתקנים ומשחררים גרסה גבוהה יותר |
| `ota_error` עם `signature` או `sha256` | התמונה בשרת לא תואמת. לא מפרסמים. בודקים את ההעלאה |
| גרסה עובדת עם באג | `update public.firmware_releases set yanked = true where id = '…'`. **לא מוחקים גרסאות** |
| מכשיר לא מוריד | בודקים `last_seen_at`. מכשיר שלא מדווח לא יקבל עדכון. ראו [`board-bench.md`](board-bench.md) |

## קשור
- [`firmware-ota.md`](../firmware-ota.md), [`board-bench.md`](board-bench.md)
