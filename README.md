# Eseménykamera

Közös „eldobható fényképezőgép” eseményekre (esküvő, buli, szülinap).
A vendég beolvas egy QR-kódot, a böngészőben megnyílik a kamera, és készíthet
**N darab** (alapból 10) képet. A képek a szervező **Google Drive**-jára kerülnek.

- Nem kell appot telepíteni, böngészőben fut (iPhone: Safari, Android: Chrome).
- Több esemény kezelhető, mindegyiknek saját QR-kódja és Drive-mappája van.
- Eseményenként állítható:
  - hány képet készíthet egy vendég,
  - ki láthatja a képeket: **csak a szervező** vagy **a vendégek is** (közös galéria),
  - nyitva van-e még a fotózás,
  - bekérje-e a vendég nevét.
- Rossz térerőnél a képek a telefonon várakoznak, és később automatikusan feltöltődnek.
- A szervezői felületen nyomtatható QR-kártya készíthető az asztalokra.

## Hogyan működik

```
QR-kód ──► https://<a-te-címed>/e/<esemény-azonosító>
             │  böngészős kamera, „10 kép maradt”
             ▼
         Node.js szerver ──► Google Drive: Eseménykamera/<Esemény neve>/*.jpg
```

A szerver a szervező nevében, OAuth-tal dolgozik, és csak `drive.file` jogosultságot kér.
Ez azt jelenti, hogy **csak a saját maga által létrehozott mappákat és fájlokat látja**,
a Drive többi részéhez nem fér hozzá. Külön adatbázis nem kell: az esemény
beállításai az eseménymappa leírásában vannak.

**A korlátról:** a „10 kép” limit eszközönként (böngészőnként) számolódik.
Bejelentkezés nélkül ezt nem lehet tökéletesen kikényszeríteni: inkognitó ablakban vagy
másik böngészőben valaki újrakezdheti. Egy esküvőn ez várhatóan nem gond.

## Kipróbálás a saját gépeden (Drive nélkül)

Kell hozzá: Node.js 20.12 vagy újabb.

```bash
npm install
cp .env.example .env     # állíts be ADMIN_PASSWORD-öt
npm start
```

Ezután nyisd meg a `http://localhost:3000/admin` oldalt, és hozz létre egy eseményt.
Ebben a módban (`STORAGE=local`) a képek a `data/` mappába kerülnek.

> A telefonos kamera csak **HTTPS**-en működik (kivétel: `localhost`). Ha a saját
> telefonoddal akarod tesztelni a gépeden futó appot, kell egy HTTPS-alagút,
> például a Cloudflare `cloudflared` eszköze (`cloudflared tunnel --url http://localhost:3000`).

## Egy kattintásos indítás (Windows)

Kattints duplán az **`Inditas.bat`** fájlra a `pov` mappában. Ez:
1. ha kell, telepíti a függőségeket, és letölti a `cloudflared.exe`-t a projekt mappájába,
2. elindít egy ideiglenes, nyilvános HTTPS-címet (Cloudflare quick tunnel),
3. ezzel a címmel elindítja az appot (a QR-kódok erre a címre mutatnak),
4. megnyitja a böngészőben a szervezői felületet.

Leállítás: zárd be az ablakot, vagy nyomj Ctrl+C-t. **A cím minden indításnál más**,
ezért a QR-kódokat minden indítás után újra kell nyomtatni/letölteni. Állandó címhez
saját domain vagy felhős tárhely kell. Ilyenkor a `.env`-ben a `PUBLIC_URL` legyen üres,
mert az indító felülírja.

## Google Drive beállítása (egyszer kell)

A Google Cloud Console felülete és a menük nevei időnként változnak,
ezért a lépések elnevezése eltérhet attól, amit látsz.

1. Nyisd meg a <https://console.cloud.google.com/> oldalt, és hozz létre egy új projektet.
2. **APIs & Services → Library**: keresd meg és kapcsold be a **Google Drive API**-t.
3. **OAuth consent screen** (újabban „Google Auth Platform”):
   - User type: **External**. Add meg az app nevét és az e-mail-címed.
   - Scope: `https://www.googleapis.com/auth/drive.file`
   - **Test users**: add hozzá a saját Gmail-címedet.
   - Éles (**In production**) módhoz a Google kötelezően kér **homepage URL**-t és
     **privacy policy URL**-t a Branding oldalon. Ezek az app élesítése után:
     `https://<a-te-címed>/` és `https://<a-te-címed>/adatvedelem`.
     Amíg ez nincs meg, *Testing* módban is működik, de a Google dokumentációja szerint
     ott a refresh token **7 nap után lejár**, ezért az esemény előtt 1–2 nappal
     futtasd újra az `npm run google-auth` parancsot, vagy publikáld az appot.
   - Mivel az app nincs ellenőrizve, belépéskor a Google figyelmeztetést mutathat
     („Google hasn't verified this app”). Saját használatra az „Advanced → Go to …”
     linkkel tovább lehet lépni.
4. **Credentials → Create credentials → OAuth client ID**, típusa: **Desktop app**.
   Másold be a Client ID-t és a Client secretet a `.env` fájlba
   (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`).
5. A saját gépeden futtasd ezt:
   ```bash
   npm run google-auth
   ```
   Nyisd meg a kiírt linket, és lépj be azzal a Gmail-fiókkal, amelyikbe a képeket menteni szeretnéd.
   A végén a parancs kiírja a `GOOGLE_REFRESH_TOKEN=...` sort. Ezt is írd be a `.env`-be.
6. A `.env`-ben állítsd be: `STORAGE=gdrive`. Indítsd újra az appot.
   Az első esemény létrehozásakor a Drive-odon megjelenik az **Eseménykamera** mappa.

## Állandó cím a géped nélkül: Render

Az app változtatás nélkül fut a Renderen „Web Service”-ként. Állandó címet kapsz
(pl. `https://esemenykamera.onrender.com`), és a gépednek nem kell mennie.

1. Regisztrálj a <https://render.com> oldalon a GitHub-fiókoddal.
2. **New → Web Service**, válaszd ki a `kosztelp/pov` repót (ha nem látszik, adj hozzáférést a Rendernek a GitHubon).
3. Beállítások:
   - **Name**: ebből lesz a cím (`<name>.onrender.com`), ha szabad
   - **Branch**: az az ág, amelyen a kód van
   - **Runtime**: Node · **Build Command**: `npm install` · **Start Command**: `npm start`
   - **Instance Type**: Free (vagy fizetős, lásd lent)
4. **Environment Variables**: `ADMIN_PASSWORD`, `SESSION_SECRET`, `STORAGE=gdrive`,
   `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN`, `CONTACT_EMAIL`.
   A `PUBLIC_URL` és a `PORT` maradjon ki (a portot a Render adja).
5. **Deploy Web Service.** Minden GitHub-feltöltés után automatikusan újratelepít.

Az ingyenes csomag a Render leírása szerint 15 perc forgalom nélkül leáll, és az első
megnyitás ilyenkor kb. egy percig tart. Az esemény napjára érdemes fizetős csomagra
váltani (a cím ettől nem változik), vagy legalább a vendégek érkezése előtt megnyitni az oldalt.

## Állandó cím a géped nélkül: Vercel (ingyenes Hobby csomag)

Az app a Vercelen „szerver nélküli” függvényként is fut (`api/index.js`, `vercel.json`).
Így állandó címet kapsz (pl. `https://esemenykamera.vercel.app`), és a gépednek nem kell mennie.
Ezt a beállítást még nem próbáltuk ki élesben; az első telepítésnél derülhetnek ki apróságok.

1. Regisztrálj a <https://vercel.com> oldalon a GitHub-fiókoddal (Hobby csomag).
2. **Add New → Project**, válaszd ki a `kosztelp/pov` repót. Ha nem látszik, a GitHub-engedélyeknél
   add hozzá a Vercelnek a repóhoz való hozzáférést.
3. Framework preset: **Other**. Build beállításokhoz nem kell nyúlni.
4. **Environment Variables** – ugyanazok, mint a `.env`-ben:
   `ADMIN_PASSWORD`, `SESSION_SECRET`, `STORAGE=gdrive`, `GOOGLE_CLIENT_ID`,
   `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN`, `CONTACT_EMAIL` (és ha akarod, `APP_NAME`).
   A `PUBLIC_URL` maradhat üres.
5. **Deploy.** A Vercel minden GitHub-feltöltés után automatikusan újratelepít.
6. Ha a kód nem a repó alapértelmezett ágán (`main`) van, a projekt beállításaiban
   (Settings → Git → Production Branch) állítsd be a megfelelő ágat.

Korlátok (a Vercel dokumentációja szerint): egy kérés legfeljebb 4,5 MB lehet. Az app a képeket
feltöltés előtt kicsinyíti (kb. 0,5–1,5 MB), így ez elég. Helyi lemez nincs, ezért csak
`STORAGE=gdrive` működik.

## Élesítés (hogy a vendégek elérjék)

Bármilyen tárhely jó, amely Node.js-t futtat és HTTPS-t ad (pl. Render, Railway, Fly.io,
vagy egy saját VPS). A beállítandó környezeti változók:

| Változó | Érték |
|---|---|
| `ADMIN_PASSWORD` | hosszú jelszó a szervezői felülethez |
| `ADMIN_PATH` | nem kötelező: a szervezői felület címe (alapból `admin`, pl. `szervezo-k7m2`) |
| `SESSION_SECRET` | hosszú véletlen szöveg |
| `CONTACT_EMAIL` | kapcsolati e-mail az adatvédelmi oldalon |
| `PUBLIC_URL` | az app nyilvános címe, pl. `https://kamera.valami.hu` (ebbe mutat a QR) |
| `STORAGE` | `gdrive` |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN` | lásd fent |

Indítóparancs: `npm start`.

Figyelj rá, hogy az ingyenes csomagok egy része inaktivitás után „elalszik”, és az első
megnyitás ilyenkor lassú lehet. Az esemény napjára érdemes ezt ellenőrizni,
vagy fizetős, folyamatosan futó csomagot választani.

## Tesztek

```bash
npm test
```

A tesztek a helyi tárhellyel a teljes folyamatot lefedik: esemény létrehozása, 10 képes limit,
dupla feltöltés kiszűrése, láthatóság és lezárás. A Google Drive adaptert egy
memóriában futó, hamis Drive-val tesztelik. Ez nem helyettesíti a valódi Google-fiókkal végzett próbát.

## Teljes eltávolítás

Az app minden fájlját (beállítások: `.env`, helyi képek: `data/`, függőségek: `node_modules/`)
a projekt mappáján belül tárolja. **A `pov` mappa törlésével ezek mind eltűnnek.**

A mappán kívül csak ezek maradnak, ha a telepítés során létrejöttek (Windows):

| Mi | Hol | Törlés |
|---|---|---|
| Node.js | telepített program | `winget uninstall OpenJS.NodeJS.LTS` |
| Git (ha telepítetted) | telepített program | `winget uninstall Git.Git` |
| npm letöltési cache | `%LocalAppData%\npm-cache` | `npm cache clean --force` (a Node.js eltávolítása előtt), vagy a mappa törlése |
| Git bejelentkezési adat (ha kért a `git clone`) | Windows Hitelesítőadat-kezelő | Vezérlőpult → Hitelesítőadat-kezelő → Windows-hitelesítő adatok → `git:https://github.com` |
| cloudflared beállítási mappa (az ideiglenes tunnel valószínűleg nem hozza létre) | `C:\Users\<név>\.cloudflared` | ha létezik, a mappa törlése |
| A böngészőben tárolt eszközazonosító és feltöltési sor | a böngésző webhelyadatai (`localhost:3000`) | a böngészőben a webhely adatainak törlése |

Online (nem a gépeden) ezek maradnak:
- Google Cloud projekt: console.cloud.google.com → projekt → **Shut down**
- Az app hozzáférése a Google-fiókodhoz: myaccount.google.com → Biztonság → harmadik féltől származó alkalmazások → Eseménykamera → hozzáférés megszüntetése
- A képek a Drive-on: az **Eseménykamera** mappa
- Ha használtad: a Vercel-projekt (vercel.com → projekt → Settings → Delete Project)

## Tervek

- OneDrive tárhely: az adapter-felület (`src/storage/index.js`) erre elő van készítve.
- Kisebb előnézeti képek a galériához (most a teljes képeket tölti be).
- Késleltetett „előhívás” (pl. a képek csak másnap reggel látszanak).
