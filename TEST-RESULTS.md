# Test results

Automated end-to-end test in Google Chrome (headless) with a simulated camera, simulated Bluetooth HID scanner, iPhone (430 px) and iPad (1024 px) screen sizes. **73/73 checks passed.**

| # | Check | Result |
|---|---|---|
| 1 | App loads with welcome screen | ✅ Pass |
| 2 | Import preview detects 7 new products (duplicate row merged) | ✅ Pass |
| 3 | Import picked "Items" sheet + mapped columns | ✅ Pass |
| 4 | 7 products imported | ✅ Pass |
| 5 | Leading zeros preserved (text cell) | ✅ Pass |
| 6 | 13-digit code with leading zeros preserved | ✅ Pass |
| 7 | Cost $0 imported as MISSING (not $0) | ✅ Pass |
| 8 | Blank cost imported as MISSING | ✅ Pass |
| 9 | Retail price stored separately from cost | ✅ Pass |
| 10 | First of multiple categories used | ✅ Pass |
| 11 | Empty category -> Uncategorized | ✅ Pass |
| 12 | 2026 inventory started; all products uncounted | ✅ Pass |
| 13 | HID: 5 scans of same product = qty 5 | ✅ Pass |
| 14 | Scan screen shows name + updated qty | ✅ Pass |
| 15 | Barcode stored without leading zero still matches scan | ✅ Pass |
| 16 | EAN-13 form of a UPC-A matches same product | ✅ Pass |
| 17 | Unknown barcode counted as placeholder | ✅ Pass |
| 18 | Undo removes accidental unknown scan | ✅ Pass |
| 19 | Undo again reverts last real scan (6 -> 5) | ✅ Pass |
| 20 | Manual entry / SKU lookup counts | ✅ Pass |
| 21 | Case mode: 2 case scans x 12 = 24 | ✅ Pass |
| 22 | Case breakdown shown | ✅ Pass |
| 23 | Ask-qty mode: scan once + enter 7 | ✅ Pass |
| 24 | Barcode typed into qty box is not saved as a quantity | ✅ Pass |
| 25 | Camera: product held in view 2s counts once, re-presented counts again (A +2) | ✅ Pass |
| 26 | Camera: different product counts immediately (B +1) | ✅ Pass |
| 27 | Unknown product identified & saved for future | ✅ Pass |
| 28 | Set quantity from product screen | ✅ Pass |
| 29 | Total value excludes missing-cost items (47.30) | ✅ Pass |
| 30 | Missing-cost count = 2 (Pan Dulce, Maseca) | ✅ Pass |
| 31 | Uncounted vs zero distinguished (1 uncounted) | ✅ Pass |
| 32 | All counts persist after reload | ✅ Pass |
| 33 | Undo history persists after reload | ✅ Pass |
| 34 | Re-import: 1 new, updates detected, no duplicates | ✅ Pass |
| 35 | Re-import did not change any counts | ✅ Pass |
| 36 | Re-import created no duplicates (9 products) | ✅ Pass |
| 37 | Re-import filled missing cost only (Pan 0.40, Jarritos kept 0.70) | ✅ Pass |
| 38 | Re-import updated product name | ✅ Pass |
| 39 | New catalog product starts uncounted | ✅ Pass |
| 40 | Missing-cost filter lists Maseca only | ✅ Pass |
| 41 | Case price / units = unit cost shown | ✅ Pass |
| 42 | Totals after cost updates = 60.80 | ✅ Pass |
| 43 | Draft report flagged incomplete (2 uncounted) | ✅ Pass |
| 44 | Finalize warns about uncounted products | ✅ Pass |
| 45 | Finalized snapshot saved (60.80, complete) | ✅ Pass |
| 46 | Uncounted marked zero at finalize | ✅ Pass |
| 47 | PDF downloads, US Letter 612x792 | ✅ Pass |
| 48 | PDF has business name, year, completion date | ✅ Pass |
| 49 | PDF grand total $60.80 + page numbers | ✅ Pass |
| 50 | PDF lists barcodes, accents, category subtotals | ✅ Pass |
| 51 | Excel opens; 3 sheets | ✅ Pass |
| 52 | Excel headers | ✅ Pass |
| 53 | Excel barcode kept as text with leading zero | ✅ Pass |
| 54 | Excel qty/cost/value numeric | ✅ Pass |
| 55 | Excel grand total 60.80 | ✅ Pass |
| 56 | Excel category subtotals add up to grand total | ✅ Pass |
| 57 | LibreOffice opens the .xlsx | ✅ Pass |
| 58 | Print preview shown before printing | ✅ Pass |
| 59 | Printed output = exactly the preview pages (no overflow/blank pages) | ✅ Pass |
| 60 | Printed page is US Letter | ✅ Pass |
| 61 | Printed report has totals + page numbers | ✅ Pass |
| 62 | Editing a product does not alter finalized report | ✅ Pass |
| 63 | Backup file contains products, inventories, counts | ✅ Pass |
| 64 | New year defaults to 2027 | ✅ Pass |
| 65 | New year: quantities reset to uncounted, catalog + costs kept | ✅ Pass |
| 66 | 2026 record preserved with original quantities & costs | ✅ Pass |
| 67 | Counting works in new year (Coca 2027 = 1) | ✅ Pass |
| 68 | Previous years selectable for reports | ✅ Pass |
| 69 | Selected-category report (2026 Bebidas = $8.90) | ✅ Pass |
| 70 | Works offline after install (reload + scan offline) | ✅ Pass |
| 71 | Pure-JS unzip fallback gives identical result | ✅ Pass |
| 72 | Backup restored on another device (iPad size) | ✅ Pass |
| 73 | No JavaScript errors | ✅ Pass |

## Barcode decoder robustness
Reference barcodes generated independently (ReportLab) for EAN-13, UPC-A, EAN-8, Code 128, plus UPC-E, rendered at multiple sizes, rotations (0°, 6°, 90°), blur, noise and low contrast: **0 misreads** and **0 false positives** on 30 random-noise images. Decoding takes ~1–2 ms per scan line set.

## Large catalog (3,000 products, 15 categories)
- Import of 3,000-row Clover .xlsx: 0.7 s
- 2,000 counts saved: 0.9 s; 10 consecutive scans: under 1 s
- Report: 65 US-Letter pages; print preview pages = printed pages (65 = 65); every page has column headings and "Page X of 65"; categories split across pages are labeled "(continued)"
- PDF and Excel export: under 1 s each; INCOMPLETE flag shown
