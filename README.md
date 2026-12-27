# beleggingen-app

Beleggingsoverzicht (PWA) dat op het eigen apparaat draait. Je kiest je bestanden van DEGIRO (CSV), Saxo (Excel) en
Auréus (PDF), ziet het totaal en het rendement, stelt je eigen verdeling in en ziet de volgende aankoop. Geen server
met gegevens, geen afhankelijkheden, geen bouwstap.

```
node scripts/serve.mjs              # http://127.0.0.1:4173/
npm test
node scripts/browsertest.mjs [map]  # echte browser (Edge of Chrome), map voor schermafbeeldingen
node scripts/smoke.mjs <Account.csv> [Transactions.csv]
node scripts/sources-smoke.mjs <bestanden...>   # inlezen en combineren, alleen aantallen en ja/nee
```

- `src/import/` leest het DEGIRO-**Rekeningoverzicht** (CSV, Nederlands, vanaf de eerste storting) en de
  **Auréus**-rapportage (PDF) en de transactie-export van **Saxo** (`saxo.js`, met een eigen kleine Excel-lezer `xlsx.js`). Een Saxo-rekening
  wordt bewaard als transactierekening (`kind: 'degiro'`, `broker: 'saxo'`). De soort volgt uit de inhoud.
- `src/engine/` posities, rendement, momentopname en aankoop volgens eigen streefgewichten; `portfolio.js` voegt
  rekeningen samen, `companies.js` rekent belangen per bedrijf, `benchmark.js` vergelijkt met VWCE.
- Spreiding (`src/app/spread.js`): regio's op een stippenkaart, sectoren als vlakken, bedrijven als balken. Bronnen: eigen invoer per
  fonds (`splits`), het Auréus-rapport en bij losse aandelen de landcode in de ISIN. Onbekend blijft zichtbaar en wordt niet geschat.
  De kaart (`worldmap.js`) komt uit `scripts/make-map.mjs`, de iconen uit `scripts/make-icons.py`.
- Rendement per bron en per positie (`src/app/yields.js`): MWR per kalenderjaar en over de looptijd. Spaargeld rekent met ingevulde
  rente; Auréus-fondsen met het resultaat per fonds in het rapport (beide een benadering, gemarkeerd met ≈).
- Grafieken (`src/app/chart.js`): ronde aswaarden en een afleesregel (aanraken, muis of pijltjestoetsen).
- `src/prices/` dagkoersen uit het koerspakket (`pack.js`, pas na aanzetten) en weekkoersen met een eigen sleutel. Dit is de enige map die iets opvraagt.
- Projectie (`src/app/projection.js`): vaste scenario's of Monte Carlo, netto na kosten, box 3 en inflatie. Standaard je eigen
  MWR en de volatiliteit uit de maandrendementen van alle rekeningen samen (minstens 6 maanden). Instellingen zitten
  in de gegevens en de back-up (schema 3: meerdere rekeningen; gegevens en back-ups van schema 1 en 2 worden omgezet). Een back-up van
  0.6.0 kan niet in een oudere versie worden teruggezet. De belastingregels hebben een peildatum (`BOX3`); controleer die elk jaar.
- `src/storage/` IndexedDB (met revisiecontrole) en versleutelde back-up.
- `src/app/` interface; het versienummer staat alleen in `src/app/version.js`.
- `_headers` de beveiligingsheaders (Cloudflare-vorm); de ontwikkelserver stuurt ze ook.

Nieuw bestand in `src/`? Zet het in de lijst in `sw.js`.

## Privacy

De app heeft geen server, accounts of statistieken. Bestanden worden op het apparaat gelezen en bewaard. Van een
Auréus-rekening worden alleen de laatste 3 cijfers van het nummer bewaard; naam en adres niet.

Zonder sleutel vraagt de app niets op bij andere sites. Wie onder Koersen een eigen sleutel bewaart, laat de app
verzoeken doen naar precies drie diensten (ook de Content-Security-Policy staat niets anders toe):

| Dienst | Krijgt |
| --- | --- |
| Alpha Vantage | beurssymbool (ook van de Amerikaanse ETF waarmee de inhoud wordt benaderd), sleutel, IP-adres |
| Twelve Data | ISIN-code, IP-adres |
| Frankfurter | valutacode en jaar, IP-adres |

Nooit aantallen, bedragen of namen. De sleutel staat los van de gegevens, zit niet in back-ups en verdwijnt bij
"Alles wissen". De gratis dienst is alleen voor persoonlijk, niet-commercieel gebruik (25 verzoeken per dag).
Wie op "Zoek op bij Yahoo" tikt, laat Yahoo zien welk fonds dat is. De hostingpartij ziet wel IP-adressen en
bezoektijden. Je vertrouwt erop dat de gepubliceerde versie bij deze broncode hoort; dat is te controleren, maar niet
onmogelijk te misbruiken. Een beveiligingsprobleem gevonden? Meld het zonder eigen bestanden of bedragen mee te sturen.

## Publiceren

Hosting: Cloudflare Workers met alleen statische bestanden (`wrangler.jsonc`), gekoppeld aan deze repository. Er draait
geen code op de server en logboeken staan uit. Productie volgt alleen de tak `main`.

- Deploy command `npx wrangler deploy`; die bouwt `dist/` zelf (`build` in `wrangler.jsonc`). Optioneel als build command: `npm test`.
- `main` is beschermd: alleen commits waarop de GitHub-controle `tests` is geslaagd, geen force-push. Push dus eerst een branch, wacht op
  de controle en zet daarna dezelfde commit op `main` (`git push origin <branch>:main`). Niet samenvoegen via de knop op GitHub: die
  zet de profielnaam en het e-mailadres in de openbare commit.
- `dist/` bevat uitsluitend de app. Test precies dat pakket met `APP_ROOT=dist node scripts/browsertest.mjs`.
- Verhoog bij elke wijziging `src/app/version.js`, anders krijgen gebruikers de nieuwe versie niet.
- De build zet in `dist/sw.js` een controlegetal per bestand (`scripts/stamp.mjs`). Tijdens een uitrol geven servers soms oude en nieuwe
  bestanden door elkaar; de app bewaart een nieuwe versie pas als elk bestand klopt en blijft tot dan de oude gebruiken. De hosting mag
  bestanden daarom niet aanpassen.
- Laat Web Analytics uit en zet "Enable Preview Builds" uit.
- `wrangler` is alleen gereedschap om te publiceren; de app zelf heeft geen afhankelijkheden.
- **Verander het webadres niet meer.** Gegevens horen bij het adres; op een nieuw adres begint iedereen leeg.
- Proefgroep: zie `docs/proefgroep.md`.

De smoke-controle toont alleen aantallen. Zet nooit echte exports in deze map.
`.gitignore` en `scripts/check-exports.mjs` houden exports, back-ups en sleutelbestanden tegen. De controle zit in `npm test`; zet
hem in elke nieuwe kloon ook aan vóór het vastleggen: `git config core.hooksPath .githooks`.

## Keuzes

- Rekenwerk uit het dashboard wordt tegen kopieën in `tests/reference/` gecontroleerd (Python nodig voor `npm test`).
- Rendement wordt alleen getoond op exacte waarderingen (elke koers hooguit 10 dagen oud, ook rond feestdagen), anders leeg.
- Kostbasis is gemiddelde kostprijs inclusief aankoopkosten.
- Bedrijfsgebeurtenissen (split, fusie, ISIN-wijziging) worden niet verwerkt en blokkeren de cijfers.
- Inhoud van ETF's (`src/app/etf.js`, `src/prices/profile.js`): de gebruiker kiest per fonds een index; bedrijven en sectoren komen van een
  Amerikaanse ETF op dezelfde soort index en heten overal een benadering. Landen geeft de dienst niet.
- Koerspakket: `.github/workflows/prices.yml` maakt op werkdagen één bestand met koersen (`scripts/price-pack.mjs`, bron Sparcero, geheim
  `SPARCERO_KEY`) en zet het op de tak `koersen`. Iedereen haalt hetzelfde bestand op; de app zoekt lokaal de eigen fondsen op. Bronvermelding is verplicht.
- Koersen: zelf invullen, uit het koerspakket, of weekkoersen met een eigen sleutel van Alpha Vantage. Een automatisch gekozen symbool telt
  pas na bevestiging. Koersen die meer dan 40% van je eigen transactieprijs afwijken, of die bij een splitsing horen die
  niet in je bestand staat, worden niet gebruikt. Een eigen koers gaat altijd voor. Yahoo wordt niet automatisch bevraagd.
- Banksaldo's vul je zelf in (`src/app/bank.js`). Ze tellen mee in het totale vermogen en de projectie, niet in rendement of
  volgende aankoop. Nieuwe velden mogen ontbreken; terug naar een oudere versie kan zonder verlies, maar die weigert back-ups
  van een nieuwere versie.
- Vermogen in de tijd: een saldo telt door tot het volgende (gestippeld als het ouder is dan 45 dagen). Er is pas een totaal als
  van elke rekening iets bekend is; onbekend is nooit 0.
- Pensioen (`src/app/household.js`, belasting in `src/app/rules.js`): netto-inkomen en uitgaven per maand; een tekort gaat eerst van
  betaalgeld, dan spaargeld, dan beleggingen. Alles in koopkracht van nu. De cijfers van `INCOME_TAX` zijn van 2027 en hebben een
  peildatum; controleer die elk jaar. De korting voor AOW'ers is afgeleid uit de verhouding van de tarieven.
- Pensioenoverzicht en ING-export (`src/app/intake.js`, `src/app/spending.js`): alleen een voorstel. De regels, namen,
  rekeningnummers en keuzes staan in het geheugen en verdwijnen na overnemen of herladen; bewaard worden enkel inkomensregels,
  twee maandbedragen en de onzekerheid. Grote of onduidelijke posten kiest de gebruiker zelf, voordat er iets wordt overgenomen.
- Overlijden (`src/app/estate.js`, tarieven in `INHERITANCE` van `src/app/rules.js`): twee partners, beide volgordes. De partner houdt
  alles, kinderen krijgen een tegoed; hun erfbelasting wordt voorgeschoten. Partnerpensioen verlaagt de vrijstelling volgens de
  rekenwijze van de Belastingdienst; bij twee bedragen telt het hoogste. Het huis telt voor de belasting, niet om van te leven.
- Schenken (`src/app/gift.js`, vrijstellingen in `GIFT`): zelfde verloop als bij Overlijden, met en zonder schenkingen in januari. Het kind
  betaalt de belasting. Binnen 180 dagen voor een overlijden blijft een schenking in het vermogen. De kans dat de ouders genoeg
  overhouden staat bovenaan; schenken op papier zit er bewust niet in.
- Aandelen en obligaties (`src/app/mix.js`): soort per belegging, en rendement en schommeling die bij de verdeling horen. Aannames en bron staan in `ASSUMED`. Afbouwen of oplopen over de jaren: `glidePlan`, met omzetten in december (`switched` in `household.js`).
- Schenkdoelen (`src/app/goals.js`): per doel alles ineens, spreiden en de eenmalige vrijstelling naast elkaar; standaard de minste belasting.
- Grote eenmalige uitgaven (`src/app/screens/extras.js`): één lijst in `household.extras` voor alle onderdelen van Projectie.
- Projectie met spaargeld (`src/app/savings.js`): vaste rente, inleg per maand, geen schommeling. Box 3 rekent met één
  vrijstelling over alles, een forfait van 1,28% op spaargeld (voorlopig 2026) en in het nieuwe stelsel jaarlijks belaste rente.
  Belasting gaat eerst van de beleggingen af. Zonder spaargeld zijn de uitkomsten gelijk aan het dashboard.
- Meerdere rekeningen: een gezamenlijk cijfer alleen op datums waarop van elke rekening de waarde bekend is. Peildatums
  worden niet gelijkgetrokken. Een Auréus-stand geldt 45 dagen als actueel.
