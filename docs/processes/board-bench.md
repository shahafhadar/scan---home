# עבודה עם הלוח

**מתי:** צריבה בכבל, הקלטת לוג, מדידות, או לוח שלא מגיב.
**מי:** כל מי שהלוח מחובר למחשב שלו.

## שני השקעים של ה-DevKitC-1

- **UART** (‏`/dev/cu.usbmodem…`): צריבה ולוג.
- **USB:** שייך לסורק בבנייה `usb`, ולא מוציא ממנו לוג.

מוצאים את השקע עם `ls /dev/cu.usb*`.

## צריבה בכבל

```bash
cd firmware
./dev.sh flash usb                                   # בונה, כותב local_config.h, וצורב
# או ישירות:
./.venv-pio/bin/pio run -e usb -t upload --upload-port /dev/cu.usbmodem…
```

- צריבה בכבל **לא** מחליפה שחרור. גרסה שמיועדת למכשירים בבית עוברת ב-OTA
  ([`firmware-release.md`](firmware-release.md)).
- צריבה שומרת את NVS, כלומר את המפתח, ה-WiFi והסורק המשויך.

## הקלטת לוג

```bash
firmware/.venv-pio/bin/python firmware/tools/serial-log.py /dev/cu.usbmodem… 3600 board.log
```

- כל שורה מקבלת חותמת זמן של המחשב, כדי שאפשר להצליב עם השרת (`last_seen_at`).
- אם הלוח מתאפס או מתנתק, ההקלטה מתחברת מחדש בעצמה.
- לסינון: `grep -a -E "\[(WARN|ERROR)|\[power|\[ble|\[ota" board.log`.

## מדידה

- **צריכה בתוכנה:** שורת `[power]` כל 5 דקות. היא מציגה עומס על כל ליבה, זמן HTTPS,
  זמן האזנה של הבלוטוס, ומצב הזיכרון. אין מד זרם, ולכן כל הערכה ב-mA לפי ה-datasheet
  מסומנת כהערכה.
- **שידור של סורק BLE:** בונים את `blescan` עם `-DBLESCAN_TIMING_ONLY`, והוא מדפיס שורות
  `advert timing:`. ראו `firmware/tools/blescan/main.cpp`.
- **אחרי מדידה מחזירים את קושחת המוצר.**

## לוח שלא מגיב

1. **בשרת** (קריאה בלבד):
   ```sql
   select firmware_version, last_seen_at, now() - last_seen_at as ago,
          uptime_seconds, boot_count, free_heap, min_heap
     from public.devices where firmware_version <> 'fake' order by last_seen_at desc;
   ```
   - `boot_count` לא עלה, והדיווח נעצם באמצע ריצה: תקיעה, או ניתוק חשמל.
   - `min_heap` נמוך מאוד לפני שהדיווחים נעצרו מעיד על זיכרון שנגמר. מאז 1.5.0 המכשיר
     מאתחל את עצמו במקרה כזה, ואת זה רואים בלוג (`[recover]`).
2. **בלוח:** בודקים את ה-LED ואת החשמל.
3. **מחברים את ה-UART למחשב** ומפעילים הקלטה, ואז מנתקים ומחברים את החשמל של הלוח.
   ההקלטה צריכה לרוץ עד שהבעיה חוזרת, כי היא תופסת את מה שקרה לפני התקיעה.
4. אם הבעיה חוזרת, הלוג וה-`[power]` האחרונים לפני השתיקה נכנסים ל-issue או ל-PR.

## להעביר את הלוח לרשת אחרת

לחיצה קצרה על BOOT (פחות משתי שניות) פותחת את דף ההגדרה, `ScanCart-XXXX`, ל-10 דקות.
בוחרים בו את הרשת החדשה. בלי הלחיצה הדף לא נפתח לבד גם כשה-WiFi נופל: המכשיר ממשיך
לנסות את הרשת שעבדה (מאז 1.5.0).

## איפוס יצרן

- החזקת BOOT 10 שניות.
- מוחק: WiFi, תור, וסורק משויך.
- **שומר את המפתח** (מאז 1.4.0) ומודיע לשרת לשכוח את הבית.
- הכרטיס שבקופסה משייך את המכשיר מחדש.

## קשור
- [`hardware-setup.md`](../hardware-setup.md), [`hardware/one-device/`](../hardware/one-device/README.md),
  [`error-matrix.md`](../error-matrix.md)
