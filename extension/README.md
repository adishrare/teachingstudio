# Wingfold Edu: Add to my library (browser extension)

Adds the PDF you are reading (a journal paper, a book chapter, anything the browser opens as a PDF) to your
Wingfold Edu library. The details (title, authors, DOI, year, journal, keywords) are found inside the PDF and online
(Crossref, OpenAlex, Open Library, Google Books). The file goes to your own Google Drive (`Wingfold Edu / Library`)
and the details to your library, sorted into **Books** or **Journals and papers** with a category.

## How it works
1. A "PDF" mark appears on the toolbar button when a tab shows a PDF. Click the button.
2. A small window opens, reads the PDF and fills the details. Check them, pick Books or Journals if needed, press **Add to my library**.
3. It needs you to be signed in to Wingfold Edu (in any tab, or it opens one quietly for a moment) and Google Drive connected on the My library page.

## What it can see and keep
- It notes, on this computer only, the address of a PDF shown in a tab. Nothing is sent anywhere until you press the button.
- The website lends it your short-lived access token (about an hour). It never receives your password or the long-lived refresh token, and it stores nothing.
- The PDF is fetched only when you click. Details are looked up by DOI or title at Crossref, OpenAlex, Open Library and Google Books.
- "Read and change all your data on all websites" is the browser's wording for the host permission it needs in order to notice PDFs on any site and to fetch the one you choose.

## Build
`node scripts/build-extension.mjs` (set `EXT_APP_URL` for another website address). It writes `extension-dist/chrome` (Chrome and Edge),
`extension-dist/firefox`, and a zip of each. No package is added to the project.

## Install for the pilot
- **Chrome / Edge:** open `chrome://extensions` (Edge: `edge://extensions`), switch on *Developer mode*, choose *Load unpacked*, pick the `chrome` folder (unzip the zip first).
- **Firefox:** open `about:debugging#/runtime/this-firefox`, *Load Temporary Add-on*, pick `manifest.json` from the `firefox` folder. Firefox removes a temporary add-on when it closes; a permanent install needs the add-on signed at addons.mozilla.org (free for self-distribution).
  Firefox may also ask you to allow the extension on all sites (Add-ons → the extension → Permissions).
