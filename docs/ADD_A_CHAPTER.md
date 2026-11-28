# Add a chapter from photos

Parents can photograph (or upload a PDF of) a textbook chapter and a school question paper.
`api/generate-chapter.ts` sends them to Claude, which returns a question bank and the paper's
layout. The parent reviews the questions, then they are saved in the child's progress
(`customBanks`, `customPapers`) and appear on the Worksheets page.

## Vercel settings

| Variable | What it is |
|---|---|
| `ANTHROPIC_API_KEY` | Key from console.anthropic.com. Set a monthly spend limit there. |
| `GENERATOR_EMAILS` | Comma-separated parent emails allowed to make chapters. `ADMIN_EMAILS` also works. |
| `GENERATOR_PIN` | Optional, and only without Supabase. Leave it unset for no PIN (the Anthropic spend limit caps cost). |

Functions need up to 5 minutes (`maxDuration: 300`); Vercel's Fluid compute (on by default) allows this.

## Photos from the phone

The Add a chapter screen on the computer asks `api/snap.ts` for a pairing token (valid 2 hours, signed
with `SNAP_SECRET`, or a key derived from `ANTHROPIC_API_KEY`) and shows it as a QR code. The QR opens
`/snap?t=…`, a camera-only page that loads without sign-in or the rest of the app. Each photo is uploaded
to the owner's Anthropic file storage (24-hour expiry, at most 40 per pairing); the computer polls the
list and passes the files to Claude by id. They are deleted when the chapter is saved.

## How a chapter is made

1. Layout (if a paper was added): the paper's sections, headings, question kinds and marks.
2. Questions: two requests side by side, one for quick types (MCQ, fill, analogy, name, define, match),
   one for written types (reasons, differences, short/long, diagram study, case study), about three
   times as many as the paper needs, so new papers can be made without repeats.
3. The app checks every question and drops malformed ones; the parent removes any they don't want.

Photos are shrunk on the phone (about 1568 px, JPEG) to stay under Vercel's 4.5 MB request limit.
Nothing is stored on the server.
