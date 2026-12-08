/* scores.js —" Kottaszerkeszto oldal logikaja.

   FELOSZTAS:
   - FAJLKEZELES: lista/mentes/torles a scores.php-val; betoltes a scores/ mappabol.
   - KOTTA-MODELL: a SAJAT XML (drumscore) UTEM-alapu modelle. UGYANAZ a sema,
     mint az index.js-eben (DIV=4, midi kotelezo) —" a mentett kotta a gyakorlo
     oldalon AZONNAL betoltheto.
   - SERIALIZE: a modell -> drumscore XML (menteshez).
   - RAJZOLO: SAJAT, egyszerubb vonal-rendszer (az index.js-et nem bantjuk).
   - SZERKESZTES: hangjegy a racsra kattintva, kijeloles, hossz/fej/hang,
     utem hozzaadas/torles, utemmutato.
   - PALETTA: a hangszerek a drums/<aktiv>.json-bol (instruments[]). */

(function () {
    "use strict";

    const ACTIVE_KIT_KEY = "drumActiveKit";
    const ACTIVE_SCORE_KEY = "drumActiveScore";

    // A sajat XML felbontasa: 1 negyed = 24 egyseg (DIV = 24).
    //  Igy MINDEN hossz EGESZ szam (es a TRIOLA is):
    //    negyed = 24, nyolcad = 12, tizenhatod = 6, TRIOLA = 8 (3 db = 24).
    //  (A regi kottak divisions=4 -> a parse ratio=6-tal normalizal.)
    const DIV = 24;
    const MEASURES_PER_ROW = 2;       // egy sor = 2 utem
    const MEASURE_PX = 420;           // az utem szelessege a viewBox-ban (px)
    const LEFT_RATIO = 0.16;          // a bal sav aranya
    // A HANGOK margoja az utemen belul (a `index.js`-szel AZONOS!).
    //  A korabbi 0.12/0.76 hiba volt (szukebb terulet).
    const MEASURE_PAD_RATIO = 0.04;   // bal/jobb margo
    const MEASURE_INNER_RATIO = 1 - 2 * MEASURE_PAD_RATIO;   // = 0.92
    const HMX_FALLBACK = 11.25;       // hmx tartalek

    let score = null;                 // a kotta modellje
    let currentFile = "";
    let currentKit = "";
    let kitInstruments = [];
    let activeMeasure = 0;
    let activeInstrument = null;
    // A SZERKESZTO uj allapotai (negyed-alapu szerkesztes):
    let activeBeat = null;     // az aktiv negyed (null = meg nincs kijelolve)
    let activePos = null;      // az aktiv pozicio (PONTOS, a vizualis jeloleshez)
    let activeSnap = null;     // a lerakasi pozicio (racspont)
    let mode = "plus";         // "+" = hozzaad, "-" = torol (mint a ref-ben)
    let HMX_CUR = HMX_FALLBACK;
    let warnMsg = "";          // ha a hossz nem fer ki (mentes tiltva)
    let dirty = false;         // van-e NEM MENTETT modositas

    // =====================================================================
    //  INDULAS
    // =====================================================================
    window.addEventListener("DOMContentLoaded", async function () {
        await loadActiveKit();
        await loadScoreList(true);
        initModeSwitches();
        updateActiveRow();
    });

    // Az AKTIV sorok frissitese (csak MUTATJA: dob + kotta).
    function updateActiveRow() {
        let kit = "", sc = "";
        try { kit = localStorage.getItem(ACTIVE_KIT_KEY) || ""; } catch (e) {}
        try { sc = localStorage.getItem(ACTIVE_SCORE_KEY) || ""; } catch (e) {}

        const kEl = document.getElementById("activeKitName");
        const sEl = document.getElementById("activeScoreName");
        if (kEl) kEl.textContent = kit ? kit.replace(/\.json$/i, "") : "Nincs betöltve";
        if (sEl) sEl.textContent = sc ? sc.replace(/\.xml$/i, "") : "Nincs betöltve";
        updateEditorState();
    }

    // A SZERKESZTOBEN levo kotta neve (NEM az aktiv!).
    //  Ezt a `currentFile` mutatja: betolteskor a fajlnev, uj kottanal ures.
    //  Igy a felhasznalo latja, MI van eppen a szerkesztoben (nem keveri
    //  az aktiv kottaval, ami a Gyakorloba kerul).
    function updateEditorState() {
        const el = document.getElementById("editorScoreName");
        if (!el) return;
        if (score && currentFile) {
            el.textContent = currentFile.replace(/\.xml$/i, "");
        } else if (score) {
            // Betoltott, de meg nem mentett (uj) kotta.
            el.textContent = (score.title || "Új kotta") + "  (nincs mentve)";
        } else {
            el.textContent = "Nincs betöltve";
        }
    }

    // A legorduloben kivalasztott kottat AKTIVVA teszi (a gyakorlohoz).
    //  Nem lep at az oldalrol — csak beallitja + logol.
    function setActiveScore() {
        const sel = document.getElementById("scoreSelect");
        const name = sel ? sel.value : "";
        if (!name || name === "__NEW__") {
            log("<span style='color:#ffcc00'>Előbb válassz kottát a listából!</span>");
            return;
        }
        try { localStorage.setItem(ACTIVE_SCORE_KEY, name); } catch (e) {}
        updateActiveRow();
        log("<b>Aktív kotta:</b> " + esc(name) +
            " — a Gyakorló ezt tölti be.");
    }

    // A `+` / `-` mod-valto radio kezelese (mint a ref-ben).
    function initModeSwitches() {
        const p = document.getElementById("modePlus");
        const m = document.getElementById("modeMinus");
        if (p) p.addEventListener("change", function () {
            if (this.checked) { mode = "plus"; log("Mód: <b>＋ hozzáad</b>"); }
        });
        if (m) m.addEventListener("change", function () {
            if (this.checked) { mode = "minus"; log("Mód: <b>－ töröl</b>"); }
        });
    }

    // =====================================================================
    //  SEGEDEK
    // =====================================================================
    const LOG_MAX_LINES = 300;

    function log(msg) {
        const el = document.getElementById("consoleLog");
        if (!el) return;
        const line = document.createElement("div");
        line.innerHTML = msg;
        el.appendChild(line);
        while (el.childElementCount > LOG_MAX_LINES) el.removeChild(el.firstChild);
        el.scrollTop = el.scrollHeight;
    }

    function esc(s) {
        return String(s === undefined || s === null ? "" : s)
            .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
    }

    function escXml(s) {
        return String(s === undefined || s === null ? "" : s)
            .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;");
    }

    function fmtNum(n) {
        const v = Number(n);
        if (!isFinite(v)) return "0";
        return (Math.round(v * 1000) / 1000).toString();
    }

    // Egyszeru parbeszed. A gombok felirata megadhato (yesLabel/noLabel),
    //  a "Nem" gomb elrejtheto (hideNo), es a beviteli mezo helyettesito
    //  szovege (placeholder) is atadhato — pl. "(adj nevet)".
    function showDialog(title, text, withInput, defaultInput, cb, yesLabel, noLabel, hideNo, placeholder) {
        const overlay = document.getElementById("scoresDialog");
        const input = document.getElementById("dialogInput");
        document.getElementById("dialogTitle").textContent = title;
        document.getElementById("dialogText").innerHTML = text;
        input.style.display = withInput ? "block" : "none";
        input.value = defaultInput || "";
        input.placeholder = placeholder || "";

        const yes = document.getElementById("dialogYesBtn");
        const no = document.getElementById("dialogNoBtn");
        const newYes = yes.cloneNode(true);
        const newNo = no.cloneNode(true);
        newYes.textContent = yesLabel || "Igen";
        newNo.textContent = noLabel || "Nem";
        newNo.style.display = hideNo ? "none" : "inline-block";
        yes.parentNode.replaceChild(newYes, yes);
        no.parentNode.replaceChild(newNo, no);

        function close(result) {
            overlay.classList.remove("open");
            if (cb) cb(result);
        }
        newYes.addEventListener("click", function () { close({ ok: true, value: input.value }); });
        newNo.addEventListener("click", function () { close({ ok: false, value: "" }); });

        overlay.classList.add("open");
        if (withInput) setTimeout(function () { input.focus(); }, 30);
    }

    // =====================================================================
    //  KOTTA-MODELL
    // =====================================================================
    const STEP_INDEX = { C: 0, D: 1, E: 2, F: 3, G: 4, A: 5, B: 6 };

    // MIDI -> diatónikus index (a standard dob-terkep, mint az index.js-ben).
    const MIDI_TO_DIA = {
        42: 39, 44: 39, 46: 39, 49: 39, 51: 39, 53: 39, 55: 39, 57: 39,
        38: 35, 40: 35, 37: 35, 39: 35,
        48: 36, 50: 36, 45: 33, 47: 33, 43: 30, 41: 30,
        36: 32, 35: 32
    };

    function midiToDiatonic(midi) {
        const v = MIDI_TO_DIA[parseInt(midi, 10)];
        return (v === undefined) ? 35 : v;
    }

    function diatonicIndex(step, octave) {
        const s = STEP_INDEX[String(step || "").toUpperCase()];
        if (s === undefined) return null;
        return (parseInt(octave, 10) * 7) + s;
    }

    const DIA_TO_STEP = ["C", "D", "E", "F", "G", "A", "B"];
    function diatonicToStepOctave(dia) {
        const d = parseInt(dia, 10);
        return { step: DIA_TO_STEP[((d % 7) + 7) % 7], octave: Math.floor(d / 7) };
    }

    function emptyScore(title) {
        return { title: title || "", divisions: DIV, measures: [] };
    }

    function emptyMeasure(index, beats, beatType) {
        return { index: index, time: { beats: beats, beatType: beatType }, events: [] };
    }

    function makeEvent(pos, midi, dur, voice, step, octave, head, stem, beam, triplet) {
        return {
            pos: pos, midi: midi, dur: dur, voice: voice || 1,
            step: step || "",
            octave: (octave === undefined || octave === null) ? null : octave,
            head: head || "solid", stem: stem || "up", beam: beam || "",
            triplet: !!triplet,
            // KEZI gerenda-feluliras: null = automatikus, "none" = nincs
            // gerenda (zaszlo), "force" = kenyszeritett gerenda.
            //  Ezt a "Gerenda" gomb allitja (a scores.js-ben).
            beamManual: null
        };
    }

    // Az esemenyek rendezese: pozíció szerint, majd a MAGASABB hang elol
    // (a dia csokkeno —" mert a kottat fentrol lefele olvassuk).
    //  FONTOS: a voice MAR NEM szamit (minden szar felfele megy).
    function sortEvents(m) {
        m.events.sort(function (a, b) {
            if (a.pos !== b.pos) return a.pos - b.pos;
            return diaOfEvent(b) - diaOfEvent(a);
        });
    }

    function totalMeasures() {
        return (score && score.measures.length) ? score.measures.length : 0;
    }

    function activeRowStart() {
        return Math.floor(activeMeasure / MEASURES_PER_ROW) * MEASURES_PER_ROW;
    }

    // =====================================================================
    //  XML PARSE (sajat drumscore sema —" UGYANAZ, mint az index.js-ben)
    // =====================================================================
    function parseScoreXml(text) {
        const doc = new DOMParser().parseFromString(text, "application/xml");
        if (doc.querySelector("parsererror")) throw new Error("—rvénytelen XML");

        const root = doc.documentElement;
        if (root.nodeName !== "drumscore") throw new Error("Nem drumscore XML");
        const titleEl = root.querySelector("info > title");
        const out = emptyScore(titleEl ? titleEl.textContent.trim() : "");

        root.querySelectorAll("measure").forEach(function (mEl) {
            const divEl = mEl.querySelector("attributes > divisions");
            const srcDiv = divEl ? parseFloat(divEl.textContent) : DIV;
            const ratio = (srcDiv > 0) ? (DIV / srcDiv) : 1;

            const beatsEl = mEl.querySelector("attributes > time > beats");
            const btEl = mEl.querySelector("attributes > time > beat-type");
            const beats = beatsEl ? parseInt(beatsEl.textContent, 10) : 4;
            const beatType = btEl ? parseInt(btEl.textContent, 10) : 4;

            const measure = emptyMeasure(out.measures.length, beats, beatType);
            mEl.querySelectorAll(":scope > note").forEach(function (nEl) {
                const ev = parseScoreNote(nEl, ratio);
                if (ev) measure.events.push(ev);
            });

            sortEvents(measure);
            out.measures.push(measure);
        });

        if (!out.measures.length) throw new Error("A kottában nincs ütem (measure).");
        return out;
    }

    // Egy <note> elem feldolgozasa (attributum; a midi KOTELEZO —" kiveve a szunet).
    function parseScoreNote(nEl, ratio) {
        // SZÜNET: <rest/> vagy rest="true" -> nincs midi, de van hely.
        const isRest = !!nEl.querySelector("rest") || nEl.getAttribute("rest") === "true";

        const midiAttr = nEl.getAttribute("midi");
        if (!isRest && (midiAttr === null || isNaN(parseInt(midiAttr, 10)))) return null;

        const posAttr = nEl.getAttribute("pos");
        const pos = (posAttr !== null) ? (parseFloat(posAttr) * ratio) : 0;

        const durAttr = nEl.getAttribute("dur");
        const dur = (durAttr !== null) ? (parseFloat(durAttr) * ratio) : DIV;

        const voice = parseInt(nEl.getAttribute("voice") || "1", 10) || 1;

        let step = nEl.getAttribute("step");
        let octave = nEl.getAttribute("octave");
        if (step === null) {
            const el = nEl.querySelector("unpitched > display-step");
            step = el ? el.textContent.trim() : "";
        }
        if (octave === null) {
            const el = nEl.querySelector("unpitched > display-octave");
            octave = el ? parseInt(el.textContent, 10) : null;
        }
        if (!step || octave === null || isNaN(octave)) {
            // Ha nincs megadva: a szunet a kozepso vonalra (B4), egyebkent a MIDI-bol.
            const fallbackDia = isRest ? 34 : midiToDiatonic(parseInt(midiAttr, 10));
            const so = diatonicToStepOctave(fallbackDia);
            step = so.step;
            octave = so.octave;
        }

        const head = isRest ? "rest" : (nEl.getAttribute("notehead") || "solid");
        const stem = nEl.getAttribute("stem") || "up";
        const beam = nEl.getAttribute("beam") || "";

        // TRIOLA: a triplet="true" (attributum) jelzi — 3 db = 1 negyed.
        const tripletAttr = nEl.getAttribute("triplet");
        const triplet = (tripletAttr === "true" || tripletAttr === "1");

        // KEZI GERENDA (a "Gerenda" gomb): beammode="none" | "force".
        const bmAttr = nEl.getAttribute("beammode");
        const beamManual = (bmAttr === "none" || bmAttr === "force") ? bmAttr : null;

        const ev = makeEvent(pos, isRest ? null : parseInt(midiAttr, 10), dur, voice,
                             step, parseInt(octave, 10), head, stem, beam, triplet);
        ev.beamManual = beamManual;
        return ev;
    }

    // =====================================================================
    //  SERIALIZE (a modell -> drumscore XML) —" a MENTESHEZ
    // =====================================================================
    //  A kimenet PONTOSAN az a sema, amit az index.js parse-ol:
    //   - <divisions>4</divisions> es <time> MINDEN utemben
    //   - <note>: pos, midi, dur, voice, stem, notehead, (beam)
    //   - <unpitched> MINDIG kiirva
    //  A beam a dur-bol szarmazik (negyed -> nincs; nyolcad/tizenhatod ->
    //  begin/end parok, a szokasos gerendazas).

    // A gerenda-attributumok (a menteshez, szelet-alapon).
    //  FONTOS: a KOZOS `SR.computeBeams`-et hasznaljuk (pozicio-alapu:
    //  1 pozicio -> zaszlo, 2+ -> gerenda; triola 3-as, 16od 4-es).
    //  Igy a mentett XML `beam` attributuma PONTOSAN ugyanaz, mint a rajzolat.
    //  A `manual` a KÉZI feluliras (beammode): "none" | "force".
    function computeBeams(m, manual) {
        return SR.computeBeams(m.events, DIV, manual);
    }

    // A KÉZI gerenda-felulirasok osszegyujtese egy utembol:
    //  { "pos|midi": "none" | "force" }
    function beamManualMap(m) {
        const map = {};
        (m.events || []).forEach(function (ev) {
            if (ev.beamManual) map[ev.pos + "|" + ev.midi] = ev.beamManual;
        });
        return map;
    }

    function serializeScore() {
        if (!score) return "";
        const L = [];
        L.push('<?xml version="1.0" encoding="UTF-8"?>');
        L.push('<drumscore version="1.0">');
        L.push("  <info>");
        L.push("    <title>" + escXml(score.title || "") + "</title>");
        L.push("  </info>");
        L.push("");

        score.measures.forEach(function (m, mi) {
            L.push('  <measure number="' + (mi + 1) + '">');
            L.push("    <attributes>");
            L.push("      <divisions>" + DIV + "</divisions>");
            L.push("      <time><beats>" + m.time.beats + "</beats><beat-type>" +
                   m.time.beatType + "</beat-type></time>");
            L.push("    </attributes>");

            // A gerenda-attribútumok: a KOZOS `SR.computeBeams`-et hasznaljuk,
            // a KÉZI felulirassal egyutt (beammode).
            const manual = {};
            m.events.forEach(function (ev) {
                if (ev.beamManual) manual[ev.pos + "|" + ev.midi] = ev.beamManual;
            });
            const beams = SR.computeBeams(m.events, DIV, manual);
            const evs = m.events.slice().sort(function (a, b) {
                if (a.pos !== b.pos) return a.pos - b.pos;
                return diaOfEvent(b) - diaOfEvent(a);
            });

            evs.forEach(function (ev) {
                const isRest = (ev.head === "rest");
                let attrs = ' pos="' + fmtNum(ev.pos) + '"' +
                    ' dur="' + fmtNum(ev.dur) + '"' +
                    ' voice="1"' +
                    ' stem="' + (ev.stem || "up") + '"';
                if (isRest) {
                    attrs += ' rest="true" notehead="rest"';
                } else {
                    attrs += ' midi="' + ev.midi + '"' +
                             ' notehead="' + (ev.head || "solid") + '"';
                    // A KÉZI "none" eseten NEM irjuk a beam-et (nincs gerenda).
                    if (ev.beamManual === "none") {
                        attrs += ' beammode="none"';
                    } else {
                        const bm = beams[ev.pos + "|" + ev.midi];
                        if (bm) attrs += ' beam="' + bm + '"';
                        if (ev.beamManual === "force") attrs += ' beammode="force"';
                    }
                }
                if (ev.accent) attrs += ' accent="true"';
                if (ev.triplet) attrs += ' triplet="true"';

                const so = (ev.step && ev.octave !== null && ev.octave !== undefined)
                    ? { step: ev.step, octave: ev.octave }
                    : diatonicToStepOctave(isRest ? 34 : midiToDiatonic(ev.midi));

                L.push("    <note" + attrs + ">");
                L.push("      <unpitched><display-step>" + so.step +
                       "</display-step><display-octave>" + so.octave +
                       "</display-octave></unpitched>");
                L.push("    </note>");
            });

            L.push("  </measure>");
            L.push("");
        });

        L.push("</drumscore>");
        return L.join("\n");
    }

    // =====================================================================
    //  RAJZOLO (sajat, egyszerubb vonal-rendszer)
    // =====================================================================
    //  A vaszon EGY sor: bal sav (utemmutato helye) + MEASURES_PER_ROW utem.
    //  A hangjegyek fuggoleges helye a diatónikus indexbol. A meretek px-ben
    //  vannak (viewBox), ARANYTARTOK (a --hmx-bol szamolva).

    const NS = "http://www.w3.org/2000/svg";
    const STAFF_LINES = 5;
    // A KOZOS rajzolo (score-render.js) konstansai —" a KINÉZET egy forrasa.
    const SR = window.ScoreRender;
    const BEAM_H_RATIO = SR.BEAM_H_RATIO;
    const HEAD_W_RATIO = SR.HEAD_W_RATIO;
    const HEAD_H_RATIO = SR.HEAD_H_RATIO;
    const STAFF_TOP_RATIO = SR.STAFF_TOP_RATIO;
    const STAFF_BOTTOM_RATIO = SR.STAFF_BOTTOM_RATIO;
    // A legfelso vonal = F5 = dia 38 (mint az index.js-ben: STAFF_TOP_REF = 38).
    const TOP_DIA = 38;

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
        return w > 0 ? w : HMX_FALLBACK;
    }

    // A diatónikus index -> fuggoleges lepes a legfelso vonaltol (halfGap).
    //  FONTOS: NEM /2! A topOf mar halfGap-egysegeket szamol, a dia pedig
    //  1-et lep halfGap-enkent (vonal <-> vonalkoz) —" mint a drums.js-ben.
    function verticalStepsFromTop(diaIdx) {
        return TOP_DIA - diaIdx;
    }

    function diaOfEvent(ev) {
        const d = diatonicIndex(ev.step, ev.octave);
        return (d !== null) ? d : midiToDiatonic(ev.midi);
    }

    // A vaszon kirajzolasa.
    function renderPaper() {
        const system = document.getElementById("staffSystem");
        if (!system) return;

        // A LAP NE UGROJON: a gorgetes-poziciot es a fokuszt megjegyezzuk, es
        //  a rajzolas UTAN visszaallitjuk. (Az `innerHTML = ""` miatt a
        //  bongeszo a fokuszalt elemet/scroll-t elvesziti -> felugrik a lap.)
        const scrollX = window.scrollX || window.pageXOffset || 0;
        const scrollY = window.scrollY || window.pageYOffset || 0;
        const activeEl = document.activeElement;

        system.innerHTML = "";

        HMX_CUR = hmxPx();
        const hmx = HMX_CUR;
        const halfGap = hmx / 2;
        const staffTopPx = hmx * STAFF_TOP_RATIO;

        function topOf(step) { return staffTopPx + step * halfGap; }
        const topPx = topOf(0);
        const bottomPx = topOf(2 * (STAFF_LINES - 1));
        // A viewBox MAGASSAGA: a felso feher vonalig (STAFF_TOP_RATIO) + a kotta
        //  magassaga + a legalso feher vonalig + tartalek (STAFF_BOTTOM_RATIO).
        const H = Math.round(hmx * (STAFF_TOP_RATIO + STAFF_BOTTOM_RATIO) +
                             2 * (STAFF_LINES - 1) * halfGap);

        const leftW = MEASURE_PX * LEFT_RATIO;
        const rowPx = leftW + MEASURES_PER_ROW * MEASURE_PX;
        const measureW = MEASURE_PX;

        const svg = document.createElementNS(NS, "svg");
        svg.setAttribute("viewBox", "0 0 " + rowPx + " " + H);
        svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
        svg.style.width = "100%";
        svg.style.maxWidth = rowPx + "px";
        svg.style.height = "auto";
        svg.style.display = "block";
        svg.style.margin = "0 auto";
        svg.style.touchAction = "manipulation";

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
            ln.setAttribute("stroke-width", isBlack ? 1 : 1);
            svg.appendChild(ln);
        });

        // Az utemvonalak.
        for (let k = 0; k <= MEASURES_PER_ROW; k++) {
            const x = leftW + k * measureW;
            const bl = document.createElementNS(NS, "line");
            bl.setAttribute("x1", x);
            bl.setAttribute("x2", x);
            bl.setAttribute("y1", topPx);
            bl.setAttribute("y2", bottomPx);
            bl.setAttribute("stroke", "#000");
            bl.setAttribute("stroke-width", 2);
            svg.appendChild(bl);
        }

        // A BAL SAV elejere is egy vonal (a kotta kerete) — mint az index.js-ben.
        const startBl = document.createElementNS(NS, "line");
        startBl.setAttribute("x1", 0);
        startBl.setAttribute("x2", 0);
        startBl.setAttribute("y1", topPx);
        startBl.setAttribute("y2", bottomPx);
        startBl.setAttribute("stroke", "#000");
        startBl.setAttribute("stroke-width", 2);
        svg.appendChild(startBl);

        // Az UTEMUTATO a BAL SAVBAN (a sor ELSO utemebol) — MINDEN sor elejen,
        //  igy a sorok utemei egyvonalban vannak. (Mint az index.js-ben.)
        const m0 = (score && score.measures.length)
            ? score.measures[activeRowStart()]
            : null;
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

        drawMeasureNumbers(svg, leftW, measureW, hmx, topPx);

        // SEGÉDVONALAK: halvány függőleges vonalak a jelölhető pozíciókon
        // (a Hossz szerinti sűrűséggel) —" hogy ne kelljen vakon kattintani.
        drawGridGuides(svg, leftW, measureW, topPx, bottomPx, hmx);

        for (let k = 0; k < MEASURES_PER_ROW; k++) {
            const m = (score && score.measures[activeRowStart() + k]) || null;
            if (!m) continue;
            drawMeasureEvents(svg, m, leftW + k * measureW, measureW, topOf, hmx);
        }

        // FIGYELMEZTETES: PIROS KERET a kotta korul (a ref szerint).
        //  Csak akkor, ha a `warnMsg` be van allitva (tulcsordulas / max hossz).
        if (warnMsg) {
            const fr = document.createElementNS(NS, "rect");
            fr.setAttribute("x", 1);
            fr.setAttribute("y", 1);
            fr.setAttribute("width", rowPx - 2);
            fr.setAttribute("height", H - 2);
            fr.setAttribute("fill", "none");
            fr.setAttribute("stroke", "#e00");
            fr.setAttribute("stroke-width", 3);
            svg.appendChild(fr);
        }

        system.appendChild(svg);

        // A kattinthato racs (a hangjegy-felvetel helye) a vaszon fole.
        const paper = document.getElementById("paper");
        if (paper) {
            const old = paper.querySelector(".note-grid");
            if (old) old.parentNode.removeChild(old);
            const grid = document.createElement("div");
            grid.className = "note-grid";
            grid.addEventListener("click", onGridClick);
            paper.appendChild(grid);
        }

        updateEditorUI();
        updateWarnBox();

        // A GORGETES es a FOKUSZ visszaallitasa (a lap NE ugorjon a tetejere).
        //  Ha a korabban fokuszalt elem megszunt (innerHTML=""), a bongeszo a
        //  body-ra tenne a fokuszt -> a lap felugrana. Ilyenkor a #paper-re
        //  tesszuk (tabindex="-1"), igy a gorgetes a helyen marad.
        window.scrollTo(scrollX, scrollY);
        let focusEl = activeEl;
        if (!focusEl || focusEl === document.body || focusEl === document.documentElement
            || !document.contains(focusEl)) {
            const paper = document.getElementById("paper");
            if (paper && typeof paper.focus === "function") focusEl = paper;
            else focusEl = null;
        }
        if (focusEl && typeof focusEl.focus === "function" && !focusEl.disabled) {
            try { focusEl.focus({ preventScroll: true }); } catch (e) {}
        }
    }

    // A SEGÉDVONALAK: halvány függőleges vonalak a jelölhető pozíciókon.
    //  A sűrűség a Hossz választóból (negyed: csak a negyed-határok,
    //  nyolcad: 2, tizenhatod: 4, triola: 3 per negyed).
    //  CSAK AZ AKTÍV NEGYEDBEN rajzolunk (ahol épp szerkesztünk) — így nem
    //  zavar, hogy máshol is van jelölés.
    function drawGridGuides(svg, leftW, measureW, topPx, bottomPx, hmx) {
        if (!score || !score.measures[activeRowStart()]) return;
        if (activeBeat === null) return;          // nincs aktiv negyed: nincs rac

        // A Hossz szerinti lépés (a rácspontok sűrűsége).
        const sel = document.getElementById("durSelect");
        const dp = durParsed(sel ? sel.value : String(DIV));
        const stepSize = dp.triplet ? 8 : dp.dur;   // triola: 8 (DIV=24)

        for (let k = 0; k < MEASURES_PER_ROW; k++) {
            const mIdx = activeRowStart() + k;
            const m = score.measures[mIdx];
            if (!m) continue;
            if (mIdx !== activeMeasure) continue;   // csak az aktiv utem

            const x0 = leftW + k * measureW;
            // SZELET = NEGYED (DIV) — MINDEN utemmutatora (a 6/8 is "3/4-kent").
            const beatUnits = DIV;
            const bStart = activeBeat * beatUnits;
            const bEnd = bStart + beatUnits;

            for (let p = bStart; p < bEnd; p += stepSize) {
                const x = posToXPx(m, x0, measureW, p);
                const ln = document.createElementNS(NS, "line");
                ln.setAttribute("x1", x);
                ln.setAttribute("x2", x);
                ln.setAttribute("y1", topPx);
                ln.setAttribute("y2", bottomPx);
                ln.setAttribute("stroke", "#bbb");
                ln.setAttribute("stroke-width", 1);
                svg.appendChild(ln);
            }
        }
    }

    // Az utemszamok: MINDEN PARATLAN (bal oldali) utem fole, a vonalak FOLOTT.
    //  Az x az utemmutato (leftW/2) es az utem bal szele (leftW) KOZOTT van
    //  (a bal sav 3/4-e), igy nem utkozik az utemmutatoval. (Mint az index.js-ben.)
    function drawMeasureNumbers(svg, leftW, measureW, hmx, topPx) {
        if (!score) return;
        const startMeasure = activeRowStart();
        for (let k = 0; k < MEASURES_PER_ROW; k++) {
            const mIdx = startMeasure + k;
            if (mIdx >= score.measures.length) break;
            const measureNumber = mIdx + 1;             // 1-tol
            if (measureNumber % 2 === 0) continue;      // csak a paratlanok

            const t = document.createElementNS(NS, "text");
            t.setAttribute("x", leftW * 0.75);
            t.setAttribute("y", topPx - hmx * 0.9);
            t.setAttribute("text-anchor", "middle");
            t.setAttribute("font-size", hmx * 1.2);
            t.setAttribute("font-weight", "bold");
            t.setAttribute("fill", "#000");
            t.textContent = String(measureNumber);
            svg.appendChild(t);
        }
    }

    // Az utem x-lekepezese: a poz (DIV-egyseg) -> px.
    function posToXPx(m, x0, measureW, pos) {
        const units = m.time.beats * (DIV * 4 / m.time.beatType);
        const frac = (units > 0) ? (pos / units) : 0;
        return x0 + measureW * MEASURE_PAD_RATIO + frac * measureW * MEASURE_INNER_RATIO;
    }

    // Az utem esemenyeinek kirajzolasa.
    //
    // A MODELL (a megbeszelt):
    //  - a NEGYED (dia 12 egyseg) = egy SZELET; a szel hatarolja a csoportot;
    //  - egy oszlopban (pos) EGY KOZOS SZAR: a legalso fej jobb szeletol
    //    FELFELÉ, a GERENDA magassagaig (a csoport legmagasabb feje fole);
    //  - a szar MINDEN nem-szunet hangnal megjelenik (a negyednel is);
    //  - a gerenda a szelen belul, a dur szerint:
    //      2 db nyolcad   -> 1 gerenda (parban) / 1 zaszlo (egyedul)
    //      4 db tizenhatod-> 2 gerenda / 2 zaszlo
    //      3 db triola    -> 1 gerenda + "3"
    //  - a SZUNET NEM TORI meg a gerendat (csak szar nem megy hozza);
    //  - a negyed csak szarat kap (nincs gerenda).
    //
    // A RAJZOLAS a KOZOS score-render.js-sel tortenik (a KINÉZET egy forrasa):
    //  - ScoreRender.computeBeams : a `beam` mezo (dur + szelet)
    //  - ScoreRender.drawBeams    : a gerenda
    //  - ScoreRender.drawGroupStem: a kozos szar
    //  - ScoreRender.drawNoteHead : a fejek (+ akcentus)
    //  - ScoreRender.drawRest     : a szunet
    function drawMeasureEvents(svg, m, x0, measureW, topOf, hmx) {
        const posToX = function (pos) { return posToXPx(m, x0, measureW, pos); };

        // A hangokhoz hozzairjuk a fuggoleges lepest (a kozos rajzolo ezt varja)
        // es a `beam` mezot (a dur + szelet alapjan, a KÉZI felulirassal).
        m.events.forEach(function (ev) {
            ev.stepFromTop = verticalStepsFromTop(diaOfEvent(ev));
        });
        SR.applyBeams(m.events, DIV, beamManualMap(m));

        // --- 0) AZ AKTIV NEGYED hattere + az AKTIV POZICIO jelolese ----------
        //  Csak akkor, ha ez az aktiv utem ES az aktiv negyed a negyeden belul.
        const isActiveMeasure = (score.measures[activeMeasure] === m);
        if (isActiveMeasure && activeBeat !== null) {
            const beatUnits = DIV;      // SZELET = negyed (minden utemmutatora)
            const bStart = activeBeat * beatUnits;
            const bEnd = bStart + beatUnits;
            const xB0 = posToX(bStart);
            const xB1 = posToX(bEnd);

            // A negyed HATTERE (gyenge, csak jelzi, hol vagyunk).
            const bg = document.createElementNS(NS, "rect");
            bg.setAttribute("x", xB0);
            bg.setAttribute("y", topOf(0) - hmx * 0.9);
            bg.setAttribute("width", xB1 - xB0);
            bg.setAttribute("height", 2 * (STAFF_LINES - 1) * (hmx / 2) + hmx * 1.8);
            bg.setAttribute("fill", "#8bb7ff");
            bg.setAttribute("opacity", "0.35");
            svg.appendChild(bg);

            // Az aktiv POZICIO: VASTAG függőleges VONAL a rácsponton.
            if (activePos !== null && activePos >= bStart && activePos < bEnd) {
                const xP = posToX(activePos);
                const ph = document.createElementNS(NS, "line");
                ph.setAttribute("x1", xP);
                ph.setAttribute("x2", xP);
                ph.setAttribute("y1", topOf(0) - hmx * 0.9);
                ph.setAttribute("y2", topOf(2 * (STAFF_LINES - 1)) + hmx * 0.9);
                ph.setAttribute("stroke", "#ffb300");
                ph.setAttribute("stroke-width", Math.max(2, hmx * 0.35));
                ph.setAttribute("stroke-linecap", "round");
                ph.setAttribute("opacity", "0.75");
                svg.appendChild(ph);
            }
        }

        // --- 1) Oszlopokba rendezes (pos szerint) ------------------------
        const columns = {};     // pos -> { pos, x, events: [] }
        const order = [];
        m.events.forEach(function (ev) {
            const p = ev.pos;
            if (!columns[p]) {
                columns[p] = { pos: p, x: posToX(p), events: [] };
                order.push(p);
            }
            columns[p].events.push(ev);
        });
        order.sort(function (a, b) { return a - b; });
        order.forEach(function (p) {
            columns[p].events.sort(function (a, b) {
                return diaOfEvent(b) - diaOfEvent(a);
            });
        });

        // --- 2) A FEJEK (+ a szunet) ------------------------------------
        const beamH = SR.beamThickness(hmx);
        order.forEach(function (p) {
            const col = columns[p];
            col.events.forEach(function (ev) {
                const y = topOf(ev.stepFromTop);
                if (ev.head === "rest") {
                    SR.drawRest(svg, col.x, y, hmx, ev.dur, DIV);
                } else {
                    SR.drawNoteHead(svg, ev, col.x, topOf, hmx, beamH);
                }
            });
        });

        // --- 3) A SZARAK (a kozos szar oszloponkent, csoportonkent) -----
        const groups = {};
        order.forEach(function (p) {
            const col = columns[p];
            const si = Math.floor(p / DIV);
            if (!groups[si]) groups[si] = [];
            groups[si].push(col);
        });
        Object.keys(groups).forEach(function (si) {
            groups[si].forEach(function (col) {
                SR.drawGroupStem(svg, { events: col.events, pos: col.pos }, col.x,
                                 topOf, hmx, beamH, m.events, col.pos, DIV);
            });
        });

        // --- 4) A GERENDAK ----------------------------------------------
        SR.drawBeams(svg, m.events, posToX, topOf, hmx, DIV);
    }

    // =====================================================================
    //  UI-FRISSITES
    // =====================================================================
    function updateEditorUI() {
        const total = totalMeasures();

        // A SZAMLALO: a lathato SOR utemei (pl. "1.-2./20"), mint az index.js-ben.
        const ind = document.getElementById("measureIndicator");
        if (ind) {
            if (!total) {
                ind.textContent = "-/0";
            } else {
                const rowStart = activeRowStart() + 1;                 // 1-tol
                const rowEnd = Math.min(rowStart + MEASURES_PER_ROW - 1, total);
                const label = (rowStart === rowEnd)
                    ? (rowStart + ".")
                    : (rowStart + ".-" + rowEnd + ".");
                ind.textContent = label + "/" + total;
            }
        }

        // A LAPOZOK: SORRAL lepnek, ezert a sor eleje/vege szamit.
        const prev = document.getElementById("btnPrevMeasure");
        const next = document.getElementById("btnNextMeasure");
        if (prev) prev.disabled = (activeMeasure <= 0);
        if (next) next.disabled = (total === 0 || activeMeasure + MEASURES_PER_ROW >= total);

        const ts = document.getElementById("timeSigSelect");
        if (ts && score && score.measures[activeMeasure]) {
            const t = score.measures[activeMeasure].time;
            ts.value = t.beats + "/" + t.beatType;
        }

        // A paletta aktiv jelolese: a `kind` szerint (inst / rest / accent).
        document.querySelectorAll(".palette-btn").forEach(function (b) {
            const tag = b.getAttribute("data-midi");
            let on = false;
            if (activeInstrument) {
                if (tag === "rest") on = (activeInstrument.kind === "rest");
                else if (tag === "accent") on = (activeInstrument.kind === "accent");
                else if (tag === "beam") on = (activeInstrument.kind === "beam");
                else on = (activeInstrument.kind === "inst" &&
                           parseInt(tag, 10) === activeInstrument.midi);
            }
            b.classList.toggle("active", on);
        });
    }

    // Az utem-lepteto: SORRAL lep (MEASURES_PER_ROW = 2 utem), mint az index.js-ben.
    //  Igy a megjelenitett sor (1-2, 3-4, 5-6, ...) valtozik — nem csuszik egyesevel.
    function stepMeasure(delta) {
        const total = totalMeasures();
        if (!total) return;
        const step = MEASURES_PER_ROW * delta;
        let n = activeMeasure + step;
        if (n < 0) n = 0;
        if (n >= total) n = total - 1;
        // A sor ELEJERE igazitunk (kulonben a sor feleig csuszna).
        n = Math.floor(n / MEASURES_PER_ROW) * MEASURES_PER_ROW;
        if (n === activeMeasure) return;
        activeMeasure = n;
        renderPaper();
    }

    // NEGYED-LEPTETO (n = jobbra, b = balra): a NEGYED-JELOLO mozog egyet.
    //  FONTOS: a hangokat NEM rendezzuk at (nincs reflowBeat) — csak a
    //  jelolo lep, es ha kell, atlep a kovetkezo/elozo UTEMBE.
    //  A negyedek szama az utemmutatobol jon (4/4 -> 4, 6/8 -> 6).
    function stepBeat(delta) {
        if (!score || !score.measures.length) return;

        // Ha meg nincs kijelolt negyed: az ELSO negyedre ugrunk.
        if (activeBeat === null) {
            activeMeasure = 0;
            activeBeat = 0;
            activePos = 0;
            activeSnap = 0;
            updateEditorUI();
            renderPaper();
            return;
        }

        const total = totalMeasures();
        const beatsOf = function (i) {
            const m = score.measures[i];
            return (m && m.time && m.time.beats) ? m.time.beats : 4;
        };

        let mi = activeMeasure;
        let bi = activeBeat + delta;

        // ATLEPES a kovetkezo UTEMBE (a szelet vegen tul).
        while (bi >= beatsOf(mi)) {
            bi -= beatsOf(mi);
            mi++;
            if (mi >= total) { mi = total - 1; bi = beatsOf(mi) - 1; break; }
        }
        // ATLEPES az elozo UTEMBE (a szelet elejen).
        while (bi < 0) {
            mi--;
            if (mi < 0) { mi = 0; bi = 0; break; }
            bi += beatsOf(mi);
        }

        // Ha NEM valtozott semmi (a kotta elejen/vegen all): ne rajzoljunk ujra.
        if (mi === activeMeasure && bi === activeBeat) return;

        activeMeasure = mi;
        activeBeat = bi;
        activePos = bi * DIV;      // a negyed ELEJE
        activeSnap = activePos;
        updateEditorUI();
        renderPaper();
        log("Negyed: <b>" + (mi + 1) + ".</b> ütem, " + (bi + 1) + ". negyed");
    }

    // A BILLENTYU-PARANCSOK: n = jobbra, b = balra (negyed-leptetes).
    //  Csak akkor, ha NEM szovegmezoben/legorduloben irunk.
    document.addEventListener("keydown", function (e) {
        const t = e.target;
        if (t && (t.tagName === "INPUT" || t.tagName === "SELECT" || t.tagName === "TEXTAREA")) return;
        if (e.ctrlKey || e.altKey || e.metaKey) return;
        if (e.key === "n" || e.key === "N") { e.preventDefault(); stepBeat(1); }
        else if (e.key === "b" || e.key === "B") { e.preventDefault(); stepBeat(-1); }
    });

    // =====================================================================
    //  UTEM-MUVELETEK
    // =====================================================================
    function addMeasure() {
        if (!score) return;
        pushUndo();
        if (!score.measures.length) {
            score.measures.push(emptyMeasure(0, 4, 4));
            activeMeasure = 0;
        } else {
            const cur = score.measures[activeMeasure];
            const at = activeMeasure + 1;
            score.measures.splice(at, 0, emptyMeasure(0, cur.time.beats, cur.time.beatType));
            activeMeasure = at;
        }
        reindexMeasures();
        renderPaper();
        log("Ütem hozzáadva (" + score.measures.length + " ütem).");
    }

    function removeMeasure() {
        if (!score || score.measures.length <= 1) {
            log("<span style='color:#ffcc00'>Az utolsó ütem nem törölhető.</span>");
            return;
        }
        const m = score.measures[activeMeasure];
        const extra = (m && m.events.length) ? (" (" + m.events.length + " hangjegy)") : "";
        showDialog("Ütem törlése",
            "Biztosan törlöd a(z) <b>" + (activeMeasure + 1) + ".</b> ütemet" + extra + "?",
            false, "", function (res) {
                if (!res.ok) return;
                pushUndo();
                score.measures.splice(activeMeasure, 1);
                if (activeMeasure >= score.measures.length) {
                    activeMeasure = score.measures.length - 1;
                }
                reindexMeasures();
                        renderPaper();
                log("Ütem törölve.");
            });
    }

    function reindexMeasures() {
        score.measures.forEach(function (m, i) { m.index = i; });
    }

    // Az utemmutato modositasa a KIJELOLT utemre.
    function setTime(v) {
        if (!score || !score.measures[activeMeasure]) return;
        pushUndo();
        const parts = String(v).split("/");
        const beats = parseInt(parts[0], 10) || 4;
        const beatType = parseInt(parts[1], 10) || 4;
        score.measures[activeMeasure].time = { beats: beats, beatType: beatType };
        renderPaper();
        log("Ütemmutató: " + beats + "/" + beatType);
    }

    // =====================================================================
    //  UNDO (1 visszalepes) — minden modositas elott elmentjuk az allapotot.
    //  A RESET torli az undo-t is.
    // =====================================================================
    let undoSnapshot = null;

    //  FONTOS: minden modositas elott fut, ezert itt jelezzuk a NEM MENTETT
    //  allapotot is (a "Szerkesztés" ezt ellenorzi).
    function pushUndo() {
        if (!score) return;
        dirty = true;
        try {
            undoSnapshot = JSON.parse(JSON.stringify({
                title: score.title,
                measures: score.measures,
                activeMeasure: activeMeasure
            }));
        } catch (e) { undoSnapshot = null; }
    }

    function undo() {
        if (!undoSnapshot) {
            log("<span style='color:#ffcc00'>Nincs mit visszavonni.</span>");
            return;
        }
        score.title = undoSnapshot.title;
        score.measures = undoSnapshot.measures;
        activeMeasure = Math.min(undoSnapshot.activeMeasure, score.measures.length - 1);
        if (activeMeasure < 0) activeMeasure = 0;
        undoSnapshot = null;      // 1 visszalepes
        dirty = true;             // a visszavonas is modositas (nincs mentve)
        renderPaper();
        log("<b>Visszavonva</b> (1 lépés).");
    }

    // =====================================================================
    //  HANGJEGY-MUVELETEK (kijeloles, felvetel, torles, modositas)
    // =====================================================================

    // A racsra kattintas: a poziciot az x-bol, a hangszert a kijeloltbol.
    function onGridClick(e) {
        if (!score || !score.measures.length) return;

        const svg = document.querySelector("#staffSystem svg");
        if (!svg) return;
        const rect = svg.getBoundingClientRect();
        const vb = svg.getAttribute("viewBox").split(" ").map(Number);
        const vbW = vb[2], vbH = vb[3];
        const scale = Math.min(rect.width / vbW, rect.height / vbH);
        const offX = (rect.width - vbW * scale) / 2;
        const offY = (rect.height - vbH * scale) / 2;
        const px = (e.clientX - rect.left - offX) / scale;
        const py = (e.clientY - rect.top - offY) / scale;

        const hmx = HMX_CUR;
        const leftW = MEASURE_PX * LEFT_RATIO;

        const relX = px - leftW;
        if (relX < 0) return;
        const k = Math.floor(relX / MEASURE_PX);
        if (k < 0 || k >= MEASURES_PER_ROW) return;
        const mIndex = activeRowStart() + k;
        if (mIndex >= score.measures.length) return;
        const m = score.measures[mIndex];

        // A pozicio az utemen belul (a rajzoloval AZONOS lekepezessel).
        const units = m.time.beats * (DIV * 4 / m.time.beatType);
        const x0 = leftW + k * MEASURE_PX;
        let frac = (px - (x0 + MEASURE_PX * MEASURE_PAD_RATIO)) / (MEASURE_PX * MEASURE_INNER_RATIO);
        if (frac < 0) frac = 0;
        if (frac > 1) frac = 1;

        // --- SZELET + POZICIO (a `ref` szerint) ----------------------------
        //  FONTOS: a SZELET = NEGYED (DIV) MINDEN utemmutatora (a 6/8 is
        //  "3/4-kent" mukodik; a max hosszt a `reflowBeat` fogja).
        const dp = durParsed(document.getElementById("durSelect").value);
        const gridSize = dp.dur;
        const beatUnits = DIV;                          // 1 szelet = negyed

        let rawPos = frac * units;                     // a kattintas valodi pozicioja
        if (rawPos >= units) rawPos = units - 0.001;
        if (rawPos < 0) rawPos = 0;

        const beatIdx = Math.floor(rawPos / beatUnits); // az aktiv szelet
        const beatStart = beatIdx * beatUnits;
        const beatEnd = beatStart + beatUnits;

        // A LERAKASI pozicio: a racspontra igazitva (snap).
        let pos = beatStart + Math.round((rawPos - beatStart) / gridSize) * gridSize;
        if (pos + gridSize > beatEnd) pos = beatEnd - gridSize;   // ne nyuljon at
        if (pos < beatStart) pos = beatStart;
        if (pos < 0) pos = 0;

        activeMeasure = mIndex;
        activeBeat = beatIdx;
        activePos = pos;
        activeSnap = pos;

        // --- MUVELET: a mod szerint (+ hozzaad / - torol) -------------------
        // FONTOS: az AKCENTUS es a GERENDA "jelolo" mod — ezek NEM hoznak letre
        // es NEM torolnek hangot, csak JELOLNEK. Ezert ezek MINDIG az `addAt`-be
        // mennek (a `-` mod náluk a jelölés ELVÉTELE, nem hangtorles).
        const isMarker = activeInstrument &&
            (activeInstrument.kind === "accent" || activeInstrument.kind === "beam");
        if (mode === "minus" && !isMarker) {
            removeAt(m, pos, py, svg, hmx);
        } else {
            addAt(m, pos, py, svg, hmx);
        }
        renderPaper();
    }

    // TORLES: a kattintashoz legkozelebbi hang torlese (a pozicion).
    function removeAt(m, pos, py, svg, hmx) {
        const ev = findNearestEvent(m, pos, py, svg, hmx);
        if (!ev) { log("<span style='color:#ffcc00'>Itt nincs hang.</span>"); return; }
        pushUndo();
        const i = m.events.indexOf(ev);
        if (i >= 0) m.events.splice(i, 1);
        log("Törölve: <b>" + esc(nameOfEvent(ev)) + "</b> @ poz " + pos);
    }

    // HOZZAADAS: hangszer / szunet / akcentus (a `ref` addAt-je szerint).
    function addAt(m, pos, py, svg, hmx) {
        if (!activeInstrument) {
            log("<i style='color:#ffcc00'>Nincs aktív hangszer.</i>");
            return;
        }

        // ===== AKCENTUS: NEM hoz letre uj elemet, csak JELOL ==============
        if (activeInstrument.kind === "accent") {
            const ev = findNearestEvent(m, pos, py, svg, hmx);
            if (!ev) {
                log("<i style='color:#ffcc00'>Ide előbb hang kell (az akcentus jelölés).</i>");
                return;
            }
            if (ev.head === "rest") {
                log("<i style='color:#ffcc00'>Szünetre nem tehető akcentus.</i>");
                return;
            }
            pushUndo();
            ev.accent = true;
            log("Akcentus: <b>" + esc(nameOfEvent(ev)) + "</b> @ poz " + ev.pos);
            return;
        }

        // ===== GERENDA: NEM hoz letre uj elemet, csak FELULIR ==============
        if (activeInstrument.kind === "beam") {
            const ev = findNearestEvent(m, pos, py, svg, hmx);
            if (!ev) {
                log("<i style='color:#ffcc00'>Ide előbb hang kell (a gerenda jelölés).</i>");
                return;
            }
            if (ev.head === "rest") {
                log("<i style='color:#ffcc00'>Szünetre nem vonatkozik.</i>");
                return;
            }
            pushUndo();
            if (mode === "minus") {
                // ELVÉTEL: ebből a hangból nem lesz gerenda (zászló lesz).
                //  A csoportot NEM szakítja meg (a szomszédok összekapcsolódnak).
                if (ev.beamManual === "none") ev.beamManual = null;   // vissza auto
                else ev.beamManual = "none";
            } else {
                // HOZZÁADÁS: kényszerített gerenda (a szomszédjával összekötve).
                if (ev.beamManual === "force") ev.beamManual = null;  // vissza auto
                else ev.beamManual = "force";
            }
            sortEvents(m);
            const mit = (ev.beamManual === "none") ? "eltávolítva (zászló)"
                     : (ev.beamManual === "force") ? "hozzáadva"
                     : "visszaállítva automatikusra";
            log("Gerenda: <b>" + esc(nameOfEvent(ev)) + "</b> @ poz " + ev.pos +
                " — " + mit);
            return;
        }

        const isRest = (activeInstrument.kind === "rest");
        const midi   = isRest ? null : activeInstrument.midi;
        const dur    = dp2Dur();

        // SZUNET es LEUTES nem lehet EGY pozicion (SZABALY: az utolso szamit).
        if (isRest) {
            m.events = m.events.filter(function (ev) { return ev.pos !== pos; });
        } else {
            m.events = m.events.filter(function (ev) {
                return !(ev.pos === pos && ev.head === "rest");
            });
        }

        // Ha mar van ilyen leutes a pozicion: ne tegyuk be megegyszer.
        if (!isRest) {
            const dup = m.events.filter(function (ev) {
                return ev.pos === pos && ev.midi === midi && ev.head !== "rest";
            })[0];
            if (dup) { log("<i style='color:#ffcc00'>Már van itt.</i>"); return; }
        }

        const so = diatonicToStepOctave(
            diatonicIndex(activeInstrument.step, activeInstrument.octave) || TOP_DIA
        );

        pushUndo();
        const ev = makeEvent(pos, midi, dur.dur, 1, so.step, so.octave,
                             isRest ? "rest" : activeInstrument.head,
                             "up", "", dur.triplet);
        m.events.push(ev);
        sortEvents(m);

        // HOSSZ-ELLENORZES: CSAK ellenorzes (nincs átrendezés!).
        //  Az `addAt`-ben a hang a kattintas helyere kerul (a `pos` mar
        //  snap-elt), es a meglevo hangokat NEM rendezzuk at — igy a VEGYES
        //  hosszusagu hangok megmaradnak (pl. 1/8 + 1/16 + 1/16 = 1/4).
        //  Az átrendezés csak a HOSSZ-Legordulo atallitasakor kell (setDur).
        const r = checkBeatFit(m, activeBeat);
        warnMsg = r.ok ? "" : r.msg;
        if (!r.ok) {
            log("<span style='color:red'>⚠ " + esc(r.msg) +
                " — javításra szorul (mentés tiltva).</span>");
        } else {
            log("Hozzáadva: <b>" + esc(nameOfEvent(ev)) + "</b> @ poz " + pos +
                " (hossz " + dur.dur + ")");
        }
    }

    // A Hossz-legordulo aktualis erteke -> { dur, triplet }.
    function dp2Dur() {
        const el = document.getElementById("durSelect");
        return durParsed(el ? el.value : DIV);
    }

    // A kattintas helyehez LEGKOZELEBBI hangjegy (a torles-modhoz).
    //  A fuggoleges tavolsagot a kattintas y-jabol szamoljuk (a topOf keplete:
    //  staffTopPx + step * halfGap), igy nem kell a renderPaper belso fuggvenye.
    function findNearestEvent(m, pos, py, svg, hmx) {
        const near = m.events.filter(function (ev) { return ev.pos === pos; });
        if (!near.length) return null;
        const halfGap = hmx / 2;
        const staffTopPx = hmx * STAFF_TOP_RATIO;
        const clickStep = (py - staffTopPx) / halfGap;    // a kattintas "stepje"
        let best = near[0], bestD = 1e9;
        near.forEach(function (ev) {
            const step = (ev.stepFromTop === undefined)
                ? verticalStepsFromTop(diaOfEvent(ev))
                : ev.stepFromTop;
            const d = Math.abs(step - clickStep);
            if (d < bestD) { bestD = d; best = ev; }
        });
        return best;
    }

    // A hangjegy HANGSZERNEVE (a keszletbol, MIDI alapjan).
    function nameOfEvent(ev) {
        if (ev.head === "rest") return "Szünet";
        const i = kitInstruments.filter(function (k) {
            return k.primaryNote === ev.midi || k.altNote === ev.midi;
        })[0];
        return (i && i.name) ? i.name : ("MIDI " + ev.midi);
    }

    // FONTOS: nincs "kijelolt hangjegy" fogalom (a ref-ben sincs) — a hangot
    //  a kottara kattintva lehet hozzaadni/torolni a +/- mod szerint.

    // EGY SZELET "ELFER-E" ELLENORZESE — átrendezés NÉLKÜL.
    //  Ezt használja az `addAt` (uj hang lerakasakor): a hang a kattintas
    //  helyere kerul (a `pos` mar snap-elt), es csak azt ellenorizzuk, hogy
    //  (a) a hossz nem tul nagy az utemmutatoHoz, es (b) a szeleten belul
    //  marad (nem csordul tul).
    //  FONTOS: NEM rendez at semmit! Igy a VEGYES hosszusagu hangok
    //  (1/8 + 1/16 + 1/16 = 1/4) megmaradnak, es nincs hamis tulcsordulas.
    //  VEGYES HOSSZ + TOBB HANG EGY POZICION: mindketto lehetseges (dob).
    function checkBeatFit(m, beatIdx) {
        const dp = durParsed(document.getElementById("durSelect").value);
        const beatUnits = DIV;
        const bStart = beatIdx * beatUnits;
        const bEnd = bStart + beatUnits;

        // A megengedett legnagyobb hossz az utemmutatotol fugg.
        const maxDur = DIV * 4 / m.time.beatType;
        if (dp.dur > maxDur) {
            return { ok: false, msg: "Ez a hossz (" + dp.dur + ") túl nagy ehhez az ütemmutatóhoz (" +
                m.time.beats + "/" + m.time.beatType + "), a maximum: " + maxDur + "." };
        }

        // Tulcsordulas: a hangok ne nyuljanak tul a szeleten.
        let over = null;
        m.events.forEach(function (ev) {
            if (ev.head === "rest") return;
            if (ev.pos < bStart || ev.pos >= bEnd) return;
            if (ev.pos + ev.dur > bEnd) over = ev;
        });
        if (over) {
            return { ok: false, msg: "Túlcsordulás: a hang (" + over.dur + ") nem fér el." };
        }
        return { ok: true, msg: "" };
    }

    // =====================================================================
    //  ATARAMOLAS (a `ref/_kotta.js` `reflowBeat`-je)
    // =====================================================================
    //
    //  A SZELET = NEGYED (DIV), MINDEN utemmutatora (a 6/8 is "3/4-kent").
    //  A hangok a szeleten belul az aktualis Hossz racsara igazodnak.
    //
    //  MUKODES:
    //    1. A hang a sajat racspontjan marad (ha szabad).
    //    2. Ha nem: egy racsponttal arrebb.
    //    3. Ha az sem: a legkozelebbi szabad racs.
    //    4. Ha nincs szabad racs: FIGYELMEZTETES (javitas kell).
    //  Visszaad: { ok: bool, msg: string }
    function reflowBeat(m, beatIdx) {
        const dp = durParsed(document.getElementById("durSelect").value);
        const grid = dp.dur;
        const beatUnits = DIV;                 // SZELET = negyed
        const bStart = beatIdx * beatUnits;
        const bEnd = bStart + beatUnits;

        // A MEGENGEDETT LEGNAGYOBB HOSSZ: a beatType-tol fugg!
        //   4/4, 3/4, 2/4, 5/4 -> 24 (negyed)
        //   6/8 (es minden */8) -> 12 (NYOLCAD a max — a negyed NEM fer ki)
        const maxDur = DIV * 4 / m.time.beatType;
        if (dp.dur > maxDur) {
            return { ok: false, msg: "Ez a hossz (" + dp.dur + ") túl nagy ehhez az ütemmutatóhoz (" +
                m.time.beats + "/" + m.time.beatType + "), a maximum: " + maxDur + "." };
        }

        const list = m.events.filter(function (ev) {
            return ev.pos >= bStart && ev.pos < bEnd;
        }).sort(function (a, b) { return a.pos - b.pos; });

        if (!list.length) return { ok: true, msg: "" };

        // A rácspontok a szeleten belul.
        //  A rács a HOSSZ-legördülő értéke (a `setDur` átállításkor ide
        //  rendezzük át a szelet hangjait). Az `addAt` NEM ezt használja
        //  (ott csak `checkBeatFit` fut, átrendezés nélkül).
        const rasters = [];
        for (let p = bStart; p < bEnd; p += grid) rasters.push(p);
        if (!rasters.length) return { ok: false, msg: "Nincs rács." };

        const used = {};
        // FONTOS: TOBB hangjegy lehet EGY pozicion (pl. Kick + Snare ugyanott)!
        //  Ezert a `pos`-okat EGYEDI ertekekkent kezeljuk: az azonos pos-u
        //  hangok EGYUTT mozdulnak (nem szakitjuk szet oket).
        const uniquePos = [];
        list.forEach(function (ev) {
            if (uniquePos.indexOf(ev.pos) < 0) uniquePos.push(ev.pos);
        });
        uniquePos.sort(function (a, b) { return a - b; });

        const remap = {};
        // BEST-EFFORT atrendezes: NEM kenyszeritunk, NEM jelzunk hamisan.
        //  1) Ha a hang az UJ rácson van  -> marad.
        //  2) Ha nem, de (lo/hi) SZABAD   -> atmozdul az uj racsra.
        //  3) Ha nem, es nincs szabad hely -> MARAD (nem tolunk, nem hibazunk).
        //  Ez a helyes: 16od -> 8ad eseten a 16od-ok MARADNAK (nem utkoznek),
        //  16od -> triola eseten pedig atmozdulnak a triola-racsra.
        //
        //  FONTOS: ELSORE a rácson LÉVŐ hangokat jelöljük be (`used`), hogy a
        //  mozgatott hangok NE foglalják el az ő helyüket (ütközés!).
        const isOnGrid = function (p) { return Math.abs(p - Math.round(p / grid) * grid) < 0.001; };

        uniquePos.forEach(function (p) {
            if (isOnGrid(p)) used[p] = true;
        });

        for (let u = 0; u < uniquePos.length; u++) {
            const oldPos = uniquePos[u];

            // 1) Az uj rácson van? -> marad.
            if (isOnGrid(oldPos)) {
                remap[oldPos] = oldPos;
                continue;
            }

            // 2) A legkozelebbi SZABAD rács (elore: lo, hatra: hi) — csak ha
            //    a hang HOSSZA is odafer (nem csordul tul a szeleten).
            const rel = oldPos - bStart;
            const idx = Math.floor(rel / grid);
            const lo = bStart + idx * grid;
            const hi = lo + grid;

            // A jelolt pozicio hossza (a pozicio osszes hangja kozul a max).
            let durHere = 0;
            list.forEach(function (ev) {
                if (ev.pos === oldPos && ev.dur > durHere) durHere = ev.dur;
            });

            let target = null;
            if (lo >= bStart && !used[lo] && lo + durHere <= bEnd) target = lo;
            else if (hi < bEnd && !used[hi] && hi + durHere <= bEnd) target = hi;
            else {
                // A legkozelebbi szabad, ahova a hossz is befer.
                let best = null, bestD = 1e9;
                for (let i = 0; i < rasters.length; i++) {
                    const r = rasters[i];
                    if (used[r]) continue;
                    if (r + durHere > bEnd) continue;
                    const d = Math.abs(r - oldPos);
                    if (d < bestD) { bestD = d; best = r; }
                }
                target = best;
            }

            // 3) Ha nincs jo hely -> MARAD (best-effort, nincs hiba!).
            if (target === null) {
                remap[oldPos] = oldPos;
                continue;
            }
            used[target] = true;
            remap[oldPos] = target;
        }

        // A hangok athelyezese: CSAK A POZÍCIÓ igazodik a rácsra.
        //  FONTOS: a HOSSZT (dur) es a TRIOLA-t NEM irjuk at! A hangok
        //  VEGYES hosszusaguak lehetnek (pl. 1/8 + 1/16 + 1/16 = 1/4 -> ELFER).
        list.forEach(function (ev) {
            if (remap[ev.pos] !== undefined) ev.pos = remap[ev.pos];
        });

        // TULCSORDULAS: csak a VALODI esetet jelezzuk (a hang tulnyulik).
        let over = null;
        list.forEach(function (ev) {
            if (ev.pos + ev.dur > bEnd) over = ev;
        });
        if (over) {
            return { ok: false, msg: "Túlcsordulás: a hang (" + over.dur + ") nem fér el." };
        }

        sortEvents(m);
        return { ok: true, msg: "" };
    }

    // A kijelolt hangjegy ertenek modositasa (a legordulokbol).
    //  A durSelect erteke: "24" (negyed), "12" (nyolcad), "6" (tizenhatod),
    //  "8t" (triola: dur=8 + triplet=true).
    function durParsed(v) {
        const s = String(v || "");
        if (s === "8t" || s === "t" || s === "4t") return { dur: 8, triplet: true };
        const n = parseInt(s, 10);
        return { dur: (isNaN(n) ? DIV : n), triplet: false };
    }

    function setDur(v) {
        // HOSSZ-VALTAS: az AKTIV SZELET ujrarendezese (ha van benne hang).
        //  Nincs "kijelolt hang" — a Hossz a KOVETKEZO lerakasra es a meglevo
        //  szelet ataramolasara vonatkozik (mint a ref-ben).
        if (activeBeat !== null && score) {
            const m = score.measures[activeMeasure];
            if (m) {
                pushUndo();             // a hossz-valtas modosithatja a hangokat
                const r = reflowBeat(m, activeBeat);
                warnMsg = r.ok ? "" : r.msg;
                if (!r.ok) {
                    log("<span style='color:red'>⚠ " + esc(r.msg) +
                        " — javításra szorul (mentés tiltva).</span>");
                }
            }
        }
        updateWarnBox();
        renderPaper();
    }

    // A FIGYELMEZTETES kiirasa (a `ref` szerint).
    function updateWarnBox() {
        const wb = document.getElementById("warnBox");
        if (wb) {
            wb.textContent = warnMsg
                ? ("⚠ " + warnMsg + " — javításra szorul, mentés tiltva.")
                : "";
        }
    }

    // =====================================================================
    //  FAJLKEZELES (scores.php: list / save / delete)
    // =====================================================================

    // Az AKTIV sor frissitese a lista betoltese utan (a kotta-nev valtozhat).
    function refreshActiveRowSoon() {
        setTimeout(updateActiveRow, 0);
    }

    // A kotta-lista betoltese.
    async function loadScoreList(autoLoadFirst) {
        try {
            const r = await fetch("scores.php?action=list&t=" + Date.now());
            const files = await r.json();
            const sel = document.getElementById("scoreSelect");
            if (!sel) return;

            sel.innerHTML = '<option value="">-- Válassz kottát... --</option>' +
                            '<option value="__NEW__">+ Új üres kotta...</option>';
            (files || []).forEach(function (f) {
                const opt = document.createElement("option");
                opt.value = f;
                opt.textContent = f;
                sel.appendChild(opt);
            });

            if (currentFile && files && files.indexOf(currentFile) !== -1) {
                sel.value = currentFile;
            } else if (autoLoadFirst && files && files.length) {
                // Az utoljara betoltott kotta (localStorage), kulonben az elso.
                // FONTOS: a betoltes NEM teszi aktivva (a "🎼 Aktívvá tétel"
                // gomb teszi) — ez csak a szerkesztesre tolti be.
                let last = "";
                try { last = localStorage.getItem(ACTIVE_SCORE_KEY) || ""; } catch (e) {}
                const target = (last && files.indexOf(last) !== -1) ? last : files[0];
                sel.value = target;
                await loadScore(target, false);   // indulaskor NEM valtoztatja az aktivat
            } else {
                log("<b>Kotta-lista betöltve:</b> " + ((files || []).length) + " kotta");
                renderPaper();
            }
            updateActiveRow();
        } catch (e) {
            log("<span style='color:red'>A kotta-lista nem tölthető be.</span>");
        }
    }

    // A kivalasztott kotta betoltese (a legordulobol).
    // SZERKESZTES: a legorduloben kivalasztott kotta betoltese.
    //  NEM teszi aktivva (azt a "Gyakorlóba" gomb teszi) — es CSAK akkor,
    //  ha nincs nem mentett modositas (kulonben elveszne).
    async function loadSelected() {
        const sel = document.getElementById("scoreSelect");
        if (!sel || !sel.value) {
            log("<span style='color:#ffcc00'>Válassz kottát!</span>");
            return;
        }
        if (dirty) {
            log("<span style='color:#ffcc00'>Előbb mentsd a fájlt " +
                "(nem mentett módosításaid vannak).</span>");
            return;
        }

        if (sel.value === "__NEW__") {
            score = emptyScore("Új kotta");
            score.measures.push(emptyMeasure(0, 4, 4));
            currentFile = "";
            activeMeasure = 0;
            dirty = false;
            updateEditorState();   // "Szerkesztőben: Új kotta (nincs mentve)"
            renderPaper();
            log("<b>Üres új kotta betöltve</b> (1 ütem, 4/4).");
            return;
        }
        await loadScore(sel.value, false);   // szerkesztesre tolti be, NEM aktivál
    }

    // Egy kotta betoltese a scores/ mappabol.
    //  FONTOS: a betoltes (SZERKESZTESRE) NEM teszi aktivva a kottat! Az
    //  aktiv-kotta beallitasa KIZAROLAG a "🎼 Aktívvá tétel" gomb feladata
    //  (setActiveScore). A `makeActive` csak a Gyakorloba-lepeshez kell.
    async function loadScore(filename, makeActive) {
        if (!filename) return;
        try {
            const r = await fetch("scores/" + filename + "?t=" + Date.now());
            if (!r.ok) {
                log("<span style='color:red'>Nem található: " + esc(filename) + "</span>");
                return;
            }
            score = parseScoreXml(await r.text());
            currentFile = filename;
            activeMeasure = 0;
            dirty = false;              // betoltve = nincs nem mentett modositas
            const sel = document.getElementById("scoreSelect");
            if (sel) sel.value = filename;
            updateEditorState();        // "Szerkesztőben: <fajlnev>"
            renderPaper();
            if (makeActive) {
                try { localStorage.setItem(ACTIVE_SCORE_KEY, filename); } catch (e) {}
                log("<b>Aktív kotta:</b> " + esc(filename) +
                    " — a Gyakorló ezt tölti be.");
            } else {
                log("<b>Kotta betöltve szerkesztésre:</b> " + esc(filename) +
                    " (" + score.measures.length + " ütem)");
            }
        } catch (e) {
            log("<span style='color:red'>Hiba a kotta betöltésekor: " + esc(e.message) + "</span>");
        }
    }

    // Mentes a VPS-re (scores.php?action=save).
    // A beviteli mezo helyettesito szovege (placeholder): uj fajl eseten
    //  ez mutatja, hogy nevet kell adni. A mezoben NINCS szoveg (nem kell
    //  torolni) — a user egyszeruen beirja a nevet.
    const NAME_PLACEHOLDER = "(adj nevet)";

    // A fajlnev megkerdezese (callback-es, mint a scores showDialog-ja).
    //  callback(name): a vegleges fajlnevvel (vagy nem hivodik, ha megsem).
    //  Ures nev eseten nem ment (log figyelmeztetes).
    function askFileName(callback) {
        // 1) Nincs meg neve: nevet kell adni (ures mezo, placeholder mutatja).
        if (!currentFile) {
            showDialog("Mentés", "Add meg a mentendő XML fájl nevét:",
                true, "", function (res) {
                if (!res.ok) return;
                const name = normXmlName(res.value);
                if (!name) {
                    log("<span style='color:#ffcc00'>Adj nevet a fájlnak " +
                        "(a fájl mentéséhez név kell).</span>");
                    return;
                }
                callback(name);
            }, "Mentés", "", true, NAME_PLACEHOLDER);
            return;
        }

        // 2) Van neve: megtartja es felulirja? Ha nem -> uj nevet ker.
        showDialog("Mentés", "Megtartod a nevet (<b>" + esc(currentFile) +
            "</b>) és felülírod?", false, "", function (res) {
            if (res.ok) { callback(currentFile); return; }

            // "Új név": nevet ker (ures mezo).
            showDialog("Új név", "Add meg az új XML fájl nevét:",
                true, "", function (res2) {
                if (!res2.ok) return;
                const name = normXmlName(res2.value);
                if (!name) {
                    log("<span style='color:#ffcc00'>Adj nevet a fájlnak " +
                        "(a fájl mentéséhez név kell).</span>");
                    return;
                }
                callback(name);
            }, "Mentés", "", true, NAME_PLACEHOLDER);
        }, "Igen", "Új név");
    }

    // Mentes a VPS-re (scores.php?action=save).
    function saveToVps() {
        if (!score) { log("<span style='color:#ffcc00'>Nincs betöltött kotta.</span>"); return; }
        askFileName(function (name) { doSave(name); });
    }

    async function doSave(filename) {
        try {
            const r = await fetch("scores.php?action=save", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ filename: filename, content: serializeScore() })
            });
            const data = await r.json();
            if (data && data.success) {
                currentFile = data.filename;
                dirty = false;          // mentve = nincs nem mentett modositas
                // FONTOS: a mentes NEM teszi aktivva a kottat! Az aktiv-kotta
                // beallitasa KIZAROLAG a "🎼 Aktívvá tétel" gomb feladata
                // (setActiveScore). A mentes csak a fajlt irja a szerverre.
                log("<b>Mentve VPS-re:</b> " + esc(currentFile));
                await loadScoreList(false);
                const sel = document.getElementById("scoreSelect");
                if (sel) sel.value = currentFile;
                updateEditorState();    // a mentett nevre frissul
            } else {
                log("<span style='color:red'>Mentési hiba: " +
                    esc((data && data.error) || "ismeretlen") + "</span>");
            }
        } catch (e) {
            log("<span style='color:red'>Mentési hiba: " + esc(e.message) + "</span>");
        }
    }

    // Mentes a gepre (letoltes).
    function saveToPc() {
        if (!score) { log("<span style='color:#ffcc00'>Nincs betöltött kotta.</span>"); return; }
        askFileName(function (name) {
            const blob = new Blob([serializeScore()], { type: "application/xml" });
            const a = document.createElement("a");
            a.href = URL.createObjectURL(blob);
            a.download = name;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(a.href);
            dirty = false;              // mentve = nincs nem mentett modositas
            log("<b>Letöltve eszközre:</b> " + esc(name));
        });
    }

    function normXmlName(v) {
        let name = String(v || "").trim();
        if (!name) return "";
        if (!/\.xml$/i.test(name)) name += ".xml";
        return name;
    }

    // A kotta torlese (scores.php?action=delete).
    function deleteScore() {
        const sel = document.getElementById("scoreSelect");
        const name = (sel && sel.value && sel.value !== "__NEW__") ? sel.value : currentFile;
        if (!name) { log("<span style='color:#ffcc00'>Nincs kijelölt kotta.</span>"); return; }

        showDialog("Kotta törlése",
            "Biztosan törlöd a(z) <b>" + esc(name) + "</b> fájlt a szerverről?",
            false, "", async function (res) {
                if (!res.ok) return;
                try {
                    const r = await fetch("scores.php?action=delete&file=" +
                        encodeURIComponent(name) + "&t=" + Date.now());
                    let data = null;
                    try { data = await r.json(); } catch (e2) { data = null; }
                    if (data && data.success) {
                        log("<b>Törölve:</b> " + esc(name));
                        if (currentFile === name) {
                            currentFile = "";
                            score = emptyScore("Új kotta");
                            score.measures.push(emptyMeasure(0, 4, 4));
                            activeMeasure = 0;
                                            }
                        await loadScoreList(false);
                        updateEditorState();
                        renderPaper();
                    } else {
                        log("<span style='color:red'>Törlési hiba: " +
                            esc((data && data.error) || ("HTTP " + r.status)) + "</span>");
                        const extra = [];
                        if (data && data.php_user) extra.push("PHP felhasználó: " + esc(data.php_user));
                        if (data && data.mappa_irhato !== undefined) extra.push("mappa írható: " + (data.mappa_irhato ? "igen" : "NEM"));
                        if (data && data.mappa_tulajdonos) extra.push("mappa tulajdonos: " + esc(data.mappa_tulajdonos));
                        if (data && data.php_hiba) extra.push("PHP: " + esc(data.php_hiba));
                        if (extra.length) log("<span style='color:#ffcc00'>" + extra.join(" · ") + "</span>");
                    }
                } catch (e) {
                    log("<span style='color:red'>Törlési hiba: " + esc(e.message) + "</span>");
                }
            });
    }

    function resetAll() {
        showDialog("Reset", "Minden nem mentett módosítás elveszik. Folytatod?", false, "",
            async function (res) {
                if (!res.ok) return;
                undoSnapshot = null;      // a RESET az undo-t is torli
                activeMeasure = 0;
                // A reset ujratolti a fajlt a szerkeszteshez — NEM aktival.
                if (currentFile) { await loadScore(currentFile, false); }
                else { renderPaper(); }
                log("Reset kész.");
            });
    }

    // =====================================================================
    //  DOBKESZLET + PALETTA
    // =====================================================================

    // A keszletlista betoltese (drums.php) —" a paletta hangszereihez.
    // Az AKTIV keszlet betoltese (a localStorage-bol; a drums.html allitja be).
    //  FONTOS: a keszletet NEM itt valasztjuk — az a Dobkeszlet oldalon tortenik.
    //  Itt csak betoltjuk az aktiv keszletet a paletta felepitesehez.
    async function loadActiveKit() {
        try {
            const r = await fetch("drums.php?action=list&t=" + Date.now());
            const files = await r.json();

            let active = "";
            try { active = localStorage.getItem(ACTIVE_KIT_KEY) || ""; } catch (e) {}

            const target = (active && files && files.indexOf(active) !== -1)
                ? active : ((files && files.length) ? files[0] : "");
            if (target) {
                if (!active) {
                    try { localStorage.setItem(ACTIVE_KIT_KEY, target); } catch (e) {}
                }
                await loadKit(target);
            } else {
                log("<span style='color:#ffcc00'>Nincs dobkészlet a drums/ mappában.</span>");
            }
        } catch (e) {
            log("<span style='color:red'>A dobkészlet-lista nem tölthető be.</span>");
        }
        updateActiveRow();
    }

    async function loadKit(filename) {
        if (!filename) return;
        currentKit = filename;
        try {
            const r = await fetch("drums/" + filename + "?t=" + Date.now());
            if (!r.ok) {
                log("<span style='color:red'>Nem található készlet: " + esc(filename) + "</span>");
                return;
            }
            const data = await r.json();
            kitInstruments = (data && data.instruments) ? data.instruments : [];
            try { localStorage.setItem(ACTIVE_KIT_KEY, filename); } catch (e) {}
            renderPalette();
            log("<b>Dobkészlet:</b> " + esc(filename) + " (" + kitInstruments.length + " hangszer)");
        } catch (e) {
            log("<span style='color:red'>Hiba a készlet betöltésekor: " + esc(e.message) + "</span>");
        }
    }

    // A paletta kirajzolasa: a hangszerek + a SZUNET/AKCENTUS (kulon sorban).
    //  A `ref` szerint a valasztas CSAK KIVALASZT (a lerakas a kottara
    //  kattintva tortenik, a +/- mod szerint).
    function renderPalette() {
        const pal = document.getElementById("palette");
        if (!pal) return;
        pal.innerHTML = "";
        const palExtra = document.getElementById("paletteExtra");
        if (palExtra) palExtra.innerHTML = "";

        const usable = kitInstruments.filter(function (i) {
            if (!i || !i.name) return false;
            // A szunetnek nincs MIDI-je, de kell a palettara.
            if (String(i.head || "").toLowerCase() === "rest") return true;
            return i.primaryNote !== null && i.primaryNote !== undefined &&
                   i.primaryNote !== "" && !isNaN(parseInt(i.primaryNote, 10));
        });

        if (!usable.length) {
            pal.innerHTML = "<span style='color:#ffcc00'>A készlet üres vagy hibás.</span>";
            return;
        }

        // A hangszer-gombok (a szunet NEM ide kerul).
        usable.forEach(function (inst) {
            const isRest = String(inst.head || "").toLowerCase() === "rest";
            if (isRest) return;
            const midi = parseInt(inst.primaryNote, 10);

            const b = document.createElement("button");
            b.type = "button";
            b.className = "palette-btn";
            b.setAttribute("data-midi", String(midi));
            b.textContent = inst.name || ("MIDI " + midi);
            b.addEventListener("click", function () { pickInstrument(inst); });
            pal.appendChild(b);
        });

        // A SZUNET + AKCENTUS (a kulon sorban).
        if (palExtra) {
            const bRest = document.createElement("button");
            bRest.type = "button";
            bRest.className = "palette-btn palette-rest";
            bRest.setAttribute("data-midi", "rest");
            bRest.textContent = "Szünet";
            bRest.addEventListener("click", function () { pickRest(); });
            palExtra.appendChild(bRest);

            const bAcc = document.createElement("button");
            bAcc.type = "button";
            bAcc.className = "palette-btn palette-accent";
            bAcc.setAttribute("data-midi", "accent");
            bAcc.textContent = "Akcentus";
            bAcc.addEventListener("click", function () { pickAccent(); });
            palExtra.appendChild(bAcc);

            // GERENDA: a gerendazas kezi felulirasa (+/- mod szerint).
            const bBeam = document.createElement("button");
            bBeam.type = "button";
            bBeam.className = "palette-btn palette-beam";
            bBeam.setAttribute("data-midi", "beam");
            bBeam.textContent = "Gerenda";
            bBeam.addEventListener("click", function () { pickBeam(); });
            palExtra.appendChild(bBeam);
        }

        // Ha meg nincs valasztas, az elso NEM-szunet hangszert bejeloljuk
        // (de NEM rakunk le hangot - a lerakas csak kattintasra tortenik).
        if (!activeInstrument) {
            const first = usable.filter(function (i) {
                return String(i.head || "").toLowerCase() !== "rest";
            })[0];
            if (first) pickInstrument(first, true);
        }
        updateEditorUI();
    }

    // A palettan egy hangszerre kattintva: beallitja az aktiv hangszert.
    //  `silent` = true: nem ir a logba (init).
    function pickInstrument(inst, silent) {
        if (!inst) return;
        const isRest = String(inst.head || "").toLowerCase() === "rest";
        const midi = isRest ? null : parseInt(inst.primaryNote, 10);
        activeInstrument = {
            kind: isRest ? "rest" : "inst",
            midi: midi,
            name: inst.name,
            head: String(inst.head || "solid").toLowerCase(),
            step: inst.step || "",
            octave: (inst.octave === undefined) ? null : inst.octave
        };
        updateEditorUI();
        if (!silent) log("Aktív: <b>" + esc(inst.name || ("MIDI " + midi)) + "</b>");
    }

    // A SZUNET gomb: a szunetet valasztja ki.
    function pickRest() {
        activeInstrument = {
            kind: "rest", midi: null, name: "Szünet", head: "rest",
            step: "B", octave: 4
        };
        updateEditorUI();
        log("Aktív: <b>Szünet</b>");
    }

    // Az AKCENTUS gomb: nem hang, csak JELOLI a meglevo hangot.
    function pickAccent() {
        activeInstrument = {
            kind: "accent", midi: null, name: "Akcentus", head: "solid",
            step: null, octave: null
        };
        updateEditorUI();
        log("Aktív: <b>Akcentus</b> (a kottán egy meglévő hangra kattints)");
    }

    // A GERENDA gomb: nem hang, csak a GERENDAZAST irja felul a meglevo hangon.
    //  A +/- mod szerint:  + = gerenda HOZZAADASA,  - = gerenda ELVETELE.
    function pickBeam() {
        activeInstrument = {
            kind: "beam", midi: null, name: "Gerenda", head: "solid",
            step: null, octave: null
        };
        updateEditorUI();
        log("Aktív: <b>Gerenda</b> (a kottán egy hangra kattints: " +
            "＋ hozzáad / － elvesz — a Mód kapcsoló szerint)");
    }

    // =====================================================================
    //  NYILVANOS API (a HTML onclick-jeihez)
    // =====================================================================
        window.scoresLoad = function () { return loadSelected(); };
    window.scoresDelete = function () { return deleteScore(); };
    window.scoresSaveToVps = function () { return saveToVps(); };
    window.scoresSaveToPc = function () { return saveToPc(); };
    window.scoresReset = function () { return resetAll(); };
    window.scoresStepMeasure = function (d) { return stepMeasure(d); };
    window.scoresAddMeasure = function () { return addMeasure(); };
    window.scoresRemoveMeasure = function () { return removeMeasure(); };
    window.scoresSetTime = function (v) { return setTime(v); };
        window.scoresSetDur = function (v) { return setDur(v); };
    window.scoresUndo = function () { return undo(); };
    window.scoresSetActive = function () { return setActiveScore(); };
    window.scoresPickBeam = function () { return pickBeam(); };
})();
