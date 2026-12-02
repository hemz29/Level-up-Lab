// POST /api/generate-chapter: turns photos of textbook pages and a school question paper into
// a question bank and a paper layout, using Claude. Called in steps so each request stays short:
//   step "layout":    question-paper photos  -> the paper's layout (sections, question kinds, marks)
//   step "questions": chapter photos + layout -> questions for one group of question types
// Only the parents listed in GENERATOR_EMAILS (or ADMIN_EMAILS) can use it, so other families
// can't spend the owner's API credit. Photos are sent to Claude and not stored anywhere.
import Anthropic from '@anthropic-ai/sdk';
import { handle, requireGenerator, type Req, type Res } from './_lib.js';
import { isBlobId, readPhoto } from './_photos.js';

export const config = { maxDuration: 300 };

const MODEL = 'claude-opus-5-5';
const MAX_IMAGES = 24;

type Img = { media_type: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf'; data?: string; file_id?: string };
interface Body { step?: unknown; images?: unknown; sourceText?: unknown; subject?: unknown; layout?: unknown; types?: unknown; grade?: unknown }

const QTYPES = ['mcq', 'fill', 'analogy', 'name', 'define', 'match', 'reason', 'difference', 'short', 'long', 'passage', 'picture', 'stimulus'] as const;

function images(v: unknown): Img[] {
  if (!Array.isArray(v) || !v.length || v.length > MAX_IMAGES) throw Object.assign(new Error(`Send between 1 and ${MAX_IMAGES} photos`), { status: 400 });
  return v.map((x) => {
    const i = x as Partial<Img>;
    const ok = i && ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(i.media_type as string)
      && (typeof i.data === 'string' || (typeof i.file_id === 'string' && /^(file_[A-Za-z0-9_-]+|blob:snap\/[0-9a-f]{24}\/[\w.-]+)$/.test(i.file_id)));
    if (!ok) throw Object.assign(new Error('Bad photo'), { status: 400 });
    // photos sent from the phone are already in file storage; others come inline
    return typeof i.file_id === 'string' ? { media_type: i.media_type as Img['media_type'], file_id: i.file_id } : { media_type: i.media_type as Img['media_type'], data: i.data };
  });
}

/* ---------- JSON schemas (structured outputs: every object closed, every field required) ---------- */

const obj = (properties: Record<string, unknown>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const str = { type: 'string' };
const num = { type: 'number' };
const strs = { type: 'array', items: str };
const pageField = { type: 'array', items: { type: 'integer' }, description: 'printed page number(s) the fact comes from' };

const LAYOUT_SCHEMA = obj({
  subject: { ...str, description: 'subject printed on the paper, e.g. "Biology"' },
  paperTitle: { ...str, description: 'e.g. "Unit Test 2"' },
  grade: { type: 'integer' },
  minutes: { anyOf: [{ type: 'integer' }, { type: 'null' }] },
  totalMarks: num,
  numbering: { type: 'string', enum: ['number', 'roman', 'question'], description: '"number" if questions are numbered 1., 2., 3. with marks like (1x5=5) beside them; "roman" if headed I., II., III.; "question" if headed QUESTION 1, QUESTION 2' },
  instructions: strs,
  sections: {
    type: 'array',
    items: obj({
      title: { ...str, description: 'e.g. "Section A", or "" if the paper has no sections' },
      questions: {
        type: 'array',
        items: obj({
          kind: { type: 'string', enum: ['pick', 'match', 'table', 'picture', 'stimulus', 'passage'] },
          types: { type: 'array', items: { type: 'string', enum: [...QTYPES] }, description: 'for kind "pick": the question type(s) that fit; [] otherwise' },
          heading: { ...str, description: 'the instruction exactly as printed, e.g. "Fill in the blanks."' },
          count: { type: 'integer', description: 'items in this question (for passage/case study: number of case studies, usually 1; for picture: number of diagrams)' },
          marksEach: { ...num, description: 'marks per item (0.5 for 1/2); for passage and picture: marks per whole case study or diagram' },
        }),
      },
    }),
  },
  notes: { ...str, description: 'anything about the paper the layout could not capture (e.g. a diagram to draw); "" if none' },
});

const QUESTION_SCHEMA = {
  anyOf: [
    obj({ type: { const: 'mcq' }, q: str, options: { ...strs, description: 'exactly 4 options' }, correct: { type: 'integer', description: 'index 0-3 of the right option' }, page: pageField, topic: str }),
    obj({ type: { const: 'fill' }, q: { ...str, description: 'sentence with _____ for each blank' }, answer: str, page: pageField, topic: str }),
    obj({ type: { const: 'analogy' }, q: { ...str, description: 'e.g. "Oval : Chlamydomonas :: Cylindrical : _____"' }, answer: str, page: pageField, topic: str }),
    obj({ type: { const: 'name' }, q: str, answer: str, page: pageField, topic: str }),
    obj({ type: { const: 'define' }, term: str, answer: str, page: pageField, topic: str }),
    obj({ type: { const: 'match' }, q: str, left: str, right: str, pairs: { type: 'array', items: obj({ left: str, right: str }) }, page: pageField, topic: str }),
    obj({ type: { const: 'reason' }, q: str, answer: str, page: pageField, topic: str }),
    obj({ type: { const: 'difference' }, a: str, b: str, rows: { type: 'array', items: obj({ a: str, b: str }) }, page: pageField, topic: str }),
    obj({ type: { const: 'short' }, q: str, answer: str, marks: { type: 'integer', enum: [1, 2, 3] }, page: pageField, topic: str }),
    obj({ type: { const: 'long' }, q: str, answer: str, marks: { type: 'integer', enum: [4, 5] }, page: pageField, topic: str }),
    obj({ type: { const: 'passage' }, text: str, parts: { type: 'array', items: obj({ q: str, answer: str, marks: num }) }, page: pageField, topic: str }),
    obj({ type: { const: 'picture' }, scene: { ...str, description: 'what the diagram shows, for when no image can be shown; never names what the questions ask the student to identify' }, photo: { anyOf: [{ type: 'integer' }, { type: 'null' }], description: 'which photo (1 = the first image given) the diagram is in; null if none' }, box: { anyOf: [{ type: 'array', items: num }, { type: 'null' }], description: '[left, top, right, bottom] of the whole diagram in that photo, each 0–1000 (thousandths of the photo width/height)' }, labels: { type: 'array', items: obj({ n: { type: 'integer' }, box: { type: 'array', items: num } }), description: 'printed label words in the diagram that the questions ask about: n is the number the student sees instead (1, 2, …), box is where the printed word is, 0–1000 of the photo' }, parts: { type: 'array', items: obj({ q: str, answer: str, marks: num }) }, page: pageField, topic: str }),
    obj({ type: { const: 'stimulus' }, title: str, yLabel: str, bars: { type: 'array', items: obj({ label: str, value: num }) }, parts: { type: 'array', items: obj({ q: str, answer: str }) }, page: pageField, topic: str }),
  ],
};

const BANK_SCHEMA = obj({
  subject: str,
  chapterNumber: { anyOf: [{ type: 'integer' }, { type: 'null' }] },
  chapterTitle: str,
  pages: { ...str, description: 'page range covered, e.g. "pp. 112–126"' },
  questions: { type: 'array', items: QUESTION_SCHEMA },
});

const PORTIONS_SCHEMA = obj({
  subjects: { type: 'array', items: obj({
    name: { ...str, description: 'subject name as printed, e.g. "History & Civics"' },
    chapters: { type: 'array', items: obj({ number: { anyOf: [{ type: 'integer' }, { type: 'null' }] }, title: { ...str, description: 'chapter title as printed, without the number' } }) },
  }) },
});

const PORTIONS_PROMPT = `These photos show a school's portions list (the chapters for an exam) or a textbook contents page.
List every subject and, under it, every chapter it includes, in order, with the chapter number if one is printed.
- Copy subject and chapter names as printed (fix obvious spelling only).
- Leave out things that are not chapters: revision, tests, activities, projects, holidays, page numbers.
- If the photos show one textbook's contents page, that book is one subject.`;

/* ---------- prompts ---------- */

const LAYOUT_PROMPT = `These photos (or PDF) show a school question paper. Describe its layout so a computer can print new papers in exactly the same format.

- List every question in order, grouped into the paper's sections (use one section with title "" if there are none).
- kind "pick": a set of individual questions of one type, e.g. "Choose the correct answer/option" = types ["mcq"] (even if some of them are match-the-columns or assertion–reason questions with options), "Fill in the blanks" = ["fill"], "Complete the analogies" = ["analogy"], "Name the following" = ["name"], "Define" = ["define"], "Give reasons" = ["reason"], "Differentiate between" = ["difference"], "Answer briefly / in one sentence / short answers" = ["short"], "Answer in detail" = ["long"], "Read the passage and answer" = ["passage"].
- kind "match": match the following. kind "table": complete a two-column table. kind "picture": questions about a picture or diagram (labelling a diagram counts; count = number of diagrams, marksEach = marks per diagram). kind "passage": a case study or passage with questions (count = number of case studies, marksEach = marks per case study). kind "stimulus": questions about a bar chart or data.
- count = how many items that question has; marksEach = marks per item (for picture/passage, marks per whole picture).
- Copy each heading exactly as printed. Copy the general instructions at the top.
- Check that the marks add up to the paper's total.`;

function questionsPrompt(subject: string, layout: unknown, types: string[], grade: unknown) {
  return `These photos (or PDF pages) are pages from a Grade ${typeof grade === 'number' ? grade : ''} ${subject} textbook chapter. Write a question bank for this chapter that a school would use for unit tests and practice worksheets.

Write questions ONLY of these types: ${types.join(', ')}.
The school's paper looks like this (use it to match the style, wording of headings and marks):
${JSON.stringify(layout)}

Rules:
- Every question must be answerable from these pages. Use the chapter's own facts and terms; include the exercise questions printed in the chapter where they fit.
- Write about three times as many questions of each type as the paper needs, covering the whole chapter (every heading and sub-topic), so that new papers can be made many times without repeats.
- Answers are a teacher's answer key: correct, complete, and as short as a good Grade ${typeof grade === 'number' ? grade : ''} answer would be. Reasons and long answers give the key points a marker looks for.
- mcq: exactly 4 options, one clearly right, the others plausible. If the paper's multiple-choice questions include special forms (match-the-columns with coded options, assertion–reason), write about one in five of yours in those forms too, with each line of the question on its own line (use \n). fill and analogy: use _____ for each blank; analogies look like "Oval : Chlamydomonas :: Cylindrical : _____". passage: a short case study (3–5 sentences about a student or everyday situation) with questions about it, as in the paper. difference: if the paper asks differences on a basis such as "(Function)", put the basis in brackets at the end of b, e.g. b = "leucoplast (Function)", and make the first row about that basis. match: 5–6 pairs. difference: 2–3 rows comparing the two things. short: 1, 2 or 3 marks with matching detail. picture: use a real diagram from the chapter pages. Give photo (which image it is in, 1 = first), box (where the whole diagram is, in thousandths of that photo's width and height: [left, top, right, bottom]), and labels: for each printed label word you want the student to name, its number n (1, 2, 3…) and the box around that printed word, so the app can cover the word and print the number there, like a school paper. Make the boxes tight but complete. Ask about those numbered parts (e.g. "Label the parts 1 and 2", "Give one function of part 2"). Also write scene: a description used only if the image can't be shown, precise enough to picture it — but never name what the questions ask the student to identify or label (write "A cell with a thick outer layer and a large central space; part 1 points to the outer layer", not "a plant cell with the cell wall labelled 1"). Split its marks across its parts as the paper does. stimulus: only if the chapter has numbers that make a sensible bar chart.
- topic: a short tag for the fact being tested. Questions that would give each other's answers away must share the same topic.
- page: the printed page number(s) the answer comes from (look at the corners of each photo).
- Simple, clear English a Grade ${typeof grade === 'number' ? grade : ''} student understands. Never invent facts that are not on these pages.`;
}

/* ---------- the call ---------- */

/** Pull the JSON object out of a reply (tolerates a ```json fence or a sentence around it). */
function parseJson(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('no JSON');
  return JSON.parse(text.slice(start, end + 1));
}

/**
 * Ask Claude for JSON in a given shape. Small shapes use structured outputs (guaranteed to match);
 * the question bank's shape is too big for that (the API rejects its grammar), so it is described in
 * the prompt instead and the app checks every question it gets back.
 */
async function ask(content: Anthropic.Beta.BetaContentBlockParam[], schema: Record<string, unknown>, maxTokens: number, strict = true): Promise<unknown> {
  const client = new Anthropic();
  const run = async (useFormat: boolean) => {
    const body = useFormat ? content : [...content, { type: 'text' as const, text: `Reply with only one JSON object, no other text, matching this JSON Schema:\n${JSON.stringify(schema)}` }];
    const stream = client.beta.messages.stream({
      model: MODEL,
      max_tokens: maxTokens,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: useFormat ? { effort: 'medium', format: { type: 'json_schema', schema } } : { effort: 'medium' },
      messages: [{ role: 'user', content: body }],
    });
    return stream.finalMessage();
  };
  let msg: Anthropic.Beta.BetaMessage;
  try {
    msg = await run(strict);
  } catch (e) {
    // a shape too complex for structured outputs: fall back to describing it in the prompt
    if (strict && e instanceof Anthropic.BadRequestError && /grammar|schema/i.test(e.message)) msg = await run(false);
    else throw e;
  }
  if (msg.stop_reason === 'refusal') throw Object.assign(new Error('Claude could not work with these photos. Try clearer photos of the pages.'), { status: 422 });
  if (msg.stop_reason === 'max_tokens') throw Object.assign(new Error('The chapter was too long to finish in one go. Try fewer pages at a time.'), { status: 422 });
  const text = msg.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
  try { return parseJson(text); } catch { throw Object.assign(new Error('Claude sent back something unexpected. Please try again.'), { status: 502 }); }
}

const imageBlocks = (imgs: Img[]): Anthropic.Beta.BetaContentBlockParam[] =>
  imgs.map((i): Anthropic.Beta.BetaContentBlockParam => {
    if (i.file_id) return i.media_type === 'application/pdf' ? { type: 'document', source: { type: 'file', file_id: i.file_id } } : { type: 'image', source: { type: 'file', file_id: i.file_id } };
    return i.media_type === 'application/pdf'
      ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: i.data! } }
      : { type: 'image', source: { type: 'base64', media_type: i.media_type, data: i.data! } };
  });

export default async function handler(req: Req, res: Res) {
  await handle(res, async () => {
    if (req.method !== 'POST') throw Object.assign(new Error('Method not allowed'), { status: 405 });
    if (!process.env.ANTHROPIC_API_KEY) throw Object.assign(new Error('Add ANTHROPIC_API_KEY in Vercel to switch this on.'), { status: 500 });
    await requireGenerator(req);
    const body = (typeof req.body === 'string' ? JSON.parse(req.body) : req.body) as Body | undefined;
    // a top-up for a saved chapter sends the chapter's own questions and answers instead of photos
    const sourceText = typeof body?.sourceText === 'string' ? body.sourceText.slice(0, 80000) : '';
    let imgs = sourceText && body?.step === 'questions' ? [] : images(body?.images);
    // photos waiting in Blob storage are read here and sent to Claude inline
    imgs = await Promise.all(imgs.map(async (i) => (i.file_id && isBlobId(i.file_id) ? { ...(await readPhoto(i.file_id)), media_type: i.media_type } as Img : i)));
    try {
      if (body?.step === 'layout') {
        return { layout: await ask([...imageBlocks(imgs), { type: 'text', text: LAYOUT_PROMPT }], LAYOUT_SCHEMA, 16000) };
      }
      if (body?.step === 'portions') {
        return { portions: await ask([...imageBlocks(imgs), { type: 'text', text: PORTIONS_PROMPT }], PORTIONS_SCHEMA, 16000) };
      }
      if (body?.step === 'questions') {
        const types = Array.isArray(body.types) ? body.types.filter((t): t is string => (QTYPES as readonly string[]).includes(t as string)) : [];
        if (!types.length) throw Object.assign(new Error('No question types asked for'), { status: 400 });
        const subject = typeof body.subject === 'string' ? body.subject.slice(0, 60) : '';
        const source: Anthropic.Beta.BetaContentBlockParam[] = sourceText
          ? [{ type: 'text', text: `There are no photos this time. Here is what is known about the chapter: its existing question bank with answers, written earlier from the textbook pages. Use only these facts.\n\n${sourceText}` }]
          : imageBlocks(imgs);
        return { bank: await ask([...source, { type: 'text', text: questionsPrompt(subject, body.layout ?? null, types, body.grade) }], BANK_SCHEMA, 48000, false) };
      }
      throw Object.assign(new Error('Unknown step'), { status: 400 });
    } catch (e) {
      if (e instanceof Anthropic.AuthenticationError) throw Object.assign(new Error('The Anthropic API key in Vercel is not valid.'), { status: 500 });
      if (e instanceof Anthropic.RateLimitError) throw Object.assign(new Error('Claude is busy or your monthly limit is reached. Try again in a minute, or check your Anthropic billing limit.'), { status: 429 });
      if (e instanceof Anthropic.BadRequestError) throw Object.assign(new Error(`Claude did not accept the request: ${e.message}`), { status: 400 });
      if (e instanceof Anthropic.APIError) throw Object.assign(new Error(`Claude had a problem (${e.status}). Please try again.`), { status: 502 });
      throw e;
    }
  });
}
