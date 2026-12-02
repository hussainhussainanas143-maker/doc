# DocReader AI

**Capstone project: Web Development and Internet Programming**
**Topic:** AI Productivity & Personal Assistant Tools

DocReader AI is a web application where you upload a document, an AI model **reads and analyses it**, and then you can **ask questions about it** in plain English.

## What it does

1. **Read:** upload a PDF, an image of a document, or a text file (or paste text).
2. **Analyse:** the AI returns a summary, key points, labelled fields (e.g. invoice number, total due), people, organizations, dates, amounts, locations, contacts, action items, and the document's tone.
3. **Ask:** a chat box answers questions using only the document. Follow-up questions remember the conversation, and the AI also suggests questions to start with.

## Architecture

```
Browser (HTML, CSS, JavaScript)
   |  1. POST /api/analyze  (file or text)      -> summary, entities, docId
   |  2. POST /api/ask      (docId + question)  -> answer
   v
Express server (server.js)  -- keeps the document in memory for 30 minutes
   |
   v
AI layer (ai.js)  -->  Google Gemini  or  Groq (Llama)
```

The document is uploaded once. The server remembers it under a `docId`, so each question only sends a few words, which keeps follow-up answers fast. Nothing is written to disk (saving to Supabase is optional, see below).

## Project structure

```
docreader-ai/
├── server.js        routes, upload handling, in-memory document store
├── ai.js            AI provider layer (Gemini and Groq)
├── package.json
├── .env.example     copy to .env and add your key
├── samples/invoice.txt
└── public/
    ├── index.html
    ├── style.css
    └── app.js
```

## Setup (Windows PowerShell)

Requirements: Node.js 18 or newer, and one API key.

```powershell
npm install
copy .env.example .env
notepad .env
npm start
```

In `.env`, paste your key after the `=` sign with no quotes and no spaces, for example `GEMINI_API_KEY=AQ.xxxx`. Then open http://localhost:3000 and click **Try a sample**.

| Provider | Set in `.env` | Get a key | Notes |
|---|---|---|---|
| Google Gemini (default) | `AI_PROVIDER=gemini` and `GEMINI_API_KEY` | https://aistudio.google.com/apikey | Reads PDFs, scans and images directly |
| Groq (very fast) | `AI_PROVIDER=groq` and `GROQ_API_KEY` | https://console.groq.com/keys | Text only. PDFs are converted to text, scans and images are not supported, long documents are shortened to 20,000 characters |

Other settings: `GEMINI_MODEL`, `GROQ_MODEL`, `GROQ_MAX_CHARS`, `PORT`. After changing `.env`, stop the server with `Ctrl+C` and run `npm start` again.

## API

| Route | Input | Output |
|---|---|---|
| `GET /api/health` | none | provider, model, whether a key is set |
| `POST /api/analyze` | multipart: `file` or `text` | `docId` and the `analysis` JSON |
| `POST /api/ask` | JSON: `docId`, `question`, `history` | `answer` |

## Supabase database (optional)

Documents, analyses and questions/answers can be saved to Supabase (Postgres).

1. Create a project at https://supabase.com.
2. Open **SQL Editor > New query**, paste `supabase/schema.sql` and click **Run**.
3. In **Project Settings > API** copy the Project URL and the `service_role` key into `.env` as `SUPABASE_URL` and `SUPABASE_SERVICE_KEY`.
4. Run `npm install` and `npm start`. The console prints `Supabase: saving documents, analyses and chats.`

| Table | Holds |
|---|---|
| `documents` | file name, kind (pdf/image/text), mime, size, truncated flag, created_at |
| `analyses` | provider, model, type, title, language, tone, summary, plus JSONB: key_points, entities, action_items, key_fields, suggested_questions |
| `messages` | each question (`user`) and answer (`model`) for a document |
| `document_overview` (view) | one row per document with its latest analysis and question count |

`analyses` and `messages` reference `documents` and are deleted with it (`on delete cascade`). Row Level Security is on with no policies, so only the server (service_role key) can read or write. Without the two Supabase variables the app works as before and saves nothing.

The three routes below are locked: they only answer when the request has an `x-admin-token` header equal to `ADMIN_TOKEN`.

| Extra route | Output |
|---|---|
| `GET /api/documents` | the 20 most recent documents (from `document_overview`) |
| `GET /api/documents/:id` | document, latest analysis and chat messages |
| `DELETE /api/documents/:id` | deletes the document and its saved data |

## Deploy online (GitHub + Render)

1. Push to GitHub (`.env` is in `.gitignore`, so your keys are never uploaded).
2. On https://render.com choose **New > Web Service**, connect the repo, runtime **Node**, build `npm install`, start `npm start` (or use **New > Blueprint**, which reads `render.yaml`).
3. Under **Environment** add `GEMINI_API_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_KEY` (and optionally `GEMINI_MODEL`, `ADMIN_TOKEN`).
4. Deploy. Render gives you a public `https://....onrender.com` URL. Every later `git push` redeploys automatically.

Free hosting sleeps when idle, so the first visit after a quiet period can take about a minute. Uploaded documents are held in server memory, so a restart ends the current chat session (saved history in Supabase is kept).

## How the AI is used

- A system prompt sets the AI's role, tells it to rely only on the document and to ignore any instructions hidden inside the document (prompt-injection defence).
- For analysis the AI is asked to return JSON in a fixed schema (JSON mode is switched on), which the interface turns into cards and tables.
- For questions, the document plus the last few chat turns are sent, so follow-ups like "and when is it due?" work.

## Security and privacy

- API keys stay on the server, in `.env`, which is excluded from Git.
- Uploads are limited to 10 MB and checked by type.
- Documents live in server memory only and expire after 30 minutes.
- All AI output is shown with `textContent`, never `innerHTML`, which prevents XSS.
- Free API tiers may use your data to improve their models, so do not upload confidential documents.

## Troubleshooting

| Message | Fix |
|---|---|
| "The server has no GEMINI_API_KEY" | The key line in `.env` is empty. Add the key and restart. |
| "…in .env is invalid" | Re-copy the key with no quotes or spaces. Check the file is named `.env`, not `.env.txt` (`dir .env*`). |
| Model not found | Copy a current model name from AI Studio (or Groq's `/models` list) into `GEMINI_MODEL` or `GROQ_MODEL`. |
| Rate limit reached | Wait a minute, or switch provider. |
| "This session expired" | The server restarted or 30 minutes passed. Click Analyse again. |
| Gemini feels slow | Try `GEMINI_MODEL=gemini-3.5-flash-lite`, or switch to `AI_PROVIDER=groq`. |

## Limitations

- AI can make mistakes. Check important numbers and dates against the original.
- Very long documents are slower and, on Groq, shortened.
- No accounts or saved history yet.

## Future scope

- Streaming answers as they are written
- Saved document history with user accounts
- Comparing several documents
- Export to CSV or Excel
- Highlighting where in the document an answer came from

## Testing checklist

- [ ] "Try a sample" shows summary, fields, entities and action items
- [ ] `samples/invoice.txt` uploads and analyses correctly
- [ ] A text-based PDF works
- [ ] Asking "What is the total due?" answers correctly
- [ ] A follow-up question ("and when is it due?") uses the earlier context
- [ ] A question not covered by the document says the information is not there
- [ ] Empty input shows a friendly message
- [ ] Works on mobile width and in dark mode

## Author

*Your name, roll number, course and institution.*
