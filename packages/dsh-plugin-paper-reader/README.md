# @loutres/dsh-plugin-paper-reader

Reads academic papers in DeepSeek Harness the Ochiai way (落合陽一式). The
paper opens in a **Paper reader** panel: its sections in the Ochiai reading
order, each English sentence followed by its Japanese translation, a reading
timer, the six memo questions, which you answer yourself, and read-aloud
audio of both languages generated locally on the GPU.

```sh
dsh plugin add @loutres/dsh-plugin-paper-reader
```

Or install it with every plugin in the repository through the
[`@loutres/dsh-plugins`](../dsh-plugins) bundle. Enable one or the other: both
insert the same `paper-reader` row.

## What the AI does, and what it does not

The only change made to the paper is English-to-Japanese translation. Nothing
is summarised or paraphrased, and the AI never writes the memo or recommends a
paper. Equations and code stay in the original. Figure and table captions are
translated sentence by sentence like the body. The references stay original, at
the end.

## Opening a paper

- **In chat.** Ask the agent to open a paper. It uses the `paper_reader` tool
  with a local PDF path, a URL (arXiv abs or PDF, DOI, publisher page), or
  keywords. A keyword search lists a few candidates (from OpenAlex and arXiv)
  and you choose one. The chat shows only an **Open paper** link that opens the
  panel; the paper's text does not go into the conversation.
- **In the panel.** Open **Paper reader** in the sidebar panel list and enter a
  PDF path, a URL or keywords, or upload a PDF (up to 25 MiB).

PDFs are read by a local layout-aware OCR model, PaddleOCR-VL-1.8 (the top of
the OmniDocBench v1.6 leaderboard), through the `paper-ocr` server
(`ocrUrl`, default `http://127.0.0.1:8772`; `POST /parse {path}` returns each
page's layout blocks with labels, boxes and text). Page headers and footers are
dropped, figures and tables are cut out at their detected boxes, and simple
inline math becomes text. Without the server, or with `useOcr` off, the PDF text
layer is used. Front matter that is not the paper's content (authors,
affiliations, venue lines, CCS concepts, keywords, reference format, copyright
notes, acknowledgments) is removed either way. **Read again** re-reads a saved
PDF with the current extractor and translates it anew.

The plugin prefers the arXiv HTML or PDF when a paper has one. A page that does
not give the full text (a paywall) asks you for the PDF instead. Scanned PDFs
without a text layer are not supported (no OCR).

## Reading

- **Order.** Abstract → Conclusion → Experiments/Results/Evaluation → Related
  work → Introduction → Method → Discussion → Appendix → References. Each
  section keeps its original heading, for example 「実験（原文: 5. User
  Study）」. Headings are classified by keywords; an LLM may classify headings
  that match none, and it sees only the headings.
- **View.** 対訳 (each English sentence followed by its Japanese), English only,
  or 日本語のみ.
- **Translation.** The host translates in the background, in batches of
  sentences matched by id, with the model set in Config or else the agent's
  default model. The English is readable at once, and translations fill in as
  each batch finishes. A failed batch is retried; **Retry** restarts a paper that
  stopped.
- **Timer.** 60 minutes by default. Start, pause, +10 minutes, reset, or set
  the length. The timer runs on the host, so it survives a page reload. When
  time is up, the panel opens the memo and shows a notice, and the browser
  shows a notification if you allowed notifications.
- **Memo.** どんなもの？ / 先行研究と比べてどこがすごい？ / 技術や手法のキモはどこ？ /
  どうやって有効だと検証した？ / 議論はある？ / 次に読むべき論文は？ The memo saves
  as you type. For the sixth question you can pick entries from the paper's
  reference list. If another tab changed the memo, the panel says so and keeps
  your draft.
- **Library.** Papers you opened are listed in the panel, to open again.
- **Figures and tables.** Each figure or table appears as an image right before
  its caption. From a PDF, the area above a "Figure N:" caption (above or below a
  "Table N:" caption) up to the nearest body text is rendered and cut out, and
  the text inside it (axis labels, cells) is left out of the body. From arXiv
  HTML, the figure's own image is downloaded. Papers opened before this feature
  get their figures once, from the saved PDF, on the next start; their text and
  translations stay as they are.

## Asking about a passage

Select words in the body, or use 💬 on a sentence or **Ask about this section**
on a heading, write a question, and send it. The question goes, with the
passage quoted verbatim (English and Japanese) and the paper and section ids,
to the paper's consultation session, and the page opens that session:

- the session whose `paper_reader` call opened the paper, when it runs the
  Freehand harness (`consultPreset`);
- otherwise a new Freehand session in the papers directory with Opus 5.5
  (`consultProvider`, `consultModel`, `consultReasoningEffort`), which then
  stays the paper's consultation session.

**Send** posts the message at once; **Write in chat** puts it, unsent, in the
session's input box so you can edit it there. **Consultation chat** in the
header opens the paper's consultation session (creating it when needed)
without writing anything.

The agent can read more of the paper with the tool's `read_section` action,
which returns one section's sentences with their translations. Answers stay in
the session; the bilingual body is never changed.

## Reading aloud

The panel's player reads the paper aloud with natural local voices: English
with Fish Audio Drama 3, Japanese with the engine you choose (Drama-3-Japanese
by default). The audio is made by a separate local server,
[`paper-tts`](#the-paper-tts-server), on your GPU; nothing is sent to a cloud
service.

- **Generation.** When a translation completes (or when you press
  **音声を作る**), the host pre-generates one clip per sentence: every English
  clip first, then every Japanese clip, so the server loads each large model
  only once. Clips are cached in `~/papers/.paper-reader/audio/<paper>/` and are
  regenerated only when the text, the engine or the voice changes. A sentence
  that fails is listed and retried by the next generation.
- **Reading script.** Before the audio is made, the consultation model (Opus
  5.5 by default; `readingScript` turns it off) rewrites each passage into what a
  narrator would say: numbers, units, symbols and acronyms spelled out, English
  terms in Japanese written as they are read. One spoken sentence per written
  sentence; nothing is summarised. A passage the model fails on is read as
  written. Scripts are cached with the audio.
- **Pauses.** The server shortens any pause longer than 0.35 s to 0.25 s, so
  sentences follow each other at a narrator's pace.
- **What is read.** Body sentences and figure/table captions. Equations, code
  and the reference list are skipped, and so are citation markers ([12],
  (Vaswani et al., 2017)), inline math and the English gloss of a translated
  term (自己注意（self-attention） is read 自己注意). The wording is never changed.
- **Player.** Play/pause, previous/next sentence, ▶ on a sentence to read from
  there, 0.75×–2× speed (remembered). The sentence being read is highlighted
  and kept in view, and the reader follows it across sections. The order
  follows the view: 対訳 reads each English sentence and then its translation;
  English only and 日本語のみ read one language.
- **MP3.** **MP3を書き出す** joins the clips of the current view into
  `~/papers/<same name as the Markdown>.mp3` (`.en.mp3` / `.ja.mp3` for one
  language), to listen elsewhere.

### The paper-tts server

A small HTTP server on `127.0.0.1:8770` (Config `ttsUrl`) that runs the voice
models with [speech.cpp](https://github.com/nyosegawa/speech.cpp) workers. Its
API: `GET /health`; `POST /synthesize` with `{items: [{id, text, lang}], format}`
(one language per request, at most 32 items) answering base64 audio per item;
`POST /concat` with `{inputs, output, gap_ms}` for files under the papers
directory. It loads one language's engine at a time within its VRAM budget.
Without the server the reader works as before and the player says why audio is
unavailable.

## Saving

**Save Markdown** writes `~/papers/<year>_<first author>_<short title>.md`, with
the metadata, your six memo answers, then the bilingual body in the reading
order. The structured data (sentences, translations, memo, timer) lives as JSON
in `~/papers/.paper-reader/`, with the downloaded or uploaded sources.

## Configuration

| Field                             | Default                                      | Meaning                                                                 |
| --------------------------------- | -------------------------------------------- | ----------------------------------------------------------------------- |
| `papersDir`                       | `~/papers`                                   | Where Markdown, JSON and sources are saved.                             |
| `provider`, `model`               | empty                                        | Translation model; set both, or leave both empty for the default model. |
| `defaultTimerMinutes`             | `60`                                         | Timer length for a newly opened paper.                                  |
| `translationBatchSize`            | `12`                                         | Sentences per translation request.                                      |
| `translationConcurrency`          | `2`                                          | Papers translated at the same time.                                     |
| `translationTimeoutMs`            | `120000`                                     | Time limit of one translation request.                                  |
| `classificationFallback`          | `true`                                       | Let an LLM classify unrecognised section headings (headings only).      |
| `consultPreset`                   | `freehand`                                   | Harness of the consultation session.                                    |
| `consultProvider`, `consultModel` | `claude-subscription`, `claude-opus-5-5[1m]` | Model of a new consultation session.                                    |
| `consultReasoningEffort`          | `high`                                       | Reasoning effort of a new consultation session.                         |
| `ttsUrl`                          | `http://127.0.0.1:8770`                      | The paper-tts server.                                                   |
| `autoGenerateAudio`               | `true`                                       | Generate the audio when a translation completes.                        |
| `ttsBatchSize`                    | `8`                                          | Sentences per synthesis request.                                        |
| `ttsTimeoutMs`                    | `900000`                                     | Time limit of one synthesis request (the first loads the model).        |
