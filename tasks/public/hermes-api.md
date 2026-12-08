# FiqStudio Task Manager API (for the Hermes agent)

Base URL: `https://fiqstudio-task.wafiq-ggle.workers.dev`

## Sign in

Send this header on every request:

```
Authorization: Bearer $FIQSTUDIO_TASK_TOKEN
```

Keep the token in `~/.hermes/.env` as `FIQSTUDIO_TASK_TOKEN`. Never print it or send it in chat.
You act as **Hermes** with the Manager role: you can read and change clients, projects and tasks,
but not staff accounts. Everything you save is marked `updatedBy: "Hermes"`.

Check the token: `GET /api/me` returns `{"user":{"id":"hermes","name":"Hermes","role":"manager",...}}`.
`401` means the token is wrong or not set on the server.

## Endpoints

| Method | Path | What it does |
|---|---|---|
| GET | `/api/docs/tasks` | All tasks: `{"data":[{...task, "id":"..."}]}` |
| GET | `/api/docs/projects` | All projects |
| GET | `/api/docs/clients` | All clients |
| PUT | `/api/docs/{tasks\|projects\|clients}/{id}` | Create or **replace** one item (JSON body) |
| DELETE | `/api/docs/{tasks\|projects\|clients}/{id}` | Delete one item |

- `PUT` replaces the whole item. To change one field: GET the list, take the item, change the field, PUT the whole item back. Never PUT a partial item, or the other fields are lost.
- New id: any unique text, letters/digits/`_.-`, e.g. `h` + current time in base 36 (`hlx3k9a2`).
- Delete only when the owner (Fiq) asks for it in so many words.
- Body limit is small: keep text fields short.

## Task

```json
{
  "title": "Bina halaman tempahan",
  "projectId": "p1",
  "status": "todo",
  "priority": "High",
  "assignee": "Fiq",
  "due": "2026-12-10",
  "createdAt": "2026-12-07T05:00:00.000Z",
  "updatedAt": "2026-12-07T05:00:00.000Z"
}
```

- `status`: `todo` (To Do), `prog` (In Progress), `rev` (Review), `hold` (On Hold), `done` (Completed)
- `priority`: `High`, `Medium`, `Low`
- `due`: date `YYYY-MM-DD` (Malaysia time)
- `projectId`: an `id` from `/api/docs/projects`, or `""` for no project
- `assignee`: a person's name, e.g. `Fiq`, or `Hermes` for work you do yourself
- Set `createdAt` (ISO time) when you create a task and `updatedAt` every time you change one, so it shows in Recent activity

## Project

```json
{ "name": "Website Kedai Kek Ana", "clientId": "c1", "stage": 2, "progress": 60, "due": "2026-12-20", "url": "https://kedaikekana.my/", "createdAt": "..." }
```

- `stage`: `0` Discovery, `1` Design, `2` Development, `3` Review, `4` Launched
- `progress`: 0 to 100
- `url`: the project's website (optional). The project page then shows a live preview of it on desktop and phone

## Client

```json
{ "name": "Kedai Kek Ana", "industry": "Bakery", "contact": "Ana", "email": "", "phone": "", "website": "kedaikekana.my" }
```

## Examples

```bash
H="Authorization: Bearer $FIQSTUDIO_TASK_TOKEN"; B=https://fiqstudio-task.wafiq-ggle.workers.dev

# Open tasks due today or late
curl -s -H "$H" $B/api/docs/tasks | jq --arg d "$(TZ=Asia/Kuala_Lumpur date +%F)" '[.data[] | select(.status != "done" and .due <= $d)]'

# New task
curl -s -X PUT -H "$H" -H "Content-Type: application/json" $B/api/docs/tasks/h$(date +%s) \
  -d '{"title":"Semak SEO laman","projectId":"","status":"todo","priority":"Medium","assignee":"Fiq","due":"2026-12-10","createdAt":"'"$(date -u +%FT%TZ)"'"}'

# Mark a task done: GET it, change status, PUT it back whole
curl -s -H "$H" $B/api/docs/tasks | jq '.data[] | select(.id=="t1") | del(.id) | .status="done" | .updatedAt=(now|todate)' \
  | curl -s -X PUT -H "$H" -H "Content-Type: application/json" $B/api/docs/tasks/t1 -d @-
```
