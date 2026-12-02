<?php

/**
 * Serves the plugin's static files. Going through a PHP script keeps the
 * URLs the same on GLPI 10 and GLPI 11, which serve plugin files differently.
 */

$files = [
    'lib'  => ['lib/html5-qrcode.min.js', 'application/javascript'],
    'js'   => ['scanner.js', 'application/javascript'],
    'css'  => ['scanner.css', 'text/css'],
];

$key = $_GET['f'] ?? '';
if (!isset($files[$key])) {
    http_response_code(404);
    exit;
}

[$path, $mime] = $files[$key];
$file = dirname(__DIR__) . '/public/' . $path;

header('Content-Type: ' . $mime . '; charset=UTF-8');
header('Cache-Control: public, max-age=86400');
header('X-Content-Type-Options: nosniff');
readfile($file);
exit;
