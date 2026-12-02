<?php

/**
 * The plugin stores nothing in the database, so install and uninstall are no-ops.
 */

function plugin_serialscanner_install()
{
    return true;
}

function plugin_serialscanner_uninstall()
{
    return true;
}
