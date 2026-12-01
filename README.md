# La Perla Jarocha — Year-End Inventory App (iPad upload version)

A free, installable app for iPhone and iPad (a "Progressive Web App") that counts your store merchandise at year-end and calculates its value at wholesale cost for your accountant and taxes.

- **Cost:** $0. No subscriptions, no paid services, no App Store, no developer membership.
- **Data:** stays on your iPhone/iPad. The app does not need an account and never connects to Clover.
- **Works offline:** after it is installed, everything works without internet (scanning, counting, totals, reports, printing). Internet is only used for the optional online barcode lookup.

---

## Part 1 — Put the app online from your iPad (one time, about 10 minutes, free)

An iPhone/iPad can only install an offline web app from a secure (https) address. GitHub Pages hosts it for free with no time limit. The free GitHub account is used **only to host the app files**. Your inventory data is never uploaded.

1. Save **LaPerlaJarocha-Inventory-iPad.zip** to the **Files** app, then tap it once. Files unzips it into a folder with 22 files (no subfolders).
2. In Safari, go to **https://github.com** › **Sign up** and create a free account (permanent free plan, not a trial).
3. Tap **+** (top right) › **New repository** › name it `inventory` › choose **Public** › **Create repository**.
4. Tap the link **"uploading an existing file"** › **choose your files** › **Choose File** (this opens Files).
5. Open the unzipped folder, tap **Select** (top right), tap **Select All**, then tap **Open**. Wait until all 22 files appear in the list, then scroll down and tap **Commit changes**.
6. Tap **Settings** (in the repository; on a narrow screen it may be under the **⋯** menu) › **Pages**.
   Under **Source** choose **Deploy from a branch** › Branch **main**, folder **/ (root)** › **Save**.
7. Wait 1–2 minutes and refresh. Your address appears at the top of the Pages screen, for example **`https://YOUR-USERNAME.github.io/inventory/`**.

Tip: if the GitHub page looks cramped, tap **ᴀA** in Safari's address bar › **Request Desktop Website**.

## Part 2 — Install on your iPhone and iPad

Repeat on each device:

1. Open **Safari** (it must be Safari) and go to your address from step 7.
2. Tap the **Share** button (square with an arrow) › **Add to Home Screen** › **Add**.
3. Open **LP Inventory** from your Home Screen **once while connected to Wi-Fi**. It saves itself for offline use.
4. When you first tap **Start camera**, tap **Allow** to give camera access.

**Recommended:** iOS 16.4 or newer. Minimum: iOS 15.4.

### Bluetooth barcode scanner (optional, recommended for speed)

1. Set the scanner to **HID / keyboard mode** (see your scanner's manual; usually you scan a setup barcode). It should send **Enter** after each barcode, which is the default on most scanners.
2. iPhone/iPad **Settings › Bluetooth** › pair the scanner.
3. Open the app and scan. You do not need to tap anything, and it works on any screen. Each scan adds 1.

Note: while a scanner is connected, iOS hides the on-screen keyboard. To type, disconnect the scanner or use its keyboard-toggle button if it has one.

---

## Part 3 — Using the app

### 1. Import your Clover catalog
1. On a computer, open the **Clover Web Dashboard › Inventory › Items** and click **Export**. This downloads an Excel (.xlsx) file. Exporting does not change anything in Clover.
2. Send the file to your iPhone/iPad (AirDrop, email, iCloud Drive or Files).
3. In the app, go to **More › Import / update Clover catalog** and pick the file.
4. Check the column matches (they are detected automatically) and tap **Import**.

The import brings in names, barcodes (leading zeros kept), SKUs, categories, retail prices and wholesale costs.
- A cost of **$0 or blank is treated as "missing"** and flagged. It is never valued at $0.
- **Importing again later** updates the catalog without creating duplicates and **never changes your counts**. You choose whether file costs should only fill in missing costs (recommended) or replace them.

### 2. Start the year's inventory
**Home › Start 2026 inventory.** All products start as **Not counted**.

### 3. Count
Open the **Scan** tab:
- **Camera:** tap **Start camera** and hold each barcode flat inside the white box, 4–8 inches away, along the red line. Each read beeps and adds 1.
  - **Same product again:** move it out of view for about 1 second, then back. The same barcode staying in view is not counted twice. You can change the delay in **More › Settings**.
  - Use **🔦 Light** in dark aisles and **🔍 Zoom** for small barcodes (on devices that support them).
- **Each scan adds:** `+1 unit`, `+1 case` (uses the product's units per case), or `Ask qty` (type how many after each scan).
- **Big quantities:** scan once, then tap **Qty…** and choose **Add** or **Set total**. You can enter units or cases.
- **Mistakes:** tap **Undo**. You can undo repeatedly.
- **Unknown barcode:** it is counted right away as "Unidentified item". If you are online, the app tries the free Open Food Facts database to fill in the name. Otherwise, identify it later with **Home › Need ID**: type a name, or **link** the barcode to an existing product. Products you add are saved for future years.
- Everything is **saved instantly**. You can close the app at any time and continue later.

### 4. Costs
- **Home › Missing cost** lists products without a wholesale cost. Type the unit cost directly in the list and press Enter to jump to the next one.
- In a product, choose **Per unit** or **Per case**. For a case, enter the case price and units per case, and the app calculates the unit cost (e.g. $9.00 ÷ 6 = $1.50).
- The retail price is shown for reference only and is **never** used for valuation.

### 5. Review and finalize
The **Home** screen shows the total value, progress, value by category, and the counts of **Not counted**, **Missing cost** and **Need ID** products (tap a tile to see the list).
"Not counted" (never counted) is different from **0** (counted, none in stock). In **Products › Not counted** you can tap **0** per item or **Mark these as zero**.

Tap **Finalize**. The app warns about uncounted or uncosted items and can mark the remaining uncounted products as zero. Finalizing saves a permanent snapshot of quantities and costs for that year. Later product edits do not change it.

### 6. Reports and printing
**Reports** tab: choose the year (current or past), all or selected categories, then:
- **Print report (preview)** › **Print**: prints through AirPrint on US Letter paper.
- **PDF** or **Excel**: **Save / Share…** lets you save to Files, AirDrop, email it to your accountant, or **Print** from the share sheet.

Reports include the business name, year, count and completion dates, and products with barcodes, quantities, wholesale unit costs and values. They also have category subtotals, a grand total, a category summary, page numbers and column headings on every page. Incomplete reports are clearly marked **INCOMPLETE** or **DRAFT**.

### 7. Next year
**Home › Start 2027 inventory** (after finalizing 2026). Your catalog and wholesale costs are kept and all quantities reset to Not counted. Previous years stay available under **Reports** and **More › Inventory years**.

### 8. Backups and moving to another device — important
- **More › Download full backup** creates a small `.json` file. Tap **Save / Share… › Save to Files** (iCloud Drive is ideal), or AirDrop or email it to yourself.
- Back up **at the end of every counting session**. The Home screen reminds you.
- To move data to your iPad (or a new phone): install the app there, then **More › Restore from backup file** (or the link on the welcome screen). Restoring **replaces** that device's data.

---

## Limitations (please read)

- **Storage:** data lives in the app's private storage on each device. It survives restarts and updates. However, it is erased if you **delete the Home Screen app** or clear Safari website data (Settings › Safari › Clear History and Website Data). **Keep backups.** Installed Home Screen apps are protected from iOS's automatic 7-day cleanup of website data. The app also requests persistent storage. Space is not a concern: 3,000 products with counts use well under 5 MB.
- **No automatic sync** between iPhone and iPad. Each device has its own data, so use backup/restore to move it. If two people count at the same time on two devices, have each count **different categories**, then combine the counts manually on one device. Restoring a backup replaces data; it does not merge.
- **Camera scanning** reads UPC-A, UPC-E, EAN-13, EAN-8 and Code 128 (all standard grocery barcodes). The decoder is built in, so it works offline. Very small, wrinkled, curved or glossy barcodes may need better light, the zoom button, a Bluetooth scanner, or typing the number. Hold the barcode horizontal, along the red line.
- iOS may ask for **camera permission again** after the app restarts. This is iOS behavior.
- **Sounds** follow the silent switch unless you turn on "Beep even when the silent switch is on" (recent iOS versions).
- **Online lookup** uses the free Open Food Facts database. Many local or imported brands will not be found, so you type those names once.
- **Printing** needs an AirPrint printer on the same Wi-Fi. Otherwise save the PDF and print from any computer.
- **Updating the app:** if you ever change the files, edit `sw.js` and change `VERSION` (e.g. `v1.0.1`), then upload again. The app picks up the update the next time it opens online, and your data is kept.

## What's in the package

| File | Purpose |
|---|---|
| `index.html`, `app.css` | App screens |
| `app.js` | Screens and interaction |
| `model.js`, `db.js` | Inventory logic and on-device database (IndexedDB) |
| `barcode.js`, `camera.js` | Built-in camera barcode decoder |
| `importer.js`, `xlsx.js`, `csv.js`, `zip.js` | Clover Excel/CSV import and Excel export |
| `report.js`, `pdf.js` | Print layout, PDF and Excel reports |
| `sw.js`, `manifest.webmanifest`, `icon-*.png` | Offline install support |

No external libraries, fonts, or services are used, so there is nothing that can start charging later.
