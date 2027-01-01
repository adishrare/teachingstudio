# Wingfold Edu: Add to my library (browser extension)

Adds the PDF you are reading (a journal paper, a book chapter, anything the browser opens as a PDF) to your
Wingfold Edu library. The details (title, authors, DOI, year, journal, keywords) are found inside the PDF and online
(Crossref, OpenAlex, Open Library, Google Books). The file goes to your own Google Drive (`Wingfold Edu / Library`)
and the details to your library, sorted into **Books** or **Journals and papers** with a category.

## How it works
1. A "PDF" mark appears on the toolbar button when a tab shows a PDF. Click the button.
2. A small window opens, reads the PDF and fills the details. Check them, pick Books or Journals if needed, press **Add to my library**.
3. The extension has its **own sign-in** (an emailed code or your password, then your authenticator code if your account has one). It is separate from the website: signing out of one does not sign you out of the other. You also need Google Drive connected on the My library page.

## What it can see and keep
- It notes, on this computer only, the address of a PDF shown in a tab. Nothing is sent anywhere until you press the button.
- Its sign-in session is kept in the extension's private storage, which web pages cannot read, and is removed by "Sign out" in the window. Your password is never stored. The extension puts no script into any web page.
- The PDF is fetched only when you click. Details are looked up by DOI or title at Crossref, OpenAlex, Open Library and Google Books.
- "Read and change all your data on all websites" is the browser's wording for the host permission it needs in order to notice PDFs on any site and to fetch the one you choose.
- If your website's sign-in asks for the bot check (Cloudflare Turnstile), the extension cannot show it and says so.

## Build
`node scripts/build-extension.mjs` (set `EXT_APP_URL` for another website address). It writes `extension-dist/chrome` (Chrome and Edge),
`extension-dist/firefox`, and a zip of each. No package is added to the project.

## Install for the pilot
- **Chrome / Edge:** open `chrome://extensions` (Edge: `edge://extensions`), switch on *Developer mode*, choose *Load unpacked*, pick the `chrome` folder (unzip the zip first).
- **Firefox:** open `about:debugging#/runtime/this-firefox`, *Load Temporary Add-on*, pick `manifest.json` from the `firefox` folder. Firefox removes a temporary add-on when it closes; a permanent install needs the add-on signed at addons.mozilla.org (free for self-distribution).
  Firefox may also ask you to allow the extension on all sites (Add-ons → the extension → Permissions).


## Article pages with a free PDF (1.2.0)

When a page you open is a scholarly article (it carries the citation tags Google Scholar reads), the extension reads those tags on the page itself: title, authors, DOI, journal, year, keywords, abstract and the PDF address. If the page has no PDF address but has a DOI, the DOI (only the DOI) is sent to OpenAlex to ask whether a free PDF exists. When one does, the button shows "PDF" and a small dismissible box appears in the page: "Free PDF available, Add to my library". Adding opens the same window as before, filled from the page, with the PDF fetched automatically and the group and category chosen from the keywords. Nothing is stored or sent anywhere until you press Add. No script stays in the page; it is injected once when the page finishes loading (permission: `scripting`). Choosing a PDF from your computer is only a small fallback.
