<?php
// scores.php - Kottakezelo (a scores/ mappa).
// Actionok: diag, list, save, delete.
// Ugyanaz a felépítés, mint a drums.php / stats.php (egységes logika).

header('Content-Type: application/json; charset=utf-8');

$scoresDir = __DIR__ . '/scores/';

if (!is_dir($scoresDir)) {
    mkdir($scoresDir, 0775, true);
}

$action = $_GET['action'] ?? '';

// 0. DIAGNOSZTIKA — a mappak irhatosaga (VPS hibakereséshez):
// bongeszoben: scores.php?action=diag
if ($action === 'diag') {
    $webUser = function_exists('posix_getpwuid')
        ? (posix_getpwuid(posix_geteuid())['name'] ?? 'ismeretlen') : get_current_user();
    $out = ['php_user' => $webUser, 'php_verzio' => PHP_VERSION];
    foreach (['scores' => $scoresDir, 'logs' => __DIR__ . '/logs/',
              'stats' => __DIR__ . '/stats/', 'drums' => __DIR__ . '/drums/'] as $name => $path) {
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

// 1. LISTAZAS — a scores/*.xml fajlok nevei (termeszetes sorrendben).
if ($action === 'list') {
    $files = [];
    foreach (scandir($scoresDir) as $file) {
        if ($file === '.' || $file === '..') continue;
        if (!is_file($scoresDir . $file)) continue;
        if (strtolower(pathinfo($file, PATHINFO_EXTENSION)) !== 'xml') continue;
        $files[] = $file;
    }
    sort($files, SORT_NATURAL | SORT_FLAG_CASE);
    echo json_encode($files, JSON_UNESCAPED_UNICODE);
    exit;
}

// 2. MENTES — a scores/ mappaba a kotta XML szoveg.
if ($action === 'save') {
    if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
        http_response_code(405);
        echo json_encode(['success' => false, 'error' => 'A mentes csak POST metodussal erheto el.'], JSON_UNESCAPED_UNICODE);
        exit;
    }

    $data = json_decode((string)file_get_contents('php://input'), true);
    if (!is_array($data) || !isset($data['filename']) || !isset($data['content'])) {
        http_response_code(400);
        echo json_encode(['success' => false, 'error' => 'Hibas vagy hianyos adatok a menteshez.'], JSON_UNESCAPED_UNICODE);
        exit;
    }

    $filename = basename((string)$data['filename']);
    if ($filename === '' || $filename === '.' || $filename === '..') {
        http_response_code(400);
        echo json_encode(['success' => false, 'error' => 'Hianyzo kotta-fajlnev.'], JSON_UNESCAPED_UNICODE);
        exit;
    }
    if (strtolower(pathinfo($filename, PATHINFO_EXTENSION)) !== 'xml') {
        $filename .= '.xml';
    }

    $filepath = $scoresDir . $filename;

    // Ha mar letezik es nem irhato (mas tulajdonos), megprobaljuk irhatova tenni.
    if (is_file($filepath) && !is_writable($filepath)) {
        @chmod($filepath, 0664);
    }
    // UJ fajl eseten a MAPPA irasi joga kell — probaljuk javitani.
    if (!is_file($filepath) && !is_writable($scoresDir)) {
        @chmod($scoresDir, 0775);
    }

    $ok = @file_put_contents($filepath, (string)$data['content']);
    if ($ok !== false) {
        @chmod($filepath, 0664);
        echo json_encode([
            'success' => true,
            'message' => 'Kotta mentve a scores/ mappaba.',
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
            'mappa_irhato' => is_writable($scoresDir),
            'mappa_tulajdonos' => function_exists('posix_getpwuid')
                ? (posix_getpwuid(fileowner($scoresDir))['name'] ?? fileowner($scoresDir)) : fileowner($scoresDir),
            'php_user' => function_exists('posix_getpwuid')
                ? (posix_getpwuid(posix_geteuid())['name'] ?? 'ismeretlen') : get_current_user(),
            'php_hiba' => $err ? $err['message'] : null
        ], JSON_UNESCAPED_UNICODE);
    }
    exit;
}

// 3. TORLES — a scores/ mappabol.
if ($action === 'delete') {
    $file = $_GET['file'] ?? '';
    if (!$file) {
        $input = json_decode((string)file_get_contents('php://input'), true);
        if (is_array($input)) {
            $file = $input['filename'] ?? '';
        }
    }

    $filename = basename((string)$file);
    if ($filename === '' || $filename === '.' || $filename === '..'
        || strtolower(pathinfo($filename, PATHINFO_EXTENSION)) !== 'xml') {
        http_response_code(400);
        echo json_encode(['success' => false, 'error' => 'Csak XML kotta torolheto.'], JSON_UNESCAPED_UNICODE);
        exit;
    }

    $filepath = $scoresDir . $filename;
    if (!file_exists($filepath)) {
        http_response_code(404);
        echo json_encode(['success' => false, 'error' => 'A megadott kottafajl nem talalhato.'], JSON_UNESCAPED_UNICODE);
        exit;
    }
    // A TORLESHEZ a MAPPA irasi joga kell (nem a fajle). Ha a PHP a
    // tulajdonos, itt megprobaljuk irhatova tenni — igy VPS-en is megy.
    if (!is_writable($filepath)) {
        @chmod($filepath, 0664);
    }
    if (!is_writable($scoresDir)) {
        @chmod($scoresDir, 0775);
    }
    if (!@unlink($filepath)) {
        $err = error_get_last();
        http_response_code(500);
        echo json_encode([
            'success' => false,
            'error' => 'A torles nem sikerult.',
            'fajl' => $filename,
            'fajl_letezik' => file_exists($filepath),
            'fajl_irhato' => is_writable($filepath),
            'fajl_tulajdonos' => function_exists('posix_getpwuid')
                ? (posix_getpwuid(fileowner($filepath))['name'] ?? fileowner($filepath)) : fileowner($filepath),
            'mappa_irhato' => is_writable($scoresDir),
            'mappa_tulajdonos' => function_exists('posix_getpwuid')
                ? (posix_getpwuid(fileowner($scoresDir))['name'] ?? fileowner($scoresDir)) : fileowner($scoresDir),
            'php_user' => function_exists('posix_getpwuid')
                ? (posix_getpwuid(posix_geteuid())['name'] ?? 'ismeretlen') : get_current_user(),
            'php_hiba' => $err ? $err['message'] : null
        ], JSON_UNESCAPED_UNICODE);
        exit;
    }

    echo json_encode(['success' => true, 'message' => 'Kotta torolve.'], JSON_UNESCAPED_UNICODE);
    exit;
}

http_response_code(400);
echo json_encode(['success' => false, 'error' => 'Ervenytelen vagy hianyzo action parameter.'], JSON_UNESCAPED_UNICODE);
