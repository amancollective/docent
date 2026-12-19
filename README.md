<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/docent-logo-on-dark.svg">
    <img src="assets/brand/docent-logo.svg" alt="Docent" width="300">
  </picture>
</p>

<p align="center"><b>Answers from your bylaws, with the clause to prove it.</b><br>Docent reads your HOA or brokerage documents and answers residents', agents' and staff questions with the exact section it came from, using your own AI key. Questions it can't answer go to staff. You host it.</p>

<p align="center">
  <a href="#install-it"><b>Install it</b></a> ·
  <a href="https://amancollective.github.io/docent/ask/">Ask the demo HOA</a> ·
  <a href="https://amancollective.github.io/docent/app/">Staff dashboard demo</a> ·
  <a href="#how-to-use-it">How to use it</a>
</p>

![A resident asks whether they can put up a fence. Docent answers yes, with written approval from the Architectural Review Committee, quoting Declaration Article VII, Section 7.3. Beside it, the staff view shows questions waiting for staff and which documents the public can ask about.](docs/example.png)

## What it does

"Can I put a fence up?" "What's the pet policy?" "Who pays for the roof?" The answers are in a 90-page PDF, and your staff look them up again and again. Docent answers them for you, from your own documents.

- **Every answer shows its source.** Docent quotes the words it relied on and says where they are: document, article, section and page. Before it shows an answer, it checks the quote really is in your document.
- **No guesses.** If the documents don't clearly answer, Docent says so instead of making something up, and offers to send the question to staff with the person's email.
- **A question page to share.** Residents and agents ask on a simple page you link to or put on your own website. You choose which documents it can use; staff-only documents (board procedures, internal policies) are never used there.
- **A dashboard for staff.** Upload documents, try questions, see what people ask and what Docent couldn't answer, and get a Slack or Teams message when a question needs a person.
- **Every community or office you look after.** A management company can add each association, each with its own documents and question page.
- **Your AI, your key.** Anthropic, OpenAI, or any OpenAI-compatible service, including one you run yourself. Docent sends only the few sections that match each question, never whole documents.

[Ask the demo HOA](https://amancollective.github.io/docent/ask/) or [open the staff dashboard demo](https://amancollective.github.io/docent/app/). The demo has no AI key, so it shows the best-matching section rather than writing an answer.

## What it isn't

Docent answers from the documents you give it, and only those. It isn't a lawyer and its answers aren't legal advice: they help people find the right clause, and people should read the quoted words for themselves. If your documents are out of date or contradict each other, Docent's answers will be too, so keep them current, and remove superseded versions.

## Install it

Pick one way. You'll also need an API key from an AI service.

### On Render

1. Fork this repository on GitHub.
2. In [Render](https://render.com), click **New**, then **Blueprint**, and pick your fork. Render reads `render.yaml` and builds Docent with pdftotext included, with a disk for your documents. The disk needs one of Render's paid plans; on the free plan every upload would be lost when the app restarts.
3. When Render asks for `DOCENT_AI_KEY`, paste your Anthropic API key, or leave it empty and set up the AI in Docent's **Settings**.
4. Open your app's address and sign in. The password is the `DOCENT_PASSWORD` value Render made for you, under **Environment**.

### With Docker

```bash
docker build -t docent .
docker run -d -p 8080:8080 -v docent-data:/data \
  -e DOCENT_PASSWORD='choose-a-long-password' \
  docent
```

The image includes pdftotext. Put it behind HTTPS before you share the question page.

### On your own computer, to try it

You need [Node.js](https://nodejs.org) 22 or newer, and pdftotext to read PDFs: on a Mac with Homebrew, `brew install poppler`; on Debian or Ubuntu, `sudo apt install poppler-utils`.

```bash
git clone https://github.com/amancollective/docent.git
cd docent
npm start
```

Open [http://localhost:8080](http://localhost:8080). Without a password, the dashboard only opens on the computer running it.

## Set up the AI

Open **Settings** and choose a service:

| Service | What to enter |
| --- | --- |
| **Anthropic** | An API key from the [Claude Console](https://console.anthropic.com). Docent uses `claude-sonnet-5-5` unless you choose another model. |
| **OpenAI** | An API key from your OpenAI account, and the name of the model to use. |
| **OpenAI-compatible** | The service's address (like `https://example.com/v1`), the model's name, and a key if it needs one. This works with many hosted services and with models you run yourself. |

Press **Test it** to check the key works. Each question is one request to the service, and you pay them directly. The **daily limit** in each community's settings caps how many questions the public page can ask in a day.

## How to use it

1. **Add your community or office.** Give it a name and say what it is.
2. **Upload documents.** PDF, Word (.docx) and text files. Choose whether residents can ask about them or only staff. Docent splits each document into its numbered sections; press **Sections** to see what it read.
3. **Try it.** On the **Ask** tab, ask the questions you get every week, as staff and as a resident.
4. **Share the page.** Copy the link to the question page, or the code to put it on your own website. Add example questions and a note on how to reach the office in **Settings**.
5. **Check the Questions tab.** See what people ask, answer the ones sent to staff, and spot gaps in your documents.

Scanned PDFs are pictures of text, which Docent can't read. Run them through OCR (text recognition) first, for example with your scanner's software or Adobe Acrobat, then upload the result.

## Keeping things safe

- **Staff-only stays staff-only.** The public page searches only documents marked for everyone.
- **Your documents stay on your server.** Only the sections that match a question go to the AI service you chose.
- **Keys stay on your server.** The AI key is kept in the data folder (readable only by the account running Docent), or set on the server, and is never sent to the browser.
- **The public page has limits.** Each visitor can ask about twenty questions every ten minutes, and each community has a daily limit you set.
- **Back up the data folder.** It holds your documents and the questions people asked.

## Settings

| Setting | What it does |
| --- | --- |
| `DOCENT_PASSWORD` | The staff password. Needed on any server. |
| `DOCENT_AI_PROVIDER`, `DOCENT_AI_KEY`, `DOCENT_AI_MODEL`, `DOCENT_AI_BASE_URL` | Optional. Set the AI on the server instead of in **Settings**. `DOCENT_AI_PROVIDER` is `anthropic`, `openai` or `compatible`. |
| `DOCENT_SECRET` | Optional. Signs your sign-in cookie. Set a long random value so sign-ins survive restarts. |
| `DOCENT_DATA_DIR` | Where everything is kept. Default `./data`. |
| `DOCENT_TRUST_PROXY` | Set to `1` behind a proxy such as Render's. |
| `PORT`, `HOST` | Where to listen. Default `127.0.0.1:8080`; use `HOST=0.0.0.0` on a server. |

## Making changes

```bash
npm test     # reading PDFs and Word files, sections, search, quote checks, the public page and staff hand-off (with a pretend AI)
```

How documents are split into sections is in `src/sections.js`, the search (and the list of words people use for the same thing, like "Airbnb" for short-term rental) is in `src/search.js`, and the instructions the AI gets are in `src/answer.js`. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Want help?

Docent is made by **Aman Dudeja**. If you'd like it set up for your association, management company or brokerage, or a fractional CFO for the rest of your finance function, get in touch at **[amandudeja.com](https://amandudeja.com)**.

## Licence

Docent is released under the [GNU Affero General Public Licence v3](LICENSE). You can use it for your own communities or office for free, and change it however you like. If you offer a changed version to other people as a service, you have to share your changes under the same licence. We chose the AGPL because management companies and software vendors could naturally resell it as a hosted service, and we'd like improvements to come back to everyone.

The fonts are under the SIL Open Font Licence (see [site/fonts](site/fonts/README.md)). The HOA in the demo and tests is made up. Docent isn't connected with Anthropic, OpenAI or any AI service. The Docent name and logo identify this project; see [docs/brand.md](docs/brand.md) for how to use them.

## Contributing

Bug reports, ideas and fixes are welcome, especially from community managers, brokers and anyone with documents Docent reads badly. Start with [CONTRIBUTING.md](CONTRIBUTING.md).
