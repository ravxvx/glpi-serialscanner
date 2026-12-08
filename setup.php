<?php

/**
 * Serial Scanner - scan asset serial numbers with a phone camera.
 */

use GlpiPlugin\Serialscanner\Scanner;

define('PLUGIN_SERIALSCANNER_VERSION', '1.14.0');
define('PLUGIN_SERIALSCANNER_MIN_GLPI', '10.0.0');
define('PLUGIN_SERIALSCANNER_MAX_GLPI', '12.0.99');

function plugin_init_serialscanner()
{
    global $PLUGIN_HOOKS;

    $PLUGIN_HOOKS['csrf_compliant']['serialscanner'] = true;

    // Only in the Tools menu (no tab on asset forms).
    Plugin::registerClass(Scanner::class);

    if (Plugin::isPluginActive('serialscanner') && Session::getLoginUserID()) {
        $PLUGIN_HOOKS['menu_toadd']['serialscanner'] = ['tools' => Scanner::class];
    }
}

function plugin_version_serialscanner()
{
    return [
        'name'         => 'Serial Scanner',
        'version'      => PLUGIN_SERIALSCANNER_VERSION,
        'author'       => 'ravxvx',
        'license'      => 'GPLv3+',
        'homepage'     => '',
        'requirements' => [
            'glpi' => [
                'min' => PLUGIN_SERIALSCANNER_MIN_GLPI,
                'max' => PLUGIN_SERIALSCANNER_MAX_GLPI,
            ],
            'php' => ['min' => '8.1'],
        ],
    ];
}

function plugin_serialscanner_check_prerequisites()
{
    return true;
}

function plugin_serialscanner_check_config($verbose = false)
{
    return true;
}
