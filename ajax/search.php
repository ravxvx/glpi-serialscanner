<?php

/**
 * GET ?code=XYZ  ->  JSON list of assets whose serial or inventory number matches.
 * Read-only, so it needs no CSRF token.
 */

use GlpiPlugin\Serialscanner\Scanner;

include('../../../inc/includes.php');

header('Content-Type: application/json; charset=UTF-8');
Html::header_nocache();
Session::checkLoginUser();

if (!Scanner::canView()) {
    http_response_code(403);
    echo json_encode(['error' => __('Access denied')]);
    exit;
}

$parsed = Scanner::extractSerial((string) ($_GET['code'] ?? ''));

$results = $parsed['note'] === 'url' ? [] : Scanner::search($parsed['code']);
// If we pulled a serial out of a longer code, also try the code exactly as scanned.
if ($results === [] && $parsed['raw'] !== $parsed['code']) {
    $results = Scanner::search($parsed['raw']);
}

echo json_encode([
    'code'    => $parsed['code'],
    'raw'     => $parsed['raw'],
    'note'    => $parsed['note'],
    'results' => $results,
]);
