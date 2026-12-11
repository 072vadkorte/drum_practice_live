<?php
// drums.php - Dobkeszlet konfiguraciokezelo (a drums/ mappa).
// Actionok: list, save, delete.

header('Content-Type: application/json; charset=utf-8');

$drumsDir = __DIR__ . '/drums/';

if (!is_dir($drumsDir)) {
    mkdir($drumsDir, 0775, true);
}

$action = $_GET['action'] ?? '';

// 0. DIAGNOSZTIKA — a mappak irhatosaga (VPS hibakereséshez):
// bongeszoben: drums.php?action=diag
if ($action === 'diag') {
    $webUser = function_exists('posix_getpwuid')
        ? (posix_getpwuid(posix_geteuid())['name'] ?? 'ismeretlen') : get_current_user();
    $out = ['php_user' => $webUser, 'php_verzio' => PHP_VERSION];
    foreach (['scores' => __DIR__ . '/scores/', 'logs' => __DIR__ . '/logs/',
              'stats' => __DIR__ . '/stats/', 'drums' => $drumsDir] as $name => $path) {
        $out[$name] = [
            'letezik' => is_dir($path),
            'irhato' => is_dir($path) ? is_writable($path) : false,
            'tulajdonos' => (is_dir($path) && function_exists('posix_getpwuid'))
                ? (posix_getpwuid(fileowner($path))['name'] ?? fileowner($path)) : null,
            'jogosultsag' => is_dir($path) ? substr(sprintf('%o', fileperms($path)), -4) : null
        ];
    }
    echo json_encode($out, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE);
    exit;
}

// 1. LISTAZAS
// FONTOS: a teszt.json (a billentyu-teszt fajlja) NEM dobkeszlet, ezert
// kimarad a listabol — igy a keszlet-valaszto tiszta marad.
if ($action === 'list') {
    $files = [];
    foreach (scandir($drumsDir) as $file) {
        if ($file === '.' || $file === '..') continue;
        if (!is_file($drumsDir . $file)) continue;
        if (strtolower(pathinfo($file, PATHINFO_EXTENSION)) !== 'json') continue;
        if (strtolower($file) === 'teszt.json') continue;   // teszt-fajl, nem keszlet
        $files[] = $file;
    }
    sort($files, SORT_NATURAL | SORT_FLAG_CASE);
    echo json_encode($files, JSON_UNESCAPED_UNICODE);
    exit;
}

// 2. MENTES
if ($action === 'save') {
    if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
        http_response_code(405);
        echo json_encode(['success' => false, 'error' => 'A mentes csak POST metodussal erheto el.'], JSON_UNESCAPED_UNICODE);
        exit;
    }

    $input = json_decode(file_get_contents('php://input'), true);
    $filename = $input['filename'] ?? '';
    $mappingData = $input['content'] ?? null;

    if (!$input || empty($filename) || $mappingData === null) {
        http_response_code(400);
        echo json_encode(['success' => false, 'error' => 'Hibas vagy hianyos adatok a menteshez.'], JSON_UNESCAPED_UNICODE);
        exit;
    }

    $filename = basename($filename);
    if (substr(strtolower($filename), -5) !== '.json') {
        $filename .= '.json';
    }

    $filepath = $drumsDir . $filename;

    // Ha mar letezik es nem irhato (mas tulajdonos), megprobaljuk irhatova tenni.
    if (is_file($filepath) && !is_writable($filepath)) {
        @chmod($filepath, 0664);
    }
    // UJ fajl eseten a MAPPA irasi joga kell — probaljuk javitani.
    if (!is_file($filepath) && !is_writable($drumsDir)) {
        @chmod($drumsDir, 0775);
    }

    $ok = @file_put_contents($filepath, json_encode($mappingData, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE));
    if ($ok !== false) {
        @chmod($filepath, 0664);
        echo json_encode([
            'success' => true,
            'message' => 'Keszlet mentve a drums/ mappaba.',
            'filename' => $filename
        ], JSON_UNESCAPED_UNICODE);
    } else {
        $err = error_get_last();
        http_response_code(500);
        echo json_encode([
            'success' => false,
            'error' => 'Irasi hiba a mentes soran.',
            'fajl' => $filename,
            'fajl_letezik' => file_exists($filepath),
            'fajl_irhato' => file_exists($filepath) ? is_writable($filepath) : null,
            'mappa_irhato' => is_writable($drumsDir),
            'mappa_tulajdonos' => function_exists('posix_getpwuid')
                ? (posix_getpwuid(fileowner($drumsDir))['name'] ?? fileowner($drumsDir)) : fileowner($drumsDir),
            'php_user' => function_exists('posix_getpwuid')
                ? (posix_getpwuid(posix_geteuid())['name'] ?? 'ismeretlen') : get_current_user(),
            'php_hiba' => $err ? $err['message'] : null
        ], JSON_UNESCAPED_UNICODE);
    }
    exit;
}

// 3. TORLES
if ($action === 'delete') {
    $file = $_GET['file'] ?? '';
    if (!$file) {
        $input = json_decode(file_get_contents('php://input'), true);
        if (is_array($input)) {
            $file = $input['filename'] ?? '';
        }
    }

    $filename = basename((string)$file);
    if ($filename === '' || $filename === '.' || $filename === '..'
        || strtolower(pathinfo($filename, PATHINFO_EXTENSION)) !== 'json') {
        http_response_code(400);
        echo json_encode(['success' => false, 'error' => 'Csak JSON keszlet torolheto.'], JSON_UNESCAPED_UNICODE);
        exit;
    }
    // A default.json a VEDETT alap-keszlet — nem torolheto.
    if (strtolower($filename) === 'default.json') {
        http_response_code(403);
        echo json_encode(['success' => false, 'error' => 'A default.json (alap-készlet) nem törölhető.'], JSON_UNESCAPED_UNICODE);
        exit;
    }

    $filepath = $drumsDir . $filename;
    if (!file_exists($filepath)) {
        http_response_code(404);
        echo json_encode(['success' => false, 'error' => 'A megadott keszletfajl nem talalhato.'], JSON_UNESCAPED_UNICODE);
        exit;
    }

    // A TORLESHEZ a MAPPA irasi joga kell (nem a fajle). Ha a PHP a
    // tulajdonos, itt megprobaljuk irhatova tenni — igy VPS-en is megy.
    if (!is_writable($filepath)) {
        @chmod($filepath, 0664);
    }
    if (!is_writable($drumsDir)) {
        @chmod($drumsDir, 0775);
    }

    if (@unlink($filepath)) {
        echo json_encode(['success' => true, 'message' => 'Keszlet torolve.'], JSON_UNESCAPED_UNICODE);
    } else {
        $err = error_get_last();
        http_response_code(500);
        echo json_encode([
            'success' => false,
            'error' => 'Nem sikerult torolni a fajlt.',
            'fajl' => $filename,
            'fajl_irhato' => is_writable($filepath),
            'fajl_tulajdonos' => function_exists('posix_getpwuid')
                ? (posix_getpwuid(fileowner($filepath))['name'] ?? fileowner($filepath)) : fileowner($filepath),
            'mappa_irhato' => is_writable($drumsDir),
            'mappa_tulajdonos' => function_exists('posix_getpwuid')
                ? (posix_getpwuid(fileowner($drumsDir))['name'] ?? fileowner($drumsDir)) : fileowner($drumsDir),
            'php_user' => function_exists('posix_getpwuid')
                ? (posix_getpwuid(posix_geteuid())['name'] ?? 'ismeretlen') : get_current_user(),
            'php_hiba' => $err ? $err['message'] : null
        ], JSON_UNESCAPED_UNICODE);
    }
    exit;
}

http_response_code(400);
echo json_encode(['success' => false, 'error' => 'Ervenytelen vagy hianyzo action parameter.'], JSON_UNESCAPED_UNICODE);
