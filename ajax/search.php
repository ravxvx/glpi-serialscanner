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

$code = Scanner::normalizeCode((string) ($_GET['code'] ?? ''));

echo json_encode([
    'code'    => $code,
    'results' => Scanner::search($code),
]);
