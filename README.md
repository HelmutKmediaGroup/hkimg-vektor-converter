# HKIMG Vektor-Converter

Rastergrafiken in Vektordateien umwandeln, direkt im Gerät, auch ohne Internet.

- **Eingabe:** PNG, JPEG, JPEG 2000, JPEG XL, JPS, MPO, AVIF, BMP, TIFF, Targa, PBM/PGM/PPM (bis 300 MB je Datei, mehrere gleichzeitig)
- **Ausgabe:** EPS (mit TIFF-Vorschaubild), AI (PDF-kompatibel), SVG, PDF, EMF für Word/PowerPoint/Excel, auf Wunsch alle als ZIP
- **Farbraum:** RGB oder CMYK (FOGRA39), Schwarz und Grau nur in K
- **Farbflächen angrenzend:** jede Farbe nur dort, wo sie sichtbar ist – keine Farbe darunter, gemeinsame Kanten exakt geteilt (umschaltbar auf „Gestapelt“)
- **Schrift erkennen und ersetzen:** Text im Bild wird erkannt und als echte Schrift gesetzt – 263 Google-Schriftfamilien, freie Gegenstücke zu Arial/Times/Calibri, eigene Schriftdateien und Schriften des Computers
- **Feine Schrift schärfen:** dünne Schriften und Linien mit geraden Strichenden und scharfen Ecken statt Rundungen und Spitzen
- **Hausfarben:** HEX, RGB oder CMYK aus dem Styleguide eintragen; CMYK-Werte landen unverändert in EPS, PDF und AI
- **Vorgaben wie im Illustrator-Bildnachzeichner:** Hohe/Niedrige Farbtreue, 2/3/4/5/6/12 Farben, Graustufen, Schwarz-Weiß-Logo, Skizzengrafik, Silhouetten, Strichgrafik, Technische Zeichnung
- **Hintergrund:** automatisch entfernen oder KI-Freistellung im Gerät (kein externer Dienst)

Die App ist eine installierbare Web-App (PWA) für Android, iPhone/iPad und Windows 10/11.

## Adresse

`https://helmutkmediagroup.github.io/hkimg-vektor-converter/`

## Online stellen

Settings → Pages → Source „Deploy from a branch“ → Branch `main`, Ordner `/ (root)` → Save.

## Installieren

- **Android (Chrome):** Adresse öffnen → „App installieren“
- **iPhone/iPad (Safari):** Adresse öffnen → „Teilen“ → „Zum Home-Bildschirm“
- **Windows (Edge, Chrome):** Adresse öffnen → Installieren-Symbol in der Adressleiste

## Update einspielen

Neue Dateien über die alten kopieren und committen. Installierte Apps laden das Update beim nächsten Start mit Internetverbindung.

## Lizenzen

Alle Bausteine stehen unter freizügigen Lizenzen (keine Copyleft-Pflicht). Nachzeichner, Farbreduktion und Export sind eine eigene Entwicklung. U²-Net (Apache-2.0), ONNX Runtime Web (MIT), UTIF (MIT), JSZip (MIT), JPEG-2000-Decoder aus pdf.js (Apache-2.0), JPEG-XL-Decoder jSquash (Apache-2.0), Schriften Montserrat, Inter, IBM Plex Mono (SIL Open Font License 1.1). Details in `LIESMICH.txt`.
