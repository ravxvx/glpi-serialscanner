<?php

namespace GlpiPlugin\Serialscanner;

use CommonDBTM;
use CommonGLPI;
use DBmysql;
use Session;

class Scanner extends CommonGLPI
{
    /** Asset types searched by serial / inventory number. */
    public const ITEMTYPES = [
        'Computer',
        'Monitor',
        'Phone',
        'Printer',
        'NetworkEquipment',
        'Peripheral',
    ];

    /** Fields a scanned code can be matched against or written to. */
    public const FIELDS = ['serial', 'otherserial'];

    /**
     * Plugin web path. GLPI 11+ always serves plugins under /plugins/<name>;
     * GLPI 10 may use /marketplace/<name>.
     */
    public static function webDir(bool $full = true): string
    {
        global $CFG_GLPI;
        if (version_compare(GLPI_VERSION, '11.0.0-dev', '>=')) {
            return ($full ? $CFG_GLPI['root_doc'] : '') . '/plugins/serialscanner';
        }
        return \Plugin::getWebDir('serialscanner', $full);
    }

    public static function getTypeName($nb = 0)
    {
        return __('Serial scanner', 'serialscanner');
    }

    public static function getMenuName()
    {
        return self::getTypeName();
    }

    public static function getIcon()
    {
        return 'ti ti-barcode';
    }

    public static function getSearchURL($full = true)
    {
        return self::webDir($full) . '/front/scan.php';
    }

    /** Visible to anyone who can read at least one supported asset type. */
    public static function canView(): bool
    {
        return count(self::getViewableTypes()) > 0;
    }

    public static function getMenuContent()
    {
        if (!self::canView()) {
            return false;
        }
        return [
            'title' => self::getMenuName(),
            'page'  => self::getSearchURL(false),
            'icon'  => self::getIcon(),
        ];
    }

    /** @return string[] */
    public static function getViewableTypes(): array
    {
        return array_values(array_filter(
            self::ITEMTYPES,
            static fn ($type) => class_exists($type) && $type::canView()
        ));
    }

    /** @return string[] */
    public static function getUpdatableTypes(): array
    {
        return array_values(array_filter(
            self::ITEMTYPES,
            static fn ($type) => class_exists($type) && $type::canUpdate()
        ));
    }

    /** Tab on each supported asset's form, shown only to users who can edit it. */
    public function getTabNameForItem(CommonGLPI $item, $withtemplate = 0)
    {
        if ($withtemplate || !in_array($item::getType(), self::ITEMTYPES, true)) {
            return '';
        }
        if (!($item instanceof CommonDBTM) || $item->isNewItem() || !$item->can($item->getID(), UPDATE)) {
            return '';
        }
        return '<i class="ti ti-barcode me-2"></i>' . __('S/N scanner', 'serialscanner');
    }

    public static function displayTabContentForItem(CommonGLPI $item, $tabnum = 1, $withtemplate = 0)
    {
        if (!($item instanceof CommonDBTM) || !$item->can($item->getID(), UPDATE)) {
            return false;
        }
        $url = self::getSearchURL() . '?' . http_build_query([
            'itemtype' => $item::getType(),
            'id'       => $item->getID(),
        ]);
        $serial      = (string) ($item->fields['serial'] ?? '');
        $otherserial = (string) ($item->fields['otherserial'] ?? '');
        $dash        = '<span class="text-muted">-</span>';

        echo '<div class="p-3" style="max-width:480px">';
        echo '<dl class="row mb-3">';
        echo '<dt class="col-6">' . htmlspecialchars(__('Serial number')) . '</dt>';
        echo '<dd class="col-6">' . ($serial !== '' ? htmlspecialchars($serial) : $dash) . '</dd>';
        echo '<dt class="col-6">' . htmlspecialchars(__('Inventory number')) . '</dt>';
        echo '<dd class="col-6">' . ($otherserial !== '' ? htmlspecialchars($otherserial) : $dash) . '</dd>';
        echo '</dl>';
        echo '<a class="btn btn-primary btn-lg w-100" href="' . htmlspecialchars($url) . '">';
        echo '<i class="ti ti-camera me-2"></i>' . htmlspecialchars(__('Scan serial number', 'serialscanner'));
        echo '</a>';
        echo '</div>';
        return true;
    }

    public static function normalizeCode(string $code): string
    {
        // Strip control characters some scanners append, and surrounding spaces.
        $code = preg_replace('/[\x00-\x1F\x7F]/u', '', $code) ?? '';
        return trim($code);
    }

    /**
     * Find assets whose serial or inventory number equals the code,
     * limited to the user's entities and rights.
     *
     * @return array<int, array<string, mixed>>
     */
    public static function search(string $code, int $limit = 50): array
    {
        /** @var DBmysql $DB */
        global $DB;

        $code = self::normalizeCode($code);
        if ($code === '') {
            return [];
        }

        $results = [];
        foreach (self::getViewableTypes() as $type) {
            /** @var CommonDBTM $item */
            $item  = new $type();
            $table = $type::getTable();

            $where = [
                'OR' => [
                    "$table.serial"      => $code,
                    "$table.otherserial" => $code,
                ],
            ];
            if ($item->maybeDeleted()) {
                $where["$table.is_deleted"] = 0;
            }
            if ($item->maybeTemplate()) {
                $where["$table.is_template"] = 0;
            }
            if ($item->isEntityAssign()) {
                $where += getEntitiesRestrictCriteria($table, '', '', $item->maybeRecursive());
            }

            $iterator = $DB->request([
                'SELECT' => ['id', 'name', 'serial', 'otherserial', 'entities_id'],
                'FROM'   => $table,
                'WHERE'  => $where,
                'LIMIT'  => $limit,
            ]);

            foreach ($iterator as $row) {
                if (!$item->can($row['id'], READ)) {
                    continue;
                }
                $results[] = [
                    'itemtype'    => $type,
                    'typename'    => $type::getTypeName(1),
                    'icon'        => $type::getIcon(),
                    'id'          => (int) $row['id'],
                    'name'        => $row['name'] !== '' && $row['name'] !== null
                        ? $row['name']
                        : sprintf(__('%1$s (%2$s)'), $type::getTypeName(1), $row['id']),
                    'serial'      => $row['serial'],
                    'otherserial' => $row['otherserial'],
                    'matched'     => strcasecmp((string) $row['serial'], $code) === 0 ? 'serial' : 'otherserial',
                    'entity'      => \Dropdown::getDropdownName('glpi_entities', $row['entities_id']),
                    'url'         => $type::getFormURLWithID($row['id']),
                ];
            }
        }
        return $results;
    }

    /**
     * Write the code into an asset's serial or inventory number.
     *
     * @return array{ok: bool, message: string, url?: string}
     */
    public static function assign(string $itemtype, int $id, string $field, string $code, bool $overwrite): array
    {
        $code = self::normalizeCode($code);

        if (!in_array($itemtype, self::ITEMTYPES, true) || !in_array($field, self::FIELDS, true)) {
            return ['ok' => false, 'message' => __('Invalid request', 'serialscanner')];
        }
        if ($code === '') {
            return ['ok' => false, 'message' => __('The scanned code is empty.', 'serialscanner')];
        }

        /** @var CommonDBTM $item */
        $item = new $itemtype();
        if (!$item->getFromDB($id) || !$item->can($id, UPDATE)) {
            return ['ok' => false, 'message' => __('You are not allowed to update this item.', 'serialscanner')];
        }

        $url     = $itemtype::getFormURLWithID($id);
        $current = (string) ($item->fields[$field] ?? '');
        if ($current === $code) {
            return ['ok' => true, 'message' => __('This item already has that number.', 'serialscanner'), 'url' => $url];
        }
        if ($current !== '' && !$overwrite) {
            return [
                'ok'      => false,
                'message' => sprintf(
                    __('This item already has the number "%s". Tick "Overwrite" to replace it.', 'serialscanner'),
                    $current
                ),
            ];
        }

        if (!$item->update(['id' => $id, $field => $code])) {
            return ['ok' => false, 'message' => __('The item could not be updated.', 'serialscanner')];
        }
        return ['ok' => true, 'message' => __('Number saved.', 'serialscanner'), 'url' => $url];
    }
}
