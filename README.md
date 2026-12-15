# DNS Checker

[Öppna DNS Checker på GitHub Pages](https://caripson.github.io/dns-checker/).

Slå upp DNS-poster direkt i webbläsaren via Cloudflare eller Google. Verktyget visar posternas värde, namn och TTL, samt svarstid och DNSSEC-status när resolvern har validerat svaret.

## Använd verktyget

1. Skriv ett domännamn eller klistra in en webbadress.
2. Välj posttyp och resolver, och tryck på **Slå upp**.
3. Läs svaret i tabellen eller ladda ned det som text.

Verktyget stödjer A, AAAA, CNAME, MX, NS, PTR, SOA, SRV och TXT. För omvänd DNS väljer du PTR och anger en IPv4- eller IPv6-adress. För SRV anger du hela tjänstenamnet, till exempel `_sip._tcp.example.com`.

Under **IP-blocklista** kan du kontrollera en IPv4-adress mot [SpamCop](https://www.spamcop.net/fom-serve/cache/351.html). Verktyget frågar även efter SpamCops testpost så att ett nekande svar kan skiljas från ett problem med uppslaget. På en A- eller AAAA-post kan du välja **Visa IP-info** för att hämta ungefärlig plats och nätägare från [IP Guide](https://ip.guide/).

DNS-frågor skickas till vald resolver över HTTPS. De senaste DNS-uppslagen sparas lokalt i webbläsaren och kan rensas från sidan. Positiva DNS-svar lagras i den öppna fliken i upp till fem minuter och högst så länge som posternas TTL tillåter. `clearCache()` i utvecklarkonsolen tömmer flikens DNS-cache.

## Kör lokalt

Öppna `index.html` i webbläsaren eller kör `python3 -m http.server 8000` i projektmappen och gå till `http://localhost:8000`. Internetanslutning krävs för externa uppslag. Projektet har inga byggsteg.
