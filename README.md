# beleggingen-app

Beleggingsoverzicht (PWA) dat volledig op het eigen apparaat draait. Je kiest je DEGIRO-bestand, ziet je
rendement en historie, stelt je eigen verdeling in en ziet de volgende aankoop. Geen server met gegevens,
geen afhankelijkheden, geen bouwstap.

```
node scripts/serve.mjs              # http://127.0.0.1:4173/
npm test
node scripts/browsertest.mjs [map]  # echte browser (Edge of Chrome), map voor schermafbeeldingen
node scripts/smoke.mjs <Account.csv> [Transactions.csv]
```

- `src/import/` leest het DEGIRO-**Rekeningoverzicht** (CSV, Nederlands, vanaf de eerste storting).
- `src/engine/` posities, rendement, momentopname en aankoop volgens eigen streefgewichten.
- `src/storage/` IndexedDB (met revisiecontrole) en versleutelde back-up.
- `src/app/` interface; het versienummer staat alleen in `src/app/version.js`.
- `_headers` de beveiligingsheaders (Cloudflare-vorm); de ontwikkelserver stuurt ze ook.

Nieuw bestand in `src/`? Zet het in de lijst in `sw.js`.

## Privacy

De app heeft geen server, accounts, statistieken of externe onderdelen. De browser blokkeert verzoeken naar andere
sites (Content-Security-Policy). Alleen wie zelf op "Zoek op bij Yahoo" tikt, laat Yahoo zien welk fonds dat is. De hostingpartij ziet wel IP-adressen en bezoektijden. Je vertrouwt erop dat de
gepubliceerde versie bij deze broncode hoort; dat is te controleren, maar niet onmogelijk te misbruiken.
Een beveiligingsprobleem gevonden? Meld het zonder eigen bestanden of bedragen mee te sturen.

## Publiceren

Hosting: Cloudflare Pages, gekoppeld aan deze repository. Productie volgt alleen de tak `main`.

- Bouwopdracht `npm test && npm run build`, uitvoermap `dist`. Faalt een test, dan verandert er online niets.
- `dist/` bevat uitsluitend de app. Test precies dat pakket met `APP_ROOT=dist node scripts/browsertest.mjs`.
- Verhoog bij elke wijziging `src/app/version.js`, anders krijgen gebruikers de nieuwe versie niet.
- Laat Web Analytics uit en zet previews van andere takken uit.
- **Verander het webadres niet meer.** Gegevens horen bij het adres; op een nieuw adres begint iedereen leeg.
- Proefgroep: zie `docs/proefgroep.md`.

De smoke-controle toont alleen aantallen. Zet nooit echte exports in deze map.

## Keuzes

- Rendement wordt alleen getoond op exacte waarderingen (elke koers hooguit 7 dagen oud), anders leeg.
- Kostbasis is gemiddelde kostprijs inclusief aankoopkosten.
- Bedrijfsgebeurtenissen (split, fusie, ISIN-wijziging) worden niet verwerkt en blokkeren de cijfers.
- Geen koersdienst: waarden en koersen vul je zelf in. Een knop opent de opzoekpagina van Yahoo Finance; de app haalt
  zelf niets op. Yahoo staat geautomatiseerd ophalen niet toe, en een tussenserver zou kunnen zien wat iemand opzoekt.
