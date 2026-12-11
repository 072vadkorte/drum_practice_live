/* drums.js
   Dobkeszlet beallito oldal logikaja.
   - Keszetlista betoltese (drums.php?action=list)
   - Keszet betoltese (drums/<fajl>.json)
   - Elonezet: mini kotta a kozos vonal-logikaval, fej az fp_* pozicio szerint
   - Mentes VPS-re (drums.php?action=save) es letoltes PC-re
   - Keszet torlese (drums.php?action=delete)
   - Reset
   A táblázat a hangszerek ALAPADATAI: név, rövid név, MIDI-k.
   (A fejforma és a kotta-előnézet NEM itt van: az adat a KOTTÁBÓL jön.) */

(function () {
    "use strict";

    // Az aktiv (utoljara betoltott) keszlet kulcsa a localStorage-ban.
    // Egységes a scores.js-sel (es kesobb az index.js-sel).
    const ACTIVE_KIT_KEY = "drumActiveKit";

    // A VEDETT alap-keszlet: NEM torolheto (sem a feluleten, sem a szerveren),
    // es keszlet torlese eseten az app erre all at — igy mindig van ervenyes keszlet.
    const DEFAULT_KIT = "default.json";

    // A KOZOS rajzolo (score-render.js) — a KINÉZET egy forrasa.
    const SR = window.ScoreRender;

    let currentFileName = "";
    let kitInstruments = [];        // a betoltott keszlet hangszerei
    let dirty = false;              // van-e NEM MENTETT modositas

    window.addEventListener("DOMContentLoaded", async function () {
        // A kalibracios sor allapotanak kiirasa (a mentett ertek).
        refreshCalibStatus();
        // A kalibracios overlay indito gombja.
        const csb = document.getElementById("calibStartBtn");
        if (csb) csb.addEventListener("click", startCalib);
        // A kalibracios overlay: kattintas a hatterre -> bezar (mint a dialog).
        const cov = document.getElementById("calibOverlay");
        if (cov) cov.addEventListener("click", function (e) {
            if (e.target === cov) window.drumsCalibClose();
        });
        // ESC -> a kalibracios overlay bezarasa.
        document.addEventListener("keydown", function (e) {
            if (e.key === "Escape" && cov && cov.classList.contains("open")) {
                window.drumsCalibClose();
            }
        });
        await loadKitList(true);
    });


    // A keszletlista betoltese a drums/ mappabol (drums.php?action=list).
    // Az aktiv (utoljara betoltott) keszletet a localStorage adja (drumActiveKit),
    // egységesen a scores.js-sel.
    async function loadKitList(loadFirst) {
        try {
            const r = await fetch("drums.php?action=list&t=" + Date.now());
            const files = await r.json();
            const select = document.getElementById("kitSelect");
            const prev = currentFileName || select.value;

            select.innerHTML = '<option value="">-- Válassz készletet... --</option>' +
                               '<option value="__NEW__">+ Új dobkészlet...</option>';
            (files || []).forEach(function (f) {
                const opt = document.createElement("option");
                opt.value = f;
                opt.textContent = f;
                select.appendChild(opt);
            });

            if (files && files.includes(prev)) {
                select.value = prev;
            } else if (loadFirst && files && files.length) {
                // Indulaskor az utoljara betoltott keszlet (localStorage).
                let last = "";
                try { last = localStorage.getItem(ACTIVE_KIT_KEY) || ""; } catch (e) {}
                const target = (last && files.includes(last)) ? last : files[0];
                select.value = target;
                await loadKit(target, false);   // indulaskor NEM valtoztatja az aktivat
            }
        } catch (e) {
            log("<span style='color:red'>Hiba a készlet lista lekérdezéséhez.</span>");
        }
    }

    // SZERKESZTES: a legorduloben kivalasztott keszlet betoltese a tablazatba.
    //  NEM teszi aktivva (azt a "Gyakorloba" gomb teszi) — es CSAK akkor,
    //  ha nincs nem mentett modositas (különben elveszne).
    function onLoadBtnClick() {
        const sel = document.getElementById("kitSelect");
        if (!sel.value) { alert("Válassz egy készletet!"); return; }
        if (dirty) {
            log("<span style='color:#ffcc00'>Előbb mentsd a fájlt " +
                "(nem mentett módosításaid vannak).</span>");
            return;
        }
        loadKit(sel.value, false);
    }

    // Egy keszlet betoltese.
    //  makeActive = true: EZ lesz az aktiv keszlet (a Gyakorloba gomb hivja).
    async function loadKit(filename, makeActive) {
        if (!filename) return;

        if (filename === "__NEW__") {
            currentFileName = "";
            dirty = false;
            renderInstruments(emptyTemplate());
            log("<b>Üres új dobkészlet sablon betöltve.</b>");
            return;
        }

        currentFileName = filename;
        try {
            const r = await fetch("drums/" + filename + "?t=" + Date.now());
            if (r.ok) {
                const data = await r.json();
                kitInstruments = data.instruments || [];
                renderInstruments(kitInstruments);
                dirty = false;          // betoltve = nincs nem mentett modositas
                // Az aktiv keszlet CSAK a "Gyakorloba" gombnal valtozik.
                if (makeActive) {
                    try { localStorage.setItem(ACTIVE_KIT_KEY, filename); } catch (e) {}
                    log("<b>Aktív készlet:</b> " + esc(filename) +
                        " — a Gyakorló ezt használja.");
                } else {
                    log("<b>Betöltve szerkesztésre:</b> " + esc(filename) +
                        " (" + kitInstruments.length + " hangszer)");
                }
            } else {
                log("<span style='color:red'>Nem található: " + filename + "</span>");
            }
        } catch (e) {
            log("<span style='color:red'>Hiba a fájl olvasásakor.</span>");
        }
    }

    // A legorduloben kivalasztott keszlet AKTIVVA tetele (a gyakorlohoz).
    //  Nem lep at az oldalrol — csak beallitja + logol.
    function setActiveKit() {
        const sel = document.getElementById("kitSelect");
        const name = sel ? sel.value : "";
        if (!name || name === "__NEW__") {
            log("<span style='color:#ffcc00'>Előbb válassz készletet a listából!</span>");
            return;
        }
        try { localStorage.setItem(ACTIVE_KIT_KEY, name); } catch (e) {}
        log("<b>Aktív készlet:</b> " + esc(name) + " — a Gyakorló ezt használja.");
    }

    // Ures sablon: az alap hangszer-sorrenddel (a default.json-nal egyezoen),
    // a szokasos fejformakkal es a POZÍCIÓKKAL (step/octave -> h):
    //   h=1 D4, h=3 F4, h=5 A4, h=6 B4, h=7 C5, h=9 E5, h=10 F5, h=11 G5, h=12 A5
    function emptyTemplate() {
        return [
            { name: "Szünet",        shortName: "SZN", primaryNote: null, altNote: null, head: "rest",     step: "B", octave: 4 },
            { name: "Kick",         shortName: "", primaryNote: null, altNote: null, head: "solid",    step: "F", octave: 4 },
            { name: "Snare",        shortName: "", primaryNote: null, altNote: null, head: "solid",    step: "C", octave: 5 },
            { name: "Rimshot",      shortName: "", primaryNote: null, altNote: null, head: "x",        step: "C", octave: 5 },
            { name: "Tom 1",        shortName: "", primaryNote: null, altNote: null, head: "solid",    step: "E", octave: 5 },
            { name: "Tom 2",        shortName: "", primaryNote: null, altNote: null, head: "solid",    step: "A", octave: 4 },
            { name: "Tom 3",        shortName: "", primaryNote: null, altNote: null, head: "solid",    step: "F", octave: 4 },
            { name: "Hi-Hat (Cl)",  shortName: "", primaryNote: null, altNote: null, head: "x",        step: "G", octave: 5 },
            { name: "Hi-Hat (Op)",  shortName: "", primaryNote: null, altNote: null, head: "circle-x", step: "G", octave: 5 },
            { name: "Hi-Hat Pedal","shortName": "", primaryNote: null, altNote: null, head: "x",        step: "D", octave: 4 },
            { name: "Crash 1",      shortName: "", primaryNote: null, altNote: null, head: "x",        step: "A", octave: 5 },
            { name: "Crash 2",      shortName: "", primaryNote: null, altNote: null, head: "x",        step: "A", octave: 5 },
            { name: "Ride",         shortName: "", primaryNote: null, altNote: null, head: "triangle", step: "F", octave: 5 },
            { name: "Bell",         shortName: "", primaryNote: null, altNote: null, head: "triangle", step: "F", octave: 5 }
        ];
    }

    // A hangszerek tablazatba rajzolasa (a Fejforma-legorduloval es a
    // kotta-előnézettel egyutt). A cellakba DOM-elemek kerulnek (nem innerHTML),
    // mert a legordulo es az SVG-előnézet dinamikus.
    function renderInstruments(instruments) {
        const tbody = document.getElementById("instrumentTableBody");
        tbody.innerHTML = "";

        // MINDEN modositas a tablazatban NEM MENTETT allapotot jelent.
        //  Egyetlen (capture-modu) figyelo eleg: a change/input esemenyeket
        //  a tablazat gyerekeitol is elkapja, igy nem kell minden mezohoz
        //  kulon hozzarendelni.
        if (!tbody.getAttribute("data-dirty-hook")) {
            tbody.setAttribute("data-dirty-hook", "1");
            ["change", "input"].forEach(function (ev) {
                tbody.addEventListener(ev, function () { dirty = true; }, true);
            });
        }

        instruments.forEach(function (inst) {
            const tr = document.createElement("tr");

            // A SZUNET sor LATHATATLAN (a kodban megmarad, a mentes is
            // megtalalja a DOM-ban — csak a felhasznalo nem latja).
            // Igy senki nem tudja elrontani a szunet beallitasait.
            const isRest = String(inst.head || "").toLowerCase() === "rest";
            if (isRest) tr.style.display = "none";

            // 1) A - gomb.
            const tdAct = document.createElement("td");
            tdAct.className = "col-action";
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "row-btn row-btn-remove";
            btn.setAttribute("onclick", "drumsRemoveRow(this)");
            btn.textContent = "-";
            tdAct.appendChild(btn);
            tr.appendChild(tdAct);

            // 2) Nev.
            const tdName = document.createElement("td");
            const inName = document.createElement("input");
            inName.type = "text";
            inName.className = "inst-name";
            inName.value = inst.name || "";
            tdName.appendChild(inName);
            tr.appendChild(tdName);

            // 3) Rövid nev.
            const tdShort = document.createElement("td");
            const inShort = document.createElement("input");
            inShort.type = "text";
            inShort.className = "inst-short";
            inShort.maxLength = 3;
            inShort.placeholder = "max 3";
            inShort.value = inst.shortName || "";
            tdShort.appendChild(inShort);
            tr.appendChild(tdShort);

            // 4) Elsődleges MIDI.
            const tdPrim = document.createElement("td");
            const inPrim = document.createElement("input");
            inPrim.type = "number";
            inPrim.className = "inst-primary";
            inPrim.value = numVal(inst.primaryNote);
            tdPrim.appendChild(inPrim);
            tr.appendChild(tdPrim);

            // 5) Alternatív MIDI.
            const tdAlt = document.createElement("td");
            const inAlt = document.createElement("input");
            inAlt.type = "number";
            inAlt.className = "inst-alt";
            inAlt.placeholder = "opcionális";
            inAlt.value = numVal(inst.altNote);
            tdAlt.appendChild(inAlt);
            tr.appendChild(tdAlt);

            // 6) Fejforma (legordulo).
            const tdHead = document.createElement("td");
            const headSel = buildHeadSelect(inst);
            tdHead.appendChild(headSel);
            tr.appendChild(tdHead);

            // 7) Pozíció (▼ szam ▲) — a step/octave-bol szamolt h ertekkel.
            const tdHely = document.createElement("td");
            const dia0 = diaOf(inst.step, inst.octave);
            const h0 = (dia0 === null) ? 5 : diaToH(dia0);
            const helyBox = buildHelyControl(h0, function (newH) {
                redrawPreview();
            });
            tdHely.appendChild(helyBox);
            tr.appendChild(tdHely);

            // 8) Előnézet (mini kotta) ? a valtozasra ujrarajzoljuk.
            const tdPrev = document.createElement("td");
            tdPrev.className = "preview-cell";
            function currentPreview() {
                const dia = hToDia(helyBox.getValue());
                const so = diaToStepOctave(dia);
                return buildPreview({
                    head: headSel.value, step: so.step, octave: so.octave
                });
            }
            function redrawPreview() {
                const fresh = currentPreview();
                if (tdPrev.firstChild) tdPrev.replaceChild(fresh, tdPrev.firstChild);
                else tdPrev.appendChild(fresh);
            }
            tdPrev.appendChild(currentPreview());
            tr.appendChild(tdPrev);

            // A legordulo valtozasakor is frissul az előnézet.
            headSel.addEventListener("change", redrawPreview);

            tbody.appendChild(tr);
        });

        appendPlannedRow();
    }

    // Inaktiv (tervezett) sor alul: zold + gombbal, a mezok letiltva.
    // A + nyomasara a sor aktivalodik (piros - lesz), es alatta uj inaktiv sor jon.
    function appendPlannedRow() {
        const tbody = document.getElementById("instrumentTableBody");
        const tr = document.createElement("tr");
        tr.className = "planned-row";

        tr.innerHTML =
            '<td class="col-action"><button type="button" class="row-btn row-btn-add" ' +
            'onclick="drumsActivateRow(this)">+</button></td>' +
            '<td><input type="text" class="inst-name" disabled></td>' +
            '<td><input type="text" class="inst-short" maxlength="3" placeholder="max 3" disabled></td>' +
            '<td><input type="number" class="inst-primary" disabled></td>' +
            '<td><input type="number" class="inst-alt" placeholder="opcionális" disabled></td>' +
            '<td><select class="head-select" disabled>' +
                HEAD_OPTIONS.map(function (o) {
                    return '<option value="' + o.value + '">' + o.label + '</option>';
                }).join("") +
            '</select></td>' +
            '<td><div class="hely-box">' +
                '<button type="button" class="hely-btn" disabled>\u25BC</button>' +
                '<span class="hely-val">5</span>' +
                '<button type="button" class="hely-btn" disabled>\u25B2</button>' +
            '</div></td>' +
            '<td class="preview-empty">(nincs)</td>';

        tbody.appendChild(tr);
    }

    // A zold + nyomasara: a sor aktiv lesz (mezok ihatoak), a gomb piros -ra
    // valt, es alatta uj inaktiv sor jon. Az előnézet helyere is rajzolunk.
    function activateRow(btn) {
        const tr = btn.closest("tr");
        if (!tr) return;
        dirty = true;                   // a sor aktivalasa is modositas
        tr.classList.remove("planned-row");
        tr.querySelectorAll("input, select").forEach(function (el) { el.disabled = false; });
        btn.className = "row-btn row-btn-remove";
        btn.innerText = "-";
        btn.setAttribute("onclick", "drumsRemoveRow(this)");

        // Az előnézet-cella: csereljuk a "?" helyere egy mini kottat, es
        // kotjuk a Pozíció-vezerlot + a fejforma-legordulot az ujrarajzolashoz.
        const prevTd = tr.querySelector(".preview-empty");
        if (prevTd) {
            prevTd.className = "preview-cell";
            prevTd.innerHTML = "";
            const headSel = tr.querySelector(".head-select");
            const helyBox = tr.querySelector(".hely-box");
            const hVal = helyBox ? parseInt(helyBox.querySelector(".hely-val").textContent, 10) : 5;

            function drawPrev() {
                const dia = hToDia(hVal);
                const so = diaToStepOctave(dia);
                return buildPreview({
                    head: headSel ? headSel.value : "solid",
                    step: so.step, octave: so.octave
                });
            }
            prevTd.appendChild(drawPrev());

            // A Pozíció-vezerlo uj gombjai (az aktiv sorban mar nem disabled).
            if (helyBox) {
                helyBox.innerHTML = "";
                const newBox = buildHelyControl(hVal, function () {
                    const fresh = buildPreview({
                        head: headSel ? headSel.value : "solid",
                        step: diaToStepOctave(hToDia(newBox.getValue())).step,
                        octave: diaToStepOctave(hToDia(newBox.getValue())).octave
                    });
                    prevTd.replaceChild(fresh, prevTd.firstChild);
                });
                helyBox.parentNode.replaceChild(newBox, helyBox);
            }

            if (headSel) {
                headSel.addEventListener("change", function () {
                    const box = tr.querySelector(".hely-box");
                    const hv = box ? box.getValue() : 5;
                    const so = diaToStepOctave(hToDia(hv));
                    const fresh = buildPreview({
                        head: headSel.value, step: so.step, octave: so.octave
                    });
                    prevTd.replaceChild(fresh, prevTd.firstChild);
                });
            }
        }

        appendPlannedRow();
    }

    // (A fejforma + kotta-előnézet kódja TÖRÖLVE: az adat a KOTTÁBÓL jön,
    //  a készlet csak az alapadatokat / MIDI-ket tartalmazza.)

    // --- Segedfuggvenyek -------------------------------------------------

    function esc(s) {
        return String(s == null ? "" : s)
            .replace(/&/g, "&amp;").replace(/"/g, "&quot;")
            .replace(/</g, "&lt;").replace(/>/g, "&gt;");
    }
    function numVal(v) {
        return (v === null || v === undefined || v === "") ? "" : v;
    }

    // (A FEJFORMA-legördülő TÖRÖLVE: a fejforma a KOTTÁBÓL jön, nem a készletből.)

    // Egy sor torlese.
    function drumsRemoveRow(btn) {
        const tr = btn.closest("tr");
        if (tr) { tr.remove(); dirty = true; }
    }

    // Az adatok osszegyujtese a menteshez (a Fejforma + a POZÍCIÓ is).
    // A pozíció a ▼▲ vezérlőből jön (h ertek) -> step/octave a JSON-ba.
    function collectData() {
        const kitName = currentFileName ? currentFileName.replace(/\.json$/i, "") : "Ismeretlen";
        const rows = document.querySelectorAll("#instrumentTableBody tr:not(.planned-row)");
        const instruments = [];

        rows.forEach(function (row) {
            const name = row.querySelector(".inst-name").value;
            if (!name) return;
            const shortName = (row.querySelector(".inst-short").value || "").trim().substring(0, 3);
            const pv = row.querySelector(".inst-primary").value;
            const av = row.querySelector(".inst-alt").value;
            const headSel = row.querySelector(".head-select");
            const head = headSel ? headSel.value : "solid";

            // A POZÍCIÓ: a vezérlő aktuális h értéke -> dia -> step/octave.
            const helyBox = row.querySelector(".hely-box");
            const h = (helyBox && typeof helyBox.getValue === "function")
                ? helyBox.getValue() : 5;
            const so = diaToStepOctave(hToDia(h));

            instruments.push({
                name: name,
                shortName: shortName,
                primaryNote: pv !== "" ? parseInt(pv, 10) : null,
                altNote: av !== "" ? parseInt(av, 10) : null,
                head: head,
                step: so.step,
                octave: so.octave
            });
        });

        return { kitName: kitName, instruments: instruments };
    }

    // --- Dialog ----------------------------------------------------------

    // Egyszeru parbeszed (Promise). A gomb felirata (yesLabel) es a beviteli
    //  mezo helyettesito szovege (placeholder) is atadhato — pl. "(adj nevet)".
    function showDialog(title, text, withInput, defaultValue, yesLabel, placeholder) {
        return new Promise(function (resolve) {
            const overlay = document.getElementById("drumsDialog");
            const titleEl = document.getElementById("dialogTitle");
            const textEl = document.getElementById("dialogText");
            const inputEl = document.getElementById("dialogInput");
            const yesBtn = document.getElementById("dialogYesBtn");
            const noBtn = document.getElementById("dialogNoBtn");

            titleEl.innerText = title;
            textEl.innerText = text;
            inputEl.style.display = withInput ? "block" : "none";
            inputEl.value = defaultValue || "";
            inputEl.placeholder = placeholder || "";
            yesBtn.innerText = yesLabel || "Igen";
            noBtn.style.display = withInput ? "none" : "inline-block";

            function close(result) {
                overlay.classList.remove("open");
                yesBtn.onclick = null;
                noBtn.onclick = null;
                resolve(result);
            }
            yesBtn.onclick = function () { close(withInput ? inputEl.value : true); };
            noBtn.onclick = function () { close(false); };
            overlay.classList.add("open");
            if (withInput) inputEl.focus();
        });
    }

    function normalizeName(name) {
        let f = String(name || "").trim();
        if (!f) return "";
        if (!f.toLowerCase().endsWith(".json")) f += ".json";
        return f;
    }

    // A beviteli mezo helyettesito szovege (placeholder): uj fajl eseten
    //  ez mutatja, hogy nevet kell adni. A mezoben NINCS szoveg (nem kell
    //  torolni) — a user egyszeruen beirja a nevet.
    const NAME_PLACEHOLDER = "(adj nevet)";

    // A fajlnev megkerdezese. Visszaad: a vegleges fajlnevet, vagy null-t
    //  (ha a user megsebezte, vagy nem adott nevet).
    async function askFileName() {
        if (!currentFileName) {
            const entered = await showDialog("Mentés",
                "Add meg a mentendő JSON fájl nevét:", true, "", "Mentés", NAME_PLACEHOLDER);
            if (entered === null) return null;
            const name = normalizeName(entered);
            if (!name) {
                log("<span style='color:#ffcc00'>Adj nevet a fájlnak (a fájl mentéséhez név kell).</span>");
                return null;
            }
            return name;
        }
        const keep = await showDialog("Felülírás", "Megtartod a nevet (" + currentFileName + ") és felülírod?", false, "", "Igen");
        if (keep === null) return null;
        if (keep === true) return currentFileName;
        const entered = await showDialog("Új név", "Add meg az új JSON fájl nevét:", true, "", "Mentés", NAME_PLACEHOLDER);
        if (entered === null) return null;
        const name = normalizeName(entered);
        if (!name) {
            log("<span style='color:#ffcc00'>Adj nevet a fájlnak (a fájl mentéséhez név kell).</span>");
            return null;
        }
        return name;
    }

    // Mentes a VPS-re (drums/ mappa, drums.php-val).
    async function saveToVps() {
        const data = collectData();
        const fileName = await askFileName();
        if (!fileName) return;
        currentFileName = fileName;

        try {
            const r = await fetch("drums.php?action=save", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ filename: currentFileName, content: data })
            });
            const txt = await r.text();
            if (r.ok) {
                dirty = false;          // mentve = nincs nem mentett modositas
                log("<b>Sikeres mentés (VPS):</b> drums/" + currentFileName);
                await loadKitList(false);
                document.getElementById("kitSelect").value = currentFileName;
            } else {
                log("<span style='color:red'>Hiba a mentésnél (" + r.status + "): " + txt + "</span>");
            }
        } catch (e) {
            log("<span style='color:red'>Hálózati hiba: " + e.message + "</span>");
        }
    }

    // Mentes a sajat gepre (letoltes).
    async function saveToPc() {
        const data = collectData();
        const fileName = await askFileName();
        if (!fileName) return;
        currentFileName = fileName;
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json;charset=utf-8" });
        const link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        link.download = fileName;
        link.click();
        dirty = false;                  // mentve = nincs nem mentett modositas
        log("<b>Mentve a gépre:</b> " + fileName);
    }

    // Reset: a beállított értékek visszaállítása (a fájl nem változik).
    function resetValues() {
        const rows = document.querySelectorAll("#instrumentTableBody tr");
        if (!rows.length) return;
        showDialog("Reset", "Visszaállítod a beállított értékeket? (A fájl nem változik.)", false, "", "Igen")
            .then(function (ok) {
                if (ok !== true) return;
                rows.forEach(function (row) {
                    if (row.classList.contains("planned-row")) return; // csak az aktivakat
                    row.querySelector(".inst-short").value = "";
                    row.querySelector(".inst-primary").value = "";
                    row.querySelector(".inst-alt").value = "";
                });
                log("<b>Értékek visszaállítva (a fájl nem változott).</b>");
            });
    }

    // Készlet törlése (drums.php-val).
    async function deleteKit() {
        const sel = document.getElementById("kitSelect");
        const filename = sel.value;
        if (!filename || filename === "__NEW__") { alert("Válassz ki egy létező készletet!"); return; }
        // A vedett alap-keszlet (default.json) NEM torolheto.
        if (filename.toLowerCase() === DEFAULT_KIT) {
            log("<span style='color:#ffcc00'>A " + DEFAULT_KIT + " (alap-készlet) nem törölhető.</span>");
            return;
        }

        const ok = await showDialog("Törlés", 'Biztosan törlöd a(z) "' + filename + '" készletet?', false, "", "Igen");
        if (ok !== true) return;

        try {
            const r = await fetch("drums.php?action=delete&file=" +
                encodeURIComponent(filename) + "&t=" + Date.now());
            let data = null;
            try { data = await r.json(); } catch (e2) { data = null; }
            if (data && data.success) {
                log("<b>Készlet törölve:</b> drums/" + esc(filename));
                // Ha a torolt keszlet volt az aktiv, a Gyakorlo a vedett alap-keszletre all at.
                try {
                    if ((localStorage.getItem(ACTIVE_KIT_KEY) || "") === filename) {
                        localStorage.setItem(ACTIVE_KIT_KEY, DEFAULT_KIT);
                    }
                } catch (e) {}
                currentFileName = "";
                sel.value = "";
                await loadKitList(false);            // legordulo frissitese
                await loadKit(DEFAULT_KIT, false);   // atallas a vedett alap-keszletre
                sel.value = DEFAULT_KIT;             // a legordulo is ezt mutassa
            } else {
                // Reszletes hiba (a szerver diagnosztikaja is ide kerul).
                log("<span style='color:red'>Hiba a törlésnél: " +
                    esc((data && data.error) || ("HTTP " + r.status)) + "</span>");
                const extra = [];
                if (data && data.php_user) extra.push("PHP felhasználó: " + esc(data.php_user));
                if (data && data.mappa_irhato !== undefined) extra.push("mappa írható: " + (data.mappa_irhato ? "igen" : "NEM"));
                if (data && data.mappa_tulajdonos) extra.push("mappa tulajdonos: " + esc(data.mappa_tulajdonos));
                if (data && data.php_hiba) extra.push("PHP: " + esc(data.php_hiba));
                if (extra.length) log("<span style='color:#ffcc00'>" + extra.join(" · ") + "</span>");
            }
        } catch (e) {
            log("<span style='color:red'>Nem sikerült elérni a szervert.</span>");
        }
    }

    function log(msg) {
        const box = document.getElementById("consoleLog");
        if (!box) return;
        box.innerHTML += msg + "<br>";
        box.scrollTop = box.scrollHeight;
    }

    // =====================================================================
    //  FEJFORMA + KOTTA-ELŐNÉZET (a készlet a FORRÁS)
    // =====================================================================
    //
    // A hangszer "kottázási szabálya": head (fejforma) + step/octave (hely).
    // EZT használja az előnézet ÉS a kottaszerkesztő (scores.js) is ? így
    // nincs kétféle igazság.
    //
    // A head lehetséges értékei (a legördülőben is ezek vannak):
    //   solid     telt fej
    //   x         X
    //   circle-x  zárójeles X
    //   triangle  áthúzott/magas X  (a diamond ugyanaz)
    //   rest      szünet
    // A "ghost" (zárójeles TELT fej) NEM itt van: azt a kottaszerkesztőben
    // adjuk meg, nem a készlet szintjén.

    // A fejformak (a legordulo opcioi). NEV + a HTML-ben tarolt ERTEK.
    //  - a nevek ROVIDEK es tisztak (nincs emoji, nincs hangszer-megjegyzes,
    //    mert pl. az X nem csak a hi-hat jele);
    //  - a "ghost" (zarojeles TELT fej) NEM itt van: azt a kottaszerkesztoben
    //    adjuk meg, nem a keszlet szintjen;
    //  - a "diamond" ugyanazt rajzolja, mint a "triangle" -> nem kulon opcio.
    const HEAD_OPTIONS = [
        { value: "solid",    label: "telt" },
        { value: "x",        label: "X" },
        { value: "circle-x", label: "zárójeles X" },
        { value: "triangle", label: "áthúzott/magas X" },
        { value: "rest",     label: "szünet" }
    ];

    const NS_SVG = "http://www.w3.org/2000/svg";

    // A diatónikus index (a fuggoleges helyhez) ? CSAK az előnézethez.
    const STEP_INDEX = { C: 0, D: 1, E: 2, F: 3, G: 4, A: 5, B: 6 };
    const STEP_NAMES = ["C", "D", "E", "F", "G", "A", "B"];
    // A legfelso vonal az F5 = 38 (mint az index.js-ben: STAFF_TOP_REF = 38).
    const TOP_DIA = 38;

    // --- A POZÍCIÓ (h) rendszer ----------------------------------------------
    //
    // A felhasznalo a "Pozíció" oszlopban EGESZ lepesekkel allitja a magassagot.
    // Minden fokozat VALODI hang (diatonikus), nincs fel lepes:
    //   h=1  -> D4 (dia 29) = a legalso vonal ALATT (1 vonalkozzel)
    //   h=2  -> E4 (dia 30) = az 5. (legalso) vonal
    //   h=3  -> F4 (dia 31) = 4. vonalkoz
    //   h=4  -> G4 (dia 32) = a 4. vonal
    //   h=5  -> A4 (dia 33) = 3. vonalkoz
    //   h=6  -> B4 (dia 34) = a 3. (kozepso) vonal
    //   h=7  -> C5 (dia 35) = 2. vonalkoz
    //   h=8  -> D5 (dia 36) = a 2. vonal
    //   h=9  -> E5 (dia 37) = 1. vonalkoz
    //   h=10 -> F5 (dia 38) = az 1. (legfelso) vonal
    //   h=11 -> G5 (dia 39) = a legfelso vonal folott
    //   h=12 -> A5 (dia 40) = elmeleti
    //   h=13 -> B5 (dia 41) = elmeleti
    //   h=14 -> C6 (dia 42) = elmeleti
    //
    //  A kapcsolat: dia = 28 + h  es  h = dia - 28  (mindket irany EGESZ).
    //  A tartomany: 1 .. 14 (a gerenda/akcentus jeleke NEM ide tartozik).
    const HELY_MIN = 1;
    const HELY_MAX = 14;

    function hToDia(h) { return 28 + parseInt(h, 10); }
    function diaToH(dia) { return parseInt(dia, 10) - 28; }

    function diaToStepOctave(dia) {
        const d = parseInt(dia, 10);
        return { step: STEP_NAMES[((d % 7) + 7) % 7], octave: Math.floor(d / 7) };
    }

    function diaOf(step, octave) {
        const s = STEP_INDEX[String(step || "").toUpperCase()];
        if (s === undefined) return null;
        const o = parseInt(octave, 10);
        if (isNaN(o)) return null;
        return (o * 7) + s;
    }

    // A h ertek kijelzese: egesz ha egesz, fel ha fel (most mindig egesz).
    function fmtH(h) {
        const v = Math.round(h * 2) / 2;
        return (Math.abs(v - Math.round(v)) < 0.001) ? String(Math.round(v)) : v.toFixed(1);
    }

    // A hmx aktualis erteke px-ben (a --hmx-bol).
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
        return w > 0 ? w : 11.25;
    }


    // A teljes előnézet kirajzolása egy sorba (a hangszer adatai alapján).
    function buildPreview(inst) {
        const hmx = hmxPx();
        const box = document.createElement("div");
        box.className = "preview-box";

        const dia = diaOf(inst.step, inst.octave);
        if (dia === null) box.classList.add("missing");

        const W = hmx * 9;
        // A fuggoleges tartomany (topOf-egysegek, halfGap):
        //   h=14 (C6) -> dia 42 -> 38-42 = -4  (a legfelso vonal folott 4)
        //   h=10 (F5) -> dia 38 -> 0           (legfelso vonal)
        //   h=2  (E4) -> dia 30 -> 8           (legalso vonal)
        //   h=1  (D4) -> dia 29 -> 9           (a legalso vonal alatt)
        // A vonalak 0, 2, 4, 6, 8 lepesnel vannak.
        // A staffTop = hmx*4 -> a h=14 (topOf(-4)) = hmx*4 - 4*halfGap = hmx*2.
        // A h=1 (topOf(9)) = hmx*4 + 9*halfGap = hmx*8.5.
        // A viewBox magassaga: hmx*2 + hmx*8.5 + tartalek -> hmx*11.
        const H = hmx * 11;
        const svg = document.createElementNS(NS_SVG, "svg");
        svg.setAttribute("viewBox", "0 0 " + W + " " + H);
        svg.setAttribute("preserveAspectRatio", "xMidYMid meet");

        const halfGap = hmx / 2;
        const staffTop = hmx * 4;
        function topOf(stepFromTop) { return staffTop + stepFromTop * halfGap; }

        for (let i = 0; i < 5; i++) {
            const ln = document.createElementNS(NS_SVG, "line");
            ln.setAttribute("x1", 0);
            ln.setAttribute("x2", W);
            ln.setAttribute("y1", topOf(i * 2));
            ln.setAttribute("y2", topOf(i * 2));
            ln.setAttribute("stroke", "#000");
            ln.setAttribute("stroke-width", 1);
            svg.appendChild(ln);
        }

        const cx = W / 2;
        const head = String(inst.head || "solid").toLowerCase();

        if (head === "rest") {
            // Az elonezet szunete: nyolcad (a restTypeOf alapertelmezese).
            SR.restPaths(cx, topOf(4), hmx).forEach(function (seg) {
                const p = document.createElementNS(NS_SVG, "path");
                p.setAttribute("d", seg.d);
                p.setAttribute("fill", "none");
                p.setAttribute("stroke", "#000");
                p.setAttribute("stroke-width", seg.w);
                p.setAttribute("stroke-linecap", "round");
                svg.appendChild(p);
            });
        } else if (dia === null) {
            const t = document.createElementNS(NS_SVG, "text");
            t.setAttribute("x", cx);
            t.setAttribute("y", topOf(4));
            t.setAttribute("text-anchor", "middle");
            t.setAttribute("dominant-baseline", "central");
            t.setAttribute("font-size", hmx * 1.6);
            t.setAttribute("font-weight", "bold");
            t.setAttribute("fill", "#cc0000");
            t.textContent = "?";
            svg.appendChild(t);
        } else {
            // A fuggoleges hely: a dia 1-et lep = 1 fel-vonalkoz (halfGap),
            // es a TOP_DIA (38 = F5) a legfelso vonalon van (topOf(0)).
            //  FONTOS: NEM /2! A topOf mar halfGap-egysegeket szamol,
            //  a dia pedig 1-et lep halfGap-enkent (vonal <-> vonalkoz).
            const y = topOf(TOP_DIA - dia);
            const rx = hmx * 0.65;
            const ry = hmx * 0.475;
            const sw = Math.max(1, hmx * 0.12);
            drawHeadShape(svg, head, cx, y, rx, ry, sw, hmx);
        }

        box.appendChild(svg);
        return box;
    }

    // Egy fejforma rajzolasa (az index.js headClassOf/drawNoteHead logikaja).
    // A "ghost" (zarojeles telt fej) NEM ide tartozik: azt a kottaszerkeszto
    // adja meg, nem a keszlet. A "diamond" ugyanaz, mint a "triangle".
    function drawHeadShape(svg, head, cx, y, rx, ry, sw, hmx) {
        const isX = (head === "x" || head === "circle-x" ||
                     head === "triangle" || head === "diamond");
        if (isX) {
            const l1 = document.createElementNS(NS_SVG, "line");
            l1.setAttribute("x1", cx - rx); l1.setAttribute("y1", y - ry);
            l1.setAttribute("x2", cx + rx); l1.setAttribute("y2", y + ry);
            l1.setAttribute("stroke", "#000"); l1.setAttribute("stroke-width", sw);
            svg.appendChild(l1);
            const l2 = document.createElementNS(NS_SVG, "line");
            l2.setAttribute("x1", cx + rx); l2.setAttribute("y1", y - ry);
            l2.setAttribute("x2", cx - rx); l2.setAttribute("y2", y + ry);
            l2.setAttribute("stroke", "#000"); l2.setAttribute("stroke-width", sw);
            svg.appendChild(l2);

            if (head === "circle-x") {
                ["(", ")"].forEach(function (ch, k) {
                    const t = document.createElementNS(NS_SVG, "text");
                    t.setAttribute("x", cx + (k === 0 ? -(rx + sw * 2) : (rx + sw * 2)));
                    t.setAttribute("y", y);
                    t.setAttribute("text-anchor", "middle");
                    t.setAttribute("dominant-baseline", "central");
                    t.setAttribute("font-size", hmx * 1.1);
                    t.setAttribute("fill", "#000");
                    t.textContent = ch;
                    svg.appendChild(t);
                });
            }
            if (head === "triangle" || head === "diamond") {
                const sl = document.createElementNS(NS_SVG, "line");
                sl.setAttribute("x1", cx - rx * 1.4); sl.setAttribute("y1", y);
                sl.setAttribute("x2", cx + rx * 1.4); sl.setAttribute("y2", y);
                sl.setAttribute("stroke", "#000"); sl.setAttribute("stroke-width", sw);
                svg.appendChild(sl);
            }
            return;
        }

        const el = document.createElementNS(NS_SVG, "ellipse");
        el.setAttribute("cx", cx); el.setAttribute("cy", y);
        el.setAttribute("rx", rx); el.setAttribute("ry", ry);
        el.setAttribute("fill", "#000");
        svg.appendChild(el);
    }

    // A fejforma legordulo (a sorban).
    function buildHeadSelect(inst) {
        const sel = document.createElement("select");
        sel.className = "head-select";
        HEAD_OPTIONS.forEach(function (o) {
            const opt = document.createElement("option");
            opt.value = o.value;
            opt.textContent = o.label;
            sel.appendChild(opt);
        });
        const cur = String(inst.head || "solid").toLowerCase();
        const known = HEAD_OPTIONS.some(function (o) { return o.value === cur; });
        sel.value = known ? cur : "solid";
        return sel;
    }

    // A POZÍCIÓ-vezérlő: ▼ gomb + szam + ▲ gomb. A valtozasra azonnal
    // ujrarajzolja az előnézetet (a h erteket a setter kapja).
    function buildHelyControl(h, onChange) {
        const box = document.createElement("div");
        box.className = "hely-box";

        const down = document.createElement("button");
        down.type = "button";
        down.className = "hely-btn";
        down.textContent = "\u25BC";
        down.title = "Lejjebb";

        const val = document.createElement("span");
        val.className = "hely-val";

        const up = document.createElement("button");
        up.type = "button";
        up.className = "hely-btn";
        up.textContent = "\u25B2";
        up.title = "Feljebb";

        let cur = clampH(h);
        val.textContent = fmtH(cur);

        function refresh() {
            val.textContent = fmtH(cur);
            down.disabled = (cur <= HELY_MIN);
            up.disabled = (cur >= HELY_MAX);
        }

        down.addEventListener("click", function () {
            if (cur <= HELY_MIN) return;
            cur -= 1;
            refresh();
            if (onChange) onChange(cur);
        });
        up.addEventListener("click", function () {
            if (cur >= HELY_MAX) return;
            cur += 1;
            refresh();
            if (onChange) onChange(cur);
        });

        refresh();
        box.appendChild(down);
        box.appendChild(val);
        box.appendChild(up);

        // A vezérlőn a getter/setter (a collectData innen olvassa).
        box.getValue = function () { return cur; };
        box.setValue = function (v) { cur = clampH(v); refresh(); };
        return box;
    }

    function clampH(h) {
        let v = Math.round(Number(h));
        if (isNaN(v)) v = 6;
        if (v < HELY_MIN) v = HELY_MIN;
        if (v > HELY_MAX) v = HELY_MAX;
        return v;
    }

    // =====================================================================
    //  KALIBRÁCIÓ — a kimeneti késés mérése (a kimeneti lánc késleltetése)
    // =====================================================================
    //
    // A böngésző/WebView gyakran NEM adja meg a `baseLatency`/`outputLatency`
    //  értékét (0), így a Gyakorló oldalon minden ütés szisztematikusan
    //  későbbre esne. Ezt itt MÉRJÜK: a dobos a kattogásra üt, mi pedig
    //  átlagoljuk az eltérést (ütés ideje - a hozzá tartozó kattogás ideje).
    // A mért értéket a localStorage-ba mentjük (drumLatencyMs), ahonnan a
    //  Gyakorló oldal (index.js) átveszi.
    const LATENCY_KEY = "drumLatencyMs";
    const CALIB_BEATS = 8;         // ennyi ütést mérünk (a beszámoló után)
    const CALIB_BPM = 80;          // kényelmes tempó a kalibráláshoz

    let calibCtx = null;           // a kalibráció saját AudioContext-je
    let calibInputBound = false;   // a MIDI-bemenet be van-e kötve
    let calibRunning = false;      // fut-e épp a mérés
    let calibTimes = [];           // a kattogások pontos idejei (audio-óra)
    let calibOffsets = [];         // a mért eltérések (ms)
    let calibTimer = null;
    let calibLastHitSec = 0;       // a legutóbbi elfogadott ütés ideje (rezgés-szűrés)
    const CALIB_BOUNCE_SEC = 0.025; // 25 ms — ugyanaz, mint a Gyakorlóban (BOUNCE_MS)

    // A mentett kalibrációs érték (ms) visszaadása — 0, ha nincs.
    function getSavedLatencyMs() {
        try {
            const v = parseInt(localStorage.getItem(LATENCY_KEY), 10);
            return (isFinite(v) && v >= 0 && v <= 500) ? v : 0;
        } catch (e) { return 0; }
    }

    // A kalibrációs sor allapotanak frissitese (a mentett ertek kiirasa).
    function refreshCalibStatus() {
        const el = document.getElementById("calibStatus");
        if (!el) return;
        const v = getSavedLatencyMs();
        if (v > 0) {
            el.innerHTML = "mért érték: <b>" + v + " ms</b> (ezt vonja le a Gyakorló)";
        } else {
            el.textContent = "nincs megadva (a Gyakorló a böngésző értékét használja)";
        }
    }

    // A kalibrációs overlay megnyitasa.
    function openCalib() {
        const ov = document.getElementById("calibOverlay");
        if (ov) ov.classList.add("open");
        const txt = document.getElementById("calibText");
        if (txt) txt.innerHTML = "Üss a <b>Snare-re</b> (a pergőre) minden kattogásra. " +
            CALIB_BEATS + " ütem, " + CALIB_BPM + " BPM (4-3-2-1 beszámoló után).";
        const prog = document.getElementById("calibProgress");
        if (prog) prog.textContent = "0 / " + CALIB_BEATS;
        const btn = document.getElementById("calibStartBtn");
        if (btn) { btn.disabled = false; btn.textContent = "▶ Indítás"; }
    }

    window.drumsCalibClose = function () {
        stopCalib();
        const ov = document.getElementById("calibOverlay");
        if (ov) ov.classList.remove("open");
    };

    // A kalibracios meres inditasa (a gomb hivja).
    window.drumsCalibrate = function () {
        openCalib();
    };

    // A mentett kalibracios ertek torlese.
    window.drumsCalibClear = function () {
        try { localStorage.removeItem(LATENCY_KEY); } catch (e) {}
        refreshCalibStatus();
        log("🎯 Kalibráció törölve.");
    };

    // A meres leallitasa + a MIDI-bemenet leoldasa.
    function stopCalib() {
        calibRunning = false;
        if (calibTimer) { clearTimeout(calibTimer); calibTimer = null; }
        if (calibCtx && calibCtx.state === "running") {
            try { calibCtx.suspend(); } catch (e) {}
        }
    }

    // A kalibracios meres LENYEGE: metronom + MIDI-utes gyujtes.
    //  A kattogasok pontos idejet (audio-ora) elore kiszamoljuk, es minden
    //  utesnel a LEGKOZELEBBI kattogashoz merjuk az elterest.
    async function startCalib() {
        const btn = document.getElementById("calibStartBtn");
        const prog = document.getElementById("calibProgress");
        const txt = document.getElementById("calibText");
        if (calibRunning) return;

        // 1) Audio-kontextus (a felhasznaloi kattintasra engedelyezett).
        if (!calibCtx) {
            calibCtx = new (window.AudioContext || window.webkitAudioContext)();
        }
        if (calibCtx.state === "suspended") {
            try { await calibCtx.resume(); } catch (e) {}
        }

        // 2) MIDI-bemenet bekotese (ha meg nincs).
        const ok = await ensureCalibMidi();
        if (!ok) {
            if (txt) txt.innerHTML = "<span style='color:red'>Nincs MIDI bemenet! " +
                "Csatlakoztasd a dobot, és próbáld újra.</span>";
            return;
        }

        // 3) A kattogasok kiszamitasa: 4-3-2-1 beszamolo, majd CALIB_BEATS ütem.
        //  Az osszes ido az AUDIO-ORA szerint (a hang a valosagban kicsit
        //  kesobb hallatszik, DE ez epp a merni kivant kesleltetes).
        const beatSec = 60 / CALIB_BPM;
        const t0 = calibCtx.currentTime + 0.12;   // kis rahagyas a resume-nak
        const countIn = 4;
        const totalClicks = countIn + CALIB_BEATS;
        calibTimes = [];
        for (let i = 0; i < totalClicks; i++) {
            const t = t0 + i * beatSec;
            calibTimes.push(t);
            // A beszamolo is szol (hogy a dobos felvegye a tempot), majd a
            //  mert ütemek (a 4 negyedes mintazat: 1. hangsulyos).
            const accent = (i < countIn)
                ? (i === 0)
                : (((i - countIn) % 4) === 0);
            playCalibClick(accent, t);
        }

        // 4) A meres kezdete: a beszamolo vege (az elso MERT utem).
        calibOffsets = [];
        calibRunning = true;
        const firstMeasured = t0 + countIn * beatSec;
        if (btn) { btn.disabled = true; btn.textContent = "⏳ Mérés…"; }
        if (txt) txt.textContent = "Üss a Snare-re minden kattogásra! " +
            "(4-3-2-1 beszámoló után " + CALIB_BEATS + " ütem)";

        // 5) Az utemek szamlalasa + a meres lezarasa.
        const updateProgress = function () {
            if (!calibRunning) return;
            const now = calibCtx.currentTime;
            const done = Math.max(0, Math.min(CALIB_BEATS,
                Math.floor((now - firstMeasured) / beatSec) + 1));
            if (prog) prog.textContent = done + " / " + CALIB_BEATS;
            if (now < t0 + totalClicks * beatSec + 0.3) {
                calibTimer = setTimeout(updateProgress, 100);
            } else {
                finishCalib();
            }
        };
        calibTimer = setTimeout(updateProgress, 100);
    }

    // A kalibracios koppanas (rovid, tiszta szinusz-burst).
    function playCalibClick(accent, when) {
        if (!calibCtx) return;
        const osc = calibCtx.createOscillator();
        const gain = calibCtx.createGain();
        osc.frequency.value = accent ? 1320 : 880;
        gain.gain.setValueAtTime(0.0001, when);
        gain.gain.exponentialRampToValueAtTime(accent ? 0.5 : 0.3, when + 0.001);
        gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.06);
        osc.connect(gain);
        gain.connect(calibCtx.destination);
        osc.start(when);
        osc.stop(when + 0.07);
    }

    // A MIDI-bemenet biztositasa a kalibraciohoz (a Gyakorlobol atvett minta).
    async function ensureCalibMidi() {
        if (calibInputBound) return true;
        if (!navigator.requestMIDIAccess) {
            log("<span style='color:red'>A böngésző nem támogatja a WebMIDI-t.</span>");
            return false;
        }
        try {
            const access = await navigator.requestMIDIAccess();
            const inputs = Array.from(access.inputs.values());
            for (let i = 0; i < inputs.length; i++) {
                const input = inputs[i];
                if (input.state !== "connected") continue;
                input.onmidimessage = handleCalibMIDI;
                calibInputBound = true;
                log("<b>🎯 Kalibráció — eszköz:</b> " + (input.name || input.id));
                break;
            }
            return calibInputBound;
        } catch (e) {
            log("<span style='color:red'>MIDI hiba: " +
                (e && e.message ? e.message : e) + "</span>");
            return false;
        }
    }

    // Egy bejovo MIDI-utes a kalibracio alatt: a legkozelebbi kattogashoz merunk.
    function handleCalibMIDI(event) {
        if (!calibRunning || !calibCtx) return;
        const data = Array.from(event.data || []);
        if (data.length < 3) return;
        const status = data[0];
        const velocity = data[2];
        if (status === 248 || status === 254 || velocity === 0) return;
        if (status < 144 || status > 159) return;

        // A utes ideje (audio-ora). A latency-t NEM vonjuk le: epp azt merjuk.
        const t = calibCtx.currentTime;

        // REZGÉS-SZŰRÉS: a dob szerkezetének berezgése ugyanarra az ütésre
        //  több note-on-t adhat (pl. a pergő hosszan zeng). A 25 ms-on belüli
        //  ismételt ütéseket ugyanannak tekintjük.
        if ((t - calibLastHitSec) < CALIB_BOUNCE_SEC) return;
        // A legutóbbi ütés idejét frissítjük (mindig, a beszámoló alatt is).
        calibLastHitSec = t;

        // A LEGKOZELEBBI MERT kattogas (a beszamolo utaniak).
        const beatSec = 60 / CALIB_BPM;
        const t0 = calibTimes.length ? calibTimes[0] : 0;
        const firstMeasured = t0 + 4 * beatSec;        // a beszamolo utan
        if (t < firstMeasured - beatSec * 0.6) return; // beszamolo alatti utes: kihagyjuk

        // A legkozelebbi negyed indexe.
        let nearest = -1, bestAbs = Infinity;
        for (let i = 4; i < calibTimes.length; i++) {
            const d = t - calibTimes[i];
            if (Math.abs(d) < bestAbs) { bestAbs = Math.abs(d); nearest = i; }
        }
        if (nearest < 0) return;
        // Csak EGY utes szamit egy negyedre (a tobbi a kovetkezohoz tartozik).
        const idx = nearest - 4;                       // 0..CALIB_BEATS-1
        if (idx < 0 || idx >= CALIB_BEATS) return;
        if (calibOffsets[idx] !== undefined) return;   // mar van erre a negyedre

        const offsetMs = Math.round((t - calibTimes[nearest]) * 1000);
        // Elfogadhato tartomany: -300..+300 ms (kulonben teves utes).
        if (Math.abs(offsetMs) > 300) return;
        calibOffsets[idx] = offsetMs;
    }

    // A meres lezarasa: atlagolas, mentes, kiiratas.
    function finishCalib() {
        stopCalib();
        const btn = document.getElementById("calibStartBtn");
        const txt = document.getElementById("calibText");
        const prog = document.getElementById("calibProgress");

        const vals = calibOffsets.filter(function (v) { return v !== undefined; });
        if (btn) { btn.disabled = false; btn.textContent = "▶ Újra"; }
        if (prog) prog.textContent = vals.length + " / " + CALIB_BEATS;

        if (vals.length < 4) {
            if (txt) txt.innerHTML = "⚠ Túl kevés ütés (" + vals.length + " db). " +
                "Próbáld újra — üss minden kattogásra!";
            return;
        }
        // Atlag + median (a median robusztusabb, a kiugro uteseket kizarja).
        const sorted = vals.slice().sort(function (a, b) { return a - b; });
        const median = sorted[Math.floor(sorted.length / 2)];
        const avg = Math.round(vals.reduce(function (s, v) { return s + v; }, 0) / vals.length);
        const result = Math.max(0, Math.min(500, median));

        try { localStorage.setItem(LATENCY_KEY, String(result)); } catch (e) {}
        refreshCalibStatus();
        if (txt) txt.innerHTML = "✔ Kész! Mért érték: <b>" + result + " ms</b> " +
            "(medián; átlag: " + avg + " ms, " + vals.length + " ütésből). " +
            "A Gyakorló innentől ezt vonja le.";
        log("🎯 Kalibráció kész: <b>" + result + " ms</b> (átlag " + avg + " ms, " +
            vals.length + " ütés).");
    }

    window.drumsSetActive = setActiveKit;
    window.drumsLoad = onLoadBtnClick;
    window.drumsRemoveRow = drumsRemoveRow;
    window.drumsActivateRow = activateRow;
    window.drumsSaveToVps = saveToVps;
    window.drumsSaveToPc = saveToPc;
    window.drumsReset = resetValues;
    window.drumsDelete = deleteKit;

})();
