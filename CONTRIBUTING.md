# Contributing to Docent

Thanks for helping. Docent answers questions people act on, like whether they can build a fence. Changes that keep every answer tied to the exact text it came from, and send unclear questions to a person, are the easiest to accept.

## Before you start

- **Bugs:** open an issue with the "Something's broken" form. Say what you did, what you expected and what you saw.
- **Ideas:** open an issue with the "Idea" form before writing code, so we can agree on the shape first.
- **Small fixes** (typos, docs, a clear bug) can go straight to a pull request.

## Working on the code

You need [Node.js](https://nodejs.org) 22 or newer. There's nothing to install from npm: Docent uses only what comes with Node. To read PDFs it needs pdftotext (from Poppler) on the same computer.

```bash
npm run dev     # the dashboard at http://localhost:8080
npm test        # run the tests (they use a pretend AI service)
```

How it fits together:

| Path | What it does |
| --- | --- |
| `server.mjs` | The HTTP routes: the staff dashboard, the public question page and the API. |
| `src/extract.js` | Reads text out of PDF, Word and text files, page by page. |
| `src/sections.js` | Splits documents into sections, keeping their numbers and headings. |
| `src/search.js` | Finds the sections most likely to answer a question. Runs in the browser too. |
| `src/answer.js` | Asks the AI to answer from those sections only, and checks every quote it gives. |
| `src/ai.js` | Talks to Anthropic, OpenAI or any OpenAI-compatible service with your key. |
| `src/store.js` | Communities, documents, questions and settings, kept as JSON files. |
| `site/app/` | The staff dashboard, and the demo. |
| `site/ask/` | The public question page residents and agents use. |
| `test/` | Tests using Node's built-in test runner and a pretend AI service. |

## Guidelines

- **Every answer shows its source.** An answer goes out only with a quote that really appears in the documents. Anything else goes to staff.
- **Staff-only stays staff-only.** The public page never sees documents marked for staff.
- **Keys stay on the server.** The AI key is never sent to the browser or written to logs.
- **No dependencies.** The server uses only Node, plus pdftotext for PDFs; the pages use only the browser.
- **Plain language.** Messages and docs are read by people who aren't developers. Say what to do, not what went wrong inside.
- Add or update tests with your change, and run `npm test` before opening a pull request.

## Pull requests

Keep each one to a single change, describe what someone would see before and after, and add a screenshot for anything visual.

By contributing, you agree that your contribution is licensed under the [GNU Affero General Public Licence, version 3](LICENSE).

## Be kind

Assume good intent, keep feedback about the work, and help newcomers. Harassment of any kind isn't welcome here.
