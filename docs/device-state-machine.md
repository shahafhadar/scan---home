# State Machine של המכשיר

הלוח מנוהל על ידי שלושה state machines שונים, בשכבות שונות. הם קיימים בקוד
כבר — המסמך הזה רק מתעד אותם, לא מוסיף state חדש.

## 1. מכונת המצבים הראשית (`firmware/src/main.cpp`)

```cpp
enum class State { Boot, Portal, Connecting, SyncTime, Registering, WaitingToPair, Ready };
```

```
Boot
  │  hasCredentials()? ──no──► Portal ──submit──► Connecting
  │                                                   │
  └──yes──► Connecting ◄── (WiFi נפל, מכל מצב) ──────────│ WiFi ok
               │ WiFi fail: ממשיך לנסות (backoff), פרטים נשמרים │
               ▼                                      ▼
            SyncTime ──NTP fail──► נשאר ב-SyncTime (retry עם backoff)
               │ NTP ok
               ▼
           Registering ──שרת לא זמין──► נשאר (retry)
               │ נרשם, לא משויך
               ▼
         WaitingToPair ──claim-status הצליח──► Ready
               │
               ▼
             Ready ──heartbeat/flushQueue/handleCommand בלולאה──
```

- **Portal**: `Provisioning::startPortal()`, כלומר SoftAP ו-captive portal. הזרימה
  המלאה ב-`docs/architecture.md`. ה-portal פעיל גם ב-Safe Mode, כדי שאפשר יהיה לתקן
  את המכשיר מרחוק.
- **נפילת WiFi (מאז 1.5.0):** פרטי רשת שכבר עבדו **לא נמחקים**, ודף ההגדרה **לא נפתח
  לבד**. המכשיר ממשיך לנסות עם backoff (עד דקה בין ניסיונות). הסיבה: אתחול ראוטר או
  הפסקת חשמל הם המקרה הנפוץ, והם פתחו רשת לא מוגנת לכל מי שבסביבה.
  - פרטים חדשים שנכשלו 3 פעמים (כנראה סיסמה שגויה) כן פותחים את הדף. הפרטים נשמרים,
    והמכשיר ממשיך לנסות אותם.
  - הלוגיקה ב-`firmware/src/core/Resilience.cpp`.
- **WiFi שנפל ב-SyncTime, ב-Registering או ב-WaitingToPair** מחזיר ל-Connecting.
- **התאוששות (מאז 1.5.0):** המכשיר מבצע אתחול מתוכנן כשמתקיים אחד מהשניים:
  - הזיכרון נשאר קצר 5 דקות (פחות מ-20KB פנויים, או בלוק מקסימלי קטן מ-12KB).
  - ה-WiFi מחובר והשרת שותק 30 דקות. ההמתנה מוכפלת אחרי כל אתחול כזה ברצף, עד 8 שעות.
  - לא בזמן probation של עדכון. אתחול כזה לא נספר ל-Safe Mode.
- **Safe Mode:** אתחול נחשב בריא אחרי 2 דקות ריצה, גם בלי שיוך ובלי רשת. מכשיר
  שנמצא ב-Safe Mode ובריא 30 דקות מנסה אתחול רגיל.
- **WaitingToPair → Ready**: `Uplink::checkClaimed()` נבדק כל `CLAIM_POLL_INTERVAL_MS`.
- כל מעבר state נשמר דרך `Feedback::setState(...)` כך שהנורית משקפת את
  המצב תמיד (ראה טבלה למטה).

## 2. מצב ה-Provisioning portal (`firmware/src/device/Provisioning.h`)

```cpp
enum class Progress {
  WaitingForInput, Connecting, WifiFailed, SyncingTime,
  Registering, ServerFailed, WaitingToPair, Paired,
};
```

זה המצב שהעמוד בטלפון (`/progress`) מציג בזמן אמת דרך `GET /status`
(polling כל 1.5 שניות) — עדכון לייב בזמן שהלוח מתחבר, בלי לדרוש רענון.
`WifiFailed`/`ServerFailed` הם ה"ענפי שגיאה" שחוזרים ל-`WaitingForInput`
(כפתור "נסה שוב" ב-`handleRetry`).

## 3. חיווי LED/באזר (`firmware/src/hmi/Feedback.h`)

| מצב | צבע | דפוס |
|---|---|---|
| `Booting` | אפור | קבוע |
| `Provisioning` | כחול | נושם (breathing) |
| `Connecting` | כחול | נושם |
| `WaitingToPair` | סגול | נושם איטי |
| `Ready` | ירוק | קבוע |
| `Queued` | כתום | קבוע — סריקות נשמרות מקומית |
| `Error` | אדום | קבוע |
| `Updating` | מגנטה | נושם |
| **Locate (overlay)** | **לבן** | **סטרובו מהיר (120ms)**, על גבי כל מצב אחר, ל-4 שניות |

ה-overlay של Locate (`Feedback::flashLocate()`) לא משנה את ה-state —
בתום החלון הוא חוזר בדיוק למצב שהיה לפני כן.

## כפתור BOOT (`firmware/src/main.cpp`)

| לחיצה | פעולה |
|---|---|
| קצרה (50ms–2s) | פותחת את דף ההגדרה ל-10 דקות, להחלפת רשת (מאז 1.5.0) |
| 3–8 שניות (בבנייה עם BLE) | צימוד סורק Bluetooth |
| ממושכת (10,000ms, `FACTORY_RESET_HOLD_MS`) | איפוס לברירת מחדל: `Provisioning::clearCredentials()` ו-`DeviceIdentity::factoryReset()`. המפתח נשמר מאז 1.4.0 (`device-cards.md`) |

הכפתור נבדק בכל `pump()` — כלומר גם בזמן שהלוח "תפוס" (מחבר רשת/מסנכרן
שעון), לא רק כשהוא ב-Ready. זו דרישת עיצוב מכוונת (ראו ההערה בקוד).

## פקודות מרחוק — מה קורה בלוח (`handleCommand`, PR `feat/device-firmware-commands`)

| פקודה | מה קורה בלוח | מתאפס? | יכולה לדווח `done`? |
|---|---|---|---|
| `locate` | `Feedback::flashLocate()` | לא | כן — ה-ack נשלח בפעימה הבאה |
| `reboot` | `ESP.restart()` מיידי | כן | לא — אין פעימה נוספת לפני האתחול |
| `factory_reset` | `clearCredentials()` + `factoryReset()` + restart | כן | לא |
| `reprovision` | `clearCredentials()` + restart (שומר זהות) | כן | לא |

## מה נותר כ"לא ממומש"

- אין state ייעודי ל-`FirmwareUpdating`/`Error` כ-state נפרד במכונה הראשית —
  OTA (`Ota::tick()`) רץ "מתחת" ל-state הנוכחי, לא כ-state משלו. ה-LED
  מראה `Updating` אבל ה-state machine הראשית לא יודעת על זה ישירות.
- אין ack לפקודות שמאפסות את הלוח (ראה טבלה) — מתועד כמגבלה מכוונת, לא באג.
