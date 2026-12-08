/* stats.js
   Gyakorlasi statisztikak oldal logikaja.
   A statisztika a stats.php-tol jon (action=list) — a SUMMARY-kat adja vissza,
   datum szerint csokkenoen. A reszletek a stats/*.json-bol, a log a logs/-bol. */

(function () {
    "use strict";

    let allStats = [];          // a summary-k listaja
    let sortKey = "timestamp";
    let sortAsc = false;        // alapbol a legfrissebb legfelul

    window.addEventListener("DOMContentLoaded", function () {
        loadStats();
        // --- Modal-kényelem (MOBIL) ---------------------------------------
        //  Az overlay-re kattintva bezarodik (a dobozon belul nem).
        const dlg = document.getElementById("detailsDialog");
        if (dlg) {
            dlg.addEventListener("click", function (e) {
                if (e.target === dlg) closeDialog();
            });
        }
        const logDlg = document.getElementById("logDialog");
        if (logDlg) {
            logDlg.addEventListener("click", function (e) {
                if (e.target === logDlg) closeLog();
            });
        }
        // ESC billentyu is bezarja (desktopon kényelmes).
        document.addEventListener("keydown", function (e) {
            if (e.key === "Escape") { closeDialog(); closeLog(); }
        });
    });

    async function loadStats() {
        try {
            const res = await fetch("stats.php?action=list&t=" + Date.now());
            const data = await res.json();
            allStats = Array.isArray(data) ? data : [];
            // ALAPERTELMEZETT RENDEZES: a LEGFRISSEBB legfelul (datum szerint
            //  csokkeno). A `timestamp` ISO 8601 (UTC), ezert lexikalisan is
            //  pontosan rendezheto. Igy akkor is jo a sorrend, ha a szerver
            //  nem (vagy mast) rendezne.
            sortKey = "timestamp";
            sortAsc = false;
            allStats.sort(function (a, b) {
                return String(b.timestamp || "").localeCompare(String(a.timestamp || ""));
            });
            renderTable(allStats);
            log("<b>Betöltve:</b> " + allStats.length + " gyakorlás");
        } catch (e) {
            log("<span style='color:red'>A statisztikák nem tölthetők be.</span>");
            renderTable([]);
        }
    }

    // Egy idobelyeg MEGJELENITESE a felhasznalo HELYI idejevel, olvashato
    //  formaban: "2026. 10. 22. 17:30:42".
    //  FONTOS: a TAROLT `timestamp` ISO 8601 (UTC) — az a RENDEZESHEZ kell
    //  (nyelvfuggetlen, lexikalisan pontos). A MEGJELENITES viszont a
    //  bongeszo helyi idozonajat hasznalja (`new Date()` automatikusan valt),
    //  igy mindenki a SAJAT idejet latja (Anglia / Magyarorszag / ...).
    //  A REGI (hu-HU szoveges) idobelyeget valtozatlanul adjuk vissza.
    function fmtLocal(v) {
        if (!v) return "-";
        const s = String(v);
        if (/^\d{4}\.\s/.test(s)) return s;      // regi formatum: mar olvashato
        const d = new Date(s);
        if (isNaN(d.getTime())) return s;         // nem ertelmezheto: nyersen
        const p = function (n) { return String(n).padStart(2, "0"); };
        return d.getFullYear() + ". " + p(d.getMonth() + 1) + ". " + p(d.getDate()) +
               ". " + p(d.getHours()) + ":" + p(d.getMinutes()) + ":" + p(d.getSeconds());
    }

    function renderTable(list) {
        const tbody = document.getElementById("statsBody");
        const countEl = document.getElementById("statsCount");
        if (countEl) countEl.textContent = list.length + " gyakorlás";

        if (!list.length) {
            tbody.innerHTML = '<tr><td colspan="6" class="empty-row">Nincs rögzített gyakorlás.</td></tr>';
            return;
        }

        tbody.innerHTML = "";
        list.forEach(function (item) {
            // Pontossag szinezese (a LEUTESRE nezve).
            let accColor = "#dc3545";
            if (item.accuracyPercent >= 90) accColor = "#28a745";
            else if (item.accuracyPercent >= 75) accColor = "#ffc107";

            // BPM: KEZDO => ZARO (ha nincs start/end, a regi bpm-et mutatjuk).
            const sBpm = (item.startBpm !== undefined) ? item.startBpm : item.bpm;
            const eBpm = (item.endBpm !== undefined) ? item.endBpm : item.bpm;
            const bpmStr = (sBpm === eBpm) ? String(sBpm) : (sBpm + "=>" + eBpm);

            const tr = document.createElement("tr");
            tr.innerHTML =
                "<td>" + esc(fmtLocal(item.timestamp)) + "</td>" +
                '<td class="kotta"><strong>' + esc(item.scoreTitle || "-") + "</strong></td>" +
                "<td>" + esc(bpmStr) + "</td>" +
                "<td>" + esc(item.durationSec) + " s</td>" +
                '<td><span style="color:' + accColor + ';font-weight:bold;">' +
                    esc(item.accuracyPercent) + "%</span></td>" +
                '<td class="btn-cell">' +
                    "<button class=\"btn-sm btn-sm-info\" onclick=\"statsDetails('" + enc(item.filename) + "')\">👁️ Részletek</button>" +
                    "<button class=\"btn-sm btn-sm-log\" onclick=\"statsLog('" + enc(item.logFilename) + "')\">📄 Log</button>" +
                    "<button class=\"btn-sm btn-sm-del\" onclick=\"statsDelete('" + enc(item.filename) + "')\">🗑️ Törlés</button>" +
                "</td>";
            tbody.appendChild(tr);
        });
    }
// Szures (kotta neve / datum).
    function filter() {
        const q = (document.getElementById("searchInput").value || "").toLowerCase();
        const filtered = allStats.filter(function (item) {
            // A kereső a MEGJELENITETT (helyi) datumra is illeszkedik,
            //  kulonben a felhasznalo nem talalna meg a latott szovegre.
            const shown = fmtLocal(item.timestamp).toLowerCase();
            return (String(item.scoreTitle || "").toLowerCase().indexOf(q) !== -1) ||
                   shown.indexOf(q) !== -1 ||
                   (String(item.timestamp || "").toLowerCase().indexOf(q) !== -1);
        });
        renderTable(filtered);
    }

    // Rendezes oszlop szerint.
    //  FONTOS: a TIMESTAMP eseten az elso kattintas a LEGFRISSEBBET hozza
    //  felulre (csokkeno) — ez a termeszetes. A tobbi oszlopnal novekvo.
    function sort(key) {
        if (sortKey === key) {
            sortAsc = !sortAsc;
        } else {
            sortKey = key;
            sortAsc = (key !== "timestamp");   // datum: csokkeno az alap
        }

        allStats.sort(function (a, b) {
            let va = a[key], vb = b[key];

            // A TIMESTAMP: ISO 8601 (UTC), pl. "2026-10-22T17:30:42Z".
            //  Ez LEXIKALISAN PONTOSAN rendezheto (fix szelessegu szamok,
            //  csokkeno egysegek), igy nincs szukseg datum-atlakitasra.
            if (key === "timestamp") {
                va = String(va || ""); vb = String(vb || "");
                return sortAsc ? va.localeCompare(vb) : vb.localeCompare(va);
            }

            if (typeof va === "string" || typeof vb === "string") {
                va = String(va || ""); vb = String(vb || "");
                return sortAsc ? va.localeCompare(vb) : vb.localeCompare(va);
            }
            va = Number(va) || 0; vb = Number(vb) || 0;
            return sortAsc ? va - vb : vb - va;
        });
        filter();
    }

    // Reszletek: hangszerenkenti bontas a stats/*.json-bol.
    async function details(filename) {
        try {
            const res = await fetch("stats/" + filename + "?t=" + Date.now());
            const full = await res.json();
            const s = full.summary || {};
            const hits = full.hits || [];

            // Kihagyott: szam + % (az ELVARTHOZ kepest), ha van.
            const skippedN = (s.skippedHits !== undefined) ? s.skippedHits : 0;
            const expectedN = (s.expectedHits !== undefined) ? s.expectedHits : 0;
            const skipPct = (expectedN > 0) ? Math.round((skippedN / expectedN) * 100) : 0;
            const skipTxt = (expectedN > 0) ? (skippedN + " [" + skipPct + "%]") : String(skippedN);

            // NEM ELVART: CSAK a darabszam (nincs %, mert NEM szamit bele a
            //  statisztikaba — nem is valtoztat rajta, csak tajekoztato).
            const strayN = (s.strayHits !== undefined) ? s.strayHits : 0;
            const strayTxt = String(strayN);

            document.getElementById("detailsTitle").textContent = s.scoreTitle || "Részletek";
            const sBpm = (s.startBpm !== undefined) ? s.startBpm : s.bpm;
            const eBpm = (s.endBpm !== undefined) ? s.endBpm : s.bpm;
            const bpmTxt = (sBpm === eBpm) ? (sBpm + " BPM") : (sBpm + " => " + eBpm + " BPM");
            const accExp = (s.accuracyExpectedPercent === undefined) ? "-" : (esc(s.accuracyExpectedPercent) + "%");
            const maxOff = (s.maxOffsetMs === undefined) ? "-" : (esc(s.maxOffsetMs) + " ms");

            // Ket oszlopos sorok: cimke balra, ertek jobbra (szellos).
            function kv(label, value) {
                return '<div class="kv"><span>' + label + '</span><b>' + value + '</b></div>';
            }
            document.getElementById("detailsSummary").innerHTML =
                '<div class="summary-grid">' +
                  kv("📅 Dátum", esc(fmtLocal(s.timestamp))) +
                  kv("⏱️ Tempó", esc(bpmTxt)) +
                  kv("🔁 BPM váltás", esc(s.bpmChanges !== undefined ? s.bpmChanges : 0) + "x") +
                  kv("⌛ Hossz", esc(s.durationSec) + " s") +
                  kv("🎯 Pontosság", esc(s.accuracyPercent) + "%") +
                  kv("📈 Össz. pontosság", accExp) +
                  kv("📊 Átlag eltérés", (s.avgOffsetMs > 0 ? "+" : "") + esc(s.avgOffsetMs) + " ms") +
                  kv("📉 Legnagyobb eltérés", maxOff) +
                  kv("🔢 Elvárt leütés", esc(expectedN)) +
                  kv("🥁 Össz. leütés", esc(s.totalHits)) +
                  kv("⚪ Kihagyott", esc(skipTxt)) +
                  // A NEM ELVART kozvetlenul a kihagyott ALATT (ugyanaz a
                  //  forma: jel + nev + darabszam) — de ez NEM szamit bele,
                  //  ezert nincs % es nem valtoztatja a statisztikat.
                  kv("🚫 Nem elvárt", esc(strayTxt)) +
                '</div>' +
                '<div class="rating-row">' +
                  '<span class="r-perfect">🟢 ' + esc(s.perfectHits) + '</span>' +
                  '<span class="r-good">🟡 ' + esc(s.goodHits) + '</span>' +
                  '<span class="r-off">🔴 ' + esc(s.offHits) + '</span>' +
                  '<span class="r-skip">⚪ ' + esc(skippedN) + '</span>' +
                '</div>';

            // Hangszerenkenti csoportositas. A kihagyottakat KULON szamoljuk
            // (azoknak nincs eltérésük, ezert nem rontjak az atlagot), ES a
            // pontossagot is az ELVART (leutott + kihagyott) hangszerekhez
            // merjuk — igy a kihagyas is latszik a hangszer szintjen
            // (a korabbi `total` csak a LEUTES volt, ezert a sok kihagyas
            // FELREVEZETOEN jo pontossagot mutatott).
            const padMap = {};
            hits.forEach(function (h) {
                if (!padMap[h.pad]) padMap[h.pad] = { total: 0, expected: 0, good: 0, sum: 0, n: 0, skipped: 0 };
                padMap[h.pad].total++;      // leutesek szama
                padMap[h.pad].expected++;   // elvart (leutes + kihagyott)
                if (h.rating === "perfect" || h.rating === "good") padMap[h.pad].good++;
                if (h.rating === "skipped") {
                    padMap[h.pad].skipped++;
                } else {
                    padMap[h.pad].sum += (h.offsetMs || 0);
                    padMap[h.pad].n++;
                }
            });

            const list = document.getElementById("padStatsList");
            list.innerHTML = "";
            Object.keys(padMap).forEach(function (name) {
                const p = padMap[name];
                // A pontossag az ELVART (leutott + kihagyott) hangszer-szamhoz
                //  merve — igy a kihagyas RONTJA a hangszer pontossagat.
                const acc = p.expected > 0 ? Math.round((p.good / p.expected) * 100) : 0;
                const avg = p.n > 0 ? Math.round((p.sum / p.n) * 10) / 10 : 0;
                const card = document.createElement("div");
                card.className = "pad-card";
                // "10/12 ütés" = a JO (+tökéletes) az ÖSSZES ELVÁRT ütésből;
                //  a kihagyottak külön, hogy látható legyen (pl. hi-hat).
                const skipTxt = p.skipped > 0
                    ? (' | <span class="pad-skip">⚪ ' + p.skipped + ' kihagyott</span>')
                    : "";
                card.innerHTML =
                    "<div><b>" + esc(name) + "</b> — " + p.good + "/" + p.expected + " ütés" + skipTxt + "</div>" +
                    '<div>Pontosság: <span class="pad-acc">' + acc + '%</span> | ' +
                    'Átlag eltérés: <span class="pad-off">' + (avg > 0 ? "+" : "") + avg + ' ms</span></div>';
                list.appendChild(card);
            });

            document.getElementById("detailsDialog").classList.add("open");
            openModalLock();
        } catch (e) {
            log("<span style='color:red'>A részletek nem tölthetők be.</span>");
        }
    }

    // A MODAL megnyitasa: a hatter gorgetesenek LOCKOLASA. A `body.modal-open`
    //  (CSS) az `overflow: hidden`-t adja, IDE viszont a scroll-poziciot is
    //  FELJEGYEZZUK es bezaraskor VISSZAALLITJUK — kulonben mobilon (iOS)
    //  bezaraskor a lista tetejere ugrana a nezet.
    let savedScrollY = 0;
    function openModalLock() {
        savedScrollY = window.scrollY || window.pageYOffset || 0;
        document.documentElement.classList.add("modal-open");
        document.body.classList.add("modal-open");
    }
    function closeDialog() {
        const dlg = document.getElementById("detailsDialog");
        if (!dlg || !dlg.classList.contains("open")) return;   // nem is volt nyitva
        dlg.classList.remove("open");
        document.documentElement.classList.remove("modal-open");
        document.body.classList.remove("modal-open");
        // A bezaras utan visszaallitjuk a hatter gorgetesi pozíciójat
        //  (csak ha tenyleg nyitva volt — kulonben felesleges ugralas).
        window.scrollTo(0, savedScrollY);
    }
    // Log megtekintese MODALBAN (a bongeszo uj-ablaka helyett — a WebView-k
    //  egy resze blokkolja a `window.open`-t, vagy a fooldalra visz).
    async function viewLog(logFilename) {
        try {
            let res = await fetch("logs/" + logFilename + "?t=" + Date.now());
            if (!res.ok) res = await fetch("stats/" + logFilename + "?t=" + Date.now());
            if (!res.ok) { log("<span style='color:red'>A log nem található.</span>"); return; }
            const text = await res.text();

            document.getElementById("logTitle").textContent = "Log: " + logFilename;
            document.getElementById("logContent").textContent = text;   // textContent: biztonsagos
            document.getElementById("logDialog").classList.add("open");
            openModalLock();
        } catch (e) {
            log("<span style='color:red'>A log nem tölthető be.</span>");
        }
    }

    function closeLog() {
        const dlg = document.getElementById("logDialog");
        if (!dlg || !dlg.classList.contains("open")) return;
        dlg.classList.remove("open");
        document.documentElement.classList.remove("modal-open");
        document.body.classList.remove("modal-open");
        window.scrollTo(0, savedScrollY);
    }

    // A log nyomtatasa / PDF-be mentese (a bongeszo beepitett panelje).
    function printLog() {
        window.print();
    }

    // Torles (a stats.php-val) — a paros .log-ot is torli.
    async function del(filename) {
        if (!confirm("Biztosan törlöd ezt a gyakorlást?\n(" + filename + ")")) return;
        try {
            const res = await fetch("stats.php?action=delete&file=" + encodeURIComponent(filename) + "&t=" + Date.now());
            let data = null;
            try { data = await res.json(); } catch (e2) { data = null; }
            if (data && data.success) {
                log("<b>Törölve:</b> " + filename);
                loadStats();
                return;
            }
            // Reszletes hiba (a szerver diagnostikaja is ide kerul).
            if (data && data.error) {
                log("<span style='color:red'>" + esc(data.error) + "</span>");
                const extra = [];
                if (data.php_user) extra.push("PHP felhasználó: " + esc(data.php_user));
                if (data.mappa_irhato !== undefined) extra.push("mappa írható: " + (data.mappa_irhato ? "igen" : "NEM"));
                if (data.mappa_tulajdonos) extra.push("mappa tulajdonos: " + esc(data.mappa_tulajdonos));
                if (data.fajl_irhato !== undefined) extra.push("fájl írható: " + (data.fajl_irhato ? "igen" : "NEM"));
                if (data.fajl_tulajdonos) extra.push("fájl tulajdonos: " + esc(data.fajl_tulajdonos));
                if (data.php_hiba) extra.push("PHP: " + esc(data.php_hiba));
                if (extra.length) log("<span style='color:#ffcc00'>" + extra.join(" · ") + "</span>");
                return;
            }
            log("<span style='color:red'>Törlési hiba (HTTP " + res.status + ").</span>");
        } catch (e) {
            log("<span style='color:red'>Hálózati hiba a törléskor.</span>");
        }
    }

    function log(msg) {
        const box = document.getElementById("consoleLog");
        if (!box) return;
        box.innerHTML += msg + "<br>";
        box.scrollTop = box.scrollHeight;
    }

    // Egyszeru HTML-escape (a nevek/datumok biztonsagos megjelenitesehez).
    function esc(v) {
        return String(v === undefined || v === null ? "" : v)
            .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
    }
    // Az onclick-be illesztett ertek escape-elese.
    function enc(v) {
        return String(v === undefined || v === null ? "" : v).replace(/'/g, "\\'");
    }

    // Globalis kitevok (a HTML onclick-jeihez).
    window.statsFilter = filter;
    window.statsSort = sort;
    window.statsDetails = details;
    window.statsLog = viewLog;
    window.statsDelete = del;
    window.statsCloseDialog = closeDialog;
    window.statsCloseLog = closeLog;
    window.statsPrintLog = printLog;

})();