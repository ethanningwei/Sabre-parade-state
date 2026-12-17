# Parade-only mode

The user, 2026-12-16: the full Sabre app is shelved for now (too much friction with current workflows), and only v1's parade state is wanted, as a Telegram Mini App. Attendance lives in the database, not the Google Sheets. Nothing else is deleted.

**Status:** built 2026-12-16, off by default. On in the test copy (`whereabouts`) since 2026-12-16, whose attendance was imported from the Sheet on 2026-12-17. Not on `main`: the user wants it tested first, so do not push `main` until they say so.

## What it does
`FEATURE_PARADE_ONLY=1` is a mode over all the other flags:
- Every other `FEATURE_*` reads as off (`isEnabled`, `lib/flags.ts`): the Mini App's screens and actions, the evening cron, claims, and projection, so v1's attendance is editable again.
- `/tg` and every old `/tg/…` address only sign in and open v1 (`components/tg/parade-only-entry.tsx`, `POST /api/parade/open`).
- The same bot (`WB_BOT_TOKEN`) answers `/start`, `/parade` and `/whoami` only (`lib/wb/telegram/parade-only-bot.ts`), and it posts the parade state instead of `TELEGRAM_BOT_TOKEN`'s.
- The coy's phase still applies, so a ROT parade state prints in ROT.
- Stay-outs end by themselves (the user, 2026-12-17): an `OTHERS` whose whole reason is STAYOUT, STAY OUT or similar is marked present at 0600 the morning after it was saved, or at its end if one was typed. It happens when the parade state is next read (`lib/wb/parade-stayouts.ts`), and the history keeps it. "STAYOUT TILL 201226" isn't touched: put the end in the date fields instead.
- The one-tap **Back** button on overdue men is off for now (the user, 2026-12-17). Anyone else whose MC, leave or course has ended is still an issue to fix: tap him, then Present or a new end date.

## Who can do what
| | How we know | Can |
|---|---|---|
| ASA | `WB_ADMIN_TELEGRAM_IDS` | everything in v1 |
| GC | in a `PARADE_GROUP_IDS` Telegram group | edit any platoon, Extra/RF/SOL, generate, send; not the roster, structure or settings |
| Anyone else | | refused |

- Telegram is asked (`getChatMember`) each time the Mini App opens. A session lasts 24 hours, so someone who leaves the group is out within a day. Make the bot an **admin** of the group: Telegram only promises an answer about other people then.
- If Telegram can't be asked, nobody but the ASAs gets in.
- Changes are recorded under the roster name if the Telegram account is linked to the roster, else `TELEGRAM NAME (@USERNAME)`. An ASA links accounts in **Admin › Telegram accounts** (`lib/wb/parade-accounts.ts`; accounts registered in the full app are linked already). Linking only names him, it gives no rights. What he did under his Telegram name moves to the new name, and back if unlinked; a name that already has history of its own is never renamed.
- **Admin › Recent changes** shows `audit_log` in words, newest first, with a search by name or camp (`lib/data/changes.ts`, `lib/change-text.ts`; a new audit action needs a line there). Who generated and sent a parade state is in History. Both screens are for ASAs, and only exist in this mode.
- Switching the mode on or off signs everyone out (`passwordTag`, `lib/session.ts`).
- With `APP_PASSWORD` set, the shared password still gives full access in a browser.

## Switching it on
1. Add the bot to the GC group as an admin, and send `/whoami@<bot>` there for the group's id.
2. On Vercel set `FEATURE_PARADE_ONLY=1` and `PARADE_GROUP_IDS=<id>` (comma-separated for several), check `WB_ADMIN_TELEGRAM_IDS` has every ASA, and redeploy.
3. `npm run wb:setup -- group` (the bot sees the group and is an admin), then `-- commands` and `-- menu`.
4. Check the chat and topic in Admin › Coy settings. The sending bot must be in that chat.

The database keeps whatever attendance it had: before a real cutover, import from the Sheet with `--with-absences` (README).

Importing into the test copy: `--with-absences` also copies the Sheet's Telegram chat, which is the real coy chat. Put the test group's id in the export's `telegramChatId` first. An import dates every stay-out to now, so one left over from last night stays out until the next 0600.

**Going back:** remove `FEATURE_PARADE_ONLY`, redeploy, then run `-- commands` and `-- menu` again. Attendance edited meanwhile isn't in the full app's timeline, so with projection on it would be reconciled against older records: check Admin › Projection first.
