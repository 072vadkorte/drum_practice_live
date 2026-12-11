# Drum Practice – fejlesztési és infrastruktúra-követelmények

## 1. Alapelvek

- A meglévő működő funkciókat őrizd meg; ne írd újra indokolatlanul az alkalmazást, ne vezess be teljes PHP-keretrendszert.
- A MIDI-feldolgozás, metronóm, kottarajzolás, időzítés és gyakorlási kiértékelés lehetőleg kliensoldalon történjen.
- Minimalizáld a szerveroldali terhelést.
- Ingyenes, lehetőleg nyílt forráskódú, saját szerveren futtatható komponenseket használj; ne vezess be kötelező előfizetéses szolgáltatást.
- Hosszú távú bővíthetőség technológiaváltás nélkül; növekedéskor elsődlegesen a VPS CPU-, RAM- és tárhelykapacitását növeljük.
- A domain, VPS és esetleg elkerülhetetlen külső szolgáltatási díjak kivételével ne legyen rendszeres költség.

## 2. Fejlesztői környezet

- Projekt: `/media/vadkorte/Nezni/Development/Drum_practice`
- Helyi webcím: `http://localhost:8080`
- Szerkesztés: VS Code + Cline.
- Gazdarendszer: Pop!_OS 24.04 LTS, amd64.
- Docker adattároló: `/media/vadkorte/Nezni/DockerData/docker`
- Containerd adattároló: `/media/vadkorte/Nezni/DockerData/containerd`
- A Docker és containerd telepítve van, a Nezni ext4 partíció sikeres csatolásától függően indul. Ezekhez a rendszerbeállításokhoz nem kell hozzányúlni.

## 3. Meglévő infrastruktúra

| Komponens | Tesztelt verzió / funkció |
|---|---|
| Docker Engine CE | 29.10.2 (telepítéskor kiválasztott verzió) |
| Docker Compose | 5.8.1 |
| Nginx | stable-bookworm |
| PHP-FPM | 8.3.37 |
| OPcache | Aktív |
| MariaDB | 11.4.14 LTS |
| Valkey | 8.1 |
| PHP Redis extension | 6.2.0 |
| Composer | 2.11.3 |
| Phinx | 0.16.12 |
| Restic | 0.18.1 |
| Cron | Időzített háttérfeladatok |
| DBeaver Community | Helyi adatbázis-adminisztráció |

PHP-bővítmények: PDO, pdo_mysql, mbstring, intl, curl, zip, dom, SimpleXML, xmlreader, xmlwriter, xml, session, openssl, sodium, fileinfo, json, OPcache, redis. A fejlesztői OPcache ellenőrzi a fájlok változását.

Már létező konfigurációk:

- `compose.yaml`
- `compose.dev.yaml`
- `compose.cron.yaml`
- `compose.backup.yaml`
- `docker/php/Dockerfile`
- `docker/php/development.ini`
- `docker/nginx/default.conf`
- `docker/cron/crontab`
- `phinx.php`
- `composer.json`, `composer.lock`
- `.env`, `.env.example`, `.gitignore`, `.dockerignore`

A `.env` COMPOSE_FILE változója automatikusan betölti a Compose-fájlokat. A meglévő infrastruktúrát vizsgáld meg, ne hozd létre ismét feleslegesen. A pontos image-digesteket az élesítés előtt kell rögzíteni; jelenleg az image-címkék nem mind rögzített alverziók.

## 4. Docker használata

A projektkönyvtárban:

| Feladat | Parancs |
|---|---|
| Indítás | `docker compose up -d` |
| Leállítás | `docker compose stop` |
| Állapot | `docker compose ps` |
| Naplók | `docker compose logs --tail=50` |
| Újraépítés | `docker compose up -d --build` |
| PHP CLI | `docker compose exec -T php php` |
| Migráció | `docker compose exec -T php php vendor/bin/phinx migrate -c phinx.php` |
| Migrációk állapota | `docker compose exec -T php php vendor/bin/phinx status -c phinx.php` |

A forráskód bind mounttal csatolt; PHP-, HTML-, CSS- és JS-módosításokhoz nem kell újraépíteni. Dockerfile-változáskor újraépítés szükséges. A fejlesztői PHP UID/GID 1000:1000. A forráskód a konténer számára csak olvasható, de a VS Code-ban módosítható. A Composer telepítési műveleteihez külön ideiglenes írható csatolás használható.

Adatvesztést okozó parancsokat (pl. `docker compose down -v`) ne használj.

## 5. Adatbázis

MariaDB Community, PDO + pdo_mysql, paraméterezett lekérdezések, utf8mb4.

- Belső host: `mariadb`, port: 3306
- Adatbázis: `drum_practice`, alkalmazásfelhasználó: `drum_app`
- Környezeti változók: DB_HOST, DB_PORT, DB_NAME, DB_USER, DB_PASSWORD.
- Jelszó környezeti változóból; ne kerüljön a PHP-kódba vagy naplóba.
- Tartós tárolás: Docker volume.
- Szerkezeti változtatások Phinx-migrációkkal: `database/migrations/`; seed adatok: `database/seeds/`.
- DBeaver helyi elérés: 127.0.0.1:3306, élesben SSH-alagúton keresztül.
- PDO-kapcsolat tesztelve, Phinx konfigurálva, alkalmazástáblák még nincsenek kialakítva.

## 6. Valkey

- Belső host: `valkey`, port: 6379.
- Környezeti változók: VALKEY_HOST, VALKEY_PORT.
- PHP Redis-bővítmény és Valkey-kapcsolat tesztelve.
- PHP session-kezelés már Valkey-alapú, strict mode és session locking beállítva, visszaolvasási próba sikeres.
- Használható cache-re, API-kéréskorlátozásra, jogosultságok rövid idejű gyorsítótárazására.
- Fontos és tartós adatok elsődleges tárolója a MariaDB; a cache elvesztése ne okozzon adatvesztést.

## 7. Felhasználói fiókok és belépés

- Nyilvános üdvözlőoldal, FAQ, súgó és tájékoztató oldalak (még elkészítendők).
- Az alkalmazás használatához bejelentkezés szükséges.
- Google OAuth / OpenID Connect, később további szolgáltatók is hozzáadhatók.
- Saját belső, szolgáltatófüggetlen felhasználói azonosító; nem e-mail-cím alapján.
- Nincs saját jelszókezelés, regisztrációs vagy marketing e-mail.
- Helyi ingyenes, prémium és admin tesztfiókok; tesztbejelentkezés nem kerülhet élesbe.
- A kliensoldali JS teljes másolásvédelme nem garantálható; a védett szerverfunkciókat és adatokat szerveroldalon kell biztosítani.

## 8. Jogosultságok

| Funkció | Látogató | Free | Premium | Admin |
|---|---|---|---|---|
| Üdvözlőlap, FAQ | Igen | Igen | Igen | Igen |
| Gyakorló, saját statisztika | Nem | Igen | Igen | Igen |
| Alapkották, default dobkészlet | Nem | Igen | Igen | Igen |
| Személyes elsődleges és alternatív MIDI-értékek, kalibráció, gyári érték visszaállítása | Nem | Igen | Igen | Igen |
| Saját kották feltöltése és kezelése | Nem | Nem | Igen | Igen |
| Több saját dobkészlet mentése, hangszerek hozzáadása/eltávolítása, hangjegyfej és kottapozíció módosítása | Nem | Nem | Igen | Igen |
| Közös adatok és felhasználók adminisztrációja | Nem | Nem | Nem | Igen |

A prémium menüpontok az ingyenes felhasználónak láthatók, de nem használhatók. Minden védett műveletnél szerveroldali jogosultság- és tulajdonos-ellenőrzés kell; a JavaScript gombtiltás nem elegendő.

## 9. Prémium jogosultság

A jogosultság szolgáltatófüggetlen, központi PHP-réteg kezeli.

- Patreon-előfizetés.
- Admin által biztosított ingyenes prémium (család, tesztelők stb.).
- Később más előfizetési szolgáltató.
- Admin prémium: határozott vagy határozatlan időre, megjegyzéssel, visszavonhatóan.
- Lejárat esetén free szintre visszaállítás, a korábbi személyes adatok automatikus törlése nélkül.
- Az admin által biztosított premium nem függ a Patreontól.
- A szolgáltatói állapot ellenőrzése, átmeneti API-hibák kezelése és jogosultságok lejárata központilag történjen.

## 10. Adattárolás

- Minden felhasználó személyes adatai elkülönülnek.
- MariaDB: felhasználók, belépési szolgáltatók azonosítói, jogosultságok, előfizetések, beállítások, statisztikák, fájlok nyilvántartása és tulajdonosai.
- Kották és dobkészletek fájlalapú tárolása megtartható, központi PHP-fájlkezelő rétegen keresztül.
- Személyes fájlok védett Docker volume-ban, a nyilvános webkönyvtáron kívül.
- Felhasználói könyvtárak belső azonosító alapján; a fizikai tárolási mód később központilag cserélhető.
- A jelenlegi `drums/`, `scores/`, `stats/`, `logs/` könyvtárak átmenetileg írhatók a PHP-konténerből a meglévő alkalmazás kompatibilitása miatt. Írás/törlés tesztelve.
- A többfelhasználós tároló kialakításakor módosítani kell a Docker-konfigurációt és meg kell szüntetni a személyes adatok közvetlen webes elérését.

## 11. Közös alapadatok

- A default dobkészlet és alapkották bármely bejelentkezett felhasználónak betölthetők.
- A felhasználó nem törölheti és nem írhatja felül a közös eredetit.
- A default MIDI-értékek módosítása csak az adott felhasználó saját beállításaiban jelenhet meg; elegendő lehet az eltéréseket menteni.
- Gyári értékek visszaállíthatók; a kalibráció szükség esetén eszközönként különülhet el.
- Prémium felhasználó saját szerkeszthető dobkészleteket menthet.

## 12. Adminisztráció és további funkciók

- Felhasználók keresése, tiltása és feloldása.
- Prémium kiosztása és visszavonása.
- Default dobkészletek és alapkották adminisztrációja.
- Karbantartási mód, alkalmazáson belüli értesítések, adminisztrációs napló.
- Fiók és saját adatok törlése, saját adatok exportálása (export már létező funkció, többfelhasználós változatban ellenőrizendő).
- Többnyelvűség (folyamatban).
- Konfigurálható korlátok: fájlméret, fájlformátum, saját kották és dobkészletek száma, felhasználónkénti tárhely, statisztikák megőrzése, API-kérések gyakorisága, session időtartama.
- Domainhez tartozó kapcsolattartási e-mail-cím hibák és ötletek bejelentéséhez; az alkalmazásból nem küldünk automatikus e-maileket.
- A jelenlegi kottaszerkesztő nem része az első nyilvános verziónak; a kották betöltését és kezelését biztosítani kell.
- Kép/PDF → MusicXML konvertáló külön alkalmazás, esetleg külön VPS-en.

## 13. Biztonság

- Kizárólag az Nginx szolgáljon ki webes kéréseket.
- A helyi webport 127.0.0.1:8080; a fejlesztői MariaDB 127.0.0.1:3306.
- Éles környezetben a PHP-FPM, MariaDB, Valkey és személyes fájltároló ne legyen nyilvánosan elérhető.
- Külön frontend és backend hálózat; külső szolgáltatói API-khoz szükséges kimenő kapcsolat biztosítása.
- Paraméterezett SQL, CSRF-, XSS- és fájlútvonal-manipuláció elleni védelem, biztonságos XML-feldolgozás.
- Feltöltött fájlok tartalmi és méretellenőrzése, futtatható kód tiltása a feltöltési könyvtárakban.
- Védett végpontok és adatok szerveroldali hitelesítése; session-azonosító megújítása belépéskor.
- Éles HTTPS, biztonságos cookie-beállítások, titkok védelme.
- A forráskód a futó alkalmazás számára csak olvasható.
- A .env, titkos kulcsok, jelszavak nem kerülhetnek GitHubra vagy a webes kiszolgálásba.
- A jelenlegi Nginx konfiguráció csak helyi kompatibilitási konfiguráció, nem éles biztonsági konfiguráció.

## 14. Mentés és háttérfeladatok

Cron konténer fut, de tényleges ütemezett feladatok még nincsenek. A Restic helyi titkosított repository létrehozása, mentése, ellenőrzése és visszaolvasása tesztelve.

- A Restic igény szerint fut, nem állandó konténer.
- Helyi backup-forrás: `backups/`, repository: Docker volume.
- RESTIC_PASSWORD környezeti változóból; a titkosítási jelszó külön biztonságos helyen is megőrzendő.
- Végleges adatstruktúrához konzisztens MariaDB-mentést és személyes fájlok együttes mentését kell kialakítani.
- Éles célállomás: meglévő különálló, 1 TB-os, SSH/SFTP-hozzáférésű tárhelyes VPS. Elkülönített jogosultság, szabad tárhely biztosítása, törlés elleni védelem és visszaállítási próba.
- Cron feladatai: előfizetések ellenőrzése, mentések, ideiglenes fájlok takarítása, szükséges karbantartás.
- Mentési ütemezés és tényleges automatizálás később készül el.

## 15. Éles VPS és üzemeltetés

- Debian 13, amd64, grafikus felület és Plesk nélkül.
- Élesben is Docker Engine + Compose, ugyanazokkal a tesztelt alkalmazáskomponensekkel.
- Közös compose.yaml; külön dev és később prod konfiguráció. Éles image konkrét tesztelt Git-verzióból.
- HTTPS: Let's Encrypt + Certbot, automatikus tanúsítványmegújítás.
- Uptime Kuma a külső tárhelyes VPS-en, ha ott futtatható.
- Docker healthcheck, Nginx/PHP naplózás és naplóméret-korlátozás.
- DBeaver távoli SSH-alagúton, adatbázisport nem nyilvános.
- Helyi tesztelés, majd VPS-es teszt, végül élesítés. Ezután nincs folyamatos párhuzamos tesztkörnyezet.
- Nincs automatikus alkalmazásfrissítés, rendszeres funkcióátírás vagy CI/CD.
- Rögzített image-verziók és függőségek; kontrollált, előzetesen ellenőrzött biztonsági frissítések és szükséges hibajavítások.
- Nem kell Kubernetes, Plesk, Laravel, levelezőszerver, külön objektumtároló, Prometheus vagy Grafana az induláshoz.
- PHPUnit, Playwright és k6 kérdését a tesztelési szakaszban vesszük elő.

## 16. Fejlesztési munkamódszer

A feladat előtt vizsgáld meg a meglévő kódot és konfigurációkat. A meglévő működő részeket őrizd meg, ne vezess be jóváhagyás nélkül új funkciót vagy technológiát. Elkülönített, ellenőrizhető lépésekben dolgozz. A tényleges többfelhasználós logika megírása a VS Code-ban történik.

**Jelenlegi állapot:** a fejlesztői Docker-infrastruktúra használatra kész, az eredeti app betöltése, adatbázis-kapcsolat, Valkey session, fájlírás, Composer, Phinx, DBeaver és Restic alapműködése ellenőrizve. A többfelhasználós alkalmazás, a végleges éles konfiguráció, OAuth/Patreon-integráció, automatizált mentések és háttérfeladatok még elkészítendők.
