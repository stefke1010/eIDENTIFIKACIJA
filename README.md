# eIDENTIFIKACIJA

Centralni identitetski servis. Postojeće HTML stranice ostaju sačuvane, a backend se razvija postepeno.

## Tehnologije

- Node.js 24+
- Express 5
- Turso (libSQL) preko `@libsql/client`
- Wasmer Edge za hosting

## Lokalno pokretanje

1. Instalirati Node.js 24 ili noviji.
2. Pokrenuti `npm install`.
3. Kopirati `.env.example` u `.env`.
4. Uneti Turso URL i token u lokalni `.env` fajl.
5. Pokrenuti `npm start`.

Nikada ne commit-ovati `.env` niti slati Turso token u GitHub ili razgovor.

## Provera baze

Otvoriti `/api/health`. Odgovor sa `ok: true` i `database: "connected"` znači da je server uspešno izvršio probni upit ka Turso bazi.

## Napomena

Ovo je početni backend temelj. Registracija, prijava, sesije i OpenID Connect još nisu implementirani. Trenutni ekran za prijavu ne treba smatrati pravom autentifikacijom dok se serverska provera ne završi.
