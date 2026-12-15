# פתיחת PR ומיזוג

**מתי:** כל שינוי, כולל תיעוד ומיגרציות.
**מי:** כל אחד פותח PR. **רק הבעלים מאשר מיזוג.** Claude ממזג רק אחרי אישור
מפורש לאותו PR.

שינויים מגיעים ל-`develop` ול-`main` רק דרך PR עם CI ירוק. GitHub לא אוכף את זה
(אין branch protection), ולכן זו אחריות שלנו.

## צעדים

1. **ענף מ-`develop`:**
   ```bash
   git fetch origin && git checkout -b feat/short-name origin/develop
   ```
   שמות: `feat/…`, `fix/…`, `docs/…`, `chore/…`.
2. **בדיקות מקומיות, לפני push:**
   ```bash
   npm run typecheck && npm run lint && npm run build
   TEST_DATABASE_URL=postgres://postgres@localhost:5433/postgres npx vitest run
   firmware/run-tests.sh        # כשנגעתם בקושחה
   ```
   - בלי `TEST_DATABASE_URL`, בדיקות ה-DB **מדולגות בשקט**. הקמת ה-DB המקומי:
     [`database-migrations.md`](database-migrations.md#בסיס-נתונים-לבדיקות).
   - בניית קושחה, כשנגעתם בה: `firmware/.venv-pio/bin/pio run -e usb` (וגם `production`).
3. **Commits באנגלית.** מסבירים *למה* ולא רק *מה*. שינוי בקושחה מעלה את
   `FIRMWARE_VERSION` (ראו [`firmware-release.md`](firmware-release.md)).
4. **PR ל-`develop`:**
   ```bash
   git push -u origin HEAD
   gh pr create --base develop --title "…" --body-file pr.md
   ```
   - הגוף כולל **Summary** ו-**Test plan**.
   - מה שנבדק מסומן `[x]`. מה שלא נבדק נשאר `[ ]`, עם מי צריך לבדוק.
5. **CI:** ‏`Lint, typecheck, test, build` ו-`Firmware tests and build` חייבים לעבור.
   E2E כבוי כרגע (opt-in).
6. **מיזוג, אחרי אישור הבעלים:**
   ```bash
   gh pr merge <N> --merge
   ```
   **merge commit, לא squash:** כך PRs שבנויים זה על זה ממשיכים לעבוד.

## PRs שבנויים זה על זה

כש-PR ‏B יוצא מהענף של PR ‏A:
1. ממזגים קודם את A ל-`develop`.
2. מעבירים את B לבסיס `develop`: `gh pr edit <B> --base develop`.
3. מחכים ש-GitHub יחשב mergeable, וממזגים את B.

## שחרור ל-production

**ההשקה הראשונה** היא תהליך משלה: [`launch.md`](launch.md). מכאן והלאה:

- PR מ-`develop` ל-`main`, **רק בהחלטה מפורשת של הבעלים.**
- לפני: המיגרציות מוחלות על production, ומשתני הסביבה של Production מוגדרים
  (ראו [`environments.md`](environments.md)).
- אחרי: בודקים את Vercel Deployments, ואת `/api/health` על הדומיין.

## איך יודעים שזה עבד

- `gh pr view <N> --json state` מחזיר `MERGED`.
- ה-CI על `develop` אחרי המיזוג ירוק (`gh run list --branch develop`).

## כשמשהו משתבש

| מה רואים | מה עושים |
|---|---|
| CI נכשל על `develop` אחרי מיזוג | PR תיקון מיד. לא דוחפים ישירות. |
| `mergeable=UNKNOWN` | GitHub עדיין מחשב. מחכים כמה שניות ובודקים שוב. |
| קונפליקט | rebase או merge של `origin/develop` לתוך הענף, בדיקות מקומיות, push. |

## קשור
- [`ci-cd.md`](../ci-cd.md): הסביבות וה-workflows.
