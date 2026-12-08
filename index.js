/* index.js
   Dob gyakorlo oldal logikaja.

   FELOSZTAS:
   - BETOLTES: az aktiv dobkeszlet + aktiv kotta a localStorage-bol
     (drumActiveKit / drumActiveScore). A keszlet/kotta valasztasa a sajat
     oldalukon tortenik (Dobkeszlet / Kotta betolto) — itt csak HASZNALJUK.
   - KOTTA-MODELL: a sajat XML (drumscore) beolvasasa UTEM-alapu modelle:
       score.measures[].events[] = { pos, midi, dur, voice, step, octave,
                                     head, stem, beam, accent, triplet }
     A RAJZOLAS KIZAROLAG a kottabol szarmazik (pos = vizszintes,
     step/octave = fuggoleges, head/stem/beam = jeloles).
   - METRONOM MAG: look-ahead scheduler (setInterval ~25 ms + Web Audio ora),
     dinamikus BPM-mel (mozgo nextNoteTime).
   - JATEK: felkeszules (2 mp) -> 4-3-2-1 beszamolo -> meres (utem-alapon).

   Nincs benne semmi a regi (pozicio-racs / szelet) rendszerbol. */

(function () {
    "use strict";

    // BUILD-AZONOSITO: a log elejere kiirjuk, hogy BARMELY kornyezetben
    //  (VPS, telefon, WebView) azonnal lathato legyen, MELYIK verzio fut.
    //  Igy a "nem mukodik" esetek tobbsege (elavult cache, a szerverre nem
    //  frissult fajl) mar az ELSO sorbol kiderul. Emeld, ha a fajl valtozik!
    const BUILD = "v20";

    // --- TELJESITMENY-MERES (beepitett, ?perf=1 eseten aktiv) --------------
    // Hasznalat: index.html?perf=1  -> a konzolba 3 masodpercenkent kiirja a
    // TOP 5 legtobb idot vivo fuggvenyt. Eles hasznalatban (a ?perf nelkul)
    // NINCS meres — nulla tobbletterheles.
    // FONTOS: a fajl ELEJEN kell lennie, mert a metDraw/metTick mar hasznalja.
    const PERF_ON = (typeof location !== "undefined") &&
        /[?&]perf=1/.test(location.search);
    const perfData = {};
    function perfAdd(name, ms) {
        if (!PERF_ON) return;
        const d = perfData[name] || (perfData[name] = { n: 0, ms: 0, max: 0 });
        d.n++; d.ms += ms; if (ms > d.max) d.max = ms;
    }

    // A kurzor MERET-CACHE (a getBoundingClientRect helyett): a metDraw
    // 60x/sec fut, es a meres LAYOUT-ot kenyszerit — ezert cache-eljuk.
    // Ervenytelenites: uj sor rajzolasa (renderPaper) es ablak-atmeretezes.
    // FONTOS: a fajl ELEJEN van (a renderPaper/drawCursor mar hasznalja).
    let cursorRectCache = null;
    let cursorRectCacheRow = -1;

    // Ablak-atmeretezes: a kurzor meret-cache ujraszamolasa (a kotta skala valtozik).
    window.addEventListener("resize", function () {
        resetCursorCache();
    });

    const ACTIVE_KIT_KEY = "drumActiveKit";
    const ACTIVE_SCORE_KEY = "drumActiveScore";   // az aktiv kotta (a Betolto oldal irja)
    // A GYAKORLO BEALLITASAI (BPM, ismetles, dinamikus, kapcsolok, szakasz).
    //  A localStorage-ba mentjuk, igy az oldal ujratoltese (vagy a Statisztika
    //  oldalrol visszateres) utan NEM all vissza minden az alapallapotra.
    const SETTINGS_KEY = "drumPracticeSettings";
    // BEALLITAS-BETOLTES ALLAPOT: amig `false`, a `saveSettings` NEM ir a
    //  localStorage-ba. Ez vedi a tarolt beallitasokat az INDULAS kozbeni
    //  felulirastol: a bongeszo F5 utan visszaallithatja az urlap-elemeket
    //  (form-restore), es ez valtozas-esemenyeket valthat ki — azok a
    //  `loadSettings` ELOTT futnanak, es FELULIRNAK a tarolt beallitasokat
    //  az alapallapottal. A kapu a betoltes utan nyilik ki.
    let settingsLoaded = false;
    // FONTOS: nincs beégetett "alap" kotta/készlet! Ha nincs aktív beállítva
    // (elso inditas, vagy a felhasznalo meg nem valasztott), akkor a SZERVEREN
    // levo LISTA ELSO elemet toltjuk be — de NEM tesszuk aktivva (az aktiv
    // beallitasa a Kotta kezelo / Dobkeszlet oldal "🎼 Gyakorlóba" gombja).
    const SCORE_LIST_URL = "scores.php?action=list";
    const KIT_LIST_URL = "drums.php?action=list";

    // A sajat XML felbontasa: 1 negyed = 24 egyseg (DIV = 24).
    //  Igy MINDEN hossz EGESZ szam (es a TRIOLA is):
    //    negyed = 24, nyolcad = 12, tizenhatod = 6, TRIOLA = 8 (3 db = 24).
    //  (A regi kottak divisions=4 -> a parse ratio=6-tal normalizal.)
    const DIV = 24;

    // A KOZOS rajzolo (score-render.js) — a KINEZET egy forrasa.
    const SR = window.ScoreRender;

    let currentKitFile = "";
    let kitInstruments = [];    // a betoltott keszlet hangszerei
    let score = null;           // a betoltott kotta MODELLJE (measures[].events[])
    let currentScoreFile = "";  // a betoltott kotta fajlneve (a stat nevehez)

    let rowStart = 0;           // a lathato felso sor UTEME (measure index)

    // --- ISMETLES-SZAKASZ (kezdet / veg) ---
    //  A kezdet/veg a LATHATO sor bal (0) vagy jobb (1) uteme. A checkboxok
    //  alapbol KIKAPCSOLVA; a szakasz csak akkor ervenyes, ha MINDKETTO be van
    //  kapcsolva es a kezdet nincs a veg utan.
    let repeatStart = null;             // abszolut utem-index (vagy null)
    let repeatEnd = null;               // abszolut utem-index (vagy null)

    // A gyakorlas INDULASAKOR a lathato sor (rowStart). Ha a szakasz miatt a
    // nezet atugrik a szakasz elejere, ezt a leallitasnal visszaallitjuk.
    let rowStartBeforePractice = null;

    // GYAKORLAS-AKTIV jelzo: igaz, amig a gyakorlas (felkeszules/beszamolo/
    // jatek) tart. A kotta-rajzolas ekkor mutatja CSAK a szakaszt.
    let practiceActive = false;

    // --- Jatek-allapot ---
    let BPM = 100;
    let isPracticing = false;
    let isLooping = false;              // Ismetles: alapbol KI (a valtas-dolgok is inaktivak)
    let showMetronomeLine = true;       // Metronom-vonal: alapbol BEKAPCSOLVA (teszthez)
    let beatMode = 4;                   // "1 <-> 4" csuszka: 1 = CSAK az 1. (hangsulyos)
                                        //   negyeden ut/jelenik meg a metronom; 4 = MIND a 4
                                        //   negyeden (1 hangsulyos + 3 halk). Alap: 4.
    let metronomeSoundOn = true;        // Metronom hang: alapbol BEKAPCSOLVA
    let dinamikusOn = false;            // "Dinamikus" csuszkakapcsolo: alapbol KI (az ismetles is KI)
    // A DINAMIKUS TEMPO sajat allapota (a gyakorlas eletciklusahoz kotve):
    // FONTOS: a dinamikus mostantol KOR-ALAPU (nem utem-alapu). Minden lejatszott
    //  ISMETLES-KOR vegen ertekelunk EGYSZER, es a `dynLoop` darab kor utan
    //  valtunk BPM-et (gyorsul/lassul).
    let dynLoopsDone = 0;               // hany KOR-t ertekeltunk mar (a "latott" kor)
    let dynLoopSeen = false;            // lattunk-e mar KORHATART (az elso kornel false)
    let dynChanges = [];                // a tempo-valtozasok naploja (teszteleshez)
    // A KOR-ALAPU dinamikus gyujtoje: a `dynLoop` kor ATLAGA alapjan dontunk.
    let pendingGoodSum = 0;             // a kozbulso korok "jo arany" osszege
    let pendingLoopCnt = 0;             // hany kor gyult ossze a dontes ota

    // A KIHAGYAS-FIGYELES allapota (a `metTick` 100 ms-onkent hivja).
    //  FONTOS: itt vannak a fajl elejen (a metStart es a metTick egyarant
    //  latja oket) — nem a kesobbi, funkcio mellett.
    let skipLoopCount = 0;      // ismetlesnel hanyadik KORNAL jarunk
    let skipCheckTick = 0;      // a skip-check ritkito szamlaloja (25 ms tick)
    const SKIP_CHECK_EVERY = 4; // 4 tick = 100 ms (a metTick 25 ms-onkent fut)
    let startBpm = 60;                  // a gyakorlas KEZDO BPM-je (a statisztikahoz)

    // A dinamikus BPM LEPESE: FIX BPM (nem aranyos). A felhasznalo valasztja
    // a "Váltáskor: +N BPM" csuszkaval (0..10 BPM). Alap: 0 (nincs valtas).
    //  A 0 azt jelenti, hogy NEM valtunk BPM-et (a csuszka "kikapcsolt").
    let dynStepBpm = 0;
    const DYN_STEP_MIN = 0;
    const DYN_STEP_MAX = 10;
    // Hany KOR utan valtunk BPM-et (0..10). Alap: 0 (nincs valtas).
    //  A 0 itt is "nincs valtas"-t jelent (nem gyulnek a korok).
    let dynLoop = 0;
    // A dinamikus valtas VISSZAJELZESE (a kottan): ennyi ideig latszik
    //  a zold "+" / piros "0" jel, majd magatol eltunik.
    const TEMPO_FB_MS = 1500;
    // A VALTAS % KUSZOBE (10..100%): a DINAMIKUS modban csak akkor valtunk,
    //  ha a `dynLoop` kor ATLAG-pontossaga eleri a beallitott erteket.
    //  Alap: 50%.
    let dynPercent = 50;
    const DYN_PERCENT_MIN = 10;
    const DYN_PERCENT_MAX = 100;
    let audioCtx = null;
    // A KIMENETI KÉSLELTETÉS (s): a Web Audio a hangot nem pontosan a
    //  `currentTime`-kor szólaltatja meg, hanem `baseLatency + outputLatency`
    //  késleltetéssel. A dobos a HALLOTT kattogásra üt, ezért a mérést
    //  (és a kurzort) ehhez kell igazítani — különben minden ütés
    //  szisztematikusan "+X ms" lesz.
    let latencySec = 0;
    let latencyFromCalib = false;   // a kalibrált értékből jön-e
    function updateLatency() {
        // A MÉRT (kalibrált) érték ELSŐBBSÉGET élvez: a Dobkészlet oldalon
        //  elvégzett kalibráció (drumLatencyMs) a teljes kimeneti láncot méri
        //  (böngésző + hardver), ezért pontosabb, mint a böngésző `baseLatency`.
        try {
            const saved = parseInt(localStorage.getItem("drumLatencyMs"), 10);
            if (isFinite(saved) && saved > 0 && saved <= 500) {
                latencySec = saved / 1000;
                latencyFromCalib = true;
                return;
            }
        } catch (e) { /* privat mod: csendben elnyeljuk */ }
        latencyFromCalib = false;

        // Nincs kalibráció -> a böngésző értéke (ha adja).
        if (!audioCtx) { latencySec = 0; return; }
        let lat = (typeof audioCtx.baseLatency === "number") ? audioCtx.baseLatency : 0;
        const out = audioCtx.outputLatency;
        // Az outputLatency (Chrome 102+) a hardver késleltetése — de néha
        //  hibás/0. Csak értelmes tartományban vesszük (0 < x < 0.5 s).
        if (typeof out === "number" && out > 0 && out < 0.5) lat += out;
        latencySec = Math.max(0, Math.min(0.5, lat));
    }
    let animFrameId = null;
    let sessionHits = [];
    let expectedDone = {};        // mely (utem,pos) helyeken lett megutve az elvart utes

    // TELJESITMENY: az utemenkenti utesek GYORS eleresehez a `sessionHits`-et
    // utem-index szerint is nyilvantartjuk. Igy a dinamikus tempo ertekeles
    // NEM jarja be a teljes listat — ez okozott laggot ismetelt (loop)
    // gyakorlasnal, ahol a lista koronkent tovabb no.
    let sessionHitsByMeasure = {};      // { measureIndex: [hit, ...] }

    function sessionHitAdd(hit) {
        sessionHits.push(hit);
        const mi = hit.measureIndex;
        if (mi === undefined || mi === null) return;
        if (!sessionHitsByMeasure[mi]) sessionHitsByMeasure[mi] = [];
        sessionHitsByMeasure[mi].push(hit);
    }

    function sessionHitsReset() {
        sessionHits = [];
        sessionHitsByMeasure = {};
        lastHitByPadMs = {};
    }

    // A LEGUTOBBI utes ideje HANGSZERENKENT (audio-alapu ms).
    //  FONTOS: a rezges-szures (BOUNCE_MS) a dob SZERKEZETENEK berezgeset
    //  szuri — az CSAK UGYANARRA a hangszert erinti. Egy Kick+Snare+Hi-Hat
    //  egyszerre (akcentus) NEM berezges, tehat a korabbi GLOBALIS szures
    //  helytelenul eldobta a tobbi hangszert (-> hamis "kihagyott").
    let lastHitByPadMs = {};

    // A "nem elvart" utesek szama + LISTAJA (a log-hoz / diagnosztikahoz — a
    //  statisztikaba NEM kerulnek be, lasd a felhasznaloi dontest).
    let strayHitCount = 0;
    let strayHits = [];

    // A DINAMIKUS TEMPO allapotanak nullazasa (uj gyakorlas / teszt-alapallapot).
    function resetDynamicState() {
        dynLoopsDone = 0;      // meg egy KOR-t sem ertekeltunk
        dynLoopSeen = false;   // az elso korhatart meg nem lattuk
        dynChanges = [];       // a valtozas-naplo urul
        pendingGoodSum = 0;    // a kor-ATLAG gyujtoje urul
        pendingLoopCnt = 0;
        lastHitByPadMs = {};   // a rezges-szures allapota is urul
        strayHitCount = 0;     // a nem-elvart utesek szamlaloja urul
        strayHits = [];        // es a listaja is
        skipLoopCount = 0;     // a kihagyas-figyeles kor-szamlaloja urul
        skipCheckTick = 0;     // es a ritkito szamlalo is
    }

    // --- BEALLITASOK MENTESE (localStorage) --------------------------------
    //  A gyakorlo beallitasai az oldal ujratoltese utan is MEGMARADNAK.
    //  A JSON-t egyetlen kulcs alatt taroljuk (SETTINGS_KEY).
    function saveSettings() {
        // FONTOS: amig a MENTETT allapot nincs betoltve (`loadSettings`),
        //  SEMMIT nem irunk a localStorage-ba (l. a `settingsLoaded` kaput).
        if (!settingsLoaded) return;
        try {
            const json = JSON.stringify({
                bpm: BPM,
                isLooping: isLooping,
                dinamikusOn: dinamikusOn,
                dynLoop: dynLoop,
                dynStepBpm: dynStepBpm,
                dynPercent: dynPercent,
                beatMode: beatMode,
                metronomeSoundOn: metronomeSoundOn,
                showMetronomeLine: showMetronomeLine,
                repeatStart: repeatStart,
                repeatEnd: repeatEnd
            });
            localStorage.setItem(SETTINGS_KEY, json);
            // ELLENORZES: ne nyeljük el CSENDBEN, ha a bongeszo nem tarolja el
            //  (egyes WebView-ek / privat mod). Ha a visszaolvasas nem egyezik,
            //  jelezzuk — igy azonnal latszik, hogy a mentes nem marad meg.
            if (localStorage.getItem(SETTINGS_KEY) !== json) {
                log("⚠ A beállítás nem tárolódik el (localStorage írás sikertelen).");
            }
        } catch (e) {
            log("⚠ localStorage mentési hiba: " + (e && e.message ? e.message : e));
        }
    }

    // A mentett beallitasok betoltese. `true`, ha volt mentett allapot.
    function loadSettings() {
        let raw = null;
        try { raw = localStorage.getItem(SETTINGS_KEY); } catch (e) { return false; }
        if (!raw) return false;
        let s = null;
        try { s = JSON.parse(raw); } catch (e) { return false; }
        if (!s || typeof s !== "object") return false;

        // Szamok: csak akkor vesszuk at, ha ertelmesek.
        if (typeof s.bpm === "number" && s.bpm >= 40 && s.bpm <= 220) BPM = Math.round(s.bpm);
        if (typeof s.isLooping === "boolean") isLooping = s.isLooping;
        if (typeof s.dinamikusOn === "boolean") dinamikusOn = s.dinamikusOn;
        if (typeof s.dynLoop === "number") dynLoop = Math.max(0, Math.min(DYN_STEP_MAX, Math.round(s.dynLoop)));
        if (typeof s.dynStepBpm === "number") dynStepBpm = Math.max(0, Math.min(DYN_STEP_MAX, Math.round(s.dynStepBpm)));
        if (typeof s.dynPercent === "number") {
            dynPercent = Math.max(DYN_PERCENT_MIN, Math.min(DYN_PERCENT_MAX, Math.round(s.dynPercent / 10) * 10));
        }
        if (typeof s.beatMode === "number") beatMode = (s.beatMode === 1) ? 1 : 4;
        if (typeof s.metronomeSoundOn === "boolean") metronomeSoundOn = s.metronomeSoundOn;
        if (typeof s.showMetronomeLine === "boolean") showMetronomeLine = s.showMetronomeLine;
        // A kijelolt SZAKASZ (ket utem-index vagy null).
        repeatStart = (typeof s.repeatStart === "number") ? s.repeatStart : null;
        repeatEnd = (typeof s.repeatEnd === "number") ? s.repeatEnd : null;
        return true;
    }
    // A KIJELOLT SZAKASZ visszaallitasa a MENTETT allapotbol (indulaskor).
    //  A `repeatStart`/`repeatEnd` ABSZOLUT utem-index; a jelolok (checkboxok
    //  es a bal/jobb switch-ek) a LATHATO sorhoz kepest ertelmezettek, ezert
    //  a nezetedet a szakasz elso utemevel kezdodo sorra allitjuk, es onnan
    //  szamoljuk vissza a jelolok allapotat.
    function applyRepeatFromState() {
        if (repeatStart === null || repeatEnd === null) return;
        if (repeatStart > repeatEnd) return;
        rowStart = repeatStart - (repeatStart % MEASURES_PER_ROW);
        const sOn = document.getElementById("repeatStartOn");
        const sSide = document.getElementById("repeatStartSide");
        const eOn = document.getElementById("repeatEndOn");
        const eSide = document.getElementById("repeatEndSide");
        if (sOn) sOn.checked = true;
        if (eOn) eOn.checked = true;
        if (sSide) sSide.checked = ((repeatStart - rowStart) === 1);
        if (eSide) {
            const endRow = repeatEnd - (repeatEnd % MEASURES_PER_ROW);
            eSide.checked = ((repeatEnd - endRow) === 1);
        }
    }




    // AZ EGESZ KOR utesei (a `sessionHitsByMeasure` osszes uteme egy listaban).
    //  A dinamikus tempo KOR-ALAPU ertekelesc hasznalja: a kihagyas-figyeles
    //  minden kor elejen uriti a `sessionHitsByMeasure`-t, tehat itt tenylegesen
    //  CSAK az aktualis kor utesei vannak (nincs korok kozti halmozodas).
    function sessionHitsOfAll() {
        const out = [];
        const keys = Object.keys(sessionHitsByMeasure);
        for (let i = 0; i < keys.length; i++) {
            const arr = sessionHitsByMeasure[keys[i]];
            if (arr && arr.length) {
                for (let k = 0; k < arr.length; k++) out.push(arr[k]);
            }
        }
        return out;
    }

    // Felkeszulesi ido a gyakorlas inditasa elott (ms). Ennyi ido kell, hogy a
    // dobos megfogja a verőket, es a Bluetooth füles is megkapja a jelet.
    const PREPARE_MS = 2000;

    // --- Metronom mag (look-ahead scheduler) -----------------------------
    //
    // A hangot NEM frame-hez kotve szolaltatjuk meg, hanem ELORE beutemezzuk
    // az AudioContext orajara (osc.start(targetTime)). Ezt a web.dev "A tale
    // of two clocks" es az MDN altal javasolt minta teszi:
    //   - idozito-reteg (setInterval ~25 ms): csak ELORE betesz hangokat a
    //     kozelgo ~120 ms ablakba (durva, nem szol hangot),
    //   - hang-reteg (Web Audio): a mar beutemezett hangok mintapontosan
    //     szolnak az audio-vezerlo orajan,
    //   - rajz-reteg (requestAnimationFrame): KIZAROLAG vizualis, az
    //     audioCtx.currentTime-hoz igazitva.
    //
    // A DINAMIKUS BPM kulcsa a mozgo `nextNoteTime`:
    //   nextNoteTime += (60 / met.bpm) / met.subdivision
    // Minden utemnel a FRISS bpm-et olvassa, ezert a tempó folyamatosan
    // valtozhat (gyorsulhat/lassulhat) ugras es ujrainditas nelkul. A mar
    // beutemezett kozeli utemek meg a regi tempoval szolnak (ez helyes).
    //
    // A `bpm` a met objektumban el, igy a setBPM csak ezt irja — az ora
    // bazisat (nextNoteTime) NEM allitja vissza.
    const MET_AHEAD = 0.12;             // eloretekintes (s) — ennyire utemezunk elore
    const MET_INTERVAL = 25;            // az idozito lepese (ms)
    const MET_PHASE = { STOPPED: 0, PREPARE: 1, COUNTIN: 2, RUNNING: 3 };

    let met = {
        phase: MET_PHASE.STOPPED,
        bpm: BPM,
        nextNoteTime: 0,          // mozgo audio-ora belyeg (s) — a kovetkezo utem ideje
        startTime: 0,             // a "zenei 0" = az ELSO SZELET ideje (s)
        subdivision: 1,           // 1 = negyed (hely nyolcad/tizenhatodra)
        timerId: null,            // a setInterval azonositoja
        // GENERACIOS SZAMLALO: minden inditasnal +1. A metTick / metDraw
        //  ciklusok a SAJAT generaciojukat viszik, es ha ez mar nem egyezik a
        //  `met.gen`-nel (mert kozben leallt / ujraindult), MAGUKTOL kilepnek.
        //  Ez ved a "szellem-ciklusok" ellen (ha a cancelAnimationFrame egy
        //  mar beutemezett frame-et nem er el, vagy a setInterval id elveszik).
        gen: 0,
        // A ciklusokhoz tartozo generacio (a startMetDraw / metStart allitja).
        //  Ha barmelyik elter a `gen`-től, a ciklus kilép (szellem-ciklus).
        tickGen: -1,
        drawGen: -1,
        prepareStart: 0,          // a felkeszules kezdete (s)
        countInTotal: 4,          // 4-3-2-1
        countInTimes: [],         // a beszamolo utemeinek PONTOS ideje (s) — a rajzhoz
        // a "prepare" es a "countIn" szamlaloi
        prepareBeats: 0,
        countInBeats: 0,
        // A jatek KEZDO negyede a KOTTA elejehez kepest (a lapozoval valasztott
        // sor elso negyede). Ettol indul a gyakorlas, de a negyed-pozicio
        // (kurzor, meres, statisztika) a kotta elejehez kepest ertendo.
        startBeat: 0,
        // A TEMPO-SZAKASZOK idovonala (dinamikus BPM): minden bejegyzes
        //   { atBeat, bpm }  = ettol a negyedtol EZZEL a tempoval megy tovabb.
        // Az elso bejegyzes a jatek kezdete (atBeat = 0, a kezdo BPM-mel).
        // Ebbol szamol a beatsAt(): a negyed-pozicio az audio-idobol, SZAKASZONKENT,
        // igy a tempo-valtas nem csusztatja el a rajzot/mérést.
        tempoSegments: [],
        // A szakaszok KEZDETI IDOI (s) a jatek kezdetetol — a beatsAt binaris
        // kereseshez. A setBPM tartja karban (a tempoSegments-szel parhuzamosan).
        tempoSegTimes: []
    };

    window.addEventListener("DOMContentLoaded", async function () {
        // A FUTÓ VERZIÓ kiirasa — ebbol azonnal latszik, ha a bongeszo/szerver
        //  meg a REGI fajlt szolgalja ki (cache). Ez az ELSO log-sor.
        log("🥁 Dob Gyakorló – <b>" + BUILD + "</b>");
        // A --hmx (vonalkoz/fejmeret) a CSS-bol jon, es a rajzolo onnan is
        // olvassa (hmxPx()). Itt nincs teendo.
        updateBpmButtons();   // indulaskor a BPM gombok aktivak (nincs futas)
        await loadActiveKit();
        await loadActiveScore();
        await loadKeyTest();  // billentyu-teszt (drums/teszt.json) — ha van
        // A MENTETT BEALLITASOK betoltese (localStorage). Ha van mentett
        //  allapot, az FELULIRJA az alapallapotot (BPM, ismetles, dinamikus,
        //  kapcsolok, szakasz) — igy az ujratoltes utan minden megmarad.
        const hadSettings = loadSettings();
        // A dinamikus allapot nullazasa (a gyakorlas mindig tiszta lappal indul).
        resetDynamicState();
        // A KAPCSOLOK szinkronizalasa a JS allapotaval. FONTOS: a bongeszo
        //  F5 utan VISSZAALLITHATJA a checkboxok korabbi allapotat
        //  (form-restore) — ezert itt EXPLICIT beallitjuk oket a valtozokbol.
        const sync = function (id, on) {
            const el = document.getElementById(id);
            if (el) el.checked = !!on;
        };
        sync("loopToggle", isLooping);
        sync("dynamicToggle", dinamikusOn);
        sync("metronomeToggle", metronomeSoundOn);
        sync("metronomeLineToggle", showMetronomeLine);
        sync("beatModeToggle", beatMode === 4);
        // A csuszkak (a set* hivasok a csuszka POZICIOJAT is szinkronizaljak).
        setDynStep(dynStepBpm);
        setDynLoop(dynLoop);
        setDynPercent(dynPercent);
        setBPM(BPM);            // a BPM kijelzes + gombok frissitese
        // A szakasz-jelolok a mentett allapotbol (a rowStart-hoz igazitva).
        if (hadSettings) {
            applyRepeatFromState();
        }
        // A vezerlok alapallapota.
        updateDynEnabled();
        updateRepeatSides();
        renderPaper();
        // Innentol a MENTETT beallitasok betoltottek (es a kapcsolok/csuszkak
        //  szinkronban vannak veluk) -> a mentes ENGEDELYEZETT. A betoltes
        //  ELOTTI esemenyek (form-restore) igy nem irhattak felul semmit.
        settingsLoaded = true;
        log(hadSettings
            ? ("Beállítások betöltve: <b>" + BPM + " BPM</b>" +
               (isLooping ? ", ismétlés" : "") + (dinamikusOn ? ", dinamikus" : "") + ".")
            : ("Alap: <b>" + BPM + " BPM</b>, metronóm-vonal — BE; ismétlés, dinamikus — KI."));
        log("Várom az indítást...");
    });

    // --- Betoltesek -------------------------------------------------------
    //
    // A gyakorlo MAR NEM tolt listakat/legorduloket: az aktiv keszletet es az
    // aktiv kottat a SAJAT oldalan (Dobkeszlet / Kotta betolto) valasztjak ki,
    // es localStorage-ba kerul. A gyakorlo csak HASZNALJA ezeket.

    // Az aktiv dobkeszlet betoltese a localStorage kulcsbol (drumActiveKit).
    //  - Ha VAN aktiv beallitas: azt toltjuk be (es aktiv marad).
    //  - Ha NINCS (elso inditas): a SZERVEREN levo lista ELSO keszletet
    //    toltjuk be, de NEM tesszuk aktivva (a "🎼 Gyakorlóba" gomb teszi).
    async function loadActiveKit() {
        let active = "";
        let from = "aktív";
        try { active = localStorage.getItem(ACTIVE_KIT_KEY) || ""; } catch (e) {}
        let makeActive = !!active;
        if (!active) {
            active = await fetchFirstFromList(KIT_LIST_URL);
            from = "lista első";
            makeActive = false;
        }
        if (!active) { log("<span style='color:#ffcc00'>Nincs dobkészlet a szerveren.</span>"); return; }
        await loadKitFile(active, from, makeActive);
    }

    // A szerver-lista ELSO eleme (vagy "" ha hiba/ures).
    async function fetchFirstFromList(url) {
        try {
            const r = await fetch(url + "&t=" + Date.now());
            if (!r.ok) return "";
            const files = await r.json();
            if (Array.isArray(files) && files.length) return files[0];
        } catch (e) {}
        return "";
    }

    async function loadKitFile(filename, from, makeActive) {
        if (!filename) return;
        try {
            const r = await fetch("drums/" + filename + "?t=" + Date.now());
            if (!r.ok) { log("<span style='color:red'>Nem található a készlet: " + filename + "</span>"); return; }
            const data = await r.json();
            kitInstruments = data.instruments || [];
            currentKitFile = filename;
            // Az aktivat CSAK akkor irjuk, ha ez valoban az aktiv betoltese
            // (a lista-elso fallback NEM teszi aktivva).
            if (makeActive) {
                try { localStorage.setItem(ACTIVE_KIT_KEY, filename); } catch (e) {}
            }

            // A kijelzo frissitese (mint az aktiv kottanal).
            const baseName = filename.replace(/\.json$/i, "");
            const nameEl = document.getElementById("activeKitName");
            if (nameEl) nameEl.textContent = makeActive ? baseName : (baseName + " (nem aktív)");

            log("<b>Dobkészlet:</b> " + filename + " (" + kitInstruments.length +
                " hangszer) [" + from + (makeActive ? "" : ", nem aktív") + "]");
        } catch (e) {
            log("<span style='color:red'>Hiba a dobkészlet betöltésekor.</span>");
        }
    }

    // Az aktiv kotta betoltese a localStorage kulcsbol (drumActiveScore).
    //  - Ha VAN aktiv beallitas: azt toltjuk be (es aktiv marad).
    //  - Ha NINCS (elso inditas): a SZERVEREN levo lista ELSO kottat toltjuk
    //    be, de NEM tesszuk aktivva (a "🎼 Gyakorlóba" gomb teszi).
    async function loadActiveScore() {
        let active = "";
        let from = "aktív";
        try { active = localStorage.getItem(ACTIVE_SCORE_KEY) || ""; } catch (e) {}
        let makeActive = !!active;
        if (!active) {
            active = await fetchFirstFromList(SCORE_LIST_URL);
            from = "lista első";
            makeActive = false;
        }
        if (!active) { log("<span style='color:#ffcc00'>Nincs kotta a szerveren.</span>"); return; }
        await loadScoreFile(active, from, makeActive);
    }

    // A kotta betoltese: SAJAT XML (drumscore) -> belső modell -> kirajzolas.
    //  `makeActive`: csak akkor irjuk a localStorage-ot, ha ez valoban az
    //  aktiv kotta betoltese (a lista-elso fallback NEM teszi aktivva).
    async function loadScoreFile(filename, from, makeActive) {
        if (!filename) return;
        try {
            const r = await fetch("scores/" + filename + "?t=" + Date.now());
            if (!r.ok) { log("<span style='color:red'>Nem található: " + filename + "</span>"); return; }
            const text = await r.text();
            score = parseScoreXml(text);
            rowStart = 0;
            currentScoreFile = filename;
            if (makeActive) {
                try { localStorage.setItem(ACTIVE_SCORE_KEY, filename); } catch (e) {}
            }
            // Uj kotta: a mérés-session nullazasa.
            sessionHitsReset();
            expectedDone = {};
            const baseName = filename.replace(/\.xml$/i, "");
            const title = document.getElementById("scoreTitle");
            if (title) title.textContent = (score.title || baseName);
            const nameEl = document.getElementById("activeScoreName");
            if (nameEl) nameEl.textContent = makeActive ? baseName : (baseName + " (nem aktív)");
            renderPaper();
            log("<b>Kotta:</b> " + filename + " (" + score.measures.length +
                " ütem) [" + (from || "aktív") + (makeActive ? "" : ", nem aktív") + "]");
        } catch (e) {
            log("<span style='color:red'>Hiba a kotta betöltésekor: " + e.message + "</span>");
        }
    }

    // Az AKTIV KOTTA valtozasat figyeljuk: ha a Kotta kezeloben (masik fulon
    // vagy ablakban) uj kottat tesznek aktivva, itt AZONNAL betoltjuk.
    // A `storage` event CSAK MASIK ful/ablak valtozasara jon — ez pont jo.
    window.addEventListener("storage", function (ev) {
        if (!ev) return;
        if (ev.key === ACTIVE_SCORE_KEY) {
            const name = ev.newValue || "";
            if (name && name !== currentScoreFile) {
                log("<b>Az aktív kotta megváltozott:</b> " + name);
                loadScoreFile(name, "másik oldal", true);
            } else if (!name) {
                loadActiveScore();   // toroltek az aktivat -> vissza a lista elsojere
            }
        } else if (ev.key === ACTIVE_KIT_KEY) {
            const name = ev.newValue || "";
            if (name && name !== currentKitFile) {
                log("<b>Az aktív készlet megváltozott:</b> " + name);
                loadKitFile(name, "másik oldal", true);
            } else if (!name) {
                loadActiveKit();
            }
        }
    });

    // =====================================================================
    //  KOTTA-MODELL + XML PARSE
    // =====================================================================
    //
    // A sajat XML (drumscore) FIX felbontassal (DIV=4) tarol. A MusicXML
    // bemenet barmilyen <divisions>-t hozhat — a parse erre a fixre normalizal.

    // A hang-nev -> diatonikus index (a fuggoleges helyhez).
    const STEP_INDEX = { C: 0, D: 1, E: 2, F: 3, G: 4, A: 5, B: 6 };

    // A standard dob-terkep: MIDI -> diatonikus index (ha nincs step/octave).
    //  (A GM szabvanyos helyei: G5 = cin, C5 = pergő, F4 = lab.)
    const MIDI_TO_DIA = {
        42: 39, 44: 39, 46: 39, 49: 39, 51: 39, 53: 39, 55: 39, 57: 39,
        38: 35, 40: 35, 37: 35, 39: 35,
        48: 36, 50: 36, 45: 33, 47: 33, 43: 30, 41: 30,
        36: 32, 35: 32
    };


    function midiToDiatonic(midi) {
        const v = MIDI_TO_DIA[parseInt(midi, 10)];
        return (v === undefined) ? 35 : v;   // fallback: pergő (C5)
    }

    // Diatonikus index: octave * 7 + step (pl. C5 -> 35, G5 -> 39).
    function diatonicIndex(step, octave) {
        const s = STEP_INDEX[String(step || "").toUpperCase()];
        if (s === undefined) return null;
        return (parseInt(octave, 10) * 7) + s;
    }

    function emptyScore(title) {
        return { title: title || "", divisions: DIV, measures: [] };
    }

    function emptyMeasure(index, beats, beatType) {
        return { index: index, time: { beats: beats, beatType: beatType }, events: [] };
    }

    // Egy esemeny (hangjegy) a modellben.
    function makeEvent(pos, midi, dur, voice, step, octave, head, stem, beam, accent, triplet) {
        return {
            pos: pos,
            midi: midi,
            dur: dur,
            voice: voice || 1,
            step: step || "",
            octave: (octave === undefined || octave === null) ? null : octave,
            head: head || "solid",
            stem: stem || "",
            beam: beam || "",
            accent: !!accent,
            triplet: !!triplet
        };
    }

    function sortEvents(m) {
        m.events.sort(function (a, b) { return a.pos - b.pos; });
    }

    // --- Sajat XML (drumscore) PARSE --------------------------------------
    //
    //  <drumscore version="1.0">
    //    <info><title>...</title></info>
    //    <measure number="1">
    //      <attributes>
    //        <divisions>4</divisions>
    //        <time><beats>4</beats><beat-type>4</beat-type></time>
    //      </attributes>
    //      <note pos="0" midi="42" dur="2" voice="1" stem="up" notehead="x" beam="begin">
    //        <unpitched><display-step>G</display-step><display-octave>5</display-octave></unpitched>
    //      </note>
    //    </measure>
    //  </drumscore>
    //
    // A `pos` EXPLICIT attributum (nincs backup): igy egyszerre tobb hangszer is
    // lehet ugyanarra a pozícióra (pl. kick + hi-hat). A `dur`/`voice`/`stem`/
    // `notehead`/`beam` attributum. A `<unpitched>` opcionalis (a midi-bol is
    // kitalalhato a hely).
    const NOTE_ATTRS = ["pos", "midi", "dur", "voice", "step", "octave",
                        "notehead", "stem", "beam", "accent", "triplet"];

    function parseScoreXml(text) {
        const doc = new DOMParser().parseFromString(text, "application/xml");
        if (doc.querySelector("parsererror")) throw new Error("Érvénytelen XML");

        const root = doc.documentElement;
        if (root.nodeName !== "drumscore") throw new Error("Nem drumscore XML");
        const titleEl = root.querySelector("info > title");
        const out = emptyScore(titleEl ? titleEl.textContent.trim() : "");

        root.querySelectorAll("measure").forEach(function (mEl) {
            const divEl = mEl.querySelector("attributes > divisions");
            const srcDiv = divEl ? parseFloat(divEl.textContent) : DIV;
            const ratio = (srcDiv > 0) ? (DIV / srcDiv) : 1;

            const beatsEl = mEl.querySelector("attributes > time > beats");
            const beatTypeEl = mEl.querySelector("attributes > time > beat-type");
            const beats = beatsEl ? parseInt(beatsEl.textContent, 10) : 4;
            const beatType = beatTypeEl ? parseInt(beatTypeEl.textContent, 10) : 4;

            const measure = emptyMeasure(out.measures.length, beats, beatType);
            mEl.querySelectorAll(":scope > note").forEach(function (nEl) {
                const ev = parseScoreNote(nEl, ratio);
                if (ev) measure.events.push(ev);
            });

            sortEvents(measure);
            out.measures.push(measure);
        });

        if (!out.measures.length) throw new Error("A kottában nincs ütem (measure).");

        // A fuggoleges lepes + a gerenda (beam) kiszamitasa MINDEN hangra
        // (egyszer; a kozos rajzolo az `ev.stepFromTop`-ot es az `ev.beam`-et
        //  varja — utobbit az XML-bol nem olvassuk, hanem SZAMITJUK).
        out.measures.forEach(function (m) {
            m.events.forEach(function (ev) {
                ev.stepFromTop = verticalStepOfEvent(ev);
            });
            // A KÉZI gerenda-feluliras (beammode) is szamit a gyakorloban.
            const manual = {};
            m.events.forEach(function (ev) {
                if (ev.beamManual) manual[ev.pos + "|" + ev.midi] = ev.beamManual;
            });
            SR.applyBeams(m.events, DIV, manual);
        });

        return out;
    }

    // Egy <note> elem kozos feldolgozasa.
    // A sajat XML-ben ATTRIBUTUMOK (pos, midi, dur, ...), a MusicXML-ben
    // CHILD-elemek. Mindkettot tamogatjuk: eloszor az attributumot nezzuk,
    // ha nincs, a child-elemet.
    function parseNoteCommon(nEl, ratio) {
        const isRest = !!nEl.querySelector("rest") || nEl.getAttribute("rest") === "true";

        // duration: attributum VAGY <duration> child.
        const durAttr = nEl.getAttribute("dur");
        const durEl = nEl.querySelector("duration");
        let durRaw = (durAttr !== null) ? parseFloat(durAttr)
                    : (durEl ? parseFloat(durEl.textContent) : DIV);
        if (isNaN(durRaw) || durRaw <= 0) durRaw = DIV;
        let dur = Math.max(1, Math.round(durRaw * ratio));   // normalizalas DIV-re

        // MIDI: attributum VAGY <midi> child.
        let midi = null;
        const midiAttr = nEl.getAttribute("midi");
        if (midiAttr !== null) midi = parseInt(midiAttr, 10);
        else {
            const midiEl = nEl.querySelector("midi");
            if (midiEl) midi = parseInt(midiEl.textContent, 10);
        }

        // step/octave: attributum VAGY <unpitched> child.
        let step = nEl.getAttribute("step");
        let octave = null;
        const octAttr = nEl.getAttribute("octave");
        if (step === null) {
            const stepEl = nEl.querySelector("unpitched > display-step");
            step = stepEl ? stepEl.textContent.trim() : "";
        }
        if (octAttr !== null) octave = parseInt(octAttr, 10);
        else {
            const octEl = nEl.querySelector("unpitched > display-octave");
            octave = octEl ? parseInt(octEl.textContent, 10) : null;
        }

        // A tobbi attributum VAGY child.
        const voiceAttr = nEl.getAttribute("voice");
        const voiceEl = nEl.querySelector("voice");
        const voice = (voiceAttr !== null) ? parseInt(voiceAttr, 10)
                    : (voiceEl ? parseInt(voiceEl.textContent, 10) : 1);

        const headAttr = nEl.getAttribute("notehead");
        const headEl = nEl.querySelector("notehead");
        const headRaw = (headAttr !== null) ? headAttr
                       : (headEl ? headEl.textContent.trim() : "solid");
        const head = isRest ? "rest" : (headRaw || "solid");

        const stemAttr = nEl.getAttribute("stem");
        const stemEl = nEl.querySelector("stem");
        const stem = (stemAttr !== null) ? stemAttr : (stemEl ? stemEl.textContent.trim() : "");

        const beamAttr = nEl.getAttribute("beam");
        const beamEl = nEl.querySelector("beam");
        const beam = (beamAttr !== null) ? beamAttr : (beamEl ? beamEl.textContent.trim() : "");

        // pos: attributum VAGY szamitott (a MusicXML-nel a kurzor allitja be).
        const posAttr = nEl.getAttribute("pos");

        const accentAttr = nEl.getAttribute("accent");
        const accent = (accentAttr !== null)
            ? (accentAttr === "true" || accentAttr === "1")
            : (!!nEl.querySelector("notations > accentuate, accent"));

        // KEZI GERENDA (a "Gerenda" gomb): beammode="none" | "force".
        const bmAttr = nEl.getAttribute("beammode");
        const beamManual = (bmAttr === "none" || bmAttr === "force") ? bmAttr : null;

        const tripletAttr = nEl.getAttribute("triplet");
        const triplet = (tripletAttr !== null)
            ? (tripletAttr === "true" || tripletAttr === "1")
            : (!!nEl.querySelector("time-modification, triplet"));

        const ev = makeEvent(
            // A `pos`-t is NORMALIZALJUK a DIV-re (mint a `dur`-t): a
            //  regi kottak divisions=4 -> ratio=6, kulonben a hangok
            //  osszezsufolodnak a negyed elejere.
            (posAttr !== null) ? (parseFloat(posAttr) * ratio) : NaN,
            midi, dur, voice, step, octave, head, stem, beam, accent, triplet
        );
        ev.beamManual = beamManual;
        return ev;
    }

    // A sajat XML-ben a midi kotelezo — KIVÉVE a szunetet (annak nincs).
    function parseScoreNote(nEl, ratio) {
        const ev = parseNoteCommon(nEl, ratio);
        if (!ev) return null;
        // A SZUNET (head="rest") midi NELKUL is ervenyes.
        const isRest = (ev.head === "rest");
        if (!isRest && (ev.midi === null || isNaN(ev.midi))) return null;
        if (isNaN(ev.pos)) ev.pos = 0;   // ha nincs pos attributum: 0
        return ev;
    }




    // --- A kotta-vonalak (5 vonal) es a fuggoleges ter kep -----------------
    //
    // A hangok fuggoleges helye a diatonicIndex-bol jon: a KOZEPSo vonal a
    // referencia (B4 = 34). A vonalak (alulrol): E4, G4, B4, D5, F5.

    const STAFF_LINES = [30, 32, 34, 36, 38];   // E4, G4, B4, D5, F5 (alulrol)
    const STAFF_TOP_REF = 38;                   // a legfelso vonal (F5)
    const LINE_GAP_REF = 2;                     // ket vonal kozott 2 diatonikus lepes

    // Egy diatonicus index -> a vonalak "fel-lepes" egysegben a legfelso vonaltol.
    // 0 = legfelso vonal, 2 = masodik vonal, ... 8 = legalso vonal; a kozok 1,3,5,7.
    function verticalStepsFromTop(diaIdx) {
        return (STAFF_TOP_REF - diaIdx) / (LINE_GAP_REF / 2);   // fel-vonalkoz egysegek
    }

    // A ket sor kirajzolasa. Egy sor = MEASURES_PER_ROW utem.
    //   FELSO sor: a MOST jatszott utempár (rowStart, rowStart+1).
    //   ALSO sor: a KOVETKEZO utempár — a dobos ELORE olvas.
    //
    // Az ALSO sor viselkedese:
    //  - ha van kovetkezo utempár: azt rajzoljuk;
    //  - ha NINCS tobb utem (a kotta vege):
    //      - ISMETLES (loop) eseten KORBE fordul (a kotta elejetol folytatodik),
    //        DE ha ez ugyanaz lenne, mint a felso sor -> URES (nincs duplikacio);
    //      - egyebkent URES vonalrendszer (a hely megmarad, a #paper nem esik ossze).
    // Az URES sor is TELJES vonalrendszer (5 vonal), hangjegyek nelkul.
    function renderPaper() {
        const __t0 = PERF_ON ? performance.now() : 0;
        // A LAP NE UGROJON: a gorgetes-poziciot es a fokuszt megjegyezzuk, es a
        // rajzolas UTAN visszaallitjuk. (A renderRow innerHTML="" miatt a
        // bongeszo a fokuszalt elemet/scroll-t elvesziti -> felugrik a tetejere.)
        const scrollY = window.scrollY || window.pageYOffset || 0;
        const active = document.activeElement;

        // A kotta ujrarajzolodik -> a kurzor meret-cache ERVENYTELEN.
        resetCursorCache();
        if (!score || !score.measures.length) {
            renderRow("staffTop", -1);
            renderRow("staffBottom", -1);
        } else {
            renderRow("staffTop", rowStart);
            renderRow("staffBottom", nextRowStart());
        }
        renderRowIndicator();
        updateRowButtons();

        // A gorgetes es a fokusz visszaallitasa (a lap NEM ugrik).
        // FONTOS: ha a fokuszalt gomb DISABLED lett (a lapozo a szelere ert),
        // a bongeszo a body-ra tenné a fokuszt -> felugrana a lap. Ilyenkor
        // a fokuszt a MASIK nyilra tesszuk (vagy a gombra marad).
        window.scrollTo(0, scrollY);
        let focusEl = active;
        if (focusEl && focusEl.disabled) {
            const prev = document.getElementById("btnPrevRow");
            const next = document.getElementById("btnNextRow");
            if (focusEl === prev && next && !next.disabled) focusEl = next;
            else if (focusEl === next && prev && !prev.disabled) focusEl = prev;
            else focusEl = null;      // nincs hova tenni: ne fokuszaljunk
        }
        if (focusEl && typeof focusEl.focus === "function" && !focusEl.disabled) {
            focusEl.focus({ preventScroll: true });
        }
        if (PERF_ON) perfAdd("renderPaper", performance.now() - __t0);
    }

    // A FELSO sor utani KOVETKEZO sor elso uteme (az ALSO sorhoz).
    // Visszaad -1-et, ha nincs mit rajzolni (ures vonalrendszer).
    //  - van tovabbi utem -> rowStart + MEASURES_PER_ROW
    //  - nincs (a kotta vege):
    //      - ismetles -> a kotta eleje (0), KIVÉVE ha ez a felso sorral egyezik
    //      - egyebkent -> -1 (ures)
    // GYAKORLAS KOZBEN, ha van kijelolt SZAKASZ:
    //  - ha a kovetkezo sor ELEJE meg a szakaszon belul van -> az a sor;
    //  - ha a szakasz VEGERE ertunk (a kovetkezo sor mar kivul esik):
    //      - ISMETLES be -> az ALSO sorba a szakasz ELEJE kerul (korbe fordul),
    //        de CSAK ha a szakasz TOBB mint egy sor (> MEASURES_PER_ROW utem),
    //        mert 1-2 utemes szakasznal nincs ertelme masodik sort mutatni;
    //      - nincs ismetles -> -1 (ures sor).
    //  FONTOS: a kovetkezo sor ELEJET vizsgaljuk (nem a sor veget), kulonben
    //  a szakasz UTOLSO uteme kimaradna az also sorbol (tul koran fordulna).
    function nextRowStart() {
        const total = (score && score.measures.length) ? score.measures.length : 0;

        // Szakaszos gyakorlas: a szakaszon belul maradunk (es korbe fordulunk).
        if (practiceActive) {
            const r = repeatRange();
            if (r) {
                const next = rowStart + MEASURES_PER_ROW;
                // Ha a kovetkezo sor ELSO uteme meg a szakaszon belul van,
                // akkor azt mutatjuk (a szakasz utolso uteme is latszik).
                if (next <= r.endIdx) return next;

                // A szakasz vegere ertunk. Ismetlesnel az ALSO sorba a szakasz
                // ELEJE kerul (korbe fordulas) — de csak tobb soros szakasznal.
                const secRows = Math.ceil((r.endIdx - r.startIdx + 1) / MEASURES_PER_ROW);
                if (isLooping && secRows > 1) {
                    const wrapStart = r.startIdx - (r.startIdx % MEASURES_PER_ROW);
                    if (wrapStart !== rowStart) return wrapStart;
                }
                return -1;      // nincs (tobb) sor
            }
        }

        const next = rowStart + MEASURES_PER_ROW;
        if (next < total) return next;
        if (!isLooping) return -1;           // nincs ismetles: ures sor
        // Ismetles: korbe fordulunk. Ha ugyanaz, mint a felso sor -> ures
        // (kottabol ki nem fogyva a vegtelen ismetles jelzese).
        const wrapped = ((rowStart + MEASURES_PER_ROW) % total);
        if (wrapped === rowStart) return -1;
        return wrapped;
    }

    // Az indikator: ha 1 utem van a sorban "1./1", ha tobb "1.-2./2".
    function renderRowIndicator() {
        const ind = document.getElementById("rowIndicator");
        if (!ind) return;
        const total = (score && score.measures.length) ? score.measures.length : 0;
        if (!total || rowStart >= total) { ind.textContent = "-/-"; return; }
        const a = rowStart + 1;
        const b = Math.min(rowStart + MEASURES_PER_ROW, total);
        if (a === b) ind.textContent = a + "./" + total + repeatIndicatorSuffix();
        else ind.textContent = a + ".-" + b + "./" + total + repeatIndicatorSuffix();
    }

    // A lapozo nyilak: a vegeken inaktiv. Futó metronom/gyakorlas kozben
    // a kezi lapozas LETILTVA (a lejatszas viszi a nezetet).
    // A lapozas EGY SORNYIT lep (MEASURES_PER_ROW utem).
    function updateRowButtons() {
        const prev = document.getElementById("btnPrevRow");
        const next = document.getElementById("btnNextRow");
        const total = (score && score.measures.length) ? score.measures.length : 0;
        const locked = (met.phase !== MET_PHASE.STOPPED);
        if (prev) prev.disabled = locked || (rowStart <= 0);
        if (next) next.disabled = locked || (rowStart + MEASURES_PER_ROW >= total);
    }

    // A lapozo EGY SORT lep (MEASURES_PER_ROW utem), utemhataron maradva.
    // Futó metronom/gyakorlas kozben NEM leptet (a lejatszas viszi a nezetet).
    function changeRow(delta) {
        if (met.phase !== MET_PHASE.STOPPED) return;
        const total = (score && score.measures.length) ? score.measures.length : 0;
        if (!total) return;
        let next = rowStart + (delta * MEASURES_PER_ROW);
        if (next < 0) next = 0;
        if (next >= total) next = Math.max(0, total - MEASURES_PER_ROW);
        if (next % MEASURES_PER_ROW !== 0) next -= (next % MEASURES_PER_ROW);
        if (next === rowStart) return;
        rowStart = next;
        renderPaper();
    }

    // Az indikator szoveghez: az aktualis SZAKASZ (ha van) — a "Kezdet"-hez
    // igazitott sorok. Az indikator ezt kulon jelzi (pl. "1.-2./8  (szakasz)").
    function repeatIndicatorSuffix() {
        if (!practiceActive) return "";
        const r = repeatRange();
        if (!r) return "";
        return "  ▸ szakasz: " + (r.startIdx + 1) + ".-" + (r.endIdx + 1) + ".";
    }

    // --- A KOTTA RAJZOLASA -------------------------------------------------
    //
    // EGY SOR = KET UTEM. A MERET px-ben van (a --hmx is px), es ARANYTARTO:
    // a viewBox = "0 0 sorPx H", preserveAspectRatio tartja az aranyt, a
    // height auto -> a kotta a kontener szelessegevel aranyosan skalazodik.
    //
    // Az UTEM szelessege FIX (nem fugg a tartalomtol: 4/8/triola/16 mindegy),
    // es felulrol korlatozott (MEASURE_PX). Igy a kotta nem nyulik szet.

    const MEASURES_PER_ROW = 2;   // egy sorban ennyi utem
    // Az EGY UTEM szelessege a kepernyon (px) — ez a "normal" meret, FIX.
    // (Nem fugg a hangok szamatol: 4/8/triola/16 mind ugyanolyan szeles.)
    let MEASURE_PX = 420;
    // A bal sav (utemmutato) szelessege az ELSO utemhez kepest (arany).
    const LEFT_RATIO = 0.16;
    // A sor MARGÓJA az utemeken belul (a hangok ne erjenek a vonalakhoz).
    const MEASURE_PAD_RATIO = 0.04;

    // Az ISMETLES-JEL (|: vagy :|) rajzolasa: a meglevo utemvonalat VASTAGITJA
    // (ket vonal: VASTAG kivul, VEKONY belul), es 2 PONTOT tesz melle (a pont a
    // kotta BELSEJE fele nez). `isStart` = a kotta eleje (|:), kulonben a vege (:|).
    function addRepeatBar(svg, x, topPx, bottomPx, isStart) {
        const NS = "http://www.w3.org/2000/svg";
        const thick = 4;                 // a vastag vonal
        const thin = isStart ? 1 : 2;    // a vekony vonal (a VEG jele kicsit eros)
        const gap = 5;                   // a ket vonal tavolsaga
        const dotR = 2.4;                // a pont sugara (jol lathato, "nagy")
        const dir = isStart ? 1 : -1;    // a kotta BELSEJE fele mutat
        // A KEZDO |: jelet BALRA toljuk — a TELJES jelet egyutt: a VASTAG
        //  vonal, a VEKONY vonal es a 2 PONT is (mind ugyanattol az `x`-tol
        //  szamolodik, ezert eleg az `x`-et eltolni). Igy a jel beljebb kerul
        //  a bal savba, es nem log ra a kotta ELSO hangjegyere. A KOTTA
        //  (utemek, hangok, utemvonalak) NEM valtozik, csak ez a jel csuszik.
        //  A zaro :| jel helye valtozatlan.
        const xOff = isStart ? -7 : 0;
        x += xOff;

        // A VASTAG vonal KIVUL (a kotta szele), a VEKONY beljebb.
        // FONTOS: a vastag vonal KOZEPVONALAT a kotta BELSEJE fele toljuk
        // thick/2-vel, hogy a TELJES vastagsag a viewBox-on BELUL legyen
        // (kulonben a zaro jelnel a vonal fele kilogna -> vekonynak latszana).
        const xThick = x + dir * (thick / 2);
        const xThin = x + dir * (gap + thick / 2);

        const l1 = document.createElementNS(NS, "line");
        l1.setAttribute("x1", xThick); l1.setAttribute("x2", xThick);
        l1.setAttribute("y1", topPx); l1.setAttribute("y2", bottomPx);
        l1.setAttribute("stroke", "#000"); l1.setAttribute("stroke-width", thick);
        svg.appendChild(l1);

        const l2 = document.createElementNS(NS, "line");
        l2.setAttribute("x1", xThin); l2.setAttribute("x2", xThin);
        l2.setAttribute("y1", topPx); l2.setAttribute("y2", bottomPx);
        l2.setAttribute("stroke", "#000"); l2.setAttribute("stroke-width", thin);
        svg.appendChild(l2);

        // A 2 pont a VEKONY vonal utan, a kotta BELSEJE fele.
        //  A PONTOK a KET KOZEPSo VONALKOZBEN ulnek (nem a vonalakon): az 5
        //  vonal 0..1 tartomanyaban a vonalkozok kozepe 3/8 es 5/8 — ezert a
        //  `step` 3 es 5 (a /8 skalan). Igy a jel pontjai a kottakep
        //  kozepen, a ket kozepso vonalkozben vannak, ahogy a hangjegyiras
        //  is eloirja.
        const dotX = xThin + dir * (gap * 0.9);
        [3, 5].forEach(function (step) {
            const c = document.createElementNS(NS, "circle");
            c.setAttribute("cx", dotX);
            c.setAttribute("cy", (topPx + (step / 8) * (bottomPx - topPx)));
            c.setAttribute("r", dotR);
            c.setAttribute("fill", "#000");
            svg.appendChild(c);
        });
    }

    // A legfelso vonal FOLOTTI tartalek (a --hmx-hez aranyos).
    //
    // A felso FEKETE vonal y-ja (hmx). Felette 6 vonalkoz van (5-10.):
    //   - 5. vonalkoz: a fekete vonalak kozott
    //   - 6-7. vonalkoz: hangok
    //   - 8. vonalkoz: URES
    //   - 9. vonalkoz: GERENDA / ZASZLO (FIX)
    //   - 10. vonalkoz: TRIOLA "3" + AKCENTUS
    //  + 1 hmx tartalek a legfelso feher vonal felett (utemszamok).
    //  => a viewBox teteje = topOf(0) - 6*hmx.
    //  (A `ref`-ben ez fix 60px = 6 * 10px; itt hmx-aranyos.)
    const STAFF_TOP_RATIO = SR.STAFF_TOP_RATIO;
    // A legalso fekete vonal ALATT: 1 vonalkoz (legalso feher vonal) + 1 tartalek.
    const STAFF_BOTTOM_RATIO = SR.STAFF_BOTTOM_RATIO;

    function renderRow(containerId, startMeasure) {
        const box = document.getElementById(containerId);
        if (!box) return;
        const system = box.querySelector(".staff-system");
        if (!system) return;
        system.innerHTML = "";

        const total = (score && score.measures.length) ? score.measures.length : 0;
        const isEmptyRow = (startMeasure < 0 || startMeasure >= total);

        // Mennyi utem fer ebbe a sorba (a vegen kevesebb is lehet).
        // Ures sor eseten 0 (csak a vonalrendszer latszik).
        const mcount = isEmptyRow ? 0 : Math.min(MEASURES_PER_ROW, total - startMeasure);

        // A vonalkoz = a --hmx (ARANYOS, a CSS-bol). Minden meret ebbol szamol.
        const hmx = hmxPx();
        const staffTopPx = hmx * STAFF_TOP_RATIO;
        const halfGap = hmx / 2;
        const topOf = function (stepFromTop) {
            return staffTopPx + stepFromTop * halfGap;
        };
        const topPx = topOf(0);
        const bottomPx = topOf(8);
        // A sor magassaga: a felso tartalek + az 5 vonal + az also tartalek.
        const H = Math.round(hmx * (STAFF_TOP_RATIO + STAFF_BOTTOM_RATIO) + 8 * halfGap);

        // ---- MERET (px) -----------------------------------------------------
        // A sor szelessege: bal sav + MEASURES_PER_ROW * utem.
        const leftW = MEASURE_PX * LEFT_RATIO;                 // bal sav (utemmutato)
        const rowPx = leftW + MEASURES_PER_ROW * MEASURE_PX;   // a teljes sor px-ben

        // Az SVG: a viewBox px-ben (mint a hmx), ARANYTARTO.
        //  preserveAspectRatio: a viewBox aranya megmarad (nem nyulik).
        //  width: nem tobb a sor szelessegenel (max), height: auto (aranyos).
        const NS = "http://www.w3.org/2000/svg";
        const svg = document.createElementNS(NS, "svg");
        svg.setAttribute("viewBox", "0 0 " + rowPx + " " + H);
        svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
        svg.style.width = "100%";
        svg.style.maxWidth = rowPx + "px";     // FELULROL korlatozva (max meret)
        svg.style.height = "auto";             // aranyos magassag
        svg.style.display = "block";
        svg.style.margin = "0 auto";           // kozepre (ha nem tolti ki)
        system.appendChild(svg);
        system.style.height = "";              // a magassagot az SVG adja

        // Az utemek x-koordinatai (px-ben a viewBoxban).
        const RIGHT_START = leftW;
        const measureW = MEASURE_PX;
        const totalSlots = MEASURES_PER_ROW;

        // A KOTTA-VONALAK: 5 fekete (lathato) + 5 feher fent + 1 feher lent
        //  = 11 vonal = 10 VONALKOZ. A feher vonalak LATHATATLANOK (feher,
        //  legalso retegben), de a hangok poziciojahoz kellenek (elmeleti vonalak).
        const LINE_YS = SR.lineYs(topOf, hmx);
        LINE_YS.forEach(function (y) {
            const isBlack = (y >= topPx - 0.001 && y <= bottomPx + 0.001);
            const ln = document.createElementNS(NS, "line");
            ln.setAttribute("x1", 0);
            ln.setAttribute("x2", rowPx);
            ln.setAttribute("y1", y);
            ln.setAttribute("y2", y);
            ln.setAttribute("stroke", isBlack ? "#000" : "#fff");
            ln.setAttribute("stroke-width", 1);
            svg.appendChild(ln);
        });

        // Utemvonalak: a sor eleje + a soron beluli utemhatarok + a sor vege.
        for (let k = 0; k <= totalSlots; k++) {
            const x = RIGHT_START + k * measureW;
            const bl = document.createElementNS(NS, "line");
            bl.setAttribute("x1", x);
            bl.setAttribute("x2", x);
            bl.setAttribute("y1", topPx);
            bl.setAttribute("y2", bottomPx);
            bl.setAttribute("stroke", "#000");
            bl.setAttribute("stroke-width", 2);
            svg.appendChild(bl);
        }

        // ISMETLES JELEK (a MEGLEVO utemvonalat VASTAGITJA + 2 pontot tesz melle,
        //  ezert mas kirajzolast nem erint; a gyakorlas kozben vegig a helyen marad).
        //  1) HA VAN KIJELOLT SZAKASZ (kezdet+veg): a jelek a SZAKASZ elejere/vegere.
        //  2) KULONBEN, ha az "Ismetles" be van kapcsolva: a TELJES kotta elejere/vegere.
        const firstIdx = startMeasure;                        // a sor ELSO uteme
        const lastIdx = startMeasure + mcount - 1;            // a sor UTOLSO uteme
        const scoreLast = (score && score.measures.length) ? (score.measures.length - 1) : -1;

        // Az adott kotta-utem bal szele a viewBoxban.
        function xOfMeasure(idx) {
            return RIGHT_START + (idx - startMeasure) * measureW;
        }

        // A "bal/jobb" switch-ek allapota (a checkboxokhoz igazitva).
        updateRepeatSides();

        // 1) A KIJELOLT SZAKASZ jelei (a kezdet es a veg KULON-KULON is latszik!).
        if (!isEmptyRow) {
            if (repeatStart !== null && repeatStart >= firstIdx && repeatStart <= lastIdx) {
                addRepeatBar(svg, xOfMeasure(repeatStart), topPx, bottomPx, true);
            }
            if (repeatEnd !== null && repeatEnd >= firstIdx && repeatEnd <= lastIdx) {
                addRepeatBar(svg, xOfMeasure(repeatEnd) + measureW, topPx, bottomPx, false);
            }
        }

        // 2) A TELJES KOTTA jelei (csak ha nincs EGYIK jeloles sem es az
        //    "Ismetles" be van kapcsolva).
        const noSection = (repeatStart === null && repeatEnd === null);
        if (isLooping && noSection) {
            // KEZDO |: — a kotta ELSO utemenek bal szele (csak ha az a sorban van).
            if (firstIdx === 0 && !isEmptyRow) {
                addRepeatBar(svg, xOfMeasure(0), topPx, bottomPx, true);
            }
            // ZARO :| — a kotta UTOLSO utemenek jobb szele (csak ha az a sorban van).
            if (lastIdx === scoreLast && !isEmptyRow) {
                addRepeatBar(svg, xOfMeasure(scoreLast) + measureW, topPx, bottomPx, false);
            }
        }
        // A bal sav elejere is egy vonal (a kotta kerete).
        const startBl = document.createElementNS(NS, "line");
        startBl.setAttribute("x1", 0);
        startBl.setAttribute("x2", 0);
        startBl.setAttribute("y1", topPx);
        startBl.setAttribute("y2", bottomPx);
        startBl.setAttribute("stroke", "#000");
        startBl.setAttribute("stroke-width", 2);
        svg.appendChild(startBl);

        // Az utemmutato a BAL savban (az ELSO utemebol) — MINDEN sor elejen
        // (a felso es az also sor is), igy a ket sor utemei egyvonalban vannak.
        // URES sornal (nincs utem) a kotta ELSO utemenek utemmutatojat hasznaljuk,
        // igy az ures vonalrendszer is ugyanugy nez ki.
        const m0 = (startMeasure >= 0 && startMeasure < total)
            ? score.measures[startMeasure]
            : (score.measures.length ? score.measures[0] : null);
        if (m0 && m0.time) {
            const tx1 = document.createElementNS(NS, "text");
            tx1.setAttribute("x", leftW / 2);
            tx1.setAttribute("y", topOf(2));
            tx1.setAttribute("text-anchor", "middle");
            tx1.setAttribute("font-size", hmx * 1.5);
            tx1.setAttribute("font-weight", "bold");
            tx1.setAttribute("fill", "#000");
            tx1.textContent = m0.time.beats;
            svg.appendChild(tx1);

            const tx2 = document.createElementNS(NS, "text");
            tx2.setAttribute("x", leftW / 2);
            tx2.setAttribute("y", topOf(6));
            tx2.setAttribute("text-anchor", "middle");
            tx2.setAttribute("font-size", hmx * 1.5);
            tx2.setAttribute("font-weight", "bold");
            tx2.setAttribute("fill", "#000");
            tx2.textContent = m0.time.beatType;
            svg.appendChild(tx2);
        }

        // GYAKORLAS KOZBEN, ha van kijelolt szakasz: a szakaszon KIVULI
        // utemeket NEM rajzoljuk ki (a vonalak megmaradnak, a hangok nem).
        // Igy a kottan pontosan a gyakorolt szakasz latszik.
        const practicing = practiceActive;
        const rRange = practicing ? repeatRange() : null;
        const inSection = function (idx) {
            if (!rRange) return true;
            return (idx >= rRange.startIdx && idx <= rRange.endIdx);
        };

        // Minden utem kirajzolasa a sajat helyere.
        for (let k = 0; k < mcount; k++) {
            const idx = startMeasure + k;
            if (!inSection(idx)) continue;              // szakaszon kivul: uresen marad
            const m = score.measures[idx];
            const mStartX = RIGHT_START + k * measureW;
            drawMeasure(svg, m, mStartX, measureW, topOf, hmx);
        }

        // UTEMSZAMOK: MINDEN PARATLAN (bal oldali) utem fölött, a vonalak
        // FÖLÖTT. Az x az utemmutato (leftW/2) es az utem bal szele (leftW)
        // KOZOTT van (a bal sav 3/4-e), igy nem ütközik az utemmutatóval.
        // A jobb oldali (paros) utemhez nem teszunk szamot.
        if (!isEmptyRow) {
            for (let k = 0; k < mcount; k++) {
                const idx = startMeasure + k;
                if (!inSection(idx)) continue;          // szakaszon kivul: nincs szam
                const measureNumber = idx + 1;          // 1-tol
                if (measureNumber % 2 === 0) continue;         // csak a paratlanok
                const tx = document.createElementNS(NS, "text");
                tx.setAttribute("x", leftW * 0.75);
                tx.setAttribute("y", topOf(0) - hmx * 0.9);
                tx.setAttribute("text-anchor", "middle");
                tx.setAttribute("font-size", hmx * 1.2);
                tx.setAttribute("font-weight", "bold");
                tx.setAttribute("fill", "#000");
                tx.textContent = measureNumber;
                svg.appendChild(tx);
            }
        }
    }

    // Egy UTEM tartalmanak rajzolasa (xStart = az utem bal szele a viewBoxban).
    function drawMeasure(svg, m, xStart, measureW, topOf, hmx) {
        const beats = (m.time && m.time.beats) ? m.time.beats : 4;
        const measureLen = beats * DIV;
        const pad = measureW * MEASURE_PAD_RATIO;   // ugyanaz, mint a kurzornal
        const innerW = measureW - pad * 2;
        const posToX = function (pos) {
            return xStart + pad + (pos / measureLen) * innerW;
        };

        // A gerenda vastagsaga (a KOZOS keplet).
        const beamH = SR.beamThickness(hmx);

        // A GERENDAK eloszor (a fejek/szarak alatt legyenek).
        SR.drawBeams(svg, m.events, posToX, topOf, hmx, DIV);

        // EGY POS-ON EGY SZAR + a fejek.
        groupEventsByPos(m.events).forEach(function (g) {
            const x = posToX(g.pos);
            SR.drawGroupStem(svg, g, x, topOf, hmx, beamH, m.events, g.pos, DIV);
            g.events.forEach(function (ev) {
                if (ev.head === "rest") {
                    // A KOZOS szunet-jel (a tipust a hossz adja: negyed/nyolcad/16od).
                    const yR = topOf(ev.stepFromTop);
                    const NSR = "http://www.w3.org/2000/svg";
                    SR.restPaths(x, yR, hmx, ev.dur, DIV).forEach(function (seg) {
                        const p = document.createElementNS(NSR, "path");
                        p.setAttribute("d", seg.d);
                        p.setAttribute("fill", "none");
                        p.setAttribute("stroke", "#000");
                        p.setAttribute("stroke-width", seg.w);
                        p.setAttribute("stroke-linecap", "round");
                        svg.appendChild(p);
                    });
                } else {
                    SR.drawNoteHead(svg, ev, x, topOf, hmx, beamH);
                }
            });
        });
    }

    // (A szarat a KOZOS score-render.js rajzolja: SR.drawGroupStem.)

    // Az esemenyek csoportositasa pos szerint (a pos szerint rendezett lista).
    function groupEventsByPos(events) {
        const out = [];
        (events || []).forEach(function (ev) {
            const last = out[out.length - 1];
            if (last && last.pos === ev.pos) last.events.push(ev);
            else out.push({ pos: ev.pos, events: [ev] });
        });
        return out;
    }

    // A hangjegy fuggoleges "fel-lepes" koordinataja (0 = legfelso vonal).
    function verticalStepOfEvent(ev) {
        const dia = diatonicIndex(ev.step, ev.octave);
        const idx = (dia !== null) ? dia : midiToDiatonic(ev.midi);
        return verticalStepsFromTop(idx);
    }

    // A --hmx aktualis erteke px-ben (a meretezeshez).
    // A --hmx aktualis erteke px-ben. FONTOS: a getPropertyValue a NYERS
    // CSS-erteket adja (pl. "clamp(6px, 0.85vh, 10px)"), amit nem lehet
    // parseFloat-tal szamma alakítani! Ezert egy rejtett elemre tesszuk
    // (width: var(--hmx)), es annak a SZAMITOTT szelesseget olvassuk.
    let hmxProbe = null;
    function hmxPx() {
        if (!hmxProbe) {
            hmxProbe = document.getElementById("hmxProbe");
            if (!hmxProbe) {
                hmxProbe = document.createElement("div");
                hmxProbe.id = "hmxProbe";
                hmxProbe.style.cssText =
                    "position:absolute;left:-9999px;top:0;height:0;width:var(--hmx,10px);";
                document.body.appendChild(hmxProbe);
            }
        }
        const w = hmxProbe.getBoundingClientRect().width;
        return w > 0 ? w : 10;
    }

    // (A rajzolast a KOZOS score-render.js vegzi: SR.drawNoteHead / drawGroupStem /
    //  drawBeams / drawTripletMark / restPaths / flagPaths / beamThickness.)


    // --- Tempo ------------------------------------------------------------

    // (A regi STEP_MS / updateStepMs TOROLVE: mar semmi nem hasznalta — a
    //  hang idoziteset a metronom mag vegzi, a rajz/mérés pedig a ZENEI ORAT
    //  (beatsAt / beatDurAt) hasznalja.)

    // --- A ZENEI ORA (beatsAt) --------------------------------------------
    //
    // A negyed-pozicio az AUDIO-IDO fuggvenyeben, SZAKASZONKENT integralva.
    // Ez teszi lehetove, hogy a tempo futas kozben valtozhasson (dinamikus BPM)
    // ANELKUL, hogy a rajz (kurzor) vagy a MERES elcsuszna: a `tempoSegments`
    // idovonalabol a valos zenei idot szamoljuk, nem a pillanatnyi `met.bpm`-et
    // szorozzuk a teljes eltelt idovel (ami tempó-valtasnal hibas lenne).
    //
    // Ha MEG NINCS szakasz (a jatek nem indult), a `met.bpm`-mel szamolunk.

    // A tempó a megadott negyed-pozicion (a szakaszok kozul az adott ponton
    // ervenyes). A `beat` a KOTTA elejehez kepesti pozicio (mint a beatsAt),
    // a szakaszok `atBeat` ertekei is ebben a rendszerben vannak.
    // Ha a `beat` a legelso szakasz ELOTT van (elméleti eset), az elso
    // szakasz tempóját használjuk.
    function beatDurAt(beat) {
        const segs = met.tempoSegments;
        if (!segs.length) return ((60 / met.bpm) / met.subdivision);
        let use = segs[0];
        for (let i = 0; i < segs.length; i++) {
            if (segs[i].atBeat <= beat) use = segs[i]; else break;
        }
        return ((60 / use.bpm) / met.subdivision);
    }

    // A `beatsAt` binaris kereseshez: a tempo-szakaszok kezdeti IDOI (s).
    // A `tempoSegments[i].atBeat` a zenei pozicio, a `tempoSegTimes[i]` pedig
    // ugyanannak a szakasznak a KEZDETI audio-ideje (a jatek kezdetetol).
    // Ezt a setBPM tartja karban (lasd ott).

    // Hany NEGYED telik el a JATEK KEZDETETOL a megadott audio-idoig, a jatek
    // KEZDO negyedehez kepest (startBeat). A negyed-pozicio a KOTTA elejehez
    // kepest ertendo (a mérés/statisztika is ezt hasznalja).
    //
    // A `startBeat` jelenleg MINDIG 0 (a gyakorlas a kotta elejetol indul), de
    // az eltolas infrastruktura megvan: ha kesobb "innen kezd" funkcio kell,
    // eleg a metStart-ban a startBeat-et atallitani (lasd ott).
    // A szakaszok hatarain a negyed-poziciot is szakaszonkent gyujtjuk.
    function beatsAt(audioTime, withLatency) {
        const __t0 = PERF_ON ? performance.now() : 0;
        // KIMENETI KÉSLELTETÉS (opcionális): a hang csak `latencySec`-kel
        //  később HALLATSZIK, mint a `currentTime`. A dobos a HALLOTT
        //  kattogásra üt, ezért a MÉRÉSNÉL (és a kurzornál) a hallott időhöz
        //  igazítunk. A BEÜTEMEZÉS (kattogás, kör-határ) a tiszta órát
        //  használja (withLatency nélkül), különben a negyed-számolás elcsúszna.
        if (withLatency) audioTime -= latencySec;
        const base = (typeof met.startBeat === "number") ? met.startBeat : 0;
        const segs = met.tempoSegments;
        if (!segs.length || !met.startTime) {
            const bd = (60 / met.bpm) / met.subdivision;
            if (PERF_ON) perfAdd("beatsAt", performance.now() - __t0);
            return base + Math.max(0, (audioTime - met.startTime) / bd);
        }
        const elapsed = audioTime - met.startTime;   // eltelt audio-ido (s)
        if (elapsed <= 0) { if (PERF_ON) perfAdd("beatsAt", performance.now() - __t0); return base; }

        // A szegmens BINARIS KERESESE az idoben (O(log n)) — a linearis
        // vegigjaras laggot okozott hosszu (loop) gyakorlasnal, mert a
        // dinamikus tempo minden valtasa uj szegmenst ad az idovonalhoz.
        // A szakaszok kezdeti IDOIT a szakaszokbol szamoljuk (elore).
        // Ehhez kell a szakaszok kezdeti negyed-pozicioja, ami `atBeat`.
        //  - keressuk az utolso olyan i-t, ahol a szakasz kezdete <= elapsed
        let lo = 0, hi = segs.length - 1, found = -1;
        // A szakaszok kezdeti ideje: incrementalisan (ritkan hivott, elore
        // kiszamoljuk a szukseges szeletig — de csak a kereséshez kellőt).
        // Egyszerubb: linearisan vegigszamoljuk a szakasz-kezdeteket EGYSZER,
        // es eltaroljuk a `met.tempoSegTimes` tombben (lasd setBPM).
        const starts = met.tempoSegTimes || null;
        if (starts && starts.length === segs.length) {
            while (lo <= hi) {
                const mid = (lo + hi) >> 1;
                if (starts[mid] <= elapsed) { found = mid; lo = mid + 1; }
                else hi = mid - 1;
            }
            if (found < 0) found = 0;
            const bd = (60 / segs[found].bpm) / met.subdivision;
            if (PERF_ON) perfAdd("beatsAt", performance.now() - __t0);
            return base + segs[found].atBeat + ((elapsed - starts[found]) / bd);
        }

        // Fallback (ha a kezdet-idok nem allnak rendelkezesre): linearis.
        // VEDOHALO: a szakasz-hossz NEGATIV/0 eseten atleptuk (kulonben vegtelen
        // ciklus / hibas ertek — ez okozott laggot ismetelt gyakorlasnal).
        let remaining = elapsed;
        let beats = base;
        for (let i = 0; i < segs.length; i++) {
            const bd = (60 / segs[i].bpm) / met.subdivision;
            const next = segs[i + 1];
            let segBeats = next ? (next.atBeat - segs[i].atBeat) : Infinity;
            if (segBeats <= 0) { segBeats = Infinity; }   // vedohalo
            const segSec = segBeats * bd;
            if (remaining < segSec) {
                if (PERF_ON) perfAdd("beatsAt", performance.now() - __t0);
                return beats + (remaining / bd);
            }
            remaining -= segSec;
            beats += segBeats;
        }
        if (PERF_ON) perfAdd("beatsAt", performance.now() - __t0);
        return beats;
    }

    // BPM beallitas. DINAMIKUS: a metronom mag `bpm` ertekét irja, de az ora
    // bazisat (nextNoteTime) NEM allitja vissza — igy a tempó folyamatosan
    // valtozhat (gyorsulhat/lassulhat) ugras es ujrainditas nelkul.
    //  atBeatHint: ha a hivas a DINAMIKUS szabalybol jon, itt atadhato, hogy
    //  MELYIK negyedtol ervenyes az uj tempo (a naplohoz). Ha nincs megadva,
    //  a jelenlegi zenei idot hasznaljuk.
    function setBPM(val, isDynamic, atBeatHint) {
        let v = parseInt(val, 10);
        if (isNaN(v)) return;
        if (v < 40) v = 40;
        if (v > 220) v = 220;
        const prev = BPM;
        BPM = v;
        met.bpm = v;                  // a kovetkezo NEM utemezett utemek mar ezzel szolnak
        const disp = document.getElementById("bpmDisplay");
        if (disp) disp.textContent = BPM;

        // DINAMIKUS tempó: az idovonalba felvesszuk a valtast. A pillanat, amikor
        // az uj tempo ervenyes: a megadott negyed, kulonben a MOSTANI zenei ido.
        if (isDynamic && v !== prev && met.phase === MET_PHASE.RUNNING) {

            const atBeat = (typeof atBeatHint === "number")
                ? atBeatHint
                : beatsAt(audioCtx ? audioCtx.currentTime : 0);
            // A szegmens kezdeti IDOIT is eltaroljuk (a beatsAt binaris
            // kereseshez kell). Az elso szegmens ideje 0 (a jatek kezdete).
            const segs = met.tempoSegments;
            const prevSeg = segs.length ? segs[segs.length - 1] : null;
            // VEDOHALO: a `atBeat`-nek SZIGORUAN nonek kell lennie, kulonben a
            // szakasz-hossz negativ lenne (vegtelen ciklus a beatsAt-ben).
            if (prevSeg && atBeat <= prevSeg.atBeat + 1e-9) return;
            let atTime = 0;
            if (prevSeg) {
                const prevTime = (met.tempoSegTimes && met.tempoSegTimes.length)
                    ? met.tempoSegTimes[met.tempoSegTimes.length - 1] : 0;
                const bd = (60 / prevSeg.bpm) / met.subdivision;
                atTime = prevTime + (atBeat - prevSeg.atBeat) * bd;
            }
            segs.push({ atBeat: atBeat, bpm: v });
            if (!met.tempoSegTimes) met.tempoSegTimes = [];
            met.tempoSegTimes.push(atTime);
        }

        // A BEALLITASOK mentese — MINDIG (nem csak dinamikus valtasnal).
        //  A BPM a nyil gombokkal is allithato (adjustBPM -> setBPM `isDynamic`
        //  NELKUL), ilyenkor a fenti `if` nem fut le — ezert a mentes itt, a
        //  fuggveny VEGEN tortenik (korabban tevesen az `if`-en BELUL volt,
        //  ezert a kezi BPM-valtas nem mentodott).
        saveSettings();
    }

    // A BPM lepteto gombok: CSAK INDITAS ELOTT hasznalhatok (a kezdo tempot
    // valasztja a dobos). Futó metronom/gyakorlas kozben inaktivak — a
    // dinamikus tempo valtozasat ugyis a leutesek pontossaga vezerli, nem a
    // kezi gombok.
    function updateBpmButtons() {
        const btns = document.querySelectorAll(".bpm-row .btn-small");
        const locked = (met.phase !== MET_PHASE.STOPPED);
        for (let i = 0; i < btns.length; i++) {
            btns[i].disabled = locked;
        }
    }
    // (A BPM menteset a `setBPM` vegzi.)

    function adjustBPM(delta) {
        // Biztositek: futas kozben ne valtozzon a tempo a kezi gombokkal.
        if (met.phase !== MET_PHASE.STOPPED) return;
        setBPM(BPM + delta);
    }

    // --- Kapcsolok --------------------------------------------------------

    function toggleLoop(checked) {
        isLooping = checked;
        // HA AZ ISMETLES KI -> a DINAMIKUS is KI (a dinamikus a korokre epul,
        //  ismetles nelkul nincs ertelme). A checkboxot is allitjuk.
        if (!checked && dinamikusOn) {
            dinamikusOn = false;
            const cb = document.getElementById("dynamicToggle");
            if (cb) cb.checked = false;
            log("Ismétlés kikapcsolva → a <b>Dinamikus</b> is kikapcsolt.");
        }
        // A dinamikus vezerlok es a kezdet/veg jelolok engedelyezese/tiltasa
        //  EGY helyen (a futas alatti tiltast is ez kezeli).
        updateDynEnabled();
        updateRepeatSides();
        // Az ismetles-jelek (|: :|) azonnal jelenjenek meg / tunjenek el.
        renderPaper();
            saveSettings();   // a beallitasok mentese
    }

    // A "bal/jobb" switch-ek LETILTASA, ha a hozza tartozo checkbox ki van
    //  kapcsolva. Ezt MINDEN rajzolasnal/indulasnal hivjuk.
    //  GYAKORLAS KOZBEN (metronom fut) a TELJES szakasz-szerkesztes tiltva:
    //  a szakasz a gyakorlas ideje alatt rogzitett (nem valtoztathato).
    function updateRepeatSides() {
        const sOn = document.getElementById("repeatStartOn");
        const sSide = document.getElementById("repeatStartSide");
        const eOn = document.getElementById("repeatEndOn");
        const eSide = document.getElementById("repeatEndSide");

        const locked = practiceActive || !isLooping;

        const sOnVal = !!(sOn && sOn.checked);
        const eOnVal = !!(eOn && eOn.checked);

        // A `locked` akkor is igaz, ha az ISMETLES ki van kapcsolva (ilyenkor
        //  a szakasz-jelolesnek nincs ertelme), es akkor is, ha epp fut a
        //  gyakorlas (a szakasz a futas ideje alatt rogzitett).
        if (sOn) sOn.disabled = locked;
        if (eOn) eOn.disabled = locked;
        if (sSide) sSide.disabled = locked || !sOnVal;
        if (eSide) eSide.disabled = locked || !eOnVal;

        return { sOn: sOnVal, eOn: eOnVal };
    }

    // A DINAMIKUS VEZERLOK engedelyezese/tiltasa — EGYETLEN helyen.
    //  A beallitasok GYAKORLAS KOZBEN rogzitettek (nem valtoztathatok), ezert
    //  futas alatt minden dinamikus vezerlo inaktiv. Egyebkent:
    //   - a VALTAS-csuszka es a VALTAST-KOVETO csuszka csak ISMETLES mellett
    //     ertelmes (a valtas a korok vegen tortenik);
    //   - a "% pontossag" csuszka csak DINAMIKUS modban.
    //  A METRONOM-kapcsolok (hang / vonal / 1-4) NEM ide tartoznak: azok
    //  futas kozben is valtoztathatok (a felhasznalo meggondolhatja magat).
    function updateDynEnabled() {
        const lock = practiceActive;                 // futas alatt minden tiltva
        const set = function (id, enabled) {
            const el = document.getElementById(id);
            if (el) el.disabled = lock || !enabled;
        };
        set("loopToggle", true);
        set("dynamicToggle", true);
        set("dynLoopRange", isLooping);
        set("dynStepRange", isLooping);
        set("dynPercentRange", isLooping && dinamikusOn);
    }

    // A kezdet/veg ROGZITESE a LATHATO sor alapjan (a switch valtozasakor).
    //  FONTOS: csak itt szamoljuk ujra — lapozaskor NEM (a szakasz abszolut).
    //  `kind` = "start" | "end": CSAK a valtozott oldalt irjuk at.
    function updateRepeat(kind) {
        const st = updateRepeatSides();
        const sSide = document.getElementById("repeatStartSide");
        const eSide = document.getElementById("repeatEndSide");

        const sSideVal = (sSide && sSide.checked) ? 1 : 0;   // 0 = bal, 1 = jobb
        const eSideVal = (eSide && eSide.checked) ? 1 : 0;

        if (kind === "start" || !kind) {
            repeatStart = st.sOn ? (rowStart + sSideVal) : null;
        }
        if (kind === "end" || !kind) {
            repeatEnd = st.eOn ? (rowStart + eSideVal) : null;
        }

        return st;
    }

    // Az ismetles-szakasz ervenyes?  Visszaad: { ok, msg }
    //  FONTOS: NEM szamol ujra (a szakasz mar rogzitve van).
    function checkRepeat() {
        const st = updateRepeatSides();

        // Ha EGYIK sincs bekapcsolva: nincs szakasz (a teljes kotta).
        if (!st.sOn && !st.eOn) return { ok: true, msg: "" };

        // Csak az egyik van bekapcsolva -> hiba.
        if (st.sOn && !st.eOn) {
            return { ok: false, msg: "A végét is jelöld ki a szakaszhoz!" };
        }
        if (!st.sOn && st.eOn) {
            return { ok: false, msg: "A kezdetét is jelöld ki a szakaszhoz!" };
        }

        // Mindketto be: a kezdet nem lehet a veg utan.
        if (repeatStart === null || repeatEnd === null) {
            return { ok: false, msg: "Hiányos szakasz." };
        }
        if (repeatStart > repeatEnd) {
            return { ok: false, msg: "A vég nem lehet a kezdet előtt!" };
        }
        return { ok: true, msg: "" };
    }

    // A kezdet/veg switch-ek valtozasa (a HTML-bol hivva).
    //  `kind` = "start" | "end": csak a valtozott oldalt rogzitjuk.
    function repeatChanged(kind) {
        const st = updateRepeat(kind);

        const r = checkRepeat();
        if (!r.ok) {
            log("<span style='color:#ffcc00'>⚠ " + r.msg + "</span>");
        } else if (repeatStart === null && repeatEnd === null) {
            log("Ismétlés-szakasz: <b>nincs</b> (a teljes kotta).");
        } else {
            const a = (repeatStart === null) ? "—" : (repeatStart + 1) + ".";
            const b = (repeatEnd === null) ? "—" : (repeatEnd + 1) + ".";
            log("Ismétlés-szakasz: <b>" + a + "</b> … <b>" + b + "</b> ütem");
        }
        renderPaper();
    }
        saveSettings();   // a beallitasok mentese

    function toggleMetronomeLine(checked) {
        showMetronomeLine = checked;
        saveSettings();
        const cursor = document.getElementById("cursorLine");
        if (!cursor) return;
        if (!showMetronomeLine) {
            cursor.style.display = "none";
            return;
        }
        // Bekapcsolaskor AZONNAL jelenjen meg (ne a kovetkezo frame-re várjon),
        // ha epp megy a metronom/gyakorlas. Kulonben a felhasznalo ugy latna,
        // hogy "nem tortent semmi". A poziciot a rajz-ciklus (metDraw) adja
        // az audio-orabol.
        if (met.phase !== MET_PHASE.STOPPED && audioCtx) {
            metDraw();
        }
    }

    // =======================================================================
    //  DINAMIKUS TEMPO (KOR-ALAPU: a leutesek pontossaga vezerli a BPM-et)
    // =======================================================================
    //
    //  FONTOS: a valtas ISMETLES-KORONKENT ertekelodik (nem utemenkent).
    //  Ha az ismetles KI van kapcsolva, nincs valtas sem (l. toggleLoop).
    //
    //  A szabaly:
    //   - a "jo" = perfect + good (a pontossag ebbol szamolodik);
    //   - a `dynLoop` darab KOR utan dontunk (a korok atlagabol);
    //   - a `dynStepBpm` a lepes (hany BPM-et valtunk) — CSAK FELFELÉ;
    //   - DINAMIKUS KI: minden `dynLoop` kor utan valtunk (statikus);
    //   - DINAMIKUS BE: csak akkor, ha az atlag >= `dynPercent` (%).
    //
    //  A valtas a KOR VEGEN tortenik, es a ZENEI ORA (tempoSegments) a
    //  KOVETKEZO negyedtol szamol vele — igy a folyamatban levo kor tempója
    //  NEM valtozik (zeneileg helyes), es NINCS megallas/beszamolo.

    // Egy KOR (ismetles) VEGEN hivjuk: az egesz kor leuteseit ertekeljuk.
    //  Csak minden `dynLoop`-adik kor utan valtunk BPM-et: a kozbulso korok
    //  leuteseit OSSZEGYUTJUK (a `pending*` valtozokba, lasd a fenti allapotot),
    //  igy a dontes a `dynLoop` kor ATLAGA alapjan szuletik (stabilabb, mint
    //  egyetlen kor).
    // Egy KOR (ismetles) VEGEN hivjuk: az egesz kor leuteseit ertekeljuk.
    //  A kozbulso korok leuteseit OSSZEGYUTJUK (a `pending*` valtozokba), es
    //  a `dynLoop` kor ATLAGA alapjan dontunk.
    //
    //  A VALTOZTATASOK (egyszerusites):
    //   - NINCS megallas, NINCS uj beszamolo: a BPM VALTOZAS MENET KOZBEN
    //     tortenik (a kovetkezo negyedtol), igy a gyakorlas folyamatos;
    //   - CSAK FELFELÉ valtunk (nincs lassulas);
    //   - a `dynLoop` = 0 -> NINCS valtas (nem gyulnek a korok);
    //   - a `dynStepBpm` = 0 -> NINCS valtas;
    //   - DINAMIKUS KI: minden `dynLoop` kor utan valtunk (statikus);
    //   - DINAMIKUS BE: csak akkor valtunk, ha az atlag-pontossag eleri a
    //     beallitott `dynPercent` erteket (%).
    function applyDynamicTempoLoop() {
        if (met.phase !== MET_PHASE.RUNNING) return;
        if (!isLooping) return;

        // A valtas csak akkor ertelmes, ha van beallitott kor-szam ES lepes.
        const kellKor = Math.max(0, Math.min(DYN_STEP_MAX, Math.round(dynLoop)));
        const lepes = Math.max(0, Math.min(DYN_STEP_MAX, Math.round(dynStepBpm)));
        if (kellKor <= 0 || lepes <= 0) return;

        // Az EBBEN a korben tortent leutesek (a kihagyas-figyeles minden kor
        //  elejen uriti a `sessionHitsByMeasure`-t, tehat itt tenylegesen
        //  CSAK az aktualis kor utesei vannak).
        const hits = sessionHitsOfAll();
        if (!hits.length) return;        // ures kor: nincs mit ertekelni

        let perfect = 0, good = 0;
        hits.forEach(function (h) {
            if (h.rating === "perfect") perfect++;
            else if (h.rating === "good") good++;
        });
        const total = hits.length;
        const goodRatio = (perfect + good) / total;

        // A korok OSSZEGYUTJUK: az atlag a `dynLoop` kor utan dont.
        pendingGoodSum += goodRatio;
        pendingLoopCnt++;

        // Meg nem gyult ossze eleg kor -> meg nem dontunk, csak jelezzuk.
        if (pendingLoopCnt < kellKor) {
            log("📊 Dinamikus: " + pendingLoopCnt + "/" + kellKor +
                " kör kész (jó " + Math.round(goodRatio * 100) + "%)");
            return;
        }

        // --- DONTES: a `dynLoop` kor ATLAGA alapjan -----------------------
        const avgGood = pendingGoodSum / pendingLoopCnt;
        // A gyujtot nullazzuk (uj ciklus indul a kovetkezo `dynLoop` korre).
        const doneLoops = pendingLoopCnt;
        pendingGoodSum = 0;
        pendingLoopCnt = 0;

        // DINAMIKUS BE: csak a beallitott % elerese utan valtunk.
        if (dinamikusOn && Math.round(avgGood * 100) < dynPercent) {
            log("➖ Dinamikus: " + doneLoops + " kör után tartás (jó " +
                Math.round(avgGood * 100) + "% < " + dynPercent + "%)");
            // VISSZAJELZES: az ELERT pontossag a kottan (sarga, ha kozel volt;
            //  piros, ha messze). A zold "+" csak valtaskor jelenik meg.
            showTempoFeedback(false, avgGood * 100);
            return;
        }

        // --- VALTOZAS (menet kozben, azonnal) -----------------------------
        const before = BPM;
        // A valtas negyede: a KOVETKEZO NEGYED a zenei oraban (a hangok
        //  beutemezese 120 ms-mal elore szol, ezert a kovetkezo negyedtol
        //  ervenyes az uj tempo — zeneileg helyes, nem szakad meg a folyam).
        const curBeatNow = met.startTime ? beatsAt(audioCtx ? audioCtx.currentTime : 0) : 0;
        let atBeat = Math.floor(curBeatNow) + 1;
        if (atBeat <= curBeatNow) atBeat = curBeatNow;
        setBPM(before + lepes, true, atBeat);
        // VISSZAJELZES: az elert % kiirasa (ZOLD, mert tortent valtas).
        if (dinamikusOn) showTempoFeedback(BPM !== before, avgGood * 100);
        if (BPM !== before) {
            dynChanges.push({
                loops: doneLoops, from: before, to: BPM, delta: BPM - before
            });
            log("🎚️ Dinamikus: " + before + " → <b>" + BPM + " BPM</b> (" +
                doneLoops + " kör után; jó " + Math.round(avgGood * 100) + "%)");
        }
    }


    //  A `playedBeat` a ZENEI ORABOL jon, ezert a tempo-valtas sem csusztatja el.
    //  FONTOS: a `checkSkippedHits` UGYANEBBOL a `playedBeat`-bol szamolja a
    //  korok szamat (`skipLoopCount`) es a kor elejen uriti az uteseket — ezert
    //  a ket hely ugyanazt a korhatart latja (konzisztens).
    function checkDynamicLoopBoundary(targetTime) {
        // FONTOS: NEM a dinamikus kapcsolotol fugg, hogy figyeljuk-e a
        //  korhatart — a DINAMIKUS KI mellett is valtunk (statikus mod).
        if (met.phase !== MET_PHASE.RUNNING) return;
        if (!isLooping) return;              // ismetles nelkul nincs ertelme
        if (dynLoop <= 0 || dynStepBpm <= 0) return;   // nincs beallitott valtas
        const totalBeats = totalBeatsOfScore();
        if (!totalBeats) return;

        const playedBeat = beatsAt(targetTime);
        // Hanyadik KORBAN jarunk (0-tol): a lejatszott negyedek / a kor hossza.
        //  TURES (1e-6): a `beatsAt` a negyed HATARAN lebegopontos hiba miatt
        //  15.999999-et is adhat 16.0 helyett — a `floor` ilyenkor a KORABBI
        //  korbe tenné, es a kovetkezo negyed (a kor ELEJE) meg beutemezodne
        //  ("plusz egy utes" a leallas elott). A tures ezt kivedi.
        const curLoop = Math.floor((Math.max(0, playedBeat) + 1e-6) / totalBeats);

        // Az ELSO eszlelt kor: nincs meg mit lezarni, csak beallitjuk.
        if (!dynLoopSeen) {
            dynLoopSeen = true;
            dynLoopsDone = curLoop;
            return;
        }
        if (curLoop === dynLoopsDone) return;   // ugyanabban a korben vagyunk

        // ATLEPTUNK egy uj korbe: az elozo kor lezarult -> ertekelunk EGYSZER
        //  (a `sessionHitsByMeasure`-ben meg az ELZO kor utesei vannak; a
        //  `checkSkippedHits` MAJD a kovetkezo kor elejen uriti oket).
        dynLoopsDone = curLoop;
        applyDynamicTempoLoop();
    }

    // Az "1 <-> 4" CSUSZKAKAPCSOLO: a metronom (hang + vonal) mintazata.
    //   BE (checked) = 4: MIND a 4 negyeden ut/jelenik meg (1 hangsulyos + 3 halk)
    //   KI           = 1: CSAK az 1. (hangsulyos) negyeden ut/jelenik meg
    function setBeatMode(checked) {
        beatMode = checked ? 4 : 1;
        saveSettings();
        log("Metronóm: " + (beatMode === 4 ? "mind a 4 negyeden" : "csak az 1. negyeden"));
    }

    // A "Metronom" KAPCSOLO: a gyakorlas inditasakor szoljon-e a koppanas.
    function toggleMetronomeSound(checked) {
        metronomeSoundOn = checked;
        saveSettings();
    }

    // A "Dinamikus BPM" CSUSZKA-KAPCSOLO: a dinamikus tempo BE/KI.
    // FONTOS: a dinamikus a KOROKRE epul, ezert BE-kapcsolaskor az ISMETLES
    //  is BE lesz (kulonben nem lenne ertelme) — ezzel a valtas-csuszka es a
    //  kezdet/veg jelolok is aktivalodnak.
    function toggleDynamic(checked) {
        dinamikusOn = checked;
        if (checked) {
            // Az ismetles KENYSZERITVE BE (a dinamikus korokre epul).
            if (!isLooping) {
                isLooping = true;
                const lb = document.getElementById("loopToggle");
                if (lb) lb.checked = true;
                renderPaper();
            }
            log("Dinamikus metronóm bekapcsolva (váltás csak <b>" + dynPercent +
                "%</b> pontosság felett; <b>" + dynLoop + "</b> kör után, " +
                "lépés: <b>+" + dynStepBpm + " BPM</b>)");
        } else {
            log("Dinamikus metronóm kikapcsolva");
        }
        // A dinamikus vezerlok es a kezdet/veg jelolok engedelyezese/tiltasa
        //  EGY helyen (a fenti kenyszerites utan mar BE lehet az ismetles).
        updateDynEnabled();
        updateRepeatSides();
            saveSettings();   // a beallitasok mentese
    }

    // A "Váltás: N ismétlés után" csuszka (0..10 KOR).
    //  0 = NINCS valtas (a szoveg is "nincs"), kulonben "N ismétlés után".
    function setDynLoop(v) {
        let n = parseInt(v, 10);
        if (isNaN(n)) return;
        if (n < DYN_STEP_MIN) n = DYN_STEP_MIN;
        if (n > DYN_STEP_MAX) n = DYN_STEP_MAX;
        dynLoop = n;
        // A CSÚSZKA pozícióját is beállítjuk: a böngésző a frissítés után
        //  visszaállíthatja a korábbi pozíciót (form-restore), ilyenkor a
        //  kijelzett érték és a csúszka eltérne — ezt itt szinkronizáljuk.
        const rng = document.getElementById("dynLoopRange");
        if (rng && String(rng.value) !== String(n)) rng.value = n;
        const disp = document.getElementById("dynLoopText");
        if (disp) {
            disp.innerHTML = (n > 0)
                ? ("<b>" + n + "</b> ismétlés után")
                : "<b>nincs</b>";
        }
        log(n > 0
            ? ("Váltás: <b>" + n + "</b> ismétlés után")
            : "Váltás: <b>nincs</b>");
            saveSettings();   // a beallitasok mentese
    }

    // A "Váltáskor: +N BPM" csuszka (0..10 BPM).
    //  0 = NINCS valtas (ilyenkor NINCS "+" jel), kulonben "+N".
    function setDynStep(v) {
        let n = parseInt(v, 10);
        if (isNaN(n)) return;
        if (n < DYN_STEP_MIN) n = DYN_STEP_MIN;
        if (n > DYN_STEP_MAX) n = DYN_STEP_MAX;
        dynStepBpm = n;
        // A csúszka pozíciójának szinkronizálása (l. a setDynLoop-nal).
        const rng = document.getElementById("dynStepRange");
        if (rng && String(rng.value) !== String(n)) rng.value = n;
        const disp = document.getElementById("dynStepText");
        if (disp) {
            disp.innerHTML = (n > 0) ? ("<b>+" + n + "</b>") : "<b>0</b>";
        }
        log("Váltáskor: <b>" + (n > 0 ? "+" + n : "0") + " BPM</b>");
            saveSettings();   // a beallitasok mentese
    }

    // A "Váltás N% pontosságnál" csuszka (10..100%, 10-es lepesekkel).
    function setDynPercent(v) {
        let n = parseInt(v, 10);
        if (isNaN(n)) return;
        if (n < DYN_PERCENT_MIN) n = DYN_PERCENT_MIN;
        if (n > DYN_PERCENT_MAX) n = DYN_PERCENT_MAX;
        // 10-es kerekites (a csuszka lepteke 10, de biztos ami biztos).
        n = Math.round(n / 10) * 10;
        dynPercent = n;
        // A csúszka pozíciójának szinkronizálása (l. a setDynLoop-nal).
        const rng = document.getElementById("dynPercentRange");
        if (rng && String(rng.value) !== String(n)) rng.value = n;
        const disp = document.getElementById("dynPercentValue");
        if (disp) disp.textContent = n;
        log("Váltás <b>" + n + "%</b> pontosságnál");
            saveSettings();   // a beallitasok mentese
    }

    // --- Metronom mag (look-ahead scheduler) — fuggvenyek ------------------
    //
    // A mag EGY idovonalon viszi: felkeszules (2 mp) -> 4-3-2-1 beszamolo ->
    // jatek (szelet-szamlalas). A hangokat elore utemezi az audio-orara, a
    // rajzot kulon rAF ciklus (metDraw) vegzi.

    // A metronom inditasa (a GYAKORLAS resze: felkeszules -> beszamolo ->
    // jatek; a jatek-vegen a MERES/stat is lefut).
    function metStart() {
        if (!audioCtx || audioCtx.state !== "running") return;

        // Diagnosztika: mennyi kimeneti késést kompenzálunk (a dobos a
        //  HALLOTT kattogásra üt, ezért ez az érték levonódik a mérésből).
        updateLatency();
        log("⏱️ Kimeneti késés: <b>" + Math.round(latencySec * 1000) + " ms</b>" +
            (latencyFromCalib ? " (kalibrált)" : " (böngésző)") +
            " — ezt kompenzáljuk");

        // Biztonsagi tisztitas: ha valamiert mar futna idozito/rajz, zarjuk le,
        // ne porogjon ket ciklus egyszerre.
        if (met.timerId !== null) { clearInterval(met.timerId); met.timerId = null; }
        if (animFrameId) { cancelAnimationFrame(animFrameId); animFrameId = null; }

        // UJ GENERACIO: a korabbi (esetleg bent maradt) ciklusok ettol
        //  kezdve MAGUKTOL kilepnek (lasd metTick / metDraw).
        met.gen++;

        met.bpm = BPM;                  // az aktualis BPM-mel indul
        startBpm = BPM;                 // a statisztikahoz: a KEZDO BPM
        met.subdivision = 1;            // alap: 1 koppanas = 1 szelet (negyed)
        met.prepareBeats = 0;
        met.countInBeats = 0;
        met.countInTimes = [];
        met.startTime = 0;
        // A gyakorlas alapbol a kotta ELSO negyedetol indul (a kezdopont 0).
        // HA VAN kijelolt ISMETLES-SZAKASZ, akkor is 0-tol szamolunk: a
        // `beatsAt` RELATIV negyedet ad (0 = a gyakorolt szakasz elso negyede),
        // es a `locateBeat` adja hozza a szakasz eltolasat (startBeat), hogy a
        // kotta VALODI utemet kapjuk. Igy a megallas/ciklus is a szakasz
        // hosszahoz (totalBeatsOfScore) igazodik.
        met.startBeat = 0;
        // A DINAMIKUS TEMPO allapotanak nullazasa (uj gyakorlas).
        resetDynamicState();
        // A kihagyas-figyeles ujraindul az elso negyedtol.
        // A zenei ora idovonala: tiszta lappal indul (a jatek elejen lesz az
        // elso szakasz, a kezdo BPM-mel — lasd a beszamolo vegen).
        met.tempoSegments = [];
        met.tempoSegTimes = [];

        // Az idovonal a MOSTANI pillanattol indul, egy kis rahagyassal, hogy
        // az ELSO utem is biztosan szoljon (ne csusszon a multba).
        met.nextNoteTime = audioCtx.currentTime + 0.06;
        met.phase = MET_PHASE.PREPARE;
        met.prepareStart = met.nextNoteTime;

        // Rajz: egyetlen rAF ciklus (a hangtol fuggetlenul).
        startMetDraw();
        // A kotta ujrarajzolasa: a `met.phase` mar PREPARE, tehat a szakaszon
        // kivuli utemek eltunnek (es a nezet a szakasz elejere allitva).
        renderPaper();
        updateRowButtons();   // a kezi lapozas letiltasa (fut a lejatszas)
        updateBpmButtons();   // a BPM lepteto gombok letiltasa
        // Az idozito-ciklus a MOSTANI generaciot kapja (a metTick ellenorzese).
        met.tickGen = met.gen;
        metTick();
        met.timerId = setInterval(metTick, MET_INTERVAL);
    }

    // A metronom leallitasa: idozito, queue es rajz-ciklus lezarasa.
    //  FONTOS: itt NEM rajzolunk ujra — a hivo (stopPractice) a sajat
    //  sorrendjeben allitja vissza a nezetet es hiv renderPaper-t.
    function metStop() {
        met.phase = MET_PHASE.STOPPED;
        // GENERACIO +1: minden bent maradt ciklus (setInterval / rAF) a sajat
        //  generacio-ellenorzesen MAGUKTOL kilep — meg akkor is, ha a
        //  clearInterval / cancelAnimationFrame nem erne el oket.
        met.gen++;
        met.tickGen = -1;
        met.drawGen = -1;
        if (met.timerId !== null) { clearInterval(met.timerId); met.timerId = null; }
        if (animFrameId) { cancelAnimationFrame(animFrameId); animFrameId = null; }
        updateRowButtons();   // a kezi lapozas ujra engedelyezese
        updateBpmButtons();   // a BPM lepteto gombok ujra engedelyezese
    }

    // Koppanas beutemezese az audio-orara (a motelek: prepare/countIn/running).
    // Az idozito-reteg: csak ELORE betesz, nem szolaltat meg azonnal.
    function metTick() {
        if (met.phase === MET_PHASE.STOPPED || !audioCtx) return;
        // SZELLEM-CIKLUS VEDELEM: ha kozben leallt / ujraindult a metronom,
        //  a REGI intervallum is ide jut — a generacio-ellenorzes megallitja.
        if (met.tickGen !== met.gen) return;
        const __t0 = PERF_ON ? performance.now() : 0;
        const __t1 = __t0;   // a skip-check kulon merese

        // Az eloretekintesi ablakon belul minden esedekes utemet beutemezunk.
        // A `nextNoteTime` MOZOG: mindig az AKTUALIS bpm-mel lep tovabb, igy a
        // tempó folyamatosan valtozhat (dinamikus BPM) ugras nelkul.
        // A negyed-poziciot a ZENEI ORA (beatsAt) adja, ezert a tempó-valtas
        // utan is a valos zenei idohoz igazodnak a koppanasok.
        // KIHAGYAS-DETEKTALAS: a mar lejart (negyed + turelem) elvart utesek,
        // amiket nem utottek le -> "skipped". Ez a VALOS idohoz igazodik
        // (beatsAt(now)), ezert a cikluson KIVUL, egyszer fut le lepesenkent.
        // RITKITVA (100 ms): a turelmi ido 75 ms, tehat ennel surubben nincs
        // ertelme (a metTick 25 ms-onkent fut) — igy kisebb a terheles.
        skipCheckTick = (skipCheckTick + 1) % SKIP_CHECK_EVERY;
        if (skipCheckTick === 0) {
            const s0 = PERF_ON ? performance.now() : 0;
            checkSkippedHits();
            if (PERF_ON) perfAdd("checkSkippedHits", performance.now() - s0);
        }
        const __t2 = PERF_ON ? performance.now() : 0;

        while (met.nextNoteTime < audioCtx.currentTime + MET_AHEAD) {
            // DINAMIKUS TEMPO (KOR-ALAPU): ELOTTE nezzuk a KORHATART (a
            // LEMARADT kort ertekeljuk), es csak utana utemezzuk az uj negyedet.
            // A VALTOZAS MENET KOZBEN tortenik (nincs megallas/beszamolo).
            checkDynamicLoopBoundary(met.nextNoteTime);
            scheduleMetBeat(met.nextNoteTime);
            if (met.phase === MET_PHASE.STOPPED) break;
            // A lepes hossza: a JELENLEGI negyed ideje.
            //  FONTOS: a BESZAMOLO es a FELKESZULES alatt a zenei ora meg a
            //  szunet ELOTTI allapotban van (a `beatsAt` a szunet elotti
            //  poziciot adja), ezert ott NEM a `beatsAt`-bol szamolunk —
            //  kulonben a `beatDurAt` rossz szakaszt talalna, es a
            //  `nextNoteTime` lemaradna (a while tobb negyedet utemezne
            //  egyszerre -> "12-t szamol" hiba). A beszamolo mindig a mag
            //  `bpm`-jevel egyenletes.
            let lepesHossz;
            if (met.phase === MET_PHASE.RUNNING) {
                const curBeat = beatsAt(met.nextNoteTime);
                lepesHossz = beatDurAt(Math.floor(curBeat));
            } else {
                lepesHossz = (60 / met.bpm) / met.subdivision;
            }
            met.nextNoteTime += lepesHossz;
        }
        if (PERF_ON) {
            const __t3 = performance.now();
            perfAdd("metTick", __t3 - __t0);
            perfAdd("metTick.while", __t3 - __t2);
        }
    }
    // A beszamolo (4-3-2-1) aktualis utemenek indexe az audio-ora alapjan,
    // VAGY -1, ha epp nem beszamolo-utem szol. A `countInTimes` a beutemezett
    // utemek PONTOS idejet tarolja, igy a rajz nem a queue-bol (elore toltott)
    // talalgat, hanem a tenyleges audio-idohoz igazodik.
    function countInIndexAt(now) {
        const times = met.countInTimes;
        let idx = -1;
        for (let i = 0; i < times.length; i++) {
            if (times[i] <= now) idx = i; else break;
        }
        return (idx >= 0 && idx < met.countInTotal) ? idx : -1;
    }

    // Egy utem beutemezese (hang + a rajznak a queue-ba tetel).
    function scheduleMetBeat(targetTime) {
        if (met.phase === MET_PHASE.PREPARE) {
            // Felkeszules (2 mp): NINCS hang, csak a felirat.
            met.prepareBeats++;
            if (targetTime >= met.prepareStart + (PREPARE_MS / 1000)) {
                // A felkeszules ideje lejart -> jon a beszamolo.
                //  A `nextNoteTime` a PREPARE alatt NEM utemezett hangot, ezert
                //  MOST a VALOS idohoz igazitjuk: a 4-3-2-1 az aktualis
                //  pillanattol szol (kulonben a beszamolo ideje a multba esne,
                //  es a rajz nem mutatna a kiirt szamokat).
                met.phase = MET_PHASE.COUNTIN;
                met.countInBeats = 0;
                met.countInTimes = [];
                met.nextNoteTime = (audioCtx ? audioCtx.currentTime : targetTime) + 0.06;
            }
            return;
        }

        if (met.phase === MET_PHASE.COUNTIN) {
            // Beszamolo 4-3-2-1: MINDEN negyed HANGSÜLYOS (egyenletesen eros
            // visszaszamlalas — a jatekbeli 1-hangsulyos/3-halk mintazattol
            // megkulonboztetve).
            if (metronomeSoundOn) playClick(true, targetTime);
            // A beszamolo utem PONTOS idejet eltaroljuk (a rajz ebbol szamolja,
            // hanyadik szam latszik — az audio-idohoz igazitva).
            met.countInTimes[met.countInBeats] = targetTime;
            met.countInBeats++;
            if (met.countInBeats >= met.countInTotal) {
                // A beszamolo vege -> a JATEK indul. Az ELSO jatek-szelet ideje
                // a 4. beszamolo-utem UTAN kovetkezo utem (`nextNoteTime` meg a
                // beszamolo uteme, ezert EGY UTEMMEL elore szamolunk).
                const ujStart = met.nextNoteTime + ((60 / met.bpm) / met.subdivision);
                // FONTOS: a fazis RUNNING-ra valt — enelkul a beszamolo aga
                //  MINDEN beutemezett negyednel ujra lefutna (vegtelen ismetles).
                met.phase = MET_PHASE.RUNNING;
                met.startTime = ujStart;
                isPracticing = true;
                // A beszamolo idejeit NEM toroljuk meg: a `metDraw` a
                //  `startTime`-ig (a jatek valodi kezdetéig) a beszamolo
                //  agaban marad, es a `countInTimes`-bol szamolja a kiirt
                //  szamot. A torles a `metDraw` RUNNING agaban tortenik
                //  (egyszer), amikor a jatek tenylegesen elindul.

                // A ZENEI ORA elso szakasza: a jatek kezdetetol a kezdo
                // BPM-mel. A beatsAt/beatDurAt ugyanezt a rendszert
                // hasznalja, igy minden konzisztens.
                met.tempoSegments = [{ atBeat: met.startBeat, bpm: met.bpm }];
                met.tempoSegTimes = [0];   // az elso szakasz a jatek kezdetetol (0 s)
                sessionHitsReset();
                expectedDone = {};
                log("<b>--- Gyakorlás elindítva (" + BPM + " BPM) ---</b>");
            }
            return;
        }

        // RUNNING: a koppanas CSAK az utem 1. negyeden szol (a "kick" helyen).
        // A teljes hossz az osszes utem `beats`-enek osszege (BPM = negyed/perc).
        const totalBeats = totalBeatsOfScore();
        // A beutemezett utem negyed-pozicioja a ZENEI ORABOL (szakaszonkent):
        // tempó-valtasnal sem csuszik el a kotta vege / a koppanas helye.
        //  FONTOS: FLOOR (nem round)! A `beatsAt` a beutemezett negyed idejehez
        //  kozel 0.999-et is adhat (a kerekitesi hibak miatt), amit a `round`
        //  a KOVETKEZO negyedre kerekitene — igy ket egymas utani negyed is
        //  "1." poziciot kapna (dupla hangsuly). A `floor` a helyes negyedet adja.
        const playedBeat = Math.floor(beatsAt(targetTime) + 1e-6);
        if (!isLooping && playedBeat >= totalBeats) {
            // A kotta vege: megallunk (a lezaras a finishMetronome-ban).
            finishMetronome();
            return;
        }
        // Ismetlesnel ciklizalunk.
        const absBeat = isLooping ? (((playedBeat % totalBeats) + totalBeats) % totalBeats) : playedBeat;
        const posInMeasure = beatPosInMeasure(absBeat);
        // Az "1 <-> 4" csuszka szerint:
        //  - beatMode = 4: MIND a 4 negyeden szol (1. hangsulyos, 2-4. halk),
        //  - beatMode = 1: CSAK az 1. (hangsulyos) negyeden szol.
        // (A playClick az isAccent alapjan allitja a hangmagassagot/hangert.)
        if (metronomeSoundOn && (beatMode === 4 || posInMeasure === 0)) {
            playClick(posInMeasure === 0, targetTime);
        }
    }

    // A KIJELOLT ISMETLES-SZAKASZ (ha van es ervenyes), abszolut ertekekkel.
    // Visszaad: { startIdx, endIdx, startBeat, endBeat, beats } vagy null.
    //  - startIdx/endIdx: a szakasz elso/utolso UTEMENEK indexe (0-tol),
    //  - startBeat/endBeat: ugyanez NEGYEDBEN (a kotta elejehez kepest),
    //  - beats: a szakasz hossza negyedben.
    // A szakasz MINDIG abszolut (a lapozas nem valtoztatja meg), es csak
    // akkor szamit, ha MINDKET veg be van jelolve es a sorrend jo.
    function repeatRange() {
        if (repeatStart === null || repeatEnd === null) return null;
        if (repeatStart > repeatEnd) return null;
        const sb = beatsBeforeMeasure(repeatStart);
        const eb = beatsBeforeMeasure(repeatEnd + 1);
        if (eb <= sb) return null;
        return {
            startIdx: repeatStart,
            endIdx: repeatEnd,
            startBeat: sb,
            endBeat: eb,
            beats: eb - sb
        };
    }

    // A kotta teljes hossza NEGYEDEKBEN (az osszes utem beats-e).
    // FONTOS: ha van ervenyes ISMETLES-SZAKASZ, akkor CSAK A SZAKASZ hosszat
    // adja vissza. Ezzel a lejatszas (megallas/ciklus), a statisztika es a
    // kihagyas-figyeles is automatikusan a szakaszra vonatkozik.
    function totalBeatsOfScore() {
        if (!score || !score.measures.length) return 0;
        const r = repeatRange();
        if (r) return r.beats;
        let n = 0;
        score.measures.forEach(function (m) {
            n += (m.time && m.time.beats) ? m.time.beats : 4;
        });
        return n;
    }

    // Hany NEGYED van a megadott UTEM ELEJE elott (a kotta elejehez kepest).
    // Ezzel lesz a gyakorlas kezdete a lapozoval valasztott sor elso negyede.
    function beatsBeforeMeasure(measureIndex) {
        if (!score || !score.measures.length) return 0;
        const upto = Math.max(0, Math.min(measureIndex, score.measures.length));
        let n = 0;
        for (let i = 0; i < upto; i++) {
            const m = score.measures[i];
            n += (m.time && m.time.beats) ? m.time.beats : 4;
        }
        return n;
    }

    // Az N-edik negyed melyik UTEMBEN es az utem hanyadik negyeden van.
    // Visszaadja: { measureIndex, beatInMeasure }. A hivo mar ciklizalja
    // (isLooping) az absBeat-et, ezert itt NINCS ujabb ciklizalas.
    // FONTOS: az absBeat a SZAKASZ elejehez kepest ertendo (0 = a szakasz
    // elso negyede). Ezert hozzaadjuk a szakasz eltolasat (startBeat), hogy
    // a kotta VALODI utemet kapjuk. Szakasz nelkul a startBeat = 0.
    function locateBeat(absBeat) {
        const measures = (score && score.measures.length) ? score.measures : [];
        const total = totalBeatsOfScore();
        if (!measures.length || total <= 0) return { measureIndex: 0, beatInMeasure: 0 };
        const r = repeatRange();
        let b = absBeat + (r ? r.startBeat : 0);
        for (let i = 0; i < measures.length; i++) {
            const beats = (measures[i].time && measures[i].time.beats) ? measures[i].time.beats : 4;
            if (b < beats) return { measureIndex: i, beatInMeasure: b };
            b -= beats;
        }
        // Tulindex (a vege): az utolso utem utolso negyede.
        const last = measures.length - 1;
        const lb = (measures[last].time && measures[last].time.beats) ? measures[last].time.beats : 4;
        return { measureIndex: last, beatInMeasure: lb - 1 };
    }

    // Az adott negyed az utemen belul hanyadik (0-tol).
    function beatPosInMeasure(absBeat) {
        return locateBeat(absBeat).beatInMeasure;
    }

    // A jatek vege (kotta vege, nem loop): a metronom lezarasa + a gyakorlas
    // osszegzese (a meglevo stopPractice logika szerint).
    function finishMetronome() {
        stopPractice();
    }

    // A rajz-ciklus (rAF): KIZAROLAG vizualis. Az audioCtx.currentTime-hoz
    // igazodik — NEM a queue poziciojahoz —, igy a beszamolo es a jatek
    // kozti atmenet pontosan az audio-ido szerint tortenik.
    function metDraw() {
        if (met.phase === MET_PHASE.STOPPED || !audioCtx) return;
        // SZELLEM-CIKLUS VEDELEM (lasd metTick): a REGI rAF-ciklus kilep.
        if (met.drawGen !== met.gen) return;
        const __t0 = PERF_ON ? performance.now() : 0;

        const now = audioCtx.currentTime;
        const cursor = document.getElementById("cursorLine");

        // --- 1) Beszamolo (vagy felkeszules): meg nem indult a jatek ---
        // A jatek akkor kezdodik, amikor a fazis RUNNING ES az audio-ora elerte
        // a jatek kezdetet (`met.startTime`). Addig a `countInTimes`-bol
        // szamoljuk, hanyadik szam latszik (4-3-2-1) — az OSSZES negy megjelenik.
        if (met.phase !== MET_PHASE.RUNNING || now < met.startTime) {
            // A kurzor elrejtese a KOZOS `hideCursor`-rel: az allitja a
            //  `cursorLastShown` jelzot is, igy a RUNNING agban a vonal
            //  biztosan VISSZATER (a korabbi kozvetlen `display = "none"`
            //  nem frissitette a cache-t -> a vonal nem jott vissza).
            hideCursorLine();
            // A 4-3-2-1 a KOTTA KOZEPEN (overlay), a badge NEM mutatja.
            const ci = countInIndexAt(now);
            if (ci >= 0) setCountOverlay(String(met.countInTotal - ci));
            animFrameId = requestAnimationFrame(metDraw);
            return;
        }

        // --- 2) Jatek: a kurzor + a sor-lapozo az audio-orabol ---
        // A "MOST jatszo" NEGYED a ZENEI ORABOL (beatsAt): ez szakaszonkent
        // szamol, ezert a tempó-valtas sem csusztatja el a kurzort.
        const posBeats = beatsAt(now, true);
        const playedBeat = Math.floor(posBeats);
        let progress = posBeats - playedBeat;
        if (progress < 0) progress = 0;
        if (progress > 1) progress = 1;

        // A JATEK INDUL: a Keszulj / 4-3-2-1 overlay ELTUNIK (csak a kotta
        //  marad), es alul megjelenik a "JÁTSSZ!".
        //  FONTOS: ha epp a DINAMIKUS VALTOZAS visszajelzese latszik ("+"/"0"),
        //  azt NEM toroljuk — az magatol tunik el, par masodperc utan.
        if (tempoFbTimer === null) setCountOverlay(null);
        // A beszamolo idejeit MOST toroljuk (egyszer): eddig a beszamolo
        //  agaban voltunk, es a `countInTimes`-bol szamoltuk a kiirt szamot.
        if (met.countInTimes.length) { met.countInTimes = []; met.countInBeats = 0; }
        if (playedBeat === 0 && progress < 0.5) {
            setBadge("⏱️ JÁTSSZ!...", "count");
        }

        if (!score || !score.measures.length) { animFrameId = requestAnimationFrame(metDraw); return; }

        // Ismetlesnel a negyed-szamlalo ciklizal a kotta hosszan.
        const totalBeats = totalBeatsOfScore();
        const loopBeat = isLooping ? (((playedBeat % totalBeats) + totalBeats) % totalBeats) : playedBeat;

        // Melyik UTEM szol eppen, es az utemen belul hol jarunk (negyed + tort).
        const loc = locateBeat(loopBeat);
        const mi = loc.measureIndex;

        // Sor-lapozo: a sor ELSŐ uteme (ütempár határ). Ha van kijelolt
        // SZAKASZ, a lapozo a szakasz elejehez igazodik, hogy a szakasz utolso
        // uteme MINDIG a FELSO sorban legyen (ne csusszon at az also sorba).
        let newRowStart = mi - (mi % MEASURES_PER_ROW);
        const rRange = practiceActive ? repeatRange() : null;
        if (rRange && newRowStart < rRange.startIdx) {
            newRowStart = rRange.startIdx - (rRange.startIdx % MEASURES_PER_ROW);
        }
        if (newRowStart !== rowStart) {
            rowStart = newRowStart;
            renderPaper();
        }

        // A kurzor a NEGYED OSZLOPAN all (nem folyamatos): igy pontosan a
        // hangok oszlopain ugral, nincs elcsuszas a hangokhoz kepest.
        const m = score.measures[mi];
        const beats = (m.time && m.time.beats) ? m.time.beats : 4;
        const beatFrac = loc.beatInMeasure / beats;
        drawCursor(mi, beatFrac, loc.beatInMeasure);

        if (PERF_ON) perfAdd("metDraw", performance.now() - __t0);
        animFrameId = requestAnimationFrame(metDraw);
    }

    // A kurzor rajzolasa: a FELSO sorban, a jelenlegi UTEM NEGYED-OSZLOPANAL,
    // beatFrac (0..1 az utemen belul).
    //  - beatMode = 1: CSAK az 1. negyeden jelenik meg (sotetzold).
    //  - beatMode = 4: mind a 4 negyeden (1. SOTETZOLD, 2-4. VILAGOSZOLD).
    //
    // TELJESITMENY (ez volt a lagg fo oka):
    //  - a pozicio TRANSFORM-mal all (translate3d), NEM left/top-pal: a
    //    transform nem valt ki layout-ot, csak a compositor (GPU) dolgozik;
    //  - a meretet/helyet csak AKKOR irjuk, ha VALTOZOTT (a felesleges
    //    stilus-irasok minden frame-ben ujraszamoltatjak a stiluslapot);
    //  - a `display`-et is csak valtozaskor allitjuk.
    let cursorLastX = null, cursorLastY = null, cursorLastH = null;
    let cursorLastShown = null, cursorLastWeak = null;

    function drawCursor(measureIndex, beatFrac, beatInMeasure) {
        const cursor = document.getElementById("cursorLine");
        if (!cursor) return;

        const hide = function () {
            if (cursorLastShown !== false) {
                cursor.style.display = "none";
                cursorLastShown = false;
            }
        };

        if (!showMetronomeLine) { hide(); return; }

        // Az 1-es modban csak az utem ELSO negyeden jelenik meg a vonal.
        const bi = (typeof beatInMeasure === "number") ? beatInMeasure : 0;
        if (beatMode === 1 && bi !== 0) { hide(); return; }

        // A kurzor csak a FELSO sorban fut, es csak ha a jatszott utem abban van.
        const posInRow = measureIndex - rowStart;
        if (posInRow < 0 || posInRow >= MEASURES_PER_ROW) { hide(); return; }

        const box = document.getElementById("staffTop");
        const system = box ? box.querySelector(".staff-system") : null;
        if (!system) { hide(); return; }

        // SZIN: hangsulyos (1.) negyed = sotetzold, a tobbi = vilagoszold.
        const weak = (bi !== 0);
        if (cursorLastWeak !== weak) {
            if (weak) cursor.classList.add("weak");
            else cursor.classList.remove("weak");
            cursorLastWeak = weak;
        }

        const frac = beatFrac;

        // A kurzor x-e a KOTTAN belul (px a viewBoxban): bal sav + az utem helye
        // + az utemen beluli haladas. Ugyanaz, mint a hangok posToX-je.
        const leftW = MEASURE_PX * LEFT_RATIO;
        const measureW = MEASURE_PX;
        const pad = measureW * MEASURE_PAD_RATIO;
        const xInViewBox = leftW + posInRow * measureW + pad + frac * (measureW - pad * 2);
        const rowPx = leftW + MEASURES_PER_ROW * measureW;
        const pct = xInViewBox / rowPx;

        // A MERET-CACHE: a getBoundingClientRect() LAYOUT-ot kenyszerit, es a
        // metDraw 60x/sec fut — ezert csak akkor mérünk újra, ha a kotta
        // ujrarajzolodott (renderPaper) vagy átméreteződött az ablak.
        if (!cursorRectCache || cursorRectCacheRow !== rowStart) {
            const systemRect = system.getBoundingClientRect();
            const paper = document.getElementById("paper");
            const paperRect = paper ? paper.getBoundingClientRect() : systemRect;
            cursorRectCache = {
                left: systemRect.left - paperRect.left,
                top: systemRect.top - paperRect.top,
                width: systemRect.width,
                height: systemRect.height,
                rowStart: rowStart
            };
            cursorRectCacheRow = rowStart;
            cursorLastX = cursorLastY = cursorLastH = null;   // uj meret -> ujra irjuk
        }

        const x = cursorRectCache.left + (cursorRectCache.width * pct);
        const y = cursorRectCache.top;
        const h = cursorRectCache.height;

        // Csak a VALTOZOTT ertekeket irjuk (a felesleges iras stilus-ujraszamolas).
        if (cursorLastH !== h) { cursor.style.height = h + "px"; cursorLastH = h; }
        if (cursorLastX !== x || cursorLastY !== y) {
            cursor.style.transform = "translate3d(" + x + "px," + y + "px,0)";
            cursorLastX = x; cursorLastY = y;
        }
        if (cursorLastShown !== true) {
            cursor.style.display = "block";
            cursorLastShown = true;
        }
    }

    // A kurzor-vonal elrejtese (a cache-jelzokkel egyutt). Ezt hasznalja a
    //  metDraw PREPARE aga is, hogy a RUNNING agban a vonal biztosan
    //  VISSZATERJEN (a kozvetlen `display = "none"` nem frissitette a
    //  `cursorLastShown` jelzot, ezert a vonal eltunt maradt).
    function hideCursorLine() {
        const cursor = document.getElementById("cursorLine");
        if (!cursor) return;
        if (cursorLastShown !== false) {
            cursor.style.display = "none";
            cursorLastShown = false;
        }
    }

    // A kurzor cache-enek ervenytelenitese (uj kotta / atmeretezes).
    function resetCursorCache() {
        cursorRectCache = null;
        cursorRectCacheRow = -1;
        cursorLastX = cursorLastY = cursorLastH = null;
        cursorLastShown = null;
        cursorLastWeak = null;
    }

    // A rajz-ciklus inditasa (ha meg nem fut).
    //  A ciklus a MOSTANI generaciot kapja: a korabbi rAF-ok (ha bent
    //  maradtak) a generacio-ellenorzesen MAGUKTOL kilepnek.
    function startMetDraw() {
        met.drawGen = met.gen;
        if (animFrameId) { cancelAnimationFrame(animFrameId); animFrameId = null; }
        animFrameId = requestAnimationFrame(metDraw);
    }

    // (A kitSelect/scoreSelect legordulok torolve — az aktiv keszlet/kotta
    //  valasztasa a sajat oldalukon tortenik, localStorage-on keresztul.)


    // --- MIDI -------------------------------------------------------------

    // A `midiAccess` EGYETLEN példánya. Ha már megvan, NEM kérünk újat: a
    //  Web MIDI-nél a többszöri `requestMIDIAccess()` ÚJ input-objektumokat
    //  ad, és a régi jelölések elvesznek -> a `onmidimessage` TÖBBSZÖR kötődne
    //  be (minden leütés duplán/triplán jelenne meg).
    let midiAccessCache = null;
    // A bekötött bemenet id-je (CSAK EGY eszközt kötünk be egyszerre).
    let boundInputId = null;

    // A MIDI-bemenetek BEKÖTÉSE. FONTOS: CSAK EGY élő bemenetet kötünk be
    //  (a dobnak lehet több USB-MIDI portja, pl. "Alesis" + "MIDI Mixer" —
    //  de csak az egyik küld note-on-t; a többit figyelmen kívül hagyjuk).
    //  Ha MÁR van bekötött eszköz, újat NEM kötünk be.
    function attachMIDIInputs(midiAccess) {
        const inputs = Array.from(midiAccess.inputs.values());
        const live = inputs.filter(function (i) { return i.state === "connected"; }).length;

        // Ha már van bekötött eszköz, és az még ÉLŐ -> nem nyúlunk hozzá.
        if (boundInputId !== null) {
            const still = inputs.some(function (i) {
                return i.id === boundInputId && i.state === "connected";
            });
            if (still) {
                const btnC = document.getElementById("btnConnect");
                if (btnC) btnC.disabled = true;
                return live;
            }
            // A bekötött eszköz eltűnt -> újra keresünk.
            boundInputId = null;
        }

        // Az ELSŐ élő bemenetet kötjük be, a többit NEM.
        for (let i = 0; i < inputs.length; i++) {
            const input = inputs[i];
            if (input.state !== "connected") continue;
            input.onmidimessage = handleIncomingMIDI;
            boundInputId = input.id;
            log("<b>Eszköz csatlakoztatva:</b> " + (input.name || input.id));
            break;                              // ← CSAK EGY!
        }

        const btnConnect = document.getElementById("btnConnect");
        if (btnConnect) btnConnect.disabled = (boundInputId !== null);
        return live;
    }

    async function connectMIDI() {
        // DIAGNOSZTIKA: azonnal latszik, hogy a gomb egyaltalan eljutott ide.
        log("<b>🔌 Dob keresése — indul…</b>");
        // BIZTONSÁGI KONTEXTUS: a Web MIDI CSAK HTTPS-en (vagy localhoston)
        //  működik! HTTP-n a böngésző megtagadja — ezt itt jelezzük, mert
        //  különben "nem talál eszközt" tünetet látnánk.
        if (typeof window.isSecureContext !== "undefined" && !window.isSecureContext) {
            log("<span style='color:red'>⚠ A MIDI csak HTTPS-en működik. " +
                "Nyisd meg az oldalt <b>https://</b>-en (a localhost kivétel).</span>");
            return;
        }
        if (!navigator.requestMIDIAccess) {
            log("<span style='color:red'>A böngésző nem támogatja a WebMIDI-t. " +
                "(Chrome 43+ / Edge 79+ kell.)</span>");
            return;
        }

        // FONTOS: `sysex` NÉLKÜL kérjük! A `{sysex: true}` a régi
        //  böngészőkön/táblagépeken MEGTAGADHATÓ vagy hibát dob, pedig a
        //  dobtól only note-on üzenetek jönnek (nem SysEx). Ha a sysex nélküli
        //  hívás valamiért nem megy, fallback-ként megpróbáljuk a sysex-szel.
        // CACHE: ha MÁR van `midiAccess` (korábbi sikeres hívás), NEM kérünk
        //  újat! A többszöri `requestMIDIAccess()` új input-objektumokat ad,
        //  és a `onmidimessage` TÖBBSZÖR kötődne be (többszörös leütés).
        let midiAccess = midiAccessCache;
        if (!midiAccess) {
            log("⏳ MIDI-hozzáférés kérése…");
            try {
                midiAccess = await navigator.requestMIDIAccess();
                log("✔ MIDI-hozzáférés megkapta.");
            } catch (err1) {
                log("<span style='color:#ffcc00'>⚠ Az első próba nem sikerült: " +
                    (err1 && err1.message ? err1.message : err1) + " — próba sysex-szel…</span>");
                try {
                    midiAccess = await navigator.requestMIDIAccess({ sysex: true });
                    log("✔ MIDI-hozzáférés megkapta (sysex).");
                } catch (err2) {
                    log("<span style='color:red'>Hiba a MIDI csatlakozáskor: " +
                        (err2 && err2.message ? err2.message : err2) + "</span>");
                    return;
                }
            }
            if (!midiAccess) return;
            midiAccessCache = midiAccess;      // ← eltároljuk (többé nem kérünk)
        } else {
            log("ℹ MIDI-hozzáférés már megvan (újrahasználat).");
        }

        // A MEGLÉVŐ eszközök bekötése.
        const n = attachMIDIInputs(midiAccess);
        if (!n) {
            log("<span style='color:#ffcc00'>Nincs aktív MIDI bemenet. " +
                "Csatlakoztass egy dobot, és nyomd meg újra a Dob keresése gombot.</span>");
        }

        // ⭐ ÚJ ESZKÖZÖK: az `onstatechange` MINDEN változásnál lefut (dugós
        //  be/ki, tablet-ébredés). A cache-elt `midiAccess`-et használja,
        //  és az `attachMIDIInputs` CSAK EGY eszközt köt be egyszerre.
        midiAccess.onstatechange = function (e) {
            if (e && e.port && e.port.state === "connected") {
                log("<b>Új MIDI eszköz:</b> " + (e.port.name || e.port.id));
            }
            attachMIDIInputs(midiAccess);
        };
    }

    function handleIncomingMIDI(event) {
        const data = Array.from(event.data || []);
        if (data.length < 3) return;
        const status = data[0];
        const note = data[1];
        const velocity = data[2];
        // Orajel (248) / aktív érzékelés (254) / note-off (0) kiszűrése.
        if (status === 248 || status === 254 || velocity === 0) return;
        if (status < 144 || status > 159) return;   // csak note-on

        handleNoteOn(note, velocity);
    }

    // EGY note-on kezelese (a MIDI es a BILLENTYU-TESZT is ide fut be).
    // note: MIDI hang, velocity: 0..127. A hangszer a KESZLETBOL jon
    // (findInstrument), mert a kotta-ellenorzes a keszlet hangszereit hasznalja.
    function handleNoteOn(note, velocity) {
        const inst = findInstrument(note);
        if (!isPracticing) {
            log("⚡ Ütés: " + (inst ? inst.name : "Ismeretlen") + " (" + note + ")");
            return;
        }
        if (inst) {
            evaluateHitTiming(inst, note);
        } else {
            log("⚠️ Ismeretlen MIDI note (" + note + ") — nincs a készletben.");
        }
    }

    // --- BILLENTYU-TESZT (fejlesztes/teszt) -------------------------------
    //
    // A drums/teszt.json-bol tolti be a billentyu -> MIDI terkepet:
    //   { "instrumentKeys": [ { "midi": 38, "key": "a" }, ... ] }
    // A megadott billentyu leutese UGYANUGY hat, mintha a dobon az adott
    // MIDI-jel szolalt volna meg (a handleNoteOn-ba fut be).
    // Ha a fajl nincs (torolve), a teszt-bemenet CSENDBEN inaktiv.
    let keyToMidi = {};        // "a" -> 38
    let keyTestActive = false;

    async function loadKeyTest() {
        try {
            const r = await fetch("drums/teszt.json?t=" + Date.now());
            if (!r.ok) return;                       // nincs teszt-fajl: csendben kihagyjuk
            const data = await r.json();
            const list = data.instrumentKeys || [];
            keyToMidi = {};
            list.forEach(function (entry) {
                const k = String(entry.key || "").toLowerCase();
                const m = parseInt(entry.midi, 10);
                if (k && !isNaN(m)) keyToMidi[k] = m;
            });
            if (Object.keys(keyToMidi).length) {
                keyTestActive = true;
                document.addEventListener("keydown", handleKeyDown);
                const pairs = Object.keys(keyToMidi).map(function (k) {
                    return k.toUpperCase() + "=" + keyToMidi[k];
                });
                log("⌨️ Billentyű-teszt aktív: " + pairs.join(", "));
            }
        } catch (e) {
            // nincs teszt-fajl / nem elerheto: csendben inaktiv
        }
    }

    // A billentyu-leutes -> note-on. A TARTOS NYOMAS (event.repeat) NEM utes,
    // ezert kihagyjuk. A kis-nagybetu nem szamit (a "A" es az "a" ugyanaz).
    function handleKeyDown(event) {
        if (!keyTestActive) return;
        if (event.repeat) return;
        // Ne zavarjon, ha eppen egy beviteli mezoben irnak.
        const tag = (event.target && event.target.tagName) ? event.target.tagName : "";
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

        const k = String(event.key || "").toLowerCase();
        const midi = keyToMidi[k];
        if (midi === undefined) return;
        handleNoteOn(midi, 100);   // a dobol jovo note-on ereje (100%)
    }

    // A hangszer keresese note VAGY altNote alapjan (a keszlet mindkettot tarolja).
    function findInstrument(note) {
        return kitInstruments.find(function (i) {
            return i.primaryNote === note || i.altNote === note;
        }) || null;
    }


    // --- Metronom es kurzor -----------------------------------------------

    function togglePractice() {
        if (!score || !score.measures.length) {
            log("<span style='color:red'>Előbb tölts be egy kottát!</span>");
            return;
        }
        // A gomb ALLAPOTA a metronom fazisabol szarmazik (nem az isPracticing-bol):
        // a felkeszules/beszamolo alatt is MEGY a folyamat, tehat a gombnak
        // ilyenkor is "Leallitas"-t kell mutatnia es leallitania (nem ujrainditani).
        if (met.phase === MET_PHASE.STOPPED) startPractice(); else stopPractice();
    }

    function startPractice() {
        if (!audioCtx) {
            audioCtx = new (window.AudioContext || window.webkitAudioContext)();
            updateLatency();
        }

        // A SZAKASZ ellenorzese INDULAS ELOTT: ha hianyos (csak az egyik veg
        // van bejelolve, vagy a kezdet a veg utan van), NEM indul a gyakorlas.
        const chk = checkRepeat();
        if (!chk.ok) {
            log("<span style='color:red'>⚠ " + chk.msg + "</span>");
            return;
        }

        // Ha van ervenyes szakasz: a nezet a SZAKASZ ELSO utemere ugrik, hogy
        // a felső sorban latszodjon a kezdet (es a jatek is onnan indul).
        // A gyakorlas ELOTTI sort elmentjuk (a leallitasnal visszaallitjuk).
        const rRange = repeatRange();
        if (rRange) {
            rowStartBeforePractice = rowStart;
            const aligned = rRange.startIdx - (rRange.startIdx % MEASURES_PER_ROW);
            rowStart = aligned;
        }

        // A resume() aszinkron: a kotta/koppanas inditasa csak utana biztos.
        //  EGYSZERI VEDELEM: a `go` csak EGYSZER futhat le (a promise
        //  then/catch aga csak egyiken megy, de ha a resume() ketszer
        //  hivodna, vagy elobb futna a then utana a catch, ket metronom
        //  indulna -> a masodik setInterval "szellem-cikluskent" tovabb
        //  szolna a leallitas utan is).
        let goStarted = false;
        const go = function () {
            if (goStarted) return;
            goStarted = true;
            updateLatency();   // a resume() utan az outputLatency beall
            const btn = document.getElementById("btnPractice");
            if (btn) { btn.textContent = "⏹️ Leállítás"; btn.classList.remove("btn-practice"); btn.classList.add("btn-danger"); }

            // 1) FELKESZULESI IDO (2 mp): nincs hang, csak a "Keszulj!!" felirat.
            // Igy a dobos megfogja a verőket, es a Bluetooth füles is idoben
            // megkapja/beall a jelet. Utana jon a 4-3-2-1 beszamolo, majd a
            // jatek. Mindezt a metronom mag EGY idovonalon viszi.
            isPracticing = false;
            // A "Keszulj!!" a KOTTA KOZEPEN (overlay). A badge (alul) URES
            //  marad a felkeszules/beszamolo alatt (nem mutat semmit).
            setBadge("", "");
            setCountOverlay("Készülj!!");
            log("<b>--- Felkészülés (2 mp) ---</b>");
            if (rRange) {
                log("Szakasz: <b>" + (rRange.startIdx + 1) + ".</b> … <b>" + (rRange.endIdx + 1) + ".</b> ütem");
            }
            // A kotta ujrarajzolasa MEG a metronom inditasa elott: a nezet a
            // szakasz elejere all, es a szakaszon kivuli utemek eltunnek.
            practiceActive = true;           // innentol a rajzolas csak a szakaszt mutatja
            updateDynEnabled();              // futas kozben a beallitasok rogzitettek
            updateRepeatSides();
            renderPaper();
            metStart();
            if (met.phase === MET_PHASE.STOPPED) {
                // Az audio nem indult el (pl. a resume() nem sikerult):
                // allitsuk vissza a nezetet, ne maradjon "szakaszos" kép.
                practiceActive = false;
                updateDynEnabled();
                updateRepeatSides();
                if (rowStartBeforePractice !== null) {
                    rowStart = rowStartBeforePractice;
                    rowStartBeforePractice = null;
                }
                renderPaper();
            }
        };

        if (audioCtx.state === "suspended") {
            audioCtx.resume().then(go).catch(go);
        } else {
            go();
        }
    }

    function stopPractice() {
        isPracticing = false;
        practiceActive = false;      // innentol a kotta ujra TELJESEN latszik
        updateDynEnabled();          // a beallitasok ujra szerkeszthetok
        updateRepeatSides();
        setCountOverlay(null);       // a Keszulj / 4-3-2-1 overlay eltunik
        metStop();
        const cursor = document.getElementById("cursorLine");
        if (cursor) cursor.style.display = "none";

        // A gyakorlas vege: a nezet visszaall a gyakorlas ELOTTI sorra, es a
        // kotta ujra TELJESEN latszik (a szakaszon kivuli utemek is).
        if (rowStartBeforePractice !== null) {
            rowStart = rowStartBeforePractice;
            rowStartBeforePractice = null;
        }
        renderPaper();

        const btn = document.getElementById("btnPractice");
        if (btn) { btn.textContent = "▶️ Gyakorlás"; btn.classList.remove("btn-danger"); btn.classList.add("btn-practice"); }
        setBadge("Várom az indítást...", "");
        log("<b>--- Gyakorlás leállítva ---</b>");
        logSessionSummary();
    }

    // A felkeszules/beszamolo/jatek ciklusait a metronom mag (metTick,
    // scheduleMetBeat) es a rajz-ciklus (metDraw) viszi — lasd feljebb.

    function setBadge(text, cls) {
        const badge = document.getElementById("timingBadge");
        if (!badge) return;
        badge.textContent = text;
        badge.className = "timing-display" + (cls ? " " + cls : "");
    }

    // A KESZULJ / 4-3-2-1 overlay (a kotta KOZEPEN, atlatszoan).
    //  TELJESITMENY: csak VALTOZASKOR irunk (a metDraw 60x/sec fut, es a
    //  felesleges stilus-iras ujraszamoltatja a stiluslapot).
    //  `text` = null / "" -> elrejt.  `cls` = "ok" | "hold" -> szin.
    let countOverlayLast = null;
    let countOverlayClsLast = null;
    function setCountOverlay(text, cls) {
        const box = document.getElementById("countOverlay");
        const txt = document.getElementById("countOverlayText");
        if (!box || !txt) return;
        const val = text ? String(text) : "";
        const c = cls || "";
        if (val === countOverlayLast && c === countOverlayClsLast) return;
        countOverlayLast = val;
        countOverlayClsLast = c;
        // A szin-osztalyok csereje (zold / sarga / piros).
        txt.classList.remove("ok", "near", "hold");
        if (c) txt.classList.add(c);
        if (!val) {
            box.classList.remove("on");
            txt.textContent = "";
        } else {
            txt.textContent = val;
            // FONTOS: a MERET a KOTTA TÉNYLEGES szélességéhez igazodik.
            //  A `--hmx` FIX px (11.25 / 10 / 8) — NEM mutatja, mekkora a
            //  kotta a képernyőn (a kotta SVG-je `width: 100%` + `max-width`,
            //  ezért a szűkebb képernyőn ARÁNYOSAN zsugorodik). Ezért a
            //  tényleges SVG-szélességből számolunk skálát:
            //    referencia: a teljes sor 907px (= 0.16*420 + 2*420) -> 81px
            //  Így a felirat MINDEN eszközön a kottához arányos lesz.
            const REF_ROW = 907;
            let rowW = 0;
            const svg = document.querySelector("#paper svg");
            if (svg) rowW = svg.getBoundingClientRect().width;
            const scale = (rowW > 1) ? (rowW / REF_ROW) : 1;
            const hmx = hmxPx();
            const mult = c ? 9 : 7.2;      // a dinamikus % nagyobb, mint a Keszulj
            // Minimum 28px: mobilon (kis kotta) se legyen olvashatatlan.
            const size = Math.max(28, Math.round(hmx * mult * scale));
            txt.style.fontSize = size + "px";
            box.classList.add("on");
        }
    }

    // A DINAMIKUS VALTOZAS visszajelzese a kottan (a beszamolo-overlay helyen):
    //  MINDIG az ELERT atlag-pontossagot irjuk ki %-kal; csak a SZIN mondja
    //  meg, mi tortent:
    //    - ZOLD  = tortent valtas (elert a kuszobot);
    //    - SARGA = kozel volt (1-5%-kal kevesebb a kuszobnel);
    //    - PIROS = messze volt.
    //  Par masodperc utan MAGATOL eltunik.
    //  CSAK dinamikus modban hivjuk (a statikus valtas nem jelez).
    let tempoFbTimer = null;
    function showTempoFeedback(didChange, avgGoodPct) {
        if (tempoFbTimer !== null) { clearTimeout(tempoFbTimer); tempoFbTimer = null; }
        const pct = Math.max(0, Math.round(avgGoodPct || 0));
        const text = pct + "%";
        let cls = "ok";
        if (!didChange) {
            // Nem valtott: sarga, ha kozel volt a kuszobhoz (1-5%), kulonben piros.
            cls = ((dynPercent - pct) <= 5) ? "near" : "hold";
        }
        setCountOverlay(text, cls);
        tempoFbTimer = setTimeout(function () {
            tempoFbTimer = null;
            setCountOverlay(null);
        }, TEMPO_FB_MS);
    }

    // A kurzor leptetese a metronom mag rajz-ciklusaban (metDraw) tortenik.

    // (A drawCursor a kotta-rajzoloval egyutt irodik ujra a 2-3. lepesben.)

    function playClick(isAccent, time) {
        if (!audioCtx) return;
        // FONTOS: az AudioContext CSAK futó allapotban szol. Ha epp aludt
        // (resume alatt), a Web Audio NEM jatszik le semmit — ilyenkor
        // kihagyjuk (a kovetkezo koppanas mar szol).
        if (audioCtx.state !== "running") return;

        // A `time` csak akkor hasznalhato, ha SZAM (a null/undefined azonnal
        // szol). A gyakorlas kesleltetett idot ad at (pontos utemezes), az
        // onallo metronom viszont azonnal szol.
        let playTime = (typeof time === "number") ? time : audioCtx.currentTime;
        // Mivel az idoben nem lehet visszafele utemezni: ha a kert ido mar
        // elmult (pl. az elso klikk a resume() keslekedese miatt), akkor
        // azonnal szol.
        if (playTime < audioCtx.currentTime) playTime = audioCtx.currentTime;

        // A koppanas hangja: hangsulyos = 1000 Hz, halk = 500 Hz, 30 ms lecsenges.
        // (A konstansok EGY helyen vannak, hogy konnyen hangolhatok legyenek.)
        const CLICK_ACCENT_HZ = 1600;
        const CLICK_WEAK_HZ = 1200;
        const CLICK_LEN_S = 0.025;
        const CLICK_ACCENT_GAIN = 1.00;
        const CLICK_WEAK_GAIN = 0.90;

        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = "triangle";
        osc.frequency.value = isAccent ? CLICK_ACCENT_HZ : CLICK_WEAK_HZ;
        gain.gain.setValueAtTime(isAccent ? CLICK_ACCENT_GAIN : CLICK_WEAK_GAIN, playTime);
        gain.gain.exponentialRampToValueAtTime(0.001, playTime + CLICK_LEN_S);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(playTime);
        osc.stop(playTime + CLICK_LEN_S);
    }

    // A "Teszt" gomb: EGY UTEMNYI metronom (1 hangsulyos + 3 halk koppanas).
    //  A hangokat a `playClick` adja (ugyanaz, mint a gyakorlasnal), a tempot
    //  a JELENLEGI `BPM` szabja meg — igy a dobos pontosan azt hallja, ami a
    //  gyakorlasban lesz. A "Metronóm hang" kapcsolotol FUGGETLENUL szol
    //  (a gomb megnyomasa szandekos), es az "1 <-> 4" kapcsolatol is
    //  fuggetlen: a teszt MINDIG a teljes 4 negyedes mintat jatsza.
    function testMetronome() {
        // Az audio-kontextus letrehozasa/ebresztese (az elso kattintasra).
        if (!audioCtx) {
            audioCtx = new (window.AudioContext || window.webkitAudioContext)();
            updateLatency();
        }
        if (audioCtx.state === "suspended") {
            audioCtx.resume();
        }

        // A 4 koppanas idozitese: 1 hangsulyos + 3 halk, a jelenlegi tempoban.
        const beatSec = 60 / Math.max(1, BPM);
        const t0 = audioCtx.currentTime + 0.08;      // kis rahagyas a resume-nak
        for (let i = 0; i < 4; i++) {
            playClick(i === 0, t0 + i * beatSec);
        }
    }


    // --- Utes-ertekeles ---------------------------------------------------
    // A "rezges" kuszob: ennel közelebb két ütést a dob NEM tud valódi
    // kézzel produkálni (220 BPM /32 = 34 ms a legkisebb valós ütésköz),
    // tehát ez alatt biztosan a szerkezet berezgéséről van szó.
    // Az ilyen ütés NEM kerül a statisztikába.
    const BOUNCE_MS = 25;

    // A MERES kuszobei ARANYOSAK a pillanatnyi tempoval (ne legyen fix 35/75).
    // A referencia: 80 BPM (a gyakori dobos tempo), ahol a negyed 750 ms, es
    // ott a kuszobok a ZENEILEG jol bevalt 35 / 75 ms. Ebbol az arany:
    //   PONTOS = a negyed 4.67%-a, JO = a negyed 10%-a.
    // Igy lassu tempoban tagabb (konnyebb), gyorsban szukebb (szigorubb).
    const TOL_REF_BEAT_MS = 750;      // 80 BPM negyed-hossza
    const TOL_PERFECT_MS = 35;        // a referencia-temponal ervenyes PONTOS
    const TOL_GOOD_MS = 75;           // a referencia-temponal ervenyes JO

    // A BEALLASI IDO (tempo-valtas utan): a kuszobok 2 UTEMIG kicsit tagabbak,
    // majd linearisan beallnak. A tagitas a valtas nagysagatol fugg, de
    // legfeljebb ennyi (0.5 = +50%).
    const SETTLE_MAX_BONUS = 0.5;
    const SETTLE_MEASURES = 2;        // ennyi utemig tart a beallasi ido

    // (A kurzor meret-cache deklaracioja a FAJL ELEJEN van — lasd ott.)

    // A KIHAGYAS turelmi ideje: a leutes UTAN ennyi ms-ig meg varunk, mielott
    // "kihagyott"-nak jelolnenk egy elvart hangszert. A JO kuszob 75 ms, de a
    // valos emberi keses (a dobon a lab/kez nem tokeletesen szinkron) ennel
    // nagyobb is lehet, ezert 120 ms — igy a szimultán ütések (Kick+HH) nem
    // vesznek el a skip-check es a valodi utes versenyfutasaban.
    const SKIP_GRACE_MS = 120;

    // (A kihagyas-figyeles az `expectedDone` tombot hasznalja — a regi
    //  `skipCheckedBeat` valtozo megszunt, mert minden ellenorzes az
    //  `expectedDone` jeloleseivel dolgozik.)

    // A BEALLASI IDO: a tempo-valtas utan 2 UTEMIG a kuszobok kicsit tagabbak
    // (a dobosnak ido kell az atallashoz), majd LINEARISAN beallnak.
    // A tagitas a valtas nagysagatol fugg (relativ valtozas), max +50%.
    // A 2 utem hossza a KOTTA utemmutatojabol: SETTLE_MEASURES * beats.
    // Visszaad: 1 = nincs tagitas, 1..1.5 = tagitas (a kuszob szorzója).
    function settleBonus(absBeat) {
        const segs = met.tempoSegments;
        if (segs.length < 2) return 1;                  // nem volt valtas
        const last = segs[segs.length - 1];             // az UTOLSO valtas
        const prev = segs[segs.length - 2];
        const eltelt = absBeat - last.atBeat;           // hany negyed telt el
        if (eltelt < 0) return 1;                       // meg nem tortent meg

        // A beallasi ido hossza: SETTLE_MEASURES utem (az adott utem beats-e).
        const loc = locateBeat(absBeat);
        const m = (score && score.measures[loc.measureIndex]) ? score.measures[loc.measureIndex] : null;
        const beats = (m && m.time && m.time.beats) ? m.time.beats : 4;
        const settleBeats = SETTLE_MEASURES * beats;
        if (eltelt >= settleBeats) return 1;            // mar beallt

        const valtozas = Math.abs(last.bpm - prev.bpm) / prev.bpm;
        const tagitas = Math.min(valtozas, SETTLE_MAX_BONUS);
        const hatralevo = 1 - (eltelt / settleBeats);   // linearis: 1 -> 0
        return 1 + tagitas * hatralevo;
    }

    // VALOS IDEJU KIHAGYAS-DETEKTALAS: vegigmegyunk a lejart negyedeken
    // (negyed + turelmi ido), es amelyik ELVART hangszert nem utottek le,
    // azt "skipped"-ként rogzitjuk a sessionHits-be (es ezzel a dinamikus
    // szabaly is szamol vele -> lassit).
    function checkSkippedHits() {
        if (!audioCtx || !score || !score.measures.length) return;
        if (met.phase !== MET_PHASE.RUNNING) return;
        if (typeof met.startTime !== "number" || !met.startTime) return;

        const nowBeat = beatsAt(audioCtx.currentTime, true);
        const totalBeats = totalBeatsOfScore();
        if (!totalBeats) return;

        // KÖR-HATÁR (ismétlés): a jelölések törlése EGY HELYEN (l. ensureLoopReset).
        //  Ugyanezt hívja az `evaluateHitTiming` is — így a kör-határon a dobos
        //  ütése nem a régi kör jelöléseit látja.
        const inLoop = ensureLoopReset(nowBeat, totalBeats);

        // A KOTTA esemenyeit vesszuk sorra (NEM a negyedeket!): minden elvart
        //  (nem szunet) esemeny, amelynek a pozíciója MAR LEJART (a turelmi
        //  idovel), de nincs megjelolve -> "skipped".
        //  FONTOS: a korabbi negyed-alapu ciklus a 8ad/16od/triola pos-okat
        //  SOHA nem ellenorizte (a `beatInMeasure` EGESZ), ezert azok nem
        //  kerultek a statisztikaba, es a dinamikus tempo sem latta oket.
        //  A cikluson beluli pozíció (0..totalBeats) ugyanaz, mint a kotta
        //  pozíciója, ezert közvetlenül osszehasonlithato.
        // VEDOHALO: a kihagyas-figyeles hibaja NE allitsa le a metronom magot
        //  (a `metTick` a `scheduleMetBeat` ELOTT hivja ezt — egy kivetel
        //  nelkul a hang BEUTEMEZESE is elmaradna).
        try {
            checkSkippedInRange(inLoop);
        } catch (e) {
            if (typeof console !== "undefined") console.error("checkSkippedHits hiba:", e);
        }
    }

    // Nemrég volt-e NEM ELVART (stray) ütés ugyanerre a hangszerre?
    //  A `checkSkippedInRange` ezt használja védelemként: ha a dobos
    //  ténylegesen leütötte ezt a hangszert (csak a párosítás nem találta,
    //  mert a negyed-határon állt), akkor NEM jelöljük kihagyottnak — a
    //  javított `findExpectedEvent` úgyis párosítja.
    //  A `note` egyezhet közvetlenül (`ev.midi`) VAGY a dob hangszerén
    //  keresztül (primary/alt) — a készlet-mapping miatt mindkettőt nézzük.
    function recentStrayForMidi(midi, elapsedMs) {
        if (!strayHits.length) return false;
        for (let i = strayHits.length - 1; i >= 0; i--) {
            const s = strayHits[i];
            if ((elapsedMs - (s.timeMs || 0)) > SKIP_GRACE_MS) break;   // túl régi
            if (s.note === midi) return true;
            const si = findInstrument(s.note);
            if (si && midiMatches(midi, si)) return true;
        }
        return false;
    }

    // A KÖR-HATÁR kezelése EGY HELYEN: ha az ismétlésnél új körbe léptünk,
    //  töröljük az `expectedDone`-t és a `sessionHitsByMeasure`-t.
    //  FONTOS: az `evaluateHitTiming` (a MIDI-ből, azonnal) és a
    //  `checkSkippedHits` (a metTick-ből, 100 ms-onként) is EZT hívja —
    //  különben a kör-határon a dobos ütése a RÉGI kör jelöléseit látná, és
    //  tévesen "nem elvárt" lenne (majd a skip-check "kihagyott"-nak jelölné).
    //  Visszaadja a cikluson belüli pozíciót (0..totalBeats).
    function ensureLoopReset(nowBeat, totalBeats) {
        if (!isLooping || !totalBeats) return Math.min(nowBeat, totalBeats);
        const playedLoops = Math.floor(Math.max(0, nowBeat) / totalBeats);
        if (playedLoops !== skipLoopCount) {
            // ÚJ KÖR: a jelöléseket töröljük (a skipped-ek ne halmozódjanak, a
            //  megütött események pedig újra elvárhatók legyenek).
            skipLoopCount = playedLoops;
            expectedDone = {};
            sessionHitsByMeasure = {};
        }
        return nowBeat - playedLoops * totalBeats;
    }

    // A `baseBeat`-ig (cikluson beluli pozíció) lejart esemenyek ellenorzese
    //  (a "lejart" a turelmi idovel szamolva).
    function checkSkippedInRange(baseBeat) {
        // A turelmi ido negyedben (a jelenlegi tempoval).
        const beatSec = beatDurAt(Math.floor(Math.max(0, baseBeat)));
        const graceBeats = (SKIP_GRACE_MS / 1000) / beatSec;

        // Melyik pozícióig "lejart" mar minden?
        const limit = baseBeat - graceBeats;
        const elapsedMs = (audioCtx.currentTime - met.startTime) * 1000;

        score.measures.forEach(function (m, mi) {
            const mStart = beatsBeforeMeasure(mi);
            m.events.forEach(function (ev) {
                if (ev.head === "rest") return;
                const evBeat = mStart + (ev.pos / DIV);   // az esemeny negyed-pozicioja
                if (evBeat > limit) return;               // meg nem jart le

                const key = expectedKey(mi, ev.pos, ev.midi);
                if (expectedDone[key]) return;            // megutottek (vagy skipped)
                // VEDELEM: ha EZT a hangszert az iment (a turelmi idon belul)
                //  MEGUTOTTÉK, akkor NEM kihagyott — csak kesobb erkezett, es a
                //  parositas mar megtortent (vagy meg fog). Enelkul a 100 ms-os
                //  ritkitas miatt a skip-check MEGELOZTE volna a valodi utest.
                const inst0 = findInstrument(ev.midi);
                // FONTOS: a kulcs a `ev.midi` (a KOTTA MIDI-je) — a
                //  `primaryNote` lehet null (kit-mapping nelkul), es akkor
                //  MINDEN hangszer ugyanarra a kulcsra esne.
                const padMs = lastHitByPadMs[ev.midi];
                if (padMs !== undefined && (elapsedMs - padMs) < SKIP_GRACE_MS) return;
                // VEDELEM 2 (STRAY): ha ugyanerre a KOTTA-hangszerre az iment
                //  NEM ELVART utest regisztraltunk (a parositas nem talalt, de a
                //  dobos TENYLEGESEN utott), akkor VARUNK — a javitott
                //  `findExpectedEvent` (szomszedos utemek) a kovetkezo utesnel
                //  vagy a kovetkezo skip-checknel mar parositani fogja. Enelkul a
                //  negyed-hataron allo utes elveszne (stray + skipped egyszerre).
                if (recentStrayForMidi(ev.midi, elapsedMs)) return;
                expectedDone[key] = "skipped";            // jeloljuk

                const inst = inst0;
                sessionHitAdd({
                    rating: "skipped",
                    pad: inst ? inst.name : ("MIDI " + ev.midi),
                    note: ev.midi,
                    offsetMs: 0,
                    timeMs: Math.round(elapsedMs),
                    measureIndex: mi,
                    pos: ev.pos,
                    expected: true
                });
            });
        });
    }

    // A jovő utest a kotta alapjan ertekeljuk. HÁROM ertekeles van:
    //   - PONTOS     (az elvart hangszer, a szuk kuszobon belul),
    //   - PONTATLAN  (az elvart hangszer, de a kuszobon kivul),
    //   - KIHAGYOTT  (az elvart hangszer, de nem utottek le — lasd checkSkippedHits).
    // A "NEM ELVART" hangszer (mas tom, bell, teves kotta) NEM kerul a
    //  statisztikaba: csak a badge-en es a logban jelenik meg — a felhasznaloi
    //  dontes szerint a jatek NEM szabalyozza le ("igy jart").
    function evaluateHitTiming(inst, note) {
        if (!audioCtx) return;
        if (!score || !score.measures.length) return;

        // Ha meg nem indult a jatek (felkeszules/beszamolo), nincs mit merni.
        if (met.phase !== MET_PHASE.RUNNING) return;

        // A MERES bazisa a ZENEI ORA (beatsAt): a negyed-pozicio az audio-idobol,
        // szakaszonkent szamolva — igy a tempó-valtas nem rontja el a merest.
        // Az `elapsed` (ms) tovabbra is a valos eltelt ido (a rezges-szureshez es
        // a statisztika idejehez kell).
        const nowMs = audioCtx.currentTime * 1000;
        const startMs = met.startTime * 1000;
        const elapsed = Math.max(0, nowMs - startMs);

        // REZGES-SZURES — HANGSZERENKENT: a dob szerkezetenek berezgése CSAK
        //  UGYANARRA a hangszert erinti. A korabbi GLOBALIS szures (a legutobbi
        //  uteshez merve) helytelenul eldobta az EGY IDOBEN utott tobbi hangszert
        //  (Kick+Snare+Hi-Hat akcentus) -> azok "kihagyott"-ként kerultak a
        //  statisztikaba, holott leutottek oket.
        // FONTOS: a kulcs a KOTTA MIDI-je (a hangszer primary/alt note-ja) —
        //  igy a `findInstrument` alt-note-tal is ugyanaz a kulcs jon ki, es a
        //  kihagyas-figyeles UGYANEZT a kulcsot hasznalja (l. checkSkippedInRange).
        const padKey = (inst.primaryNote !== null && inst.primaryNote !== undefined)
            ? inst.primaryNote : note;
        const prevPad = lastHitByPadMs[padKey];
        if (prevPad !== undefined && (elapsed - prevPad) < BOUNCE_MS) {
            return;                    // ugyanannak a hangszemek a berezgése
        }
        lastHitByPadMs[padKey] = elapsed;

        // Hanyadik NEGYEDHEZ esik a legkozelebb — az orabol.
        // LATENCIA-KOMPENZÁCIÓ: a dobos a HALLOTT kattogásra üt, ezért a
        //  méréshez a hallott időhöz igazítunk (különben minden ütés "+X ms").
        const exactBeat = beatsAt(audioCtx.currentTime, true);
        const nearestBeat = Math.round(exactBeat);
        if (nearestBeat < 0) return;

        // Ismetlesnel a negyed-szamlalo ciklizal a kotta (vagy a szakasz) hosszan.
        //  FONTOS: a PONTOS (tort) pozíciót is ciklizaljuk — az elvart esemeny
        //  parositas (findExpectedEvent) igy a 8ad / 16od / triola pozíciókon
        //  is pontosan talal.
        // KÖR-HATÁR (ismétlés): a jelölések törlése EGY HELYEN (l. ensureLoopReset).
        //  FONTOS: az `evaluateHitTiming` (a MIDI-ből, azonnal) és a
        //  `checkSkippedHits` (a metTick-ből) UGYANAZT a kör-detektálást
        //  használja — így a kör-határon a dobos ütése már a helyes (üres)
        //  `expectedDone`-t látja, és nem lesz tévesen "nem elvárt".
        const totalBeats = totalBeatsOfScore();
        const loopBeatExact = ensureLoopReset(exactBeat, totalBeats);
        const loopBeat = isLooping
            ? (((nearestBeat % totalBeats) + totalBeats) % totalBeats)
            : nearestBeat;

        // Az aktualis UTEM (a VALODI, tort pozícióból).
        const loc = locateBeat(loopBeatExact);

        // A leutes ABSZOLUT pozíciója a KOTTA elejehez kepest.
        //  FONTOS: a `loopBeatExact` a SZAKASZ elejehez kepest ertendo (0 = a
        //  gyakorolt szakasz elso negyede), az elvart esemenyek pozíciója
        //  viszont a KOTTA elejehez kepest — ezert hozzaadjuk a szakasz
        //  eltolasat. (A snapelt `pos`-t a DONTESHEZ MAR NEM hasznaljuk, csak
        //  a rajzhoz — ezert itt nem is szamoljuk.)
        const r = repeatRange();
        const beatOffset = r ? r.startBeat : 0;
        const absBeatExact = loopBeatExact + beatOffset;

        // A pillanatnyi negyed hossza (ms) az aktualis utem tempójával.
        const beatMs = beatDurAt(Math.floor(absBeatExact)) * 1000;

        // A KUSZOBOK a pillanatnyi tempohoz ARANYOSAK (80 BPM a referencia):
        // lassu tempoban tagabbak, gyorsban szukebbek.
        // A BEALLASI IDO (settleBonus): a tempo-valtas utan 2 utemig kicsit
        // tagabbak (a dobosnak ido kell az atallashoz), majd beallnak.
        const settle = settleBonus(loopBeat);
        const tolPerfect = (TOL_PERFECT_MS / TOL_REF_BEAT_MS) * beatMs * settle;
        const tolGood = (TOL_GOOD_MS / TOL_REF_BEAT_MS) * beatMs * settle;

        // AZ ELVART ESEMENY megkeresese: a `pos` (snapelt) helyett a VALODI
        //  negyed-pozícióhoz legkozelebbi, MEG NEM JELOLT, ugyanolyan hangszeru
        //  esemenyt keressuk — és a megtalált eseményt RÖGTÖN JELÖLJÜK IS.
        //  Igy EGY IDOBEN tobb hangszer is "elfér" ugyanazon a pozíción
        //  (Kick+Snare+Hi-Hat), és a snapelés bizonytalansága sem rontja el.
        // FONTOS: a PÁROSÍTÁS toleranciája FIX fél negyed — NAGYOBB, mint a JO
        //  kuszob. Igy a késő/korai (de szándékolt) leütés is a saját elvárt
        //  eseményéhez tartozik (PONTATLAN lesz), NEM "nem elvárt". Csak akkor
        //  "nem elvárt", ha fél negyeden belül NINCS ilyen hangszer (mást ütött).
        const exp = findExpectedEvent(loc.measureIndex, inst, absBeatExact, 0.5);
        if (!exp) {
            // NEM ELVART: mas hangszer / teves kotta. NEM szabalyozzuk le — a
            //  statisztikaba NEM kerul be (csak a `strayHitCount` szamolja), es
            //  a kotta kerete SEMLEGESEN (szurken) villan, hogy a dobos lassa:
            //  ez az utes nem szamit bele.
            strayHitCount++;
            strayHits.push({
                pad: inst.name, note: note,
                timeMs: Math.round(elapsed), measureIndex: loc.measureIndex
            });
            flashPaper("stray");
            log("🚫 Nem elvárt ütés: <b>" + inst.name + "</b> (" + note +
                ") — nem számít a statisztikába.");
            return;
        }

        // A csuszas az ELVART esemenyhez kepest (nem a snapelt `pos`-hoz):
        //  a snapelt `pos` a KOTTA raszteret adja, nem a valos elvarast.
        const expTargetBeat = beatsBeforeMeasure(exp.measureIndex) + (exp.pos / DIV);
        const expDiff = (absBeatExact - expTargetBeat) * beatMs;

        let rating, msg, cls;
        if (Math.abs(expDiff) <= tolPerfect) {
            rating = "perfect"; msg = "🟢 PONTOS! (" + (expDiff > 0 ? "+" : "") + Math.round(expDiff) + " ms)"; cls = "perfect";
        } else if (Math.abs(expDiff) <= tolGood) {
            rating = "good"; msg = "🟡 JÓ (" + (expDiff < 0 ? "KORÁN" : "KÉSŐN") + " " + Math.round(expDiff) + " ms)"; cls = "good";
        } else {
            rating = "off"; msg = "🔴 PONTATLAN (" + (expDiff > 0 ? "+" : "") + Math.round(expDiff) + " ms)"; cls = "off";
        }

        setBadge(msg, cls);
        flashPaper(cls);
        // FONTOS: a jelölés MAR MEGTÖRTÉNT a `findExpectedEvent`-ben (a
        //  megtalált eseményt rögtön `expectedDone`-nak jelöltük) — ezért itt
        //  NINCS külön `markExpectedDone` hívás. A korábbi külön hívás volt a
        //  hiba forrása: az `pos`-alapú keresés máshol találta meg az eseményt,
        //  mint az idő-alapú párosítás.
        //
        // Ha EZT az eseményt KORÁBBAN már "skipped"-nek jelöltük (a skip-check
        //  előbb futott, a metTick-ből), akkor azt a bejegyzést TÖRÖLJÜK — így
        //  nem lesz dupla (egyszer skipped, egyszer valódi).
        removeSkippedHit(exp.measureIndex, exp.pos, exp.midi);

        sessionHitAdd({
            rating: rating,
            pad: inst.name,
            note: note,
            offsetMs: Math.round(expDiff),
            timeMs: Math.round(elapsed),
            measureIndex: exp.measureIndex,
            pos: exp.pos,
            expected: true
        });
    }

    // Az ELVART esemeny megkeresese: az adott UTEMBEN es annak SZOMSZEDJAIBAN
    //  a legkozelebbi, MEG NEM jelolt, `inst`-nek megfelelo (primary VAGY alt)
    //  esemeny, amelynek a pozíciója a `tolBeat` negyeden belul van a leutes
    //  valodi helyehez.
    //  A szomszedos utemek azert kellenek, mert a `locateBeat` a negyed-hataron
    //  allo leutest neha a SZOMSZEDOS utembe teszi (pl. a 2. utem `pos=0`-ja
    //  = az 1. utem vege) — enelkul ilyenkor tevesen "nem elvart" lenne.
    //  A MEGTALÁLT ESEMÉNYT RÖGTÖN JELÖLI (`expectedDone`) — így a párosítás
    //  és a jelölés UGYANAZON az eseményen történik (nincs kettős keresés).
    //  Visszaad: { measureIndex, pos, midi } vagy null (nem elvart).
    function findExpectedEvent(measureIndex, inst, absBeatExact, tolBeat) {
        let best = null, bestD = Infinity;
        for (let mi = measureIndex - 1; mi <= measureIndex + 1; mi++) {
            const m = (score && score.measures[mi]) ? score.measures[mi] : null;
            if (!m) continue;
            const mStart = beatsBeforeMeasure(mi);
            for (let i = 0; i < m.events.length; i++) {
                const ev = m.events[i];
                if (ev.head === "rest") continue;
                if (!midiMatches(ev.midi, inst)) continue;
                const key = expectedKey(mi, ev.pos, ev.midi);
                // FONTOS: csak a VALÓDI (true) jelölést hagyjuk ki. A "skipped" jelölés
                //  NEM blokkol — mert a valódi ütés később érkezhetett (a skip-check
                //  előbb futott a `metTick`-ből). Ilyenkor a valódi ütés párosul,
                //  és a korábbi `skipped` bejegyzést TÖRÖLJÜK (l. removeSkippedHit).
                if (expectedDone[key] === true) continue;
                const evBeat = mStart + (ev.pos / DIV);
                const d = Math.abs(evBeat - absBeatExact);
                if (d < bestD) { bestD = d; best = { measureIndex: mi, pos: ev.pos, midi: ev.midi }; }
            }
        }
        if (!best) return null;
        // A kuszobon KIVUL eso elvart esemeny NEM ehhez a leuteshez tartozik
        //  (a dobos mashol utott) — ilyenkor a leutes "nem elvart".
        if (bestD > tolBeat) return null;
        // ⭐ A JELÖLÉS ITT TÖRTÉNIK (a párosítással együtt)!
        expectedDone[expectedKey(best.measureIndex, best.pos, best.midi)] = true;
        return best;
    }

    // A korábbi "skipped" bejegyzés TÖRLÉSE, ha ugyanarra az (ütem, pos, midi)
    //  eseményre KÉSŐBB valódi ütés érkezik. Enélkül a statisztikában DUPLÁN
    //  szerepelne (egyszer skipped, egyszer pontos/pontatlan).
    //  A `sessionHits`-ből és a `sessionHitsByMeasure`-ből is töröljük.
    function removeSkippedHit(measureIndex, pos, midi) {
        for (let i = 0; i < sessionHits.length; i++) {
            const h = sessionHits[i];
            if (h.rating !== "skipped") continue;
            if (h.measureIndex === measureIndex && h.pos === pos && h.note === midi) {
                sessionHits.splice(i, 1);
                break;
            }
        }
        const arr = sessionHitsByMeasure[measureIndex];
        if (arr) {
            for (let i = 0; i < arr.length; i++) {
                const h = arr[i];
                if (h.rating !== "skipped") continue;
                if (h.pos === pos && h.note === midi) { arr.splice(i, 1); break; }
            }
        }
    }

    // Az esemeny MIDI-je ehhez a hangszerhez tartozik-e (primary VAGY alt).
    function midiMatches(midi, inst) {
        return (midi === inst.primaryNote) || (inst.altNote !== null && midi === inst.altNote);
    }

    // Az elvart utes KULCSA a nyilvantartashoz (hangszerenkent kulon):
    //   "utem:poz:midi" — ahol a midi a KOTTA esemenyenek a MIDI-je (nem a
    //   leutott note!), mert a dobon az ALT note is ugyanazt a hangszert
    //   jelenti. Igy a jeloles es a kihagyas-ellenorzes ugyanazt a kulcsot
    //   hasznalja (a midiMatches donti el, hogy a leutes erre az esemenyre
    //   vonatkozik-e).
    function expectedKey(measureIndex, pos, midi) {
        return measureIndex + ":" + pos + ":" + midi;
    }


    // (A `markExpectedDone` TÖRÖLVE: a jelölés már a `findExpectedEvent`-ben
    //  megtörténik, ugyanazon az eseményen, amit a párosítás kiválasztott.
    //  A korábbi külön, `pos`-alapú jelölés volt a "nem elvárt" hiba forrása.)

    function flashPaper(cls) {
        const paper = document.getElementById("paper");
        if (!paper) return;
        paper.classList.add("flash-" + cls);
        setTimeout(function () { paper.classList.remove("flash-" + cls); }, 120);
    }

    // A gyakorlas osszegzese + mentes a stats/ es logs/ mappakba (stats.php).
    //
    // A KIHAGYOTT (elvart, de meg nem utott) utesek MAR VALOS IDOBEN bekerulnek
    // a sessionHits-be ("skipped" rating-gel, lasd checkSkippedHits) — ezert
    // itt MAR NEM kell kulon szamolni (a korabbi countExpectedAndSkipped
    // feleslegesse valt).
    function logSessionSummary() {
        // DIAGNOSZTIKA — a kimeneti késés és a tényleges csúszás: ebből
        //  látszik, hogy a latencia-kompenzáció elég-e (a `diff` ~0 kell
        //  legyen; ha konstans +X marad, akkor a dob/MIDI késik → kalibráció).
        updateLatency();
        log("⏱️ Kimeneti késés (kompenzált): <b>" +
            Math.round(latencySec * 1000) + " ms</b>" +
            (latencyFromCalib ? " (kalibrált)" : " (böngésző)"));
        // DIAGNOSZTIKA: ha nincs adat, jelezzuk (a felhasznalo lassa, MIERT
        //  nem ment semmi). A `log()` mindig latszik.
        if (!sessionHits.length) {
            log("<span style='color:#ffcc00'>📊 Nincs rögzített ütés " +
                "(a statisztika üres). Ellenőrizd: futott-e a gyakorlás, " +
                "és volt-e leütés.</span>");
            return;
        }

        // A HÁROM ertekeles: PONTOS / PONTATLAN / KIHAGYOTT. A nem elvart
        //  hangszer (mas tom, bell) NEM kerul a `sessionHits`-be (lasd
        //  evaluateHitTiming) — csak a `strayHitCount` szamolja, tajekoztataskent.
        let perfect = 0, good = 0, off = 0, skipped = 0, sum = 0, sumN = 0;
        let maxAbs = 0;                       // a legdurvabb hiba (legnagyobb |eltérés|)
        sessionHits.forEach(function (h) {
            if (h.rating === "perfect") perfect++;
            else if (h.rating === "good") good++;
            else if (h.rating === "off") off++;
            else if (h.rating === "skipped") skipped++;
            // A csuszas-atlagba csak a TENYLEGES utesek szamitanak.
            if (h.rating !== "skipped") {
                sum += h.offsetMs; sumN++;
                const a = Math.abs(h.offsetMs || 0);
                if (a > maxAbs) maxAbs = a;
            }
        });

        // A kihagyottak szama (a tobbi mutato lent, a `hitsOnly`/`expectedAll`).
        const skippedHits = skipped;

        // KET pontossag:
        //  - a LEUTESRE nezve: a jo utések / az OSSZES LEUTES (a pontatlan is,
        //    de a KIHAGYOTT nem, hiszen az nem leutes);
        //  - az ELVARASRA nezve: a jo utések / az OSSZES ELVART (a kihagyottal
        //    egyutt) — ez a szigorubb, valos mutato.
        const hitsOnly = perfect + good + off;               // tenyleges leutesek
        const expectedAll = hitsOnly + skipped;              // a kotta elvarasa
        const accOnHits = hitsOnly > 0 ? Math.round(((perfect + good) / hitsOnly) * 100) : 0;
        const accOnExpected = expectedAll > 0 ? Math.round(((perfect + good) / expectedAll) * 100) : 0;
        const avg = sumN > 0 ? Math.round((sum / sumN) * 10) / 10 : 0;

        // DIAGNOSZTIKA: a tényleges átlagos csúszás (a JÓ/PONTATLAN ütésekből).
        //  Ha ez nagyon eltér a kompenzált kimeneti késéstől, akkor a dob/MIDI
        //  késik → kalibrációs gomb kell.
        log("📐 Átlagos ütés-eltérés: <b>" + (avg >= 0 ? "+" : "") + avg +
            " ms</b> (a JÓ/PONTATLAN ütések átlaga, " + sumN + " db)");

        // A "nem elvart" utesek jelzese (csak tajekoztato — NEM szamit bele).
        if (strayHitCount > 0) {
            log("🚫 Nem elvárt ütés: " + strayHitCount + " db (nem számít a statisztikába)");
        }

        // (A statisztikai adatok NEM kerulnek a logba — tul sok lenne; a
        //  reszletek a Statisztika oldalon lathatok.)

        // A BEALLASI IDO osszegzese (csak a leallasnal, nem eloben).
        if (dynChanges.length) {
            const lastCh = dynChanges[dynChanges.length - 1];
            log("🎚️ Dinamikus: " + dynChanges.length + " tempóváltás összesen (utolsó: " +
                lastCh.from + " → " + lastCh.to + " BPM, " + lastCh.loops +
                " kör után)");
        }
        // A meg NEM dontott (gyujtott) korok jelzese: a gyakorlas ezekkel
        //  folytatodna, de itt lealltunk.
        if (pendingLoopCnt > 0) {
            log("📊 Dinamikus: " + pendingLoopCnt + " kör értékelése félbemaradt " +
                "(a váltáshoz " + dynLoop + " kör kell)");
        }

        saveSessionStats({ perfect: perfect, good: good, off: off,
                           totalHits: hitsOnly, expectedHits: expectedAll,
                           skippedHits: skippedHits, accuracy: accOnHits,
                           accuracyOnExpected: accOnExpected, avg: avg, maxOffsetMs: maxAbs,
                           strayHits: strayHitCount,
                           strayList: strayHits.slice() },   // ← a nem elvart utesek MASOLATA
                         sessionHits.slice());     // ← a hits MASOLATA (a reset elott!)
        sessionHitsReset();
    }

    // (A kihagyott utések szamitasat a checkSkippedHits vegzi VALOS IDOBEN:
    //  minden elvart, de le nem utott hangszer "skipped" rating-gel bekerul a
    //  sessionHits-be. A korabbi vegi countExpectedAndSkipped ezert megszunt.)

    // (A regi playedBeatCount() is TOROLVE: a countExpectedAndSkipped hasznalta,
    //  ami szinten megszunt. A negyed-poziciot a beatsAt() adja.)


    // A statisztika mentese a stats.php-val (stats/ + logs/).
    //  FONTOS: a `hits` a hivo által átadott MÁSOLAT (mert a hívó a mentés
    //  UTÁN azonnal törli a `sessionHits`-et — a `saveSessionStats` pedig
    //  aszinkron, ezért a közös tomb addigra MAR üres lenne).
    async function saveSessionStats(s, hits) {
        const hitList = Array.isArray(hits) ? hits : [];
        // A kotta fajlneve .xml (a statisztika nevebol a kiterjesztest levagjuk).
        const rawTitle = currentScoreFile ? currentScoreFile.replace(/\.xml$/i, "") : "Nevtelen_Kotta";
        const now = new Date();
        // ISO 8601 (UTC): "2026-10-22T17:30:42.123Z"
        //  FONTOS: NEM `toLocaleString("hu-HU")`! Az a HELYI idot es MAGYAR
        //  formatumot ad (pl. "2026. 10. 22. 17:30:42"), ami
        //    - mas orszagban felrevezeto (Anglia: mas a helyi ido),
        //    - lexikalisan NEM rendezheto ("5." > "14.").
        //  Az ISO (UTC) NEMZETKOZI, es lexikalisan is PONTOSAN rendezheto.
        const isoNow = now.toISOString();                        // "2026-10-22T17:30:42.123Z"
        const dateStr = isoNow.replace(/T/, "_").replace(/:/g, "-").substr(0, 16);  // fajlnevhez
        const tsIso = isoNow.substr(0, 19) + "Z";                // "2026-10-22T17:30:42Z"
        const cleanTitle = rawTitle.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
            .toLowerCase().replace(/[^a-z0-9]/g, "_");
        const base = dateStr + "_" + cleanTitle + "_" + BPM + "bpm";

        const durationSec = (audioCtx && met.startTime)
            ? Math.round((audioCtx.currentTime - met.startTime) * 10) / 10 : 0;

        // A megjelenitett datum HELYI idoben (a gep idozonaja szerint), a
        //  gép beallitasat koveti — igy mindenki a sajat idejet latja.
        //  Mellette a pontos UTC is (gépfüggetlen, összehasonlítható).
        const p2 = function (n) { return String(n).padStart(2, "0"); };
        const localStr = now.getFullYear() + ". " + p2(now.getMonth() + 1) + ". " +
            p2(now.getDate()) + ". " + p2(now.getHours()) + ":" +
            p2(now.getMinutes()) + ":" + p2(now.getSeconds());

        let logText = "=========================================\n";
        logText += " DOB GYAKORLÁS — ÉLŐ LEÜTÉSEK LOG\n";
        logText += " Dátum: " + localStr + "  (UTC: " + tsIso + ")\n";
        logText += " Kotta: " + rawTitle + "\n";
        logText += " BPM: " + startBpm + " => " + BPM + "\n";
        logText += "=========================================\n\n";
        hitList.forEach(function (h) {
            let label = h.rating.toUpperCase();
            if (h.rating === "perfect") label = "PONTOS";
            else if (h.rating === "good") label = "JÓ";
            else if (h.rating === "off") label = "PONTATLAN";
            else if (h.rating === "skipped") label = "KIHAGYOTT";
            // A kihagyottnak nincs eltérése (nem volt leütés).
            const offStr = (h.rating === "skipped")
                ? "-"
                : ((h.offsetMs > 0 ? "+" : "") + h.offsetMs + " ms");
            logText += "[" + String(h.timeMs).padStart(5, "0") + " ms] Hangszer: " + h.pad +
                " | Értékelés: " + label + " | Eltérés: " + offStr + "\n";
        });
        // A NEM ELVART utések: DIAGNOSZTIKAI célból a logba is bekerülnek
        //  (a statisztikába NEM), külön szekcióban, hogy látható legyen,
        //  MELYIK ütés nem illett egyetlen elvárt eseményhez sem.
        const strayList = (s.strayList && s.strayList.length) ? s.strayList : [];
        if (strayList.length) {
            logText += "\n--- NEM ELVÁRT ÜTÉSEK (nem számítanak a statisztikába) ---\n";
            strayList.forEach(function (h) {
                logText += "[" + String(h.timeMs).padStart(5, "0") + " ms] Hangszer: " + h.pad +
                    " | Értékelés: NEM ELVÁRT | Eltérés: -\n";
            });
        }
        logText += "\n-----------------------------------------\n";
        logText += " Elvárt: " + s.expectedHits + " ütés | Leütött: " + s.totalHits +
            " | Kihagyott: " + s.skippedHits + "\n";
        logText += " Pontosság: " + s.accuracy + "% | Össz. pontosság: " + s.accuracyOnExpected + "%\n";
        logText += " Átlag eltérés: " + s.avg + " ms | Legnagyobb: " + s.maxOffsetMs + " ms\n";
        logText += " 🟢 Pontos: " + s.perfect + " | 🟡 Jó: " + s.good +
            " | 🔴 Pontatlan: " + s.off +
            " | ⚪ Kihagyott: " + s.skippedHits + "\n";
        if (s.strayHits > 0) {
            logText += " 🚫 Nem elvárt ütés (nem számít): " + s.strayHits + "\n";
        }
        logText += "=========================================\n";

        const payload = {
            summary: {
                filename: base + ".json",
                logFilename: base + ".log",
                timestamp: tsIso,          // ISO 8601 (UTC) — nemzetkozi, rendezheto
                scoreTitle: rawTitle,
                // A KEZDO es a ZARO BPM (a dinamikus tempo miatt valtozhat).
                startBpm: startBpm,
                endBpm: BPM,
                bpm: BPM,                       // (a regi mezok megmaradnak)
                durationSec: durationSec,
                totalHits: s.totalHits,
                perfectHits: s.perfect,
                goodHits: s.good,
                offHits: s.off,
                strayHits: s.strayHits || 0,    // nem elvart utesek (csak tajekoztato)
                expectedHits: s.expectedHits,
                skippedHits: s.skippedHits,
                accuracyPercent: s.accuracy,
                accuracyExpectedPercent: s.accuracyOnExpected,
                avgOffsetMs: s.avg,
                maxOffsetMs: s.maxOffsetMs,
                // A DINAMIKUS TEMPOVALTASOK: hany alkalommal valtott a tempó
                //  (felfele/lefele egyarant — a kezdo/zaro BPM onmagaban nem
                //  mutatja meg, hany valtas tortent kozben). A reszletes lista
                //  is belekerul (honnan-hova, hany kor utan).
                bpmChanges: dynChanges.length,
                bpmChangesList: dynChanges.slice()
            },
            hits: hitList,
            rawLogText: logText
        };

        try {
            const res = await fetch("stats.php?action=save", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload)
            });
            const data = await res.json();
            if (data.success) {
                log("<span style='color:#28a745'>📊 Statisztika mentve</span>");
            } else {
                log("<span style='color:red'>📊 Mentési hiba: " + (data.error || "ismeretlen") + "</span>");
            }
        } catch (e) {
            log("<span style='color:red'>📊 Hálózati hiba a mentéskor.</span>");
        }
    }


    // --- Log --------------------------------------------------------------

    // A log-doboz MAX sorai: ennyi utan a legregebbiek torlodnek, igy hosszu
    // gyakorlasnal sem lesz egyre lassabb a megjelenites.
    const LOG_MAX_LINES = 300;

    // Log-iras. FONTOS: NEM innerHTML += (az a TELJES dobozt ujraertelmezné
    // minden sornal -> hosszu log eseten egyre lassabb). Helyette DOM-elemet
    // fuzunk hozza, es ha kell, a legregebbi sorokat eldobjuk.
    function log(msg) {
        const box = document.getElementById("consoleLog");
        if (!box) return;
        const line = document.createElement("div");
        line.innerHTML = msg;          // a hivo adhat HTML-t (szinek)
        box.appendChild(line);
        // Limit: a legregebbi sorok torlese (ne nojon vegtelene).
        while (box.childNodes.length > LOG_MAX_LINES) {
            box.removeChild(box.firstChild);
        }
        box.scrollTop = box.scrollHeight;
    }


    // --- A gombok esemenykezeloinek kitevése globalisra (HTML onclick) ----

    window.indexAdjustBPM = adjustBPM;
    window.indexToggleLoop = toggleLoop;
    window.indexRepeatChanged = repeatChanged;
    window.indexToggleMetronomeLine = toggleMetronomeLine;
    window.indexToggleMetronomeSound = toggleMetronomeSound;   // "Metronom" kapcsolo
    window.indexSetBeatMode = setBeatMode;                     // "1 <-> 4" csuszkakapcsolo
    window.indexToggleDynamic = toggleDynamic;                 // "Dinamikus" csuszkakapcsolo
    window.indexSetDynStep = setDynStep;                       // "Dinamikus BPM váltás" csuszka
    window.indexSetDynLoop = setDynLoop;                       // "Dinamikus váltás ennyi loop után"
    window.indexSetDynPercent = setDynPercent;                 // "Váltás N% pontosságnál"
    window.indexChangeRow = changeRow;
    window.indexTogglePractice = togglePractice;
    window.indexConnectMIDI = connectMIDI;
    window.indexTestMetronome = testMetronome;                 // "Teszt" gomb (1 utem)

    // --- TELJESITMENY-MERES: a kiirato (a PERF_ON/perfAdd a fajl elejen van) --
    window.indexPerfReport = function () {
        const rows = Object.keys(perfData).map(function (k) {
            const d = perfData[k];
            return { fuggveny: k, hivas: d.n, "ossz ms": Math.round(d.ms * 10) / 10,
                     "atlag ms": Math.round((d.n ? d.ms / d.n : 0) * 1000) / 1000,
                     "max ms": Math.round(d.max * 100) / 100 };
        }).sort(function (a, b) { return b["ossz ms"] - a["ossz ms"]; });
        if (!rows.length) { console.warn("Nincs adat (a ?perf=1 hianyzik az URL-bol)."); return; }
        console.log("%c=== TELJESITMENY (osszesitett ms) ===", "font-weight:bold");
        console.table(rows.slice(0, 25));
    };
    window.indexPerfReset = function () { Object.keys(perfData).forEach(function (k) { delete perfData[k]; }); console.log("Meres nullazva."); };
    if (PERF_ON) {
        setInterval(function () {
            const top = Object.keys(perfData).map(function (k) {
                const d = perfData[k];
                return { k: k, ms: d.ms, n: d.n };
            }).sort(function (a, b) { return b.ms - a.ms; }).slice(0, 5);
            if (top.length) {
                console.log(top.map(function (t) { return t.k + ": " + Math.round(t.ms) + "ms/" + t.n + "x"; }).join("  |  "));
            }
            Object.keys(perfData).forEach(function (k) { delete perfData[k]; });
        }, 3000);
        console.log("%cTELJESITMENY-MERES AKTIV (3 masodpercenkent). Reszletes: indexPerfReport()",
            "color:#28a745;font-weight:bold");
    }

})();

