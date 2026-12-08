/* score-render.js — KOZOS kotta-rajzolo (index.js ES scores.js).

   A KINÉZET EGYETLEN forrasa: a fejek, a szarak, a gerendak, a "3" jel,
   az akcentus es a szunet. Minden meret a --hmx-bol szamol (aranytarto).

   A HÍVÓ adja a bemenetet:
     - events[]   : a hangok (pos, dur, midi, step, octave, head, triplet, accent)
     - posToX(pos): a vizszintes lekepezes (a hivo sajat meretaranya)
     - topOf(step): a fuggoleges lekepezes (a hivo sajat staff-ja)
     - hmx        : a fejmeret/vonalkoz px-ben
     - DIV        : a felbontas (1 negyed = DIV egyseg)

   A `beam` attributumot NEM olvassuk: a computeBeams() SZAMOLJA
   (a dur + a szelet alapjan) — igy a gyakorlo es a szerkeszto UGYANAZT latja. */

(function (global) {
    "use strict";

    const NS = "http://www.w3.org/2000/svg";

    // --- KONSTANSOK (a --hmx aranyaban) -------------------------------------
    // A GERENDA / ZASZLO szintje: a 9. VONALKOZ KOZEPE (FIX).
    //  = topOf(0) - 3.5*hmx. Soha nem mozdul (a hangok magassagatol fuggetlen).
    const BEAM_MID_RATIO = 3.5;
    const BEAM_H_RATIO = 0.45;          // a gerenda vastagsaga
    const BEAM_H_MIN = 2.5;             // a gerenda minimalis vastagsaga (px)
    const BEAM_GAP_RATIO = 0.5;         // a gerendak kozti res (beamH * 0.5)
    const HEAD_W_RATIO = 0.62;          // a fej fel-szelessege
    const HEAD_H_RATIO = 0.46;          // a fej fel-magassaga
    const HEAD_HALF_W = 1.3;            // a szar x-eltolasa (a fej szelessege)
    // A felso FEKETE vonal y-ja (hmx). Felette 6 vonalkoz van:
    //   5. vonalkoz (a fekete vonalak kozott)
    //   6-7. vonalkoz (hangok)
    //   8. vonalkoz (URES)
    //   9. vonalkoz (GERENDA / ZASZLO)
    //   10. vonalkoz (TRIOLA "3" + AKCENTUS)
    //  + 1 hmx tartalek a legfelso feher vonal felett (utemszamok).
    //  => a viewBox teteje = topOf(0) - 6*hmx.
    const STAFF_TOP_RATIO = 6.0;
    // A legalso fekete vonal ALATT: 1 vonalkoz (a legalso feher vonal) + 1 tartalek.
    const STAFF_BOTTOM_RATIO = 2.0;
    // A KOTTA-VONALAK: 5 lathato (fekete) + 5 feher fent + 1 feher lent
    //  = 11 vonal = 10 VONALKOZ. A feher vonalak LATHATATLANOK (feher,
    //  legalso retegben), de a poziciokhoz KELLENEK (elmeleti vonalak).
    const STAFF_LINES = 5;              // a lathato (fekete) vonalak
    const WHITE_TOP = 5;                // feher vonalak a legfelso fekete FOLOTT
    const WHITE_BOTTOM = 1;             // feher vonal a legalso fekete ALATT
    const TRIOLET_FONT = 1.1;           // a "3" betumeret
    const TRIOLET_Y = 0.5;              // a "3" y-eltolasa a gerenda folott
    const ACCENT_FONT = 1.4;            // az akcentus betumeret
    const ACCENT_Y = 0.4;               // az akcentus y-eltolasa
    // Az AKCENTUS helye: a 10. VONALKOZ KOZEPE (FIX) = topOf(0) - 4.5*hmx.
    const ACCENT_RATIO = 4.5;
    // A TRIOLA-OSSZEKOTO vonal helye: a 10. VONALKOZ ALJAN = topOf(0) - 4*hmx.
    const TRIPLET_LINE_RATIO = 4.0;
    const FLAG_STEP = 0.8;              // a tovabbi zaszlok eltolasa (a zaszlo-magassag szorzoja)
    const FLAG_SCALE = 1.3;             // a zaszlo merete (hmx szorzo)

    // --- A BEAM SZAMITASA (a dur + a SZELET alapjan) ------------------------
    //
    //  A NEGYED (DIV egyseg) = egy SZELET. A csoport a szelen BELUL van.
    //  A `beam` attributumot NEM olvassuk be — HELYETTE ezt hasznaljuk.
    //
    //  Egy szeleten belul (pos szerint):
    //    - negyed (dur = DIV)      -> nincs beam
    //    - nyolcad (dur = DIV/2)   -> 2-esével: begin, end
    //    - TRIOLA (triplet)        -> 3-asával: begin, continue, end
    //    - tizenhatod (dur = DIV/4)-> 4-esével: begin, continue, continue, end
    //
    //  A SZUNET kimarad a csoportbol (nem kap beam-et), de a csoportot
    //  NEM szakitja meg (a testverek osszekapcsolodnak).
    //
    //  Visszaad: { "pos|midi": "begin"|"continue"|"end" }
    //
    //  `manualMap` (opcionalis): { "pos|midi": "none" | "force" } — a KÉZI
    //  gerenda-feluliras. Jelentese:
    //    "none"  = EBBOL a pozíciobol NEM lesz gerenda (kimarad a csoportbol),
    //              DE a csoportot NEM szakitja meg (mint a szunet) -> a
    //              testverek osszekapcsolodnak. Ezzel eltuntethető a rossz
    //              automatikus gerenda.
    //    "force" = EZ a pozíció BEKERUL a csoportba, akkor is, ha a dur/szelet
    //              alapján kimaradna -> gerenda lesz belőle.
    function computeBeams(events, DIV, manualMap) {
        const manual = manualMap || {};
        const map = {};
        const bySector = {};

        // Egy esemeny KÉZI jelölése (a legelső találat alapján).
        function manualOf(ev) {
            const m = manual[ev.pos + "|" + ev.midi];
            return (m === "none" || m === "force") ? m : null;
        }
        // Egy pozíció KÉZI jelölése (a pozíció bármelyik hangja alapján).
        function manualOfPos(pos, list) {
            let out = null;
            list.forEach(function (ev) {
                const m = manualOf(ev);
                if (m === "force") out = "force";
                else if (m === "none" && out === null) out = "none";
            });
            return out;
        }

        // A NEM-szunet, NEM-negyed hangok, NEGYEDENKENT (SZELET = DIV).
        events.forEach(function (ev) {
            if (ev.head === "rest") return;            // a szunet nem kap beam-et
            const man = manualOf(ev);
            // A KÉZI "force" a negyedekre is gerendát ad; a "none" kimarad.
            if (man !== "force" && ev.dur >= DIV) return;   // a negyed sem
            const si = Math.floor(ev.pos / DIV);       // a szel indexe
            if (!bySector[si]) bySector[si] = {};
            const key = String(ev.pos);
            if (!bySector[si][key]) bySector[si][key] = [];
            bySector[si][key].push(ev);
        });

        Object.keys(bySector).forEach(function (si) {
            const sector = bySector[si];
            // A FOGLALT POZICIOK (egyediek), pozicio szerint.
            const allPos = Object.keys(sector)
                .map(function (p) { return parseInt(p, 10); })
                .sort(function (a, b) { return a - b; });

            // A KÉZI "none" pozíciók KIMARADNAK a csoportosításból — DE a
            // csoportot NEM szakítják meg (mint a szunet): a többi pozíció
            // továbbra is egy csoportba kerül. Ezzel tüntethető el a rossz
            // automatikus gerenda anélkül, hogy a szomszédok szétesnének.
            const posList = allPos.filter(function (p) {
                return manualOfPos(p, sector[String(p)]) !== "none";
            });

            if (posList.length < 2) return;            // 1 pozicio: nincs csoport

            // A csoport merete a hosszbol (a csoport osszes hangjabol a min).
            let minDur = DIV;
            posList.forEach(function (p) {
                sector[String(p)].forEach(function (ev) {
                    if (ev.dur < minDur) minDur = ev.dur;
                });
            });

            // A TRIOLA-poziciok (a foglalt poziciok kozul).
            const tripletPos = posList.filter(function (p) {
                return sector[String(p)].some(function (ev) { return ev.triplet; });
            });
            // VALODI TRIOLACSOPORT: legalabb 3 triola-pozicio.
            //  1-2 triola-pozicio eseten NINCS triolacsoport: a triolak
            //  OSSZEKOTO vonalat kapnak (a `drawTripletConnectors` rajzolja),
            //  es a tobbi hang a szokasos (nyolcad/16od) csoportositas szerint
            //  megy. Igy nem lesz gerenda + osszekoto egyszerre.
            const isTripletGroup = (tripletPos.length >= 3);

            let groupSize;
            if (isTripletGroup) {
                groupSize = 3;
            } else if (tripletPos.length > 0) {
                // Van ugyan triola, de nem teljes csoport: a triola-poziciok
                //  NEM kapnak gerendat (osszekoto lesz), a tobbi pozicio a
                //  sajat hossza szerint csoportosul.
                const others = posList.filter(function (p) {
                    return tripletPos.indexOf(p) < 0;
                });
                if (others.length < 2) return;      // nincs mit osszekotni
                let oMin = DIV;
                others.forEach(function (p) {
                    sector[String(p)].forEach(function (ev) {
                        if (ev.dur < oMin) oMin = ev.dur;
                    });
                });
                groupSize = (oMin <= DIV / 4) ? 4 : 2;
                for (let i = 0; i < others.length; i += groupSize) {
                    const grp = others.slice(i, i + groupSize);
                    if (grp.length < 2) continue;
                    grp.forEach(function (p, k) {
                        let b;
                        if (k === 0) b = "begin";
                        else if (k === grp.length - 1) b = "end";
                        else b = "continue";
                        sector[String(p)].forEach(function (ev) {
                            map[ev.pos + "|" + ev.midi] = b;
                        });
                    });
                }
                return;
            } else {
                groupSize = (minDur <= DIV / 4) ? 4 : 2;
            }

            // A csoportositas a POZICIOK alapjan.
            for (let i = 0; i < posList.length; i += groupSize) {
                const grp = posList.slice(i, i + groupSize);
                if (grp.length < 2) continue;          // egyedul maradt: nincs beam
                grp.forEach(function (p, k) {
                    let b;
                    if (k === 0) b = "begin";
                    else if (k === grp.length - 1) b = "end";
                    else b = "continue";
                    // A pozicio MINDEN hangja ugyanazt a `beam`-et kapja.
                    sector[String(p)].forEach(function (ev) {
                        map[ev.pos + "|" + ev.midi] = b;
                    });
                });
            }
        });

        // A KÉZI "force" pozíciók: a szomszédjaival EGY gerendába vonjuk —
        //  a SZEKTORHATÁRON ÁTNYÚLVA is (pl. 2 db 2/8 csoport -> 1 db 4/8).
        //  A csoportosítás GLOBÁLIS: az összes "force" pozíció együtt mozog,
        //  és a köztük lévő pozíciók is bekerülnek (a "none" kivételével).
        const hasManual = Object.keys(manual).length > 0;
        if (hasManual) {
            // A "none" pozíciók halmaza (gyors kereséshez).
            const noneSet = {};
            Object.keys(manual).forEach(function (key) {
                if (manual[key] === "none") noneSet[parseFloat(key.split("|")[0])] = true;
            });
            // A "force" pozíciók (globális, pozíció szerint).
            const forceSet = {};
            const forceList = [];
            Object.keys(manual).forEach(function (key) {
                if (manual[key] !== "force") return;
                const p = parseFloat(key.split("|")[0]);
                if (!forceSet[p]) { forceSet[p] = true; forceList.push(p); }
            });
            forceList.sort(function (a, b) { return a - b; });

            // Az összes pozíció (a szunetek nelkul), pozicio szerint.
            const posSet = {};
            events.forEach(function (ev) {
                if (ev.head === "rest") return;
                posSet[ev.pos] = true;
            });
            // A "none" pozíciók KIHAGYVA a láncból.
            const chain = Object.keys(posSet)
                .map(function (p) { return parseFloat(p); })
                .filter(function (p) { return !noneSet[p]; })
                .sort(function (a, b) { return a - b; });

            if (forceList.length && chain.length >= 2) {
                // A force-ok összefűzik a szomszédos CSOPORTOKAT.
                //  Az alap-csoportosítás MÁR a `map`-ben van (efölött futunk):
                //  egy `begin`..`end` szakasz = egy csoport. A `force` célja:
                //  a szomszédos csoportokat EGY szakasszá fűzni.
                //  Ezért a force-tól BALRA a csoport `begin`-jéig, JOBBRA a
                //  csoport `end`-jéig megyünk — a `begin`..`end` párt kitöltve.
                //  A `map` kulcsa "pos|midi", ezert pozíció szerinti gyors
                //  kereséshez elore epítünk egy "pos -> beam" terkepet.
                const beamOfPos = {};
                events.forEach(function (ev) {
                    if (ev.head === "rest") return;
                    const b = map[ev.pos + "|" + ev.midi];
                    if (b && !beamOfPos[ev.pos]) beamOfPos[ev.pos] = b;
                });

                const covered = {};
                forceList.forEach(function (pos) {
                    if (!posSet[pos] || noneSet[pos]) return;
                    const idx = chain.indexOf(pos);
                    if (idx < 0) return;

                    // A force-ok összefüggő lánca (a szomszédos force-ok együtt).
                    let a = idx, b = idx;
                    while (a > 0 && forceSet[chain[a - 1]]) a--;
                    while (b < chain.length - 1 && forceSet[chain[b + 1]]) b++;

                    // BALRA: a szomszédos csoport `begin`-jéig.
                    let aExt = a;
                    if (a === idx && idx > 0) {
                        let j = idx - 1;
                        // Amíg `continue`/`end` (azonos csoport), addig balra.
                        while (j > 0 && beamOfPos[chain[j]] !== "begin") j--;
                        aExt = j;
                    }
                    // JOBBRA: a szomszédos csoport `end`-jéig.
                    let bExt = b;
                    if (b === idx && idx < chain.length - 1) {
                        let j = idx + 1;
                        // Ha a jobb szomszéd egy ÚJ csoport `begin`-je, akkor
                        //  annak a csoportnak a VÉGÉIG (az `end`-jéig) megyünk.
                        if (beamOfPos[chain[j]] === "begin") {
                            while (j < chain.length - 1 && beamOfPos[chain[j]] !== "end") j++;
                        }
                        bExt = j;
                    }

                    // A tartomány begin..continue..end (a szektortól FÜGGETLENÜL).
                    for (let i = aExt; i <= bExt; i++) {
                        const p = chain[i];
                        if (covered[p]) continue;
                        covered[p] = true;
                        let v;
                        if (i === aExt) v = "begin";
                        else if (i === bExt) v = "end";
                        else v = "continue";
                        events.forEach(function (ev) {
                            if (ev.pos !== p || ev.head === "rest") return;
                            if (noneSet[ev.pos]) return;
                            map[ev.pos + "|" + ev.midi] = v;
                        });
                    }
                });
            }
        }

        // IDEIGLENES DIAGNOSZTIKA (a Gerenda funkcio hibakeresesehez).
        if (global.__BEAM_DEBUG) {
            try {
                console.log("[computeBeams] manual=", JSON.stringify(manual),
                            "map=", JSON.stringify(map));
            } catch (e) {}
        }

        return map;
    }

    // A hangokhoz HOZZAIRJA a beam mezot (a computeBeams alapjan).
    //  `manualMap` (opcionalis): { "pos|midi": "none" | "force" }.
    //  A KÉZI "none" eseten a hang NEM kap gerendát ("" -> zászló lesz).
    function applyBeams(events, DIV, manualMap) {
        const manual = manualMap || {};
        const map = computeBeams(events, DIV, manual);
        events.forEach(function (ev) {
            const key = ev.pos + "|" + ev.midi;
            if (manual[key] === "none") {
                ev.beam = "";                     // kézzel eltávolítva -> zászló
            } else {
                ev.beam = map[key] || "";
            }
        });
        return events;
    }

    // --- RAJZOLOK -----------------------------------------------------------

    // Egy oszlop (pos) KOZOS szara: a pozicio LEGALSO leutesetol a GERENDA
    // magassagaig. A szar TETEJE a gerenda szintje (az mindig ugyanott van),
    // a szar ALJAA a legalso leutes — igy a szar HOSSZA valtozik.
    //  A hivo adja:
    //    group.events[].stepFromTop  (a fuggoleges lepes)
    //    events, pos, DIV            (a csoport gerenda-magassaganak kiszamolasa)
    function drawGroupStem(svg, group, x, topOf, hmx, beamH, events, pos, DIV) {
        const withStem = group.events.filter(function (ev) {
            return ev.head !== "rest";
        });
        if (!withStem.length) return;

        const halfWidth = (hmx * HEAD_HALF_W) / 2;

        // A szar ALJAA: az oszlop legalso leutese.
        let bottomMid = null;
        withStem.forEach(function (ev) {
            const mid = topOf(ev.stepFromTop);
            if (bottomMid === null || mid > bottomMid) bottomMid = mid;
        });

        // A szar TETEJE: a FIX gerenda-szint (a csoport gerendaszama szerint).
        //  Ha nincs csoport (negyed / maganyos): 1 gerenda szintje (beamY(1)).
        const by = beamYFor(events, pos, topOf, hmx, DIV);
        const stemTop = ((by === null) ? beamY(topOf, hmx, 1) : by);
        const stemBottom = bottomMid;
        if (stemBottom <= stemTop) return;

        const ln = document.createElementNS(NS, "line");
        ln.setAttribute("x1", x + halfWidth);
        ln.setAttribute("x2", x + halfWidth);
        ln.setAttribute("y1", stemTop);
        ln.setAttribute("y2", stemBottom);
        ln.setAttribute("stroke", "#000");
        ln.setAttribute("stroke-width", Math.max(1, hmx * 0.12));
        svg.appendChild(ln);
    }

    // A GERENDA SZINTJE — FIX, a 9. VONALKOZ KOZEPEN (SZABALY).
    //  A `beamCount` a gerendak szama (1 = nyolcad, 2 = tizenhatod).
    //  A gerendak egyutt kozepen vannak a 9. vonalkozben:
    //    - 1 gerenda: a kozepen
    //    - 2 gerenda: egymas alatt, egyutt kozepen
    //  Visszaad: az ELSO (felso) gerenda kozepvonala.
    function beamY(topOf, hmx, beamCount) {
        const beamH = beamThickness(hmx);
        const gap = beamH * BEAM_GAP_RATIO;
        const cnt = beamCount || 1;
        const groupH = cnt * beamH + (cnt - 1) * gap;
        const mid = topOf(0) - BEAM_MID_RATIO * hmx;   // a 9. vonalkoz KOZEPE
        return mid - groupH / 2 + beamH / 2;
    }

    // A gerendak szama egy csoportban (a legrovidebb hang alapjan).
    function beamCountInGroup(events, from, to, DIV) {
        let durMin = null;
        events.forEach(function (ev) {
            if (ev.head === "rest") return;
            if (ev.pos < from || ev.pos > to) return;
            if (durMin === null || ev.dur < durMin) durMin = ev.dur;
        });
        return beamCountOf((durMin === null) ? DIV : durMin, DIV);
    }

    // A `pos`-hoz tartozo CSOPORT gerenda-magassaga (a FIX 9. vonalkoz).
    //  Visszaad: y (px) vagy null (ha a pos egyeduli / negyed).
    function beamYFor(events, pos, topOf, hmx, DIV) {
        const withBeam = [];
        events.forEach(function (ev) {
            if (ev.head === "rest") return;
            if (!ev.beam || ev.beam === "none") return;
            withBeam.push(ev);
        });
        if (!withBeam.length) return null;

        // A pos-hoz tartozo csoport: a begin..end szakasz, ami tartalmazza.
        const sorted = withBeam.slice().sort(function (a, b) {
            if (a.pos !== b.pos) return a.pos - b.pos;
            return (a.voice || 1) - (b.voice || 1);
        });
        let curStart = null, curEnd = null;
        for (let i = 0; i < sorted.length; i++) {
            const ev = sorted[i];
            if (ev.beam === "begin") { curStart = ev.pos; curEnd = ev.pos; }
            else if (ev.beam === "continue" && curStart !== null) { curEnd = ev.pos; }
            else if (ev.beam === "end" && curStart !== null) {
                curEnd = ev.pos;
                if (pos >= curStart && pos <= curEnd) {
                    return beamY(topOf, hmx, beamCountInGroup(events, curStart, curEnd, DIV));
                }
                curStart = null; curEnd = null;
            }
        }
        return null;
    }

    // Egy hangjegy-fej (a fejformak) + az akcentus.
    function drawNoteHead(svg, ev, x, topOf, hmx, beamH) {
        const cls = headClassOf(ev.head);
        if (cls === "rest") return;      // a szunetet a drawRest rajzolja

        const y = topOf(ev.stepFromTop);
        const w = hmx * HEAD_W_RATIO;
        const h = hmx * HEAD_H_RATIO;
        const sw = Math.max(1, hmx * 0.12);
        const bh = (beamH === undefined || beamH === null) ? beamThickness(hmx) : beamH;

        if (cls === "solid") {
            const el = document.createElementNS(NS, "ellipse");
            el.setAttribute("cx", x); el.setAttribute("cy", y);
            el.setAttribute("rx", w); el.setAttribute("ry", h);
            el.setAttribute("fill", "#000");
            svg.appendChild(el);
        } else if (cls === "ghost") {
            const el = document.createElementNS(NS, "ellipse");
            el.setAttribute("cx", x); el.setAttribute("cy", y);
            el.setAttribute("rx", w); el.setAttribute("ry", h);
            el.setAttribute("fill", "none");
            el.setAttribute("stroke", "#000");
            el.setAttribute("stroke-width", sw * 1.6);
            svg.appendChild(el);
        } else {
            const l1 = document.createElementNS(NS, "line");
            l1.setAttribute("x1", x - w); l1.setAttribute("y1", y - h);
            l1.setAttribute("x2", x + w); l1.setAttribute("y2", y + h);
            l1.setAttribute("stroke", "#000"); l1.setAttribute("stroke-width", sw);
            svg.appendChild(l1);
            const l2 = document.createElementNS(NS, "line");
            l2.setAttribute("x1", x + w); l2.setAttribute("y1", y - h);
            l2.setAttribute("x2", x - w); l2.setAttribute("y2", y + h);
            l2.setAttribute("stroke", "#000"); l2.setAttribute("stroke-width", sw);
            svg.appendChild(l2);

            if (cls === "bracket") {
                ["(", ")"].forEach(function (ch, k) {
                    const t = document.createElementNS(NS, "text");
                    t.setAttribute("x", x + (k === 0 ? -(w + sw * 2) : (w + sw * 2)));
                    t.setAttribute("y", y);
                    t.setAttribute("text-anchor", "middle");
                    t.setAttribute("dominant-baseline", "central");
                    t.setAttribute("font-size", hmx * 1.1);
                    t.setAttribute("fill", "#000");
                    t.textContent = ch;
                    svg.appendChild(t);
                });
            }
            if (cls === "strike") {
                const sl = document.createElementNS(NS, "line");
                sl.setAttribute("x1", x - w * 1.4); sl.setAttribute("y1", y);
                sl.setAttribute("x2", x + w * 1.4); sl.setAttribute("y2", y);
                sl.setAttribute("stroke", "#000"); sl.setAttribute("stroke-width", sw);
                svg.appendChild(sl);
            }
        }

        // AKCENTUS jel (>) — a 10. VONALKOZBEN (FIX). Ezt a 3. szabaly
        //  pontosítja; itt a `topOf(0)`-hoz igazodik.
        if (ev.accent) {
            drawAccent(svg, x, topOf(0) - ACCENT_RATIO * hmx, hmx);
        }
    }

    // Az akcentus (>) jel.
    function drawAccent(svg, x, y, hmx) {
        const acc = document.createElementNS(NS, "text");
        acc.setAttribute("x", x);
        acc.setAttribute("y", y - hmx * ACCENT_Y);
        acc.setAttribute("text-anchor", "middle");
        acc.setAttribute("font-size", hmx * ACCENT_FONT);
        acc.setAttribute("font-weight", "bold");
        acc.setAttribute("fill", "#000");
        acc.textContent = ">";
        svg.appendChild(acc);
    }

    // A szunet-jel: 5 kulon gorbe szakasz, mindegyik a sajat vastagsagaval.
    //  dur / DIV: a szunet tipusa (negyed / nyolcad / tizenhatod).
    function drawRest(svg, cx, cy, hmx, dur, DIV) {
        restPaths(cx, cy, hmx, dur, DIV).forEach(function (seg) {
            const p = document.createElementNS(NS, "path");
            p.setAttribute("d", seg.d);
            p.setAttribute("fill", "none");
            p.setAttribute("stroke", "#000");
            p.setAttribute("stroke-width", seg.w);
            p.setAttribute("stroke-linecap", "round");
            svg.appendChild(p);
        });
    }

    // Egy GERENDA-VONAL rajzolasa (a `drawBeams` hasznalja).
    function addBeamLine(svg, x1, x2, y, beamH) {
        if (x2 <= x1 + 0.01) return;          // nulla hossz: nem rajzolunk
        const beam = document.createElementNS(NS, "line");
        beam.setAttribute("x1", x1);
        beam.setAttribute("x2", x2);
        beam.setAttribute("y1", y);
        beam.setAttribute("y2", y);
        beam.setAttribute("stroke", "#000");
        beam.setAttribute("stroke-width", beamH);
        svg.appendChild(beam);
    }

    // A GERENDAK: a `beam` ("begin".."end") szakaszokat osszekotjuk.
    //  A gerenda szintje FIX (a 9. vonalkoz kozepen, mint a `ref`-ben).
    //  A vonalak szama a csoport legrovidebb hangjabol (beamCountInGroup).
    function drawBeams(svg, events, posToX, topOf, hmx, DIV) {
        const halfWidth = (hmx * HEAD_HALF_W) / 2;
        const beamH = beamThickness(hmx);
        const beamGap = beamH * BEAM_GAP_RATIO;

        // Voice-onkent, a "begin".."end" szakaszokat osszekotjuk.
        const byVoice = {};
        events.forEach(function (ev) {
            if (!ev.beam || ev.beam === "none") return;
            const v = ev.voice || 1;
            if (!byVoice[v]) byVoice[v] = [];
            byVoice[v].push(ev);
        });

        Object.keys(byVoice).forEach(function (v) {
            const list = byVoice[v];
            let start = null;
            let last = null;

            function flush() {
                if (!start || !last) { start = null; last = null; return; }
                const x1 = posToX(start.pos) + halfWidth;
                const x2 = posToX(last.pos) + halfWidth;

                // A FOGLALT POZICIOK (egyediek) — NEM a hangok szama!
                const grpEvents = list.filter(function (ev) {
                    return ev.pos >= start.pos && ev.pos <= last.pos;
                });
                const grpPos = [];
                grpEvents.forEach(function (ev) {
                    if (grpPos.indexOf(ev.pos) < 0) grpPos.push(ev.pos);
                });
                if (grpPos.length < 2) { start = null; last = null; return; }
                grpPos.sort(function (a, b) { return a - b; });

                // A LEGTÖBB gerenda a csoportban (a legrövidebb hang alapján).
                const maxBeams = beamCountInGroup(events, start.pos, last.pos, DIV);
                const yTop = beamY(topOf, hmx, maxBeams);   // FIX (9. vonalkoz)

                // Az 1. gerenda: a TELJES csoport (minden pozíción).
                //  A további gerendák: CSAK azokon a SZAKASZOKON, ahol a
                //  legrövidebb hang hossza megköveteli (pl. 16od -> 2 gerenda,
                //  nyolcad -> 1). Így a `1/16 + 1/16 + 1/8` helyesen:
                //    pos 0-6-12: 1 gerenda VÉGIG; +1 gerenda csak a 16od-okon.
                for (let b = 0; b < maxBeams; b++) {
                    const by = yTop + b * (beamH + beamGap);

                    if (b === 0) {
                        // Az alap-gerenda: a csoport elejétől a végéig.
                        addBeamLine(svg, x1, x2, by, beamH);
                        continue;
                    }

                    // A b-edik gerenda: azon pozíciók között, ahol a hang
                    //  hossza >= (b+1) gerendát igényel.
                    //  Egy pozíció "igényel b gerendát", ha beamCountOf(dur) > b.
                    const needB = function (p) {
                        let need = 0;
                        list.forEach(function (ev) {
                            if (ev.pos !== p || ev.head === "rest") return;
                            const c = beamCountOf(ev.dur, DIV);
                            if (c > need) need = c;
                        });
                        return need > b;
                    };
                    // Az egymást követő "kell" pozíciók szakaszait rajzoljuk.
                    let segStart = null;
                    for (let i = 0; i < grpPos.length; i++) {
                        const p = grpPos[i];
                        if (needB(p)) {
                            if (segStart === null) segStart = p;
                        } else {
                            if (segStart !== null) {
                                addBeamLine(svg,
                                    posToX(segStart) + halfWidth,
                                    posToX(grpPos[i - 1]) + halfWidth,
                                    by, beamH);
                                segStart = null;
                            }
                        }
                    }
                    if (segStart !== null) {
                        addBeamLine(svg,
                            posToX(segStart) + halfWidth,
                            posToX(grpPos[grpPos.length - 1]) + halfWidth,
                            by, beamH);
                    }
                }

                // TRIOLA jelzes a gerenda FOLE — CSAK ha 3 FOGLALT POZICIO van.
                const isTriplet = grpEvents.some(function (ev) { return !!ev.triplet; });
                if (isTriplet && grpPos.length >= 3) {
                    drawTripletMark(svg, x1, x2, yTop, hmx);
                }

                start = null;
                last = null;
            }

            list.forEach(function (ev) {
                if (ev.beam === "begin") { flush(); start = ev; last = ev; }
                else if (ev.beam === "continue") { if (!start) start = ev; last = ev; }
                else if (ev.beam === "end") { if (!start) start = ev; last = ev; flush(); }
            });
            flush();
        });

        // A MAGANYOS hangok (nincs beam-juk) -> ZASZLO a FIX gerenda-szintrol.
        //  A zaszlok szama a hosszbol (beamCountOf): nyolcad=1, 16od=2.
        //  FONTOS: a TRIOLA NEM kap zaszlot — az OSSZEKOTO vonal (1-2 leutes)
        //  vagy a GERENDA (3 leutes) jelzi. Igy mindig tartozik valahova.
        events.forEach(function (ev) {
            if (ev.beam && ev.beam !== "none") return;      // csoportban van
            if (ev.head === "rest") return;                 // a szunet nem kap zaszlot
            if (ev.triplet) return;                         // a triola: osszekoto/gerenda
            const cnt = beamCountOf(ev.dur, DIV);
            if (cnt < 1) return;                            // negyed: nincs zaszlo

            const x = posToX(ev.pos) + halfWidth;
            const yTop0 = beamY(topOf, hmx, cnt);

            for (let k = 0; k < cnt; k++) {
                const yTop = yTop0 + k * (hmx * FLAG_SCALE * FLAG_STEP);
                flagPaths(x, yTop, hmx).forEach(function (seg) {
                    const p = document.createElementNS(NS, "path");
                    p.setAttribute("d", seg.d);
                    p.setAttribute("fill", "none");
                    p.setAttribute("stroke", "#000");
                    p.setAttribute("stroke-width", seg.w);
                    p.setAttribute("stroke-linecap", "round");
                    svg.appendChild(p);
                });
            }
        });

        // TRIOLA-OSSZEKOTO: 1-2 foglalt pozicio eseten vekony vonal + "3".
        drawTripletConnectors(svg, events, posToX, topOf, hmx, DIV);
    }

    // A TRIOLA-OSSZEKOTOK (1-2 FOGLALT POZICIO eseten) — vekony vonal + "3".
    //  3 foglalt pozicio eseten a GERENDA jelenik meg (osszekoto NEM).
    //  A vonal a 10. vonalkoz ALJAN (topOf(0) - 4*hmx), a "3" folotte.
    function drawTripletConnectors(svg, events, posToX, topOf, hmx, DIV) {
        const stemW = Math.max(1, hmx * 0.12);       // a szar vastagsaga
        const halfWidth = (hmx * HEAD_HALF_W) / 2;
        const beatUnits = DIV;                       // SZELET = negyed

        const byBeat = {};
        events.forEach(function (ev) {
            if (ev.head === "rest") return;
            if (!ev.triplet) return;
            const bi = Math.floor(ev.pos / beatUnits);
            if (!byBeat[bi]) byBeat[bi] = {};
            const k = String(ev.pos);
            if (!byBeat[bi][k]) byBeat[bi][k] = [];
            byBeat[bi][k].push(ev);
        });

        Object.keys(byBeat).forEach(function (bi) {
            const posList = Object.keys(byBeat[bi])
                .map(function (p) { return parseInt(p, 10); })
                .sort(function (a, b) { return a - b; });

            // 3+ triola-pozicio: VALODI TRIOLACSOPORT -> gerenda + "3"
            //  (a gerendat a `drawBeams` rajzolja, osszekoto NEM kell).
            if (posList.length >= 3) return;

            const bStart = parseInt(bi, 10) * beatUnits;
            const p1 = bStart;
            const p2 = bStart + beatUnits / 3;
            const p3 = bStart + 2 * beatUnits / 3;

            const x1 = posToX(p1) + halfWidth;
            const x2 = posToX(p2) + halfWidth;
            const x3 = posToX(p3) + halfWidth;

            const y = topOf(0) - TRIPLET_LINE_RATIO * hmx;   // a 10. koz alja

            const ln = document.createElementNS(NS, "line");
            ln.setAttribute("x1", x3);
            ln.setAttribute("x2", x1);
            ln.setAttribute("y1", y);
            ln.setAttribute("y2", y);
            ln.setAttribute("stroke", "#000");
            ln.setAttribute("stroke-width", stemW);
            svg.appendChild(ln);

            const tx = document.createElementNS(NS, "text");
            tx.setAttribute("x", x2);
            tx.setAttribute("y", y - hmx * TRIOLET_Y);
            tx.setAttribute("text-anchor", "middle");
            tx.setAttribute("font-size", hmx * TRIOLET_FONT);
            tx.setAttribute("font-weight", "bold");
            tx.setAttribute("font-family", "Arial, sans-serif");
            tx.setAttribute("fill", "#000");
            tx.textContent = "3";
            svg.appendChild(tx);
        });
    }

    // A VONALAK y-jai ALULROL FELFELÉ (11 db: 1 feher lent, 5 fekete, 5 feher fent).
    //  => 10 VONALKOZ. A feher vonalak az "elmeleti" vonalak: lathatatlanok,
    //  de a hangok poziciojahoz kellenek (a hangok a feher vonalakra is eshetnek).
    //  A feher vonalak tavolsaga = 1 hmx (= 1 vonalkoz).
    function lineYs(topOf, hmx) {
        const out = [];
        // legalso feher vonal
        out.push(topOf(2 * (STAFF_LINES - 1)) + WHITE_BOTTOM * hmx);
        // fekete vonalak alulrol felfele: 5., 4., 3., 2., 1.
        for (let i = STAFF_LINES - 1; i >= 0; i--) {
            out.push(topOf(i * 2));
        }
        // feher vonalak lentrol felfele
        for (let i = 1; i <= WHITE_TOP; i++) {
            out.push(topOf(0) - i * hmx);
        }
        return out;
    }

    // A "3" jel (a triola jelolese) a gerenda (x1..x2) FOLE, kozepre igazitva.
    function drawTripletMark(svg, x1, x2, beamY, hmx) {
        const beamH = beamThickness(hmx);
        const topEdge = beamY - beamH / 2;
        const tx = document.createElementNS(NS, "text");
        tx.setAttribute("x", (x1 + x2) / 2);
        tx.setAttribute("y", topEdge - hmx * TRIOLET_Y);
        tx.setAttribute("text-anchor", "middle");
        tx.setAttribute("font-size", hmx * TRIOLET_FONT);
        tx.setAttribute("font-weight", "bold");
        tx.setAttribute("font-family", "Arial, sans-serif");
        tx.setAttribute("fill", "#000");
        tx.textContent = "3";
        svg.appendChild(tx);
    }

    // --- PUBLIKUS API -------------------------------------------------------
    global.ScoreRender = {
        NS: NS,
        // konstansok (a hivo is hasznalja: staff meretek)
        BEAM_MID_RATIO: BEAM_MID_RATIO,
        ACCENT_RATIO: ACCENT_RATIO,
        TRIPLET_LINE_RATIO: TRIPLET_LINE_RATIO,
        BEAM_H_RATIO: BEAM_H_RATIO,
        BEAM_GAP_RATIO: BEAM_GAP_RATIO,
        HEAD_W_RATIO: HEAD_W_RATIO,
        HEAD_H_RATIO: HEAD_H_RATIO,
        HEAD_HALF_W: HEAD_HALF_W,
        STAFF_TOP_RATIO: STAFF_TOP_RATIO,
        STAFF_BOTTOM_RATIO: STAFF_BOTTOM_RATIO,
        STAFF_LINES: STAFF_LINES,
        WHITE_TOP: WHITE_TOP,
        WHITE_BOTTOM: WHITE_BOTTOM,
        lineYs: lineYs,
        // segedek
        beamThickness: beamThickness,
        beamCountOf: beamCountOf,
        headClassOf: headClassOf,
        restPathD: restPathD,
        restPaths: restPaths,
        restTypeOf: restTypeOf,
        flagPaths: flagPaths,
        beamYFor: beamYFor,
        beamY: beamY,
        beamCountInGroup: beamCountInGroup,
        // beam szamitas
        computeBeams: computeBeams,
        applyBeams: applyBeams,
        // rajzolok
        drawGroupStem: drawGroupStem,
        drawNoteHead: drawNoteHead,
        drawAccent: drawAccent,
        drawRest: drawRest,
        drawBeams: drawBeams,
        drawTripletMark: drawTripletMark,
        drawTripletConnectors: drawTripletConnectors
    };



    // --- SEGEDFUGGVENYEK ----------------------------------------------------

    // A gerenda vastagsaga.
    function beamThickness(hmx) {
        return Math.max(BEAM_H_MIN, hmx * BEAM_H_RATIO);
    }

    // Hany gerenda-vonal tartozik a hanghoz (a dur-bol, DIV = negyed).
    //   negyed (DIV)      -> 0
    //   nyolcad (DIV/2)   -> 1
    //   TRIOLA (DIV/3)    -> 1
    //   tizenhatod (DIV/4)-> 2
    //  FONTOS: NEM log2 (a triola nem binaris osztas)!
    function beamCountOf(dur, DIV) {
        const d = (dur && dur > 0) ? dur : DIV;
        if (d >= DIV) return 0;              // negyed
        if (d >= DIV / 2) return 1;          // nyolcad
        if (d >= DIV / 3) return 1;          // triola
        return 2;                             // tizenhatod
    }

    // A fejforma-osztaly (a notehead -> rajzolat).
    function headClassOf(head) {
        switch (String(head || "").toLowerCase()) {
            case "x": return "cross";
            case "circle-x": return "bracket";
            case "triangle":
            case "diamond": return "strike";
            case "ghost": return "ghost";
            case "rest": return "rest";
            case "solid":
            case "": return "solid";
            default: return "solid";
        }
    }

    // A SZUNET-jelek — 3 tipus (negyed / nyolcad / tizenhatod).
    // Koordinatak "egyseg"-ben (1 egyseg = hmx). A forma KOZEPE (cx, cy) kerul
    // a hivo altal megadott pontra. A cx/cy a befoglalo teglalap kozepe.
    //  A tizenhatod egyelore a negyed formajat hasznalja.
    const REST_SEG = {
        quarter: {
            cx: 0.240, cy: 1.050,
            seg: [
                { x0: 0.190, y0: -0.150, x1: 0.530, y1: 0.390, t: 0.100, g:  0.36 }, // 1. cikk
                { x0: 0.410, y0:  0.390, x1: 0.170, y1: 0.850, t: 0.335, g:  0.00 }, // 2. cakk
                { x0: 0.130, y0:  0.890, x1: 0.490, y1: 1.570, t: 0.140, g: -0.36 }, // 3. cikk
                { x0: 0.450, y0:  1.470, x1:-0.050, y1: 1.710, t: 0.295, g:  1.00 }, // 4. cakk
                { x0:-0.010, y0:  1.610, x1: 0.230, y1: 2.250, t: 0.175, g:  1.00 }  // 5. kampo
            ]
        },
        eighth: {
            cx: 0.620, cy: 1.050,
            seg: [
                { x0: 0.330, y0: 0.150, x1: 0.270, y1: 0.390, t: 0.275, g: -1.00 }, // 1.
                { x0: 0.310, y0: 0.150, x1: 0.250, y1: 0.410, t: 0.305, g:  1.00 }, // 2.
                { x0: 0.130, y0: 0.290, x1: 0.490, y1: 0.670, t: 0.135, g:  1.00 }, // 3.
                { x0: 0.490, y0: 0.670, x1: 1.090, y1: 0.190, t: 0.130, g:  0.50 }, // 4.
                { x0: 1.110, y0: 0.210, x1: 0.310, y1: 1.950, t: 0.135, g:  0.00 }  // 5. (egyenes)
            ]
        },
        // TIZENHATOD: a nyolcad forma KETSZER, az 5. vonal iranyaban eltolva.
        // A ket 5. vonal reszben fedi egymast -> egy hosszabb vonalnak latszik,
        // es ket "fej" lesz (felul az egyik, alul a masik peldany).
        // Az eltolas (FLAG_REST_STEP) teszt utan allithato.
        sixteenth: {
            cx: 0.443, cy: 1.436,
            seg: [
                // --- 1. peldany (felso, az eredeti helyen) ---
                { x0: 0.330, y0: 0.150, x1: 0.270, y1: 0.390, t: 0.275, g: -1.00 },
                { x0: 0.310, y0: 0.150, x1: 0.250, y1: 0.410, t: 0.305, g:  1.00 },
                { x0: 0.130, y0: 0.290, x1: 0.490, y1: 0.670, t: 0.135, g:  1.00 },
                { x0: 0.490, y0: 0.670, x1: 1.090, y1: 0.190, t: 0.130, g:  0.50 },
                { x0: 1.110, y0: 0.210, x1: 0.310, y1: 1.950, t: 0.135, g:  0.00 },
                // --- 2. peldany (az 5. vonal iranyaban eltolva, t = 0.85) ---
                { x0:-0.025, y0: 0.922, x1:-0.085, y1: 1.162, t: 0.275, g: -1.00 },
                { x0:-0.045, y0: 0.922, x1:-0.105, y1: 1.182, t: 0.305, g:  1.00 },
                { x0:-0.225, y0: 1.062, x1: 0.135, y1: 1.442, t: 0.135, g:  1.00 },
                { x0: 0.135, y0: 1.442, x1: 0.735, y1: 0.962, t: 0.130, g:  0.50 },
                { x0: 0.755, y0: 0.982, x1:-0.045, y1: 2.722, t: 0.135, g:  0.00 }
            ]
        }
    };

    // A ZASZLO (a maganyos nyolcad/16od jele) - 5 gorbe szakasz.
    // Koordinatak "egyseg"-ben (1 egyseg = hmx). A (0,0) = a zaszlo TETEJE
    // (a hivo adja: a FIX gerenda-szint, azaz beamY(topOf, hmx, cnt)).
    // Innen indul jobbra-lefele. Nincs kozep-igazitas.
    const FLAG_SEG = [
        { x0:0.000, y0:0.000, x1:0.110, y1:0.130, t:0.260, g: 0.20 }, // 1.
        { x0:0.150, y0:0.150, x1:0.270, y1:0.270, t:0.200, g: 0.20 }, // 2.
        { x0:0.290, y0:0.270, x1:0.430, y1:0.490, t:0.170, g:-0.32 }, // 3.
        { x0:0.430, y0:0.490, x1:0.410, y1:0.830, t:0.110, g:-0.36 }, // 4.
        { x0:0.410, y0:0.810, x1:0.270, y1:1.030, t:0.060, g:-0.28 }  // 5.
    ];

    // Egy tetszoleges szakasz-lista -> path-ok (a restPaths es a flagPaths kozos magja).
    //  segs: [{x0,y0,x1,y1,t,g}, ...];  tx/ty: a lekepezes;  s: a meret (hmx)
    function _segPaths(segs, tx, ty, s) {
        return segs.map(function (g) {
            const X0 = tx(g.x0), Y0 = ty(g.y0);
            const X1 = tx(g.x1), Y1 = ty(g.y1);
            let d;
            if (Math.abs(g.g) < 1e-6) {
                d = "M" + X0 + " " + Y0 + "L" + X1 + " " + Y1;      // egyenes
            } else {
                // quadratic: a vezerlo a kozepbol, a merolegesre eltolva
                const mx = (X0 + X1) / 2, my = (Y0 + Y1) / 2;
                const dx = X1 - X0, dy = Y1 - Y0;
                const len = Math.hypot(dx, dy) || 1;
                const nx = -dy / len, ny = dx / len;
                const off = g.g * len * 0.5;
                d = "M" + X0 + " " + Y0 + "Q" + (mx + nx * off) + " " + (my + ny * off) +
                    " " + X1 + " " + Y1;
            }
            return { d: d, w: g.t * s };
        });
    }

    // A ZASZLO path-jai. (cx, cy) = a szar teteje (a gerenda also ele).
    //  A meret a FLAG_SCALE-lel nagyobb (a forma egysege kisebb volt).
    function flagPaths(cx, cy, hmx) {
        const s = hmx * FLAG_SCALE;
        const tx = function (x) { return cx + x * s; };   // nincs kozep-eltolas
        const ty = function (y) { return cy + y * s; };
        return _segPaths(FLAG_SEG, tx, ty, s);
    }

    // A szunet TIPUSA a hosszbol (a negyed = DIV egyseg).
    //   negyed (DIV)      -> quarter
    //   nyolcad (DIV/2)   -> eighth
    //   triola (DIV/3)    -> eighth   (a nyolcad jelét használjuk)
    //   tizenhatod (DIV/4)-> sixteenth
    function restTypeOf(dur, DIV) {
        const d = (dur && dur > 0) ? dur : DIV / 2;   // alapertelmezes: nyolcad
        const div = DIV || 24;
        if (d >= div) return "quarter";
        if (d >= div / 3) return "eighth";            // nyolcad ES triola
        return "sixteenth";
    }

    // A szunet-jelet 5 kulon path-kent adja vissza: [{ d: "...", w: <stroke-width> }, ...]
    // A vastagsagok kulonbozoek, ezert NEM lehet egyetlen path-ban.
    //  dur / DIV: a szunet tipusa (negyed / nyolcad / tizenhatod).
    function restPaths(cx, cy, hmx, dur, DIV) {
        const s = hmx;
        const type = restTypeOf(dur, DIV);
        const def = REST_SEG[type] || REST_SEG.eighth;
        const tx = function (x) { return cx + (x - def.cx) * s; };
        const ty = function (y) { return cy + (y - def.cy) * s; };
        return _segPaths(def.seg, tx, ty, s);
    }

    // A SZUNET-jel egyetlen path-kent (a REGI hivasokhoz - kompatibilitas).
    // A vastagsagok nem adhatok at vele; csak a forma.
    function restPathD(cx, cy, hmx, dur, DIV) {
        return restPaths(cx, cy, hmx, dur, DIV).map(function (p) { return p.d; }).join(" ");
    }

})(window);
