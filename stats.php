<?php
// stats.php - Gyakorlasi statisztikak kezeloje (a stats/ es logs/ mappa).
// Actionok: list, save, delete.
// Ugyanaz a felépítés, mint a scores.php / drums.php (egységes logika).

header('Content-Type: application/json; charset=utf-8');

$statsDir = __DIR__ . '/stats/';
$logsDir  = __DIR__ . '/logs/';

if (!is_dir($statsDir)) {
    mkdir($statsDir, 0777, true);
}

$action = $_GET['action'] ?? '';

// 0. DIAGNOSZTIKA — a mappak irhatosaga (VPS hibakereséshez):
// bongeszoben: stats.php?action=diag
if ($action === 'diag') {
    $webUser = function_exists('posix_getpwuid')
        ? (posix_getpwuid(posix_geteuid())['name'] ?? 'ismeretlen') : get_current_user();
    $out = ['php_user' => $webUser, 'php_verzio' => PHP_VERSION];
    foreach (['scores' => __DIR__ . '/scores/', 'logs' => $logsDir,
              'stats' => $statsDir, 'drums' => __DIR__ . '/drums/'] as $name => $path) {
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

// 1. LISTAZAS — a stats/*.json SUMMARY-jait adja vissza (nem a fajlneveket),
//    datum szerint csokkeno sorrendben (a legfrissebb legfelul).
if ($action === 'list') {
    $result = [];
    $files = glob($statsDir . '*.json');
    if ($files) {
        foreach ($files as $file) {
            $json = json_decode((string)file_get_contents($file), true);
            if (is_array($json) && isset($json['summary']) && is_array($json['summary'])) {
                $result[] = $json['summary'];
            }
        }
    }
    // Datum szerint CSOKKENO (a legfrissebb legfelul).
    //  FONTOS: a mentett `timestamp` ISO 8601 (UTC) — pl. "2026-10-22T17:30:42Z".
    //  Ez LEXIKALISAN PONTOSAN rendezheto (fix szelessegu szamok, csokkeno
    //  egysegek), ezert nem kell datumma alakitani. (A regi hu-HU formatum
    //  NEM volt rendezheto: "5." > "14." lenne.)
    usort($result, function ($a, $b) {
        return strcmp((string)($b['timestamp'] ?? ''), (string)($a['timestamp'] ?? ''));
    });
    echo json_encode($result, JSON_UNESCAPED_UNICODE);
    exit;
}

// 2. MENTES — a stats/ mappaba a JSON, a logs/ mappaba a nyers log.
if ($action === 'save') {
    if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
        http_response_code(405);
        echo json_encode(['success' => false, 'error' => 'A mentes csak POST metodussal erheto el.'], JSON_UNESCAPED_UNICODE);
        exit;
    }

    $data = json_decode((string)file_get_contents('php://input'), true);
    if (!is_array($data) || !isset($data['summary']) || !is_array($data['summary'])) {
        http_response_code(400);
        echo json_encode(['success' => false, 'error' => 'Hibas vagy hianyos statisztikai adatok.'], JSON_UNESCAPED_UNICODE);
        exit;
    }

    $summary = $data['summary'];
    $filename = basename((string)($summary['filename'] ?? ''));
    if ($filename === '' || $filename === '.' || $filename === '..') {
        http_response_code(400);
        echo json_encode(['success' => false, 'error' => 'Hianyzo statisztika-fajlnev.'], JSON_UNESCAPED_UNICODE);
        exit;
    }
    if (strtolower(pathinfo($filename, PATHINFO_EXTENSION)) !== 'json') {
        $filename .= '.json';
    }

    // 1) JSON statisztika a stats/ mappaba.
    $encoded = json_encode($data, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE);
    $statsPath = $statsDir . $filename;
    // Ha mar letezik es nem irhato (mas tulajdonos), megprobaljuk irhatova tenni.
    if (is_file($statsPath) && !is_writable($statsPath)) {
        @chmod($statsPath, 0664);
    }
    if ($encoded === false || @file_put_contents($statsPath, $encoded) === false) {
        http_response_code(500);
        echo json_encode([
            'success' => false,
            'error' => 'A statisztika mentese sikertelen.',
            'fajl' => $filename,
            'fajl_irhato' => file_exists($statsPath) ? is_writable($statsPath) : null,
            'mappa_irhato' => is_writable($statsDir)
        ], JSON_UNESCAPED_UNICODE);
        exit;
    }
    @chmod($statsPath, 0664);

    // 2) Nyers log a logs/ mappaba.
    if (isset($data['rawLogText'])) {
        if (!is_dir($logsDir)) {
            mkdir($logsDir, 0777, true);
        }
        $logFilename = basename((string)($summary['logFilename'] ?? str_replace('.json', '.log', $filename)));
        $logPath = $logsDir . $logFilename;
        if ($logFilename === '' || $logFilename === '.' || $logFilename === '..') {
            http_response_code(500);
            echo json_encode(['success' => false, 'error' => 'Hianyzo log-fajlnev.'], JSON_UNESCAPED_UNICODE);
            exit;
        }
        if (is_file($logPath) && !is_writable($logPath)) {
            @chmod($logPath, 0664);
        }
        if (@file_put_contents($logPath, (string)$data['rawLogText']) === false) {
            http_response_code(500);
            echo json_encode(['success' => false, 'error' => 'A leutesnaplo mentese sikertelen.',
                              'fajl' => $logFilename], JSON_UNESCAPED_UNICODE);
            exit;
        }
        @chmod($logPath, 0664);
    }

    echo json_encode(['success' => true, 'filename' => $filename], JSON_UNESCAPED_UNICODE);
    exit;
}

// 3. TORLES — a stats/ mappabol (a paros .log-ot is toroljuk).
if ($action === 'delete') {
    $filename = $_GET['file'] ?? '';
    if (!$filename) {
        $input = json_decode((string)file_get_contents('php://input'), true);
        if (is_array($input)) {
            $filename = $input['filename'] ?? '';
        }
    }
    $filename = basename((string)$filename);

    if ($filename === '' || $filename === '.' || $filename === '..'
        || strtolower(pathinfo($filename, PATHINFO_EXTENSION)) !== 'json') {
        http_response_code(400);
        echo json_encode(['success' => false, 'error' => 'Csak JSON statisztika torolheto.'], JSON_UNESCAPED_UNICODE);
        exit;
    }

    $path = $statsDir . $filename;
    if (!file_exists($path)) {
        http_response_code(404);
        echo json_encode(['success' => false, 'error' => 'A fajl nem talalhato.'], JSON_UNESCAPED_UNICODE);
        exit;
    }
    // Ha a fajl nem irhato (mas tulajdonos), megprobaljuk a jogosultsagot
    // javitani. A torleshez a MAPPA irasi joga kell, nem a fajle — ezert a
    // mappat is probaljuk (csak akkor, ha a PHP a tulajdonos).
    if (!is_writable($path)) {
        @chmod($path, 0664);
    }
    if (!is_writable($statsDir)) {
        @chmod($statsDir, 0775);
    }
    if (!@unlink($path)) {
        // A hibauzenetbe tesszuk a diagnosztikai adatokat, hogy a VPS-en
        // azonnal latszodjon, MIERT nem sikerult a torles.
        $err = error_get_last();
        http_response_code(500);
        echo json_encode([
            'success' => false,
            'error' => 'A torles nem sikerult.',
            'fajl' => $filename,
            'fajl_letezik' => file_exists($path),
            'fajl_irhato' => is_writable($path),
            'fajl_tulajdonos' => function_exists('posix_getpwuid')
                ? (posix_getpwuid(fileowner($path))['name'] ?? fileowner($path)) : fileowner($path),
            'mappa_irhato' => is_writable($statsDir),
            'mappa_tulajdonos' => function_exists('posix_getpwuid')
                ? (posix_getpwuid(fileowner($statsDir))['name'] ?? fileowner($statsDir)) : fileowner($statsDir),
            'php_user' => function_exists('posix_getpwuid')
                ? (posix_getpwuid(posix_geteuid())['name'] ?? 'ismeretlen') : get_current_user(),
            'php_hiba' => $err ? $err['message'] : null
        ], JSON_UNESCAPED_UNICODE);
        exit;
    }

    // A paros log is toroljuk (ha van).
    $logName = str_replace('.json', '.log', $filename);
    if (is_file($logsDir . $logName)) {
        @unlink($logsDir . $logName);
    }

    echo json_encode(['success' => true, 'message' => 'Statisztika torolve.'], JSON_UNESCAPED_UNICODE);
    exit;
}

http_response_code(400);
echo json_encode(['success' => false, 'error' => 'Ervenytelen vagy hianyzo action parameter.'], JSON_UNESCAPED_UNICODE);