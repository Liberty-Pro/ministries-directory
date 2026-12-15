# Ministries Directory

A readable, searchable web page built from the "Ministries Master List" spreadsheet.

## Update it
1. Save the latest spreadsheet as `private/Ministries Master List.xlsx`.
2. Run `python build_data.py` (needs `pip install openpyxl`).
3. Open `index.html` in a browser.

`build_data.py` only tidies formatting (phone numbers, stray characters). Anything that looks
inconsistent is listed on the page under **Data check** instead of being changed.

## Privacy
`private/` (the source spreadsheet) is gitignored. `data.js` is published with the page and contains
the phone numbers and emails shown on it.
The site is public on GitHub Pages to anyone with the link (search engines are asked not to index it).
