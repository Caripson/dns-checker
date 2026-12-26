# DNS Checker

[Öppna DNS Checker på GitHub Pages](https://caripson.github.io/dns-checker/).

Slå upp DNS-poster direkt i webbläsaren via Cloudflare eller Google. Verktyget visar posternas värde, namn och TTL, samt svarstid och DNSSEC-status när resolvern har validerat svaret.

## Använd verktyget

1. Skriv ett domännamn eller klistra in en webbadress.
2. Välj posttyp och resolver, och tryck på **Slå upp**.
3. Läs svaret i tabellen eller ladda ned det som text.

Verktyget stödjer A, AAAA, CNAME, MX, NS, PTR, SOA, SRV och TXT. För omvänd DNS väljer du PTR och anger en IPv4- eller IPv6-adress. För SRV anger du hela tjänstenamnet, till exempel `_sip._tcp.example.com`.

Under **IP-blocklista** kan du kontrollera en IPv4-adress mot [SpamCop](https://www.spamcop.net/fom-serve/cache/351.html). Verktyget frågar även efter SpamCops testpost så att ett nekande svar kan skiljas från ett problem med uppslaget. På en A- eller AAAA-post kan du välja **Visa IP-info** för att hämta ungefärlig plats och nätägare från [IP Guide](https://ip.guide/).

## Historik och integritet

Varje DNS-fråga går till den valda resolvern över HTTPS. Verktyget skickar varken kakor eller hänvisningsadress med sina anrop. Uppslagen fungerar utan tillstånd att spara historik.

- Historiken finns normalt bara i sidans minne och försvinner vid omladdning.
- Välj **Ja, spara** i **Historik** för att spara de 20 senaste nya uppslagen i `localStorage` under `dnsQueryHistory`. Varje post innehåller domännamn eller IP-adress, posttyp, resolver och tid. Sökväg, användaruppgifter och frågeparametrar från inklistrade webbadresser sparas aldrig.
- **Rensa** tömmer historiken. **Nej tack** tar även bort tillståndet att spara kommande uppslag. Du hittar valet via **Lagringsinställningar** i sidfoten.
- [CookieConsent Core 3.3.1](https://github.com/orestbida/cookieconsent) körs lokalt. `dnsQueryHistory-consent` innehåller ditt val, ett slumpmässigt samtyckes-id och tidsuppgifter i upp till 180 dagar. Historik utan giltigt samtycke tas bort när sidan öppnas. Inga HTTP-kakor används för detta.

Positiva DNS-svar lagras i den öppna fliken i upp till fem minuter och högst så länge som posternas TTL tillåter. `clearCache()` i utvecklarkonsolen tömmer flikens DNS-cache.

## Kör lokalt

Öppna `index.html` i webbläsaren eller kör `python3 -m http.server 8000` i projektmappen och gå till `http://localhost:8000`. Internetanslutning krävs för externa uppslag. Projektet har inga byggsteg.

## Kontrollera lagringen

Öppna sidan i ett privat fönster och gör ett uppslag. Ladda om och kontrollera att historiken är tom. Välj sedan **Ja, spara**, slå upp en webbadress och kontrollera att bara domännamnet visas efter omladdning. Öppna en andra flik, välj **Nej tack** där och kontrollera att historiken försvinner i båda flikarna. Uppslag ska även fungera med blockerad lagring.

Den medföljande filen `cookieconsent-core.js` är den oförändrade filen `dist/core/cookieconsent-core.umd.js` från npm-paketet `vanilla-cookieconsent@3.3.1`. Se [MIT-licensen](cookieconsent-LICENSE.txt).
