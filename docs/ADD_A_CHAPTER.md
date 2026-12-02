# Families' own school material

Nothing school-specific is built into the app for everyone: new children start with plain subjects
(Mathematics, English, Science, Social Studies, Second Language) and generic paper layouts (practice,
a 25-mark unit test, an 80-mark exam). Each family uploads their own, in Parent → Add your school's material:

- **A chapter**: textbook pages (photos or PDF) → a question bank for worksheets (below).
- **A sample paper**: one school test paper → that subject's paper format (sections, headings, marks).
- **Portions / syllabus**: a portions list or contents page → subjects and chapters, marked in portion,
  and a fresh plan.

The owner family's own material (Raaga's school chapters, portions list and paper formats) lives in
`src/data/packs/` and is added to a child's own data only for the owner account (ADMIN_EMAILS) or a
child who already used it, once (`importSchoolPack`). Other families never see it.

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
| `BLOB_READ_WRITE_TOKEN` | Added automatically when a Vercel Blob store is connected to the project. Lets phone photos be read back, so diagrams are cut out of them. Without it, phone photos go to Anthropic file storage and diagrams are described in words. |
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

## Diagrams

For diagram questions Claude returns which photo the diagram is in, its box, and the boxes of the
printed label words it asks about (all in thousandths of the photo). `src/lib/diagram.ts` cuts the
diagram out, covers those words and prints 1, 2, 3… instead. The image is stored on the device
(`img:<id>`, synced like drawings for signed-in families). "Add diagrams to: <chapter>" adds diagram
questions to a chapter saved earlier, replacing ones that only had a description.
