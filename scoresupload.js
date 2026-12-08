/* scoresupload.js - KOTTA FELTOLTO oldal.

   XML (drumscore) ES MusicXML (score-partwise) betoltese (fajlvalaszto,
   drag&drop, beillesztes), elemzese (statisztika) es kirajzolasa, majd
   MENTESE a scores/ mappaba (scores.php?action=save) drumscore XML-kent.

   A kozos rajzolo a score-render.js. A kotta-kezelo (scores.html) a
   mar mentett fajlokat kezeli; ez az oldal hozza letre ujakat.*/

(function () {
    'use strict';

    const SR = window.ScoreRender;
    const NS = 'http://www.w3.org/2000/svg';

    const DIV = 24;               // 1 negyed = 24 egyseg
    const MEASURES_PER_ROW = 2;   // egy sor = 2 utem
    const TOP_DIA = 38;           // a legfelso VONAL (F5) diatonicus indexe
    const HMX_FALLBACK = 11.25;   // ha a CSS --hmx nem olvashato

    // A fejmeret/vonalkoz px-ben (a CSS --hmx-ebol, ARANYOS).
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

    let parsed = null;            // { type, score }  (az utolso sikeres parse)
    let rowStart = 0;             // a lathato sor elso uteme
    let loadName = "";            // a betoltott fajl neve (.xml-re normalizalva)

    // --- SEGEDEK -----------------------------------------------------------

    function log(msg) {
        const box = document.getElementById("log");
        if (!box) return;
        const d = document.createElement("div");
        d.innerHTML = msg;
        box.appendChild(d);
        box.scrollTop = box.scrollHeight;
    }

    function esc(v) {
        return String(v === undefined || v === null ? "" : v)
            .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
    }

    const STEP_INDEX = { C: 0, D: 1, E: 2, F: 3, G: 4, A: 5, B: 6 };

    function diatonicIndex(step, octave) {
        const s = String(step || "").toUpperCase();
        if (!(s in STEP_INDEX)) return null;
        const o = parseInt(octave, 10);
        if (isNaN(o)) return null;
        return o * 7 + STEP_INDEX[s];
    }

    // A standard dob-terkep: MIDI -> diatonicus index (mint az appban).
    const MIDI_TO_DIA = {
        42: 39, 44: 39, 46: 39, 49: 39, 51: 39, 53: 39, 55: 39, 57: 39,
        38: 35, 40: 35, 37: 35, 39: 35,
        48: 36, 50: 36, 45: 33, 47: 33, 43: 30, 41: 30,
        36: 32, 35: 32
    };

    // A FEJFORMA a MIDI-bol (ha a fajl nem jeloli explicit modon).
    //  A cintanyerok X-es fejet kapnak, a tobbi tomor.
    const MIDI_TO_HEAD = {
        42: "x", 44: "x", 46: "x",          // hi-hat (closed/pedal/open)
        49: "x", 57: "x",                   // crash 1, crash 2
        51: "x", 53: "x",                   // ride, ride bell
        52: "x", 55: "x"                    // china, splash
    };

    // Forditott: diatonicus index -> egy kozeli MIDI (fallback, ha nincs MIDI).
    const MIDI_TO_DIA_REVERSE = (function () {
        const rev = {};
        Object.keys(MIDI_TO_DIA).forEach(function (k) {
            const dia = MIDI_TO_DIA[k];
            if (rev[dia] === undefined) rev[dia] = parseInt(k, 10);
        });
        return rev;
    })();

    function midiToDiatonic(midi) {
        const d = MIDI_TO_DIA[midi];
        return (d === undefined) ? null : d;
    }

    function diaOfEvent(ev) {
        const d = diatonicIndex(ev.step, ev.octave);
        return (d !== null) ? d : midiToDiatonic(ev.midi);
    }

    function verticalStepsFromTop(diaIdx) {
        if (diaIdx === null) return 0;
        return TOP_DIA - diaIdx;
    }

    function emptyScore(title) {
        return { title: title || "", divisions: DIV, measures: [] };
    }

    function emptyMeasure(index, beats, beatType) {
        return { index: index, time: { beats: beats, beatType: beatType }, events: [] };
    }

    function makeEvent(pos, midi, dur, voice, step, octave, head, stem, beam, accent, triplet) {
        return {
            pos: pos, midi: midi, dur: dur, voice: voice || 1,
            step: step || "",
            octave: (octave === undefined || octave === null) ? null : octave,
            head: head || "solid", stem: stem || "up", beam: beam || "",
            accent: !!accent, triplet: !!triplet
        };
    }

    function sortEvents(m) {
        m.events.sort(function (a, b) {
            if (a.pos !== b.pos) return a.pos - b.pos;
            return diaOfEvent(b) - diaOfEvent(a);
        });
    }

    function diatonicToMidiFallback(dia) {
        return MIDI_TO_DIA_REVERSE[dia] || 38;
    }

    // =====================================================================
    //  PARSE: egy <note> kozos feldolgozasa
    // =====================================================================
    //
    //  A SAJAT XML-ben ATTRIBUTUMOK (pos, midi, dur, ...), a MusicXML-ben
    //  CHILD-elemek. Mindkettot tamogatjuk: eloszor az attributumot nezzuk,
    //  ha nincs, a child-elemet.
    function parseNoteCommon(nEl, ratio) {
        const isRest = !!nEl.querySelector("rest") || nEl.getAttribute("rest") === "true";

        // duration: attributum VAGY <duration> child.
        const durAttr = nEl.getAttribute("dur");
        const durEl = nEl.querySelector("duration");
        let durRaw = (durAttr !== null) ? parseFloat(durAttr)
                    : (durEl ? parseFloat(durEl.textContent) : DIV);
        if (isNaN(durRaw) || durRaw <= 0) durRaw = DIV;
        const dur = Math.max(1, Math.round(durRaw * ratio));   // normalizalas DIV-re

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
        // Ha a fajl EXPLICIT modon jelolte a fejformat (attributum VAGY child).
        const headExplicit = (headAttr !== null) || !!headEl;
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
            : (!!nEl.querySelector("notations > accentuate, notations > accent"));

        const tripletAttr = nEl.getAttribute("triplet");
        const triplet = (tripletAttr !== null)
            ? (tripletAttr === "true" || tripletAttr === "1")
            : (!!nEl.querySelector("time-modification, triplet"));

        const ev = makeEvent(
            // A `pos`-t is NORMALIZALJUK a DIV-re (mint a `dur`-t).
            (posAttr !== null) ? (parseFloat(posAttr) * ratio) : NaN,
            midi, dur, voice, step, octave, head, stem, beam, accent, triplet
        );
        // Jelzi, hogy a fejformat a fajl ADTA-e meg (ha nem, a MIDI dont).
        ev._headExplicit = headExplicit;
        return ev;
    }

    // Egy MusicXML <note> -> esemeny (a <instrument id> -> MIDI).
    function parseMusicNote(nEl, ratio, instMidi) {
        const ev = parseNoteCommon(nEl, ratio);

        // A MIDI: a <instrument id> alapjan (ha van).
        if (ev.midi === null || isNaN(ev.midi)) {
            const insEl = nEl.querySelector("instrument");
            const id = insEl ? insEl.getAttribute("id") : null;
            if (id && instMidi[id] !== undefined) ev.midi = instMidi[id];
        }
        // Ha igy sem lett MIDI, a display-step-bol becsuljuk (fallback).
        if (ev.midi === null || isNaN(ev.midi)) {
            const dia = diatonicIndex(ev.step, ev.octave);
            ev.midi = (dia !== null) ? diatonicToMidiFallback(dia) : null;
        }

        // A FEJFORMA: ha a fajl NEM jelolte explicit modon (a `notehead`
        //  child/attributum hianyzik), a MIDI-bol kovetkeztetunk
        //  (a cintanyerok X-es fejet kapnak).
        if (ev.head === "solid" && !ev._headExplicit && ev.midi !== null) {
            const h = MIDI_TO_HEAD[parseInt(ev.midi, 10)];
            if (h) ev.head = h;
        }
        return ev;
    }

    // =====================================================================
    //  PARSE: MusicXML (score-partwise)
    // =====================================================================
    //
    //  A <part-list>-bol a MIDI-szamokat szedi (instrument id ->
    //  midi-unpitched), a note-oknal a <instrument id>-t MIDI-re forditja.
    //  A <backup>/<forward> a "kurzor" mozgatasara kell (a pos szamitasahoz).
    //  A nem kello elemeket (attributes, direction, barline, print...) atugorja.
    function parseMusicXml(text) {
        const doc = new DOMParser().parseFromString(text, "application/xml");
        if (doc.querySelector("parsererror")) throw new Error("Érvénytelen MusicXML");

        const root = doc.documentElement;
        if (root.nodeName !== "score-partwise") {
            throw new Error("Nem score-partwise MusicXML");
        }

        // instrument id -> MIDI szam (a <part-list><midi-instrument>-bol).
        const instMidi = {};
        root.querySelectorAll("part-list > score-part > midi-instrument").forEach(function (mi) {
            const id = mi.getAttribute("id");
            const un = mi.querySelector("midi-unpitched");
            if (id && un) instMidi[id] = parseInt(un.textContent, 10);
        });

        const titleEl = root.querySelector("movement-title, work > work-title");
        const out = emptyScore(titleEl ? titleEl.textContent.trim() : "");

        // Dobjnal egy part van.
        const part = root.querySelector("part");
        if (!part) throw new Error("A MusicXML-ben nincs <part>.");

        let lastBeats = 4, lastBeatType = 4, lastDiv = DIV;

        part.querySelectorAll(":scope > measure").forEach(function (mEl) {
            const divEl = mEl.querySelector("attributes > divisions");
            if (divEl) lastDiv = parseFloat(divEl.textContent) || DIV;
            const beatsEl = mEl.querySelector("attributes > time > beats");
            if (beatsEl) lastBeats = parseInt(beatsEl.textContent, 10) || 4;
            const btEl = mEl.querySelector("attributes > time > beat-type");
            if (btEl) lastBeatType = parseInt(btEl.textContent, 10) || 4;

            const ratio = (lastDiv > 0) ? (DIV / lastDiv) : 1;
            const measure = emptyMeasure(out.measures.length, lastBeats, lastBeatType);

            // A "kurzor": minden note utan elore, a backup/forward mozgatja.
            let pos = 0;
            Array.prototype.slice.call(mEl.children).forEach(function (ch) {
                const tag = ch.nodeName;
                if (tag === "note") {
                    const ev = parseMusicNote(ch, ratio, instMidi);
                    if (!ev) return;
                    // Ha a note-nak volt `pos` attributuma, azt TISZTELJUK.
                    if (isNaN(ev.pos)) ev.pos = pos;
                    pos += ev.dur;
                    measure.events.push(ev);
                } else if (tag === "backup") {
                    const dEl = ch.querySelector("duration");
                    const d = dEl ? parseFloat(dEl.textContent) : 0;
                    pos -= Math.round(d * ratio);
                    if (pos < 0) pos = 0;
                } else if (tag === "forward") {
                    const dEl = ch.querySelector("duration");
                    const d = dEl ? parseFloat(dEl.textContent) : 0;
                    pos += Math.round(d * ratio);
                }
                // egyeb (attributes, direction, barline, print...) -> atugorjuk
            });

            sortEvents(measure);
            out.measures.push(measure);
        });

        if (!out.measures.length) throw new Error("A MusicXML-ben nincs ütem.");
        return out;
    }

    // =====================================================================
    //  PARSE: sajat XML (drumscore)
    // =====================================================================
    function parseDrumscore(text) {
        const doc = new DOMParser().parseFromString(text, "application/xml");
        if (doc.querySelector("parsererror")) throw new Error("Érvénytelen XML");

        const root = doc.documentElement;
        if (root.nodeName !== "drumscore") throw new Error("Nem drumscore XML");

        const titleEl = root.querySelector("info > title");
        const out = emptyScore(titleEl ? titleEl.textContent.trim() : "");

        // A teljes kotta divisions-e (a regi kottak DIV=4-gyel taroltak).
        const divEl = root.querySelector("divisions");
        const fileDiv = divEl ? (parseFloat(divEl.textContent) || DIV) : DIV;
        const ratio = (fileDiv > 0) ? (DIV / fileDiv) : 1;

        root.querySelectorAll("measure").forEach(function (mEl, mi) {
            const beatsEl = mEl.querySelector("time > beats");
            const btEl = mEl.querySelector("time > beat-type");
            const beats = beatsEl ? (parseInt(beatsEl.textContent, 10) || 4) : 4;
            const beatType = btEl ? (parseInt(btEl.textContent, 10) || 4) : 4;

            const measure = emptyMeasure(mi, beats, beatType);
            mEl.querySelectorAll("note").forEach(function (nEl) {
                const ev = parseNoteCommon(nEl, ratio);
                if (!ev) return;
                if (isNaN(ev.pos)) ev.pos = 0;
                measure.events.push(ev);
            });
            sortEvents(measure);
            out.measures.push(measure);
        });

        if (!out.measures.length) throw new Error("A drumscore XML-ben nincs ütem.");
        return out;
    }

    // =====================================================================
    //  FELISMERES + ELEMZES
    // =====================================================================

    // A szovegbol megallapitja a format es parse-olja.
    //  Visszaad: { ok, type, score, error }
    function detectAndParse(text) {
        if (!text || !String(text).trim()) {
            return { ok: false, error: "Üres a bemenet." };
        }

        // A gyoker-elem nevebol dontunk (a DOCTYPE/kommenteket atugorva).
        let rootName = "";
        try {
            const doc = new DOMParser().parseFromString(text, "application/xml");
            if (doc.querySelector("parsererror")) {
                return { ok: false, error: "Érvénytelen XML (parsererror)." };
            }
            rootName = doc.documentElement.nodeName;
        } catch (e) {
            return { ok: false, error: "Nem sikerült beolvasni: " + e.message };
        }

        try {
            if (rootName === "drumscore") {
                return { ok: true, type: "drumscore", score: parseDrumscore(text) };
            }
            if (rootName === "score-partwise") {
                return { ok: true, type: "score-partwise (MusicXML)", score: parseMusicXml(text) };
            }
            // A compressed .mxl (ZIP) - egyelore nem tamogatott.
            if (rootName === "score-timewise") {
                return { ok: false, error: "A score-timewise MusicXML nem támogatott (csak partwise)." };
            }
            return { ok: false, error: "Ismeretlen gyökér-elem: <" + rootName + ">" };
        } catch (e) {
            return { ok: false, error: e.message };
        }
    }

    // A kotta elemzese: a kerdezett statisztikak.
    //  Visszaad: { measures, events, titles[], timeSigs[], midiMin, midiMax,
    //              midiCount{}, noMidi }
    function analyze(score) {
        const res = {
            measures: score.measures.length,
            events: 0,
            timeSigs: [],
            midiMin: null,
            midiMax: null,
            midiCount: {},     // midi -> hanyszor
            noMidi: 0          // hany hangnak nincs MIDI-je
        };

        score.measures.forEach(function (m) {
            const ts = m.time.beats + "/" + m.time.beatType;
            if (res.timeSigs.indexOf(ts) < 0) res.timeSigs.push(ts);

            m.events.forEach(function (ev) {
                if (ev.head === "rest") return;    // a szunet nem hang
                res.events++;
                if (ev.midi === null || ev.midi === undefined || isNaN(ev.midi)) {
                    res.noMidi++;
                    return;
                }
                const mi = parseInt(ev.midi, 10);
                if (res.midiMin === null || mi < res.midiMin) res.midiMin = mi;
                if (res.midiMax === null || mi > res.midiMax) res.midiMax = mi;
                res.midiCount[mi] = (res.midiCount[mi] || 0) + 1;
            });
        });

        return res;
    }

    // =====================================================================
    //  RAJZOLAS  (2 utem / sor, mint a scores-ban)
    // =====================================================================

    const MEASURE_PX = 420;             // egy utem szelessege a viewBox-ban
    const LEFT_RATIO = 0.16;            // a bal sav aranya
    const PAD_RATIO = 0.04;             // a hangok margoja az utemen belul
    const INNER_RATIO = 1 - 2 * PAD_RATIO;

    // A sor jelzoje: "1.-2./20" vagy "1./20" vagy "-/0".
    function updateIndicator() {
        const ind = document.getElementById("rowIndicator");
        const total = parsed ? parsed.score.measures.length : 0;
        if (!ind) return;
        if (!total) { ind.textContent = "-/0"; return; }
        const a = rowStart + 1;
        const b = Math.min(rowStart + MEASURES_PER_ROW, total);
        ind.textContent = (a === b ? (a + ".") : (a + ".-" + b + ".")) + "/" + total;

        const prev = document.getElementById("btnPrev");
        const next = document.getElementById("btnNext");
        if (prev) prev.disabled = (rowStart <= 0);
        if (next) next.disabled = (rowStart + MEASURES_PER_ROW >= total);
    }

    // Egy URES utem (a vonalrendszer megjelenitesehez, ha nincs betoltve).
    function emptyRowMeasures() {
        return [
            emptyMeasure(0, 4, 4),
            emptyMeasure(1, 4, 4)
        ];
    }

    function render() {
        const canvas = document.getElementById("canvas");
        if (!canvas) return;
        canvas.innerHTML = "";
        updateIndicator();

        // Ha nincs betoltott kotta: URES vonalrendszer (2 ures utem).
        const score = (parsed && parsed.score && parsed.score.measures.length)
            ? parsed.score
            : { title: "", measures: emptyRowMeasures() };

        const hmx = hmxPx();                    // ARANYOS (a CSS --hmx-bol)
        const halfGap = hmx / 2;
        const staffTopPx = hmx * SR.STAFF_TOP_RATIO;

        function topOf(step) { return staffTopPx + step * halfGap; }
        const topPx = topOf(0);
        const bottomPx = topOf(2 * (SR.STAFF_LINES - 1));

        const leftW = MEASURE_PX * LEFT_RATIO;
        const rowPx = leftW + MEASURES_PER_ROW * MEASURE_PX;
        const H = Math.round(hmx * (SR.STAFF_TOP_RATIO + SR.STAFF_BOTTOM_RATIO) +
                             2 * (SR.STAFF_LINES - 1) * halfGap);

        const svg = document.createElementNS(NS, "svg");
        svg.setAttribute("viewBox", "0 0 " + rowPx + " " + H);
        svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
        svg.style.width = "100%";
        svg.style.maxWidth = rowPx + "px";
        svg.style.height = "auto";
        svg.style.display = "block";
        svg.style.margin = "0 auto";
        svg.style.background = "#fff";

        // A KOTTA-VONALAK: 5 fekete + 5 feher fent + 1 feher lent.
        SR.lineYs(topOf, hmx).forEach(function (y) {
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

        // Az utemvonalak + a BAL SAV eleje (a kotta kerete).
        for (let k = 0; k <= MEASURES_PER_ROW; k++) {
            const x = (k === 0) ? 0 : (leftW + k * MEASURE_PX);
            const bl = document.createElementNS(NS, "line");
            bl.setAttribute("x1", x); bl.setAttribute("x2", x);
            bl.setAttribute("y1", topPx); bl.setAttribute("y2", bottomPx);
            bl.setAttribute("stroke", "#000");
            bl.setAttribute("stroke-width", 2);
            svg.appendChild(bl);
        }

        // Az UTEMUTATO a bal savban (a sor ELSO utemebol).
        const m0 = score.measures[rowStart];
        if (m0 && m0.time) {
            [String(m0.time.beats), String(m0.time.beatType)].forEach(function (s, i) {
                const el = document.createElementNS(NS, "text");
                el.setAttribute("x", leftW / 2);
                el.setAttribute("y", topOf(i === 0 ? 2 : 6));
                el.setAttribute("text-anchor", "middle");
                el.setAttribute("font-size", hmx * 1.5);
                el.setAttribute("font-weight", "bold");
                el.setAttribute("fill", "#000");
                el.textContent = s;
                svg.appendChild(el);
            });
        }

        // Az UTEMSZAMOK (csak a paratlanok, mint a scores-ban).
        for (let k = 0; k < MEASURES_PER_ROW; k++) {
            const mIdx = rowStart + k;
            if (mIdx >= score.measures.length) break;
            const num = mIdx + 1;
            if (num % 2 === 0) continue;
            const t = document.createElementNS(NS, "text");
            t.setAttribute("x", leftW * 0.75);
            t.setAttribute("y", topPx - hmx * 0.9);
            t.setAttribute("text-anchor", "middle");
            t.setAttribute("font-size", hmx * 1.2);
            t.setAttribute("font-weight", "bold");
            t.setAttribute("fill", "#000");
            t.textContent = String(num);
            svg.appendChild(t);
        }

        // Az utemek tartalma.
        for (let k = 0; k < MEASURES_PER_ROW; k++) {
            const m = score.measures[rowStart + k];
            if (!m) continue;
            drawMeasureEvents(svg, m, leftW + k * MEASURE_PX, topOf, hmx);
        }

        canvas.appendChild(svg);
    }

    // Egy utem esemenyeinek kirajzolasa (a kozos score-render.js-sel).
    function drawMeasureEvents(svg, m, x0, topOf, hmx) {
        const units = m.time.beats * (DIV * 4 / m.time.beatType);
        const posToX = function (pos) {
            return x0 + MEASURE_PX * PAD_RATIO +
                   (units > 0 ? pos / units : 0) * MEASURE_PX * INNER_RATIO;
        };

        // A hangokhoz hozzairjuk a fuggoleges lepest + a `beam` mezot.
        m.events.forEach(function (ev) {
            ev.stepFromTop = verticalStepsFromTop(diaOfEvent(ev));
        });
        SR.applyBeams(m.events, DIV);

        const beamH = SR.beamThickness(hmx);

        // A GERENDAK eloszor (a fejek/szarak alatt legyenek).
        SR.drawBeams(svg, m.events, posToX, topOf, hmx, DIV);

        // Egy pos-on EGY szar + a fejek.
        groupByPos(m.events).forEach(function (g) {
            const x = posToX(g.pos);
            SR.drawGroupStem(svg, { events: g.events, pos: g.pos }, x,
                             topOf, hmx, beamH, m.events, g.pos, DIV);
            g.events.forEach(function (ev) {
                if (ev.head === "rest") {
                    SR.drawRest(svg, x, topOf(ev.stepFromTop), hmx, ev.dur, DIV);
                } else {
                    SR.drawNoteHead(svg, ev, x, topOf, hmx, beamH);
                }
            });
        });
    }

    // Az esemenyek csoportositasa pos szerint.
    function groupByPos(events) {
        const out = [];
        (events || []).forEach(function (ev) {
            const last = out[out.length - 1];
            if (last && last.pos === ev.pos) last.events.push(ev);
            else out.push({ pos: ev.pos, events: [ev] });
        });
        return out;
    }

    // =====================================================================
    //  STATISZTIKA KIIRASA
    // =====================================================================

    function showResult(info) {
        const box = document.getElementById("resultBox");
        if (!box) return;

        if (!info.ok) {
            box.innerHTML = "<div class='err'>✖ " + esc(info.error) + "</div>";
            return;
        }

        const s = info.score;
        const a = info.analyze;
        const rows = [];

        rows.push(["Formátum", esc(info.type)]);
        rows.push(["Cím", esc(s.title || "(nincs)")]);
        rows.push(["Ütemek", a.measures + " db"]);
        rows.push(["Ütemmutatók", esc(a.timeSigs.join(", ") || "-")]);
        rows.push(["Hangok", a.events + " db"]);
        rows.push(["MIDI-tartomány",
            (a.midiMin === null) ? "-" : (a.midiMin + " … " + a.midiMax +
                "  (" + Object.keys(a.midiCount).length + " féle)")]);
        if (a.noMidi > 0) {
            rows.push(["⚠ Hiányzó MIDI", "<span class='warn'>" + a.noMidi + " db</span>"]);
        } else {
            rows.push(["Hiányzó MIDI", "nincs"]);
        }

        let html = "<div class='ok'>✔ Sikeres feldolgozás</div><table>";
        rows.forEach(function (r) {
            html += "<tr><td>" + esc(r[0]) + ":</td><td>" + r[1] + "</td></tr>";
        });
        html += "</table>";

        // A MIDI-eloszlas reszletei (melyik hangszin hanyszor).
        const keys = Object.keys(a.midiCount).sort(function (x, y) { return x - y; });
        if (keys.length) {
            html += "<div style='margin-top:8px'>MIDI-eloszlás: " +
                keys.map(function (k) {
                    return "<b>" + k + "</b>×" + a.midiCount[k];
                }).join(", ") + "</div>";
        }

        box.innerHTML = html;
    }

    // =====================================================================
    //  SERIALIZE (a modell -> drumscore XML) — a MENTESHEZ
    // =====================================================================
    //  A kimenet PONTOSAN az a sema, amit az index.js parse-ol:
    //   - <divisions> (DIV) es <time> MINDEN utemben
    //   - <note>: pos, midi, dur, voice, stem, notehead, (beam), (triplet)
    //   - <unpitched> MINDIG kiirva
    //  A `beam` a KOZOS SR.computeBeams-bol jon (ugyanaz, mint a rajzolat).

    function escXml(v) {
        return String(v === undefined || v === null ? "" : v)
            .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;");
    }

    function fmtNum(n) {
        const v = Number(n);
        if (!isFinite(v)) return "0";
        return (Math.round(v * 1000) / 1000).toString();
    }

    function diatonicToStepOctave(dia) {
        const names = ["C", "D", "E", "F", "G", "A", "B"];
        const d = parseInt(dia, 10);
        return { step: names[((d % 7) + 7) % 7], octave: Math.floor(d / 7) };
    }

    function serializeScore(score) {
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

            const beams = SR.computeBeams(m.events, DIV);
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
                    const bm = beams[ev.pos + "|" + ev.midi];
                    if (bm) attrs += ' beam="' + bm + '"';
                    if (ev.accent) attrs += ' accent="true"';
                }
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
    //  BEVITEL
    // =====================================================================

    // A szoveg feldolgozasa (fajlbol VAGY a textareabol).
    //  `srcName`: a betoltott fajl neve (beillesztesnel ures) — ebbol lesz
    //  a mentesi nev (normalizalva .xml-re).
    function process(text, source, srcName) {
        const info = detectAndParse(text);
        if (info.ok) info.analyze = analyze(info.score);

        parsed = info.ok ? { type: info.type, score: info.score } : null;
        loadName = (info.ok && srcName) ? normXmlName(srcName) : "";
        rowStart = 0;

        showResult(info);
        render();

        if (info.ok) {
            const a = info.analyze;
            log("<b>Sikeres betöltés</b> (" + esc(source) + "): " + esc(info.type) +
                " — " + a.measures + " ütem, " + a.events + " hang");
            if (a.noMidi > 0) {
                log("<span style='color:#ffcc00'>⚠ " + a.noMidi +
                    " hangnak nincs MIDI-je (a megjelenítés a helyükből becsli).</span>");
            }
        } else {
            log("<span style='color:red'>✖ " + esc(info.error) + "</span>");
        }
    }

    function processPaste() {
        const ta = document.getElementById("pasteArea");
        if (!ta || !ta.value.trim()) {
            log("<span style='color:#ffcc00'>A beillesztő mező üres.</span>");
            return;
        }
        process(ta.value, "beillesztés", "");
    }

    function readFile(file) {
        if (!file) return;
        const fr = new FileReader();
        fr.onload = function () { process(String(fr.result), file.name, file.name); };
        fr.onerror = function () { log("<span style='color:red'>Fájlolvasási hiba.</span>"); };
        fr.readAsText(file);
    }

    function clearAll() {
        parsed = null;
        loadName = "";
        rowStart = 0;
        const ta = document.getElementById("pasteArea");
        if (ta) ta.value = "";
        const fi = document.getElementById("fileInput");
        if (fi) fi.value = "";
        const rb = document.getElementById("resultBox");
        if (rb) rb.innerHTML = "";
        render();
        log("Törölve.");
    }

    // =====================================================================
    //  MENTES a scores/ mappaba (scores.php?action=save)
    // =====================================================================

    // A nev: a kiterjesztest .xml-re normalizaljuk (nem duplazodik).
    function normXmlName(v) {
        let name = String(v || "").trim();
        if (!name) return "";
        name = name.replace(/\.(musicxml|mxl|xml)$/i, "");
        return name + ".xml";
    }

    // A beviteli mezo helyettesito szovege (placeholder), ha nincs nev.
    const NAME_PLACEHOLDER = "(adj nevet)";

    // Sajat parbeszed (a scores-hoz hasonlo: yesLabel/noLabel/hideNo/placeholder).
    function showDialog(title, text, withInput, defaultInput, cb, yesLabel, noLabel, hideNo, placeholder) {
        const overlay = document.getElementById("scoresDialog");
        const input = document.getElementById("dialogInput");
        if (!overlay || !input) { if (cb) cb({ ok: false, value: "" }); return; }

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
        if (withInput) setTimeout(function () { input.focus(); input.select(); }, 30);
    }

    // A fajlnev megkerdezese (a scores logikaja).
    //  A feltolto oldalon a betoltott fajlnak MAR van neve (loadName).
    function askFileName(callback) {
        // 1) Ha nincs nev (beillesztessel jott): nevet kell adni.
        if (!loadName) {
            showDialog("Mentés", "Add meg a mentendő XML fájl nevét:",
                true, "", function (res) {
                if (!res.ok) return;
                const name = normXmlName(res.value);
                if (!name) {
                    log("<span style='color:#ffcc00'>Adj nevet a fájlnak " +
                        "(a mentéshez név kell).</span>");
                    return;
                }
                callback(name);
            }, "Mentés", "", true, NAME_PLACEHOLDER);
            return;
        }

        // 2) Van neve: megtartja es felulirja? Ha nem -> uj nevet ker.
        showDialog("Mentés", "Megtartod a nevet (<b>" + esc(loadName) +
            "</b>) és felülírod?", false, "", function (res) {
            if (res.ok) { callback(loadName); return; }

            // "Új név": nevet ker (ures mezo).
            showDialog("Új név", "Add meg az új XML fájl nevét:",
                true, "", function (res2) {
                if (!res2.ok) return;
                const name = normXmlName(res2.value);
                if (!name) {
                    log("<span style='color:#ffcc00'>Adj nevet a fájlnak " +
                        "(a mentéshez név kell).</span>");
                    return;
                }
                callback(name);
            }, "Mentés", "", true, NAME_PLACEHOLDER);
        }, "Igen", "Új név");
    }

    function doSaveVps(filename) {
        const content = serializeScore(parsed.score);
        fetch("scores.php?action=save", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ filename: filename, content: content })
        }).then(function (r) { return r.json(); }).then(function (data) {
            if (data && data.success) {
                log("<b>Mentve:</b> scores/" + esc(data.filename));
            } else {
                log("<span style='color:red'>Mentési hiba: " +
                    esc((data && data.error) || "ismeretlen") + "</span>");
            }
        }).catch(function (e) {
            log("<span style='color:red'>Hálózati hiba: " + esc(e.message) + "</span>");
        });
    }

    function saveToList() {
        if (!parsed || !parsed.score) {
            log("<span style='color:#ffcc00'>Nincs betöltött kotta.</span>");
            return;
        }
        askFileName(doSaveVps);
    }

    // =====================================================================
    //  INDULAS
    // =====================================================================

    window.addEventListener("DOMContentLoaded", function () {
        const fi = document.getElementById("fileInput");
        if (fi) fi.addEventListener("change", function () {
            if (this.files && this.files.length) readFile(this.files[0]);
        });

        const pb = document.getElementById("parseBtn");
        if (pb) pb.addEventListener("click", processPaste);

        // Drag & drop.
        const dz = document.getElementById("dropZone");
        if (dz) {
            ["dragenter", "dragover"].forEach(function (ev) {
                dz.addEventListener(ev, function (e) {
                    e.preventDefault();
                    dz.classList.add("over");
                });
            });
            ["dragleave", "drop"].forEach(function (ev) {
                dz.addEventListener(ev, function (e) {
                    e.preventDefault();
                    dz.classList.remove("over");
                });
            });
            dz.addEventListener("drop", function (e) {
                if (e.dataTransfer && e.dataTransfer.files.length) {
                    readFile(e.dataTransfer.files[0]);
                }
            });
        }

        // Lapozo.
        const bp = document.getElementById("btnPrev");
        const bn = document.getElementById("btnNext");
        if (bp) bp.addEventListener("click", function () {
            if (rowStart > 0) { rowStart -= MEASURES_PER_ROW; render(); }
        });
        if (bn) bn.addEventListener("click", function () {
            const total = parsed ? parsed.score.measures.length : 0;
            if (rowStart + MEASURES_PER_ROW < total) {
                rowStart += MEASURES_PER_ROW;
                render();
            }
        });

        // Mentes a listaba.
        const sb = document.getElementById("saveBtn");
        if (sb) sb.addEventListener("click", saveToList);

        const cb = document.getElementById("clearBtn");
        if (cb) cb.addEventListener("click", clearAll);

        render();
        log("Kész. Válassz fájlt, húzd ide, vagy illeszd be az XML-t.");
    });

})();
