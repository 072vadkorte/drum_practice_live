<?php
// _check.php — ÁLLANDÓ ellenőrző szkript (a felhasználó törli, amikor kész).
// Használat: php _check.php <fájl> [mód]
//   mód = brace (alap) : zárójel-egyensúly (string/komment kihagyással)
//   mód = json          : JSON parse-ellenőrzés
//   mód = h             : a h <-> dia <-> step/octave konverzió
//   mód = geo           : a h -> y leképezés (buildPreview)
//   mód = rest          : a restPathD (szünet-jel) szintaxis + geometria
//
// FONTOS: ez a fájl MARAD — csak felülírható, nem kell újat gyártani.

$file = $argv[1] ?? 'drums.js';
$mode = $argv[2] ?? 'brace';

// ---------------------------------------------------------------- brace
function chk_brace($file) {
    $src = file_get_contents($file);
    $len = strlen($src);
    $stack = []; $line = 1;
    $inS=false; $inD=false; $inT=false; $inLC=false; $inBC=false; $esc=false;
    for ($i = 0; $i < $len; $i++) {
        $c = $src[$i]; $n = ($i + 1 < $len) ? $src[$i + 1] : '';
        if ($c === "\n") { $line++; $inLC = false; }
        if ($inLC) continue;
        if ($inBC) { if ($c === '*' && $n === '/') { $inBC = false; $i++; } continue; }
        if ($esc) { $esc = false; continue; }
        if ($inS || $inD || $inT) {
            if ($c === '\\') { $esc = true; continue; }
            if ($inS && $c === "'") $inS = false;
            elseif ($inD && $c === '"') $inD = false;
            elseif ($inT && $c === '`') $inT = false;
            continue;
        }
        if ($c === '/' && $n === '/') { $inLC = true; $i++; continue; }
        if ($c === '/' && $n === '*') { $inBC = true; $i++; continue; }
        // REGEX-LITERAL: a '/' utan (ha nem komment) es a lezaro '/' kozott
        // NEM szamoljuk a zarójeleket. Csak akkor, ha az elozo nem-ures karakter
        // egy operator vagy nyito zarojel (kulonben osztas lenne).
        if ($c === '/') {
            $prev = '';
            for ($k = $i - 1; $k >= 0; $k--) {
                if (!ctype_space($src[$k])) { $prev = $src[$k]; break; }
            }
            if ($prev === '' || strpos("=([{,;:!&|?+-*%<>~^", $prev) !== false) {
                // Regex literal: atlepunk a lezaro '/' -ig (a \/ escape kezelve).
                $j = $i + 1;
                $inClass = false;
                while ($j < $len) {
                    $cj = $src[$j];
                    if ($cj === '\\') { $j += 2; continue; }
                    if ($cj === '[') { $inClass = true; }
                    elseif ($cj === ']') { $inClass = false; }
                    elseif ($cj === '/' && !$inClass) { break; }
                    elseif ($cj === "\n") { break; }   // nem volt lezaro: nem regex
                    $j++;
                }
                if ($j < $len && $src[$j] === '/') { $i = $j; continue; }
            }
        }
        if ($c === "'") { $inS = true; continue; }
        if ($c === '"') { $inD = true; continue; }
        if ($c === '`') { $inT = true; continue; }
        if ($c === '{' || $c === '(' || $c === '[') { $stack[] = [$c, $line]; }
        elseif ($c === '}' || $c === ')' || $c === ']') {
            $open = ['}' => '{', ')' => '(', ']' => '['][$c];
            if (!$stack) { echo "HIBA: $line. sor '$c' nyitas nelkul\n"; return 1; }
            $top = array_pop($stack);
            if ($top[0] !== $open) {
                echo "HIBA: $line. sor '$c' != {$top[1]}. sor '{$top[0]}'\n"; return 1;
            }
        }
    }
    if ($inS || $inD || $inT) { echo "HIBA: lezaratlan string ($line. sor)\n"; return 1; }
    if ($stack) {
        echo "HIBA: " . count($stack) . " lezaratlan. Utolso 5:\n";
        foreach (array_slice($stack, -5) as $s) echo "  '{$s[0]}' a {$s[1]}. sorban\n";
        return 1;
    }
    echo "BRACE OK (sorok: $line)\n";
    return 0;
}

// ----------------------------------------------------------------- json
function chk_json($file) {
    $j = json_decode((string)file_get_contents($file), true);
    if ($j === null) { echo "JSON HIBA: $file\n"; return 1; }
    $n = isset($j['instruments']) ? count($j['instruments']) : 0;
    echo "JSON OK: $file ($n hangszer)\n";
    return 0;
}

// -------------------------------------------------------------------- h
function chk_h() {
    $STEP_INDEX = ['C'=>0,'D'=>1,'E'=>2,'F'=>3,'G'=>4,'A'=>5,'B'=>6];
    $STEP_NAMES = ['C','D','E','F','G','A','B'];
    $diaOf = function ($st, $oc) use ($STEP_INDEX) {
        $s = $STEP_INDEX[strtoupper((string)$st)] ?? null;
        return ($s === null) ? null : ((int)$oc) * 7 + $s;
    };
    $toSO = function ($d) use ($STEP_NAMES) {
        return [$STEP_NAMES[(($d % 7) + 7) % 7], intdiv($d, 7)];
    };
    $ok = true;
    for ($h = 1; $h <= 14; $h++) {
        $dia = 28 + $h;
        list($st, $oc) = $toSO($dia);
        $back = $diaOf($st, $oc) - 28;
        if ($back !== $h) { $ok = false; printf("  HIBA h=%d\n", $h); }
    }
    echo $ok ? "H-KONVERZIO OK (h=1..14 round-trip)\n" : "H-KONVERZIO HIBA\n";
    return $ok ? 0 : 1;
}

// ------------------------------------------------------------------ geo
function chk_geo() {
    $hmx = 11.25;
    $staffTop = $hmx * 4;
    $halfGap = $hmx / 2;
    $TOP_DIA = 38;
    $topOf = function ($s) use ($staffTop, $halfGap) { return $staffTop + $s * $halfGap; };
    $vonals = [0, 2, 4, 6, 8];
    $H = $hmx * 11;
    $ok = true;
    for ($h = 1; $h <= 14; $h++) {
        $dia = 28 + $h;
        $s = $TOP_DIA - $dia;          // NEM /2!
        $y = $topOf($s);
        $onLine = in_array($s, $vonals, true);
        $which = $onLine ? ((array_search($s, $vonals, true) + 1) . ". VONAL") : "vonalkoz";
        if ($y < 0 || $y > $H) { $ok = false; $which .= " <<< KILOG"; }
        printf("  h=%2d dia=%2d s=%2d y=%6.2f  %s\n", $h, $dia, $s, $y, $which);
    }
    echo $ok ? "GEO OK (minden a viewBox-on belul, H=$H)\n" : "GEO HIBA\n";
    return $ok ? 0 : 1;
}

// ----------------------------------------------------------------- rest
function chk_rest() {
    $hmx = 11.25; $cx = 50; $cy = 40;
    $s = $hmx;
    $w = $s*1.10; $h = $s*1.90; $sw = $s*0.30;
    $kw = $s*0.75; $kh = $s*0.28; $gap = $s*0.62; $bow = $s*0.10;
    $xL = $cx-$w/2; $xR = $xL+$sw; $yT = $cy-$h/2;
    $y1 = $yT+$h*0.42; $y2 = $y1+$gap; $yB = $y2+$kh;
    $xLb = $xL-$bow; $xRb = $xR-$bow;
    $flag = function ($yTopF) use ($xR, $kw, $kh) {
        $yBotF = $yTopF + $kh;
        return "C" . ($xR+$kw*0.55) . " " . ($yTopF-$kh*0.35) . " " .
                     ($xR+$kw) . " " . $yBotF . " " .
                     ($xR+$kw*0.25) . " " . ($yBotF+$kh*0.15);
    };
    $d = "M".$xL." ".$yT .
         "C".($xL-$bow*0.5)." ".($yT+$h*0.25)." ".$xLb." ".($y1-$kh)." ".$xLb." ".$yB .
         "L".$xRb." ".$yB . $flag($y2-$kh) .
         "L".$xR." ".$y1 . "L".$xR." ".($yT+$h*0.20) . $flag($y1-$kh) .
         "L".$xR." ".$yT . "Z";
    $clean = preg_replace('/[MCLZ]/', ' ', $d);
    $nums = preg_split('/\s+/', trim($clean), -1, PREG_SPLIT_NO_EMPTY);
    $bad = 0;
    foreach ($nums as $n) if (!is_numeric($n)) $bad++;
    $svg = '<svg xmlns="http://www.w3.org/2000/svg"><path d="'.$d.'" fill="#000"/></svg>';
    $doc = new DOMDocument();
    $xmlOk = @$doc->loadXML($svg);
    echo "REST PATH: " . ($bad ? "HIBA ($bad nem-szam)" : "szintaxis OK") .
         " | M=".substr_count($d,'M')." C=".substr_count($d,'C').
         " L=".substr_count($d,'L')." Z=".substr_count($d,'Z').
         " | szamok=".count($nums)." | XML=".($xmlOk ? "OK" : "HIBA")."\n";
    return ($bad || !$xmlOk) ? 1 : 0;
}

// ------------------------------------------------------------------ rt
// Round-trip: a scores/*.xml fajlok beolvasasa -> kiirasa -> ujraolvasasa
// (a scores.js parseScoreXml + serializeScore logikaja, a SZÜNET kezelessel).
function chk_rt() {
    $DIV = 24;   // negyed = 24 (nyolcad 12, tizenhatod 6, triola 8)
    $files = glob(__DIR__ . '/scores/*.xml');
    if (!$files) { echo "Nincs scores/*.xml\n"; return 1; }

    $allOk = true;
    foreach ($files as $f) {
        $xml = (string)file_get_contents($f);
        $doc = new DOMDocument();
        if (!@$doc->loadXML($xml)) { echo basename($f) . ": XML HIBA\n"; $allOk = false; continue; }

        $measures = [];
        $title = '';
        foreach ($doc->getElementsByTagName('title') as $t) { $title = trim($t->textContent); break; }
        foreach ($doc->getElementsByTagName('measure') as $mEl) {
            $beats = 4; $bt = 4;
            foreach ($mEl->getElementsByTagName('beats') as $b) { $beats = (int)$b->textContent; break; }
            foreach ($mEl->getElementsByTagName('beat-type') as $b) { $bt = (int)$b->textContent; break; }

            $events = [];
            foreach ($mEl->childNodes as $nEl) {
                if ($nEl->nodeName !== 'note') continue;
                $isRest = ($nEl->getAttribute('rest') === 'true');
                $midiAttr = $nEl->getAttribute('midi');
                if (!$isRest && $midiAttr === '') continue;
                $head = $isRest ? 'rest' : ($nEl->getAttribute('notehead') !== '' ? $nEl->getAttribute('notehead') : 'solid');
                $events[] = [
                    'pos' => (float)$nEl->getAttribute('pos'),
                    'midi' => $isRest ? null : (int)$midiAttr,
                    'dur' => (float)$nEl->getAttribute('dur'),
                    'voice' => $nEl->getAttribute('voice') !== '' ? (int)$nEl->getAttribute('voice') : 1,
                    'head' => $head,
                    'rest' => $isRest
                ];
            }
            $measures[] = ['beats' => $beats, 'beatType' => $bt, 'events' => $events];
        }

        // KIÍRÁS (a serializeScore logikája).
        $L = [];
        $L[] = '<drumscore version="1.0">';
        $L[] = '  <info><title>' . htmlspecialchars($title, ENT_XML1) . '</title></info>';
        foreach ($measures as $mi => $m) {
            $L[] = '  <measure number="' . ($mi + 1) . '">';
            $L[] = '    <attributes><divisions>24</divisions><time><beats>' . $m['beats'] .
                   '</beats><beat-type>' . $m['beatType'] . '</beat-type></time></attributes>';
            foreach ($m['events'] as $ev) {
                $a = ' pos="' . $ev['pos'] . '" dur="' . $ev['dur'] . '" voice="' . $ev['voice'] . '" stem="up"';
                if ($ev['rest']) { $a .= ' rest="true" notehead="rest"'; }
                else { $a .= ' midi="' . $ev['midi'] . '" notehead="' . $ev['head'] . '"'; }
                $L[] = '    <note' . $a . '><unpitched><display-step>B</display-step>' .
                       '<display-octave>4</display-octave></unpitched></note>';
            }
            $L[] = '  </measure>';
        }
        $L[] = '</drumscore>';
        $out = implode("\n", $L);

        $d2 = new DOMDocument();
        $ok = @$d2->loadXML($out);
        $n1 = 0; $n2 = 0;
        foreach ($measures as $m) $n1 += count($m['events']);
        foreach ($d2->getElementsByTagName('note') as $x) $n2++;

        if (!$ok || $n1 !== $n2) {
            echo basename($f) . ": HIBA (ok=" . ($ok ? 1 : 0) . ", $n1 -> $n2)\n";
            $allOk = false;
        } else {
            echo basename($f) . ": OK (" . count($measures) . " utem, $n1 hangjegy)\n";
        }
    }
    echo $allOk ? "ROUND-TRIP: MINDEN OK\n" : "ROUND-TRIP: HIBAK\n";
    return $allOk ? 0 : 1;
}

// ------------------------------------------------------------------ gen
// Kotta-generator: a negyedenkenti jelolesbol drumscore XML-t ir (divisions=24).
//   Hasznalat:  php _check.php scores/xy.xml gen "16*4, 4, |, 4sz"
//
// A jeloles: a NEGYEDEKET vesszovel elvalasztva, a "|" az UTEM-HATAR.
//   Minden negyed 1 DB token (a negyed 1 egesz):
//     4        = 1 negyed HANG        (dur 24)
//     8*2      = 2 nyolcad HANG       (dur 12+12)
//     8-8      = 2 nyolcad HANG
//     8sz-8    = 1 nyolcad SZUNET + 1 nyolcad hang
//     16*4     = 4 tizenhatod HANG    (dur 6)
//     4sz      = 1 negyed SZUNET      (dur 24)
//     8*2sz    = 2 nyolcad SZUNET
//   A "sz" a VEGEN = az adott token SZUNET.
//   A "-" = elvalaszto (pl. 8sz-8: az elso nyolcad szunet, a masodik hang).
//
// A hangszer: snare (midi 38, C5, solid) — fix.
function token_notes($tok, $DIV) {
    $out = [];
    $isRestAll = false;
    if (preg_match('/sz$/', $tok)) { $isRestAll = true; $tok = preg_replace('/sz$/', '', $tok); }

    // A NEV -> dur (DIV = 24, negyed):
    //   4  -> 24 (negyed),  8 -> 12 (nyolcad),  16 -> 6 (tizenhatod)
    //   32 -> 3 (harmincketted), 64 -> 1.5
    // A `*N` = hanyszor ismetelve (a lepes a dur).
    $nameToDur = function ($name) use ($DIV) {
        $n = (int)$name;
        if ($n <= 0) return 0;
        return (int)round($DIV * 4 / $n);   // 4 -> DIV, 8 -> DIV/2, 16 -> DIV/4
    };

    // *N = ismetles
    if (preg_match('/^(\d+)\*(\d+)$/', $tok, $m)) {
        $dur = $nameToDur($m[1]);
        $repeat = (int)$m[2];
        for ($i = 0; $i < $repeat; $i++) {
            $out[] = ['pos' => $i * $dur, 'dur' => $dur, 'rest' => $isRestAll];
        }
        return $out;
    }

    // "-" elvalaszto
    if (strpos($tok, '-') !== false) {
        $parts = explode('-', $tok);
        $pos = 0;
        foreach ($parts as $p) {
            $rest = false;
            if (preg_match('/sz$/', $p)) { $rest = true; $p = preg_replace('/sz$/', '', $p); }
            $dur = $nameToDur($p);
            if ($dur <= 0) continue;
            $out[] = ['pos' => $pos, 'dur' => $dur, 'rest' => $rest];
            $pos += $dur;
        }
        return $out;
    }

    // egyszeru
    $dur = $nameToDur($tok);
    if ($dur > 0) {
        $out[] = ['pos' => 0, 'dur' => $dur, 'rest' => $isRestAll];
    }
    return $out;
}

function chk_gen($file) {
    global $argv;
    $DIV = 24;
    $MIDI = 38;
    $STEP = "C"; $OCT = 5;

    $notation = $argv[3] ?? '';
    if ($notation === '') {
        echo "HIANYZO JELOLES! Hasznalat: php _check.php scores/xy.xml gen \"16*4, 4, |, 4sz\"\n";
        return 1;
    }

    $measures = [];
    $cur = [];
    foreach (preg_split('/\s*,\s*/', trim($notation)) as $tok) {
        if ($tok === '') continue;
        // A token ELEJEN lehet "|" (utem-hatar), es utana a negyed.
        if (substr($tok, 0, 1) === '|') {
            $measures[] = $cur; $cur = [];
            $tok = trim(substr($tok, 1));
            if ($tok === '') continue;
        }
        $cur[] = $tok;
    }
    if ($cur) $measures[] = $cur;

    $L = [];
    $L[] = '<?xml version="1.0" encoding="UTF-8"?>';
    $L[] = '<drumscore version="1.0">';
    $L[] = '  <info>';
    $L[] = '    <title>' . htmlspecialchars(pathinfo($file, PATHINFO_FILENAME), ENT_XML1) . '</title>';
    $L[] = '  </info>';
    $L[] = '';

    $mi = 0;
    foreach ($measures as $mTokens) {
        $mi++;
        $L[] = '  <!-- ===== ' . $mi . '. utem: ' . implode(', ', $mTokens) . ' ===== -->';
        $L[] = '  <measure number="' . $mi . '">';
        $L[] = '    <attributes>';
        $L[] = '      <divisions>' . $DIV . '</divisions>';
        $L[] = '      <time><beats>4</beats><beat-type>4</beat-type></time>';
        $L[] = '    </attributes>';

        $quarterPos = 0;
        foreach ($mTokens as $tok) {
            foreach (token_notes($tok, $DIV) as $n) {
                $pos = $quarterPos + $n['pos'];
                if ($n['rest']) {
                    $L[] = '    <note pos="' . $pos . '" dur="' . $n['dur'] .
                           '" voice="1" stem="up" rest="true" notehead="rest">';
                } else {
                    $L[] = '    <note pos="' . $pos . '" midi="' . $MIDI . '" dur="' . $n['dur'] .
                           '" voice="1" stem="up" notehead="solid">';
                }
                $L[] = '      <unpitched><display-step>' . $STEP .
                       '</display-step><display-octave>' . $OCT . '</display-octave></unpitched>';
                $L[] = '    </note>';
            }
            $quarterPos += $DIV;
        }
        $L[] = '  </measure>';
        $L[] = '';
    }
    $L[] = '</drumscore>';

    $xmlOut = implode("\n", $L);
    $d = new DOMDocument();
    if (!@$d->loadXML($xmlOut)) { echo "HIBA: a generalt XML nem ervenyes!\n"; return 1; }

    if (@file_put_contents($file, $xmlOut) === false) {
        echo "HIBA: nem sikerult irni: $file\n";
        return 1;
    }
    echo "KESZ: $file (" . $mi . " utem, " . $d->getElementsByTagName('note')->length . " hangjegy)\n";
    return 0;
}

// ------------------------------------------------------------------ fut
switch ($mode) {
    case 'gen':  exit(chk_gen($file));
    case 'json': exit(chk_json($file));
    case 'h':    exit(chk_h());
    case 'geo':  exit(chk_geo());
    case 'rest': exit(chk_rest());
    case 'rt':   exit(chk_rt());
    default:     exit(chk_brace($file));
}
