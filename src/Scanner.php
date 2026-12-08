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

    /** @return string[] */
    public static function getCreatableTypes(): array
    {
        return array_values(array_filter(
            self::ITEMTYPES,
            static fn ($type) => class_exists($type) && $type::canCreate()
        ));
    }

    /**
     * Create a new asset with the scanned serial number, in the user's current entity.
     *
     * @return array{ok: bool, message: string, url?: string, id?: int}
     */
    public static function create(string $itemtype, string $name, string $serial, string $otherserial, int $locations_id, int $states_id = 0): array
    {
        $serial      = self::normalizeCode($serial);
        $otherserial = self::normalizeCode($otherserial);
        $name        = trim($name);

        if (!in_array($itemtype, self::getCreatableTypes(), true)) {
            return ['ok' => false, 'message' => __('You are not allowed to create this type of asset.', 'serialscanner')];
        }
        if ($serial === '') {
            return ['ok' => false, 'message' => __('The scanned code is empty.', 'serialscanner')];
        }

        // Never create a duplicate: the serial may have been added since the scan.
        $existing = self::search($serial, 1);
        if ($existing !== []) {
            return [
                'ok'      => false,
                'message' => sprintf(__('An asset with this number already exists: %s', 'serialscanner'), $existing[0]['name']),
                'url'     => $existing[0]['url'],
            ];
        }

        $input = [
            'name'        => $name,
            'serial'      => $serial,
            'otherserial' => $otherserial,
            'entities_id' => Session::getActiveEntity(),
        ];
        if ($locations_id > 0) {
            $input['locations_id'] = $locations_id;
        }
        if ($states_id > 0) {
            $input['states_id'] = $states_id;
        }

        /** @var CommonDBTM $item */
        $item = new $itemtype();
        if (!$item->can(-1, CREATE, $input)) {
            return ['ok' => false, 'message' => __('You are not allowed to create this type of asset.', 'serialscanner')];
        }
        $id = $item->add($input);
        if (!$id) {
            return ['ok' => false, 'message' => __('The asset could not be created.', 'serialscanner')];
        }
        return [
            'ok'      => true,
            'message' => sprintf(__('%1$s created with serial number %2$s.', 'serialscanner'), $itemtype::getTypeName(1), $serial),
            'url'     => $itemtype::getFormURLWithID($id),
            'id'      => (int) $id,
        ];
    }

    /** @var array<string, array<int, array{table: string, fields: array}>> Fields-plugin yes/no fields per itemtype */
    private static array $flagDefs = [];

    /**
     * Yes/No fields that the "Fields" plugin adds to this asset type (e.g. LADP, BYOD in "IT Info"),
     * with this asset's values. Empty when the Fields plugin is not installed.
     *
     * @return array<int, array{label: string, value: bool}>
     */
    public static function fieldFlags(string $itemtype, int $id): array
    {
        /** @var DBmysql $DB */
        global $DB;

        try {
            if (!isset(self::$flagDefs[$itemtype])) {
                self::$flagDefs[$itemtype] = [];
                if (
                    !$DB->tableExists('glpi_plugin_fields_containers')
                    || !$DB->tableExists('glpi_plugin_fields_fields')
                    || !\Plugin::isPluginActive('fields')
                ) {
                    return [];
                }
                foreach ($DB->request(['FROM' => 'glpi_plugin_fields_containers', 'WHERE' => ['is_active' => 1]]) as $ct) {
                    $types = json_decode((string) ($ct['itemtypes'] ?? ''), true);
                    if (!is_array($types) || !in_array($itemtype, $types, true)) {
                        continue;
                    }
                    $table = 'glpi_plugin_fields_' . strtolower($itemtype) . strtolower((string) $ct['name']) . 's';
                    if (!$DB->tableExists($table)) {
                        continue;
                    }
                    $fields = [];
                    foreach ($DB->request([
                        'FROM'  => 'glpi_plugin_fields_fields',
                        'WHERE' => ['plugin_fields_containers_id' => (int) $ct['id'], 'is_active' => 1, 'type' => 'yesno'],
                        'ORDER' => 'ranking',
                    ]) as $fd) {
                        if ($DB->fieldExists($table, (string) $fd['name'])) {
                            $fields[] = [
                                'name'  => (string) $fd['name'],
                                'label' => (string) (($fd['label'] ?? '') !== '' ? $fd['label'] : $fd['name']),
                            ];
                        }
                    }
                    if ($fields !== []) {
                        self::$flagDefs[$itemtype][] = [
                            'table'  => $table,
                            'ctid'   => (int) $ct['id'],
                            'cname'  => strtolower((string) $ct['name']),
                            'fields' => $fields,
                        ];
                    }
                }
            }

            $flags = [];
            foreach (self::$flagDefs[$itemtype] as $def) {
                $row = [];
                foreach ($DB->request(['FROM' => $def['table'], 'WHERE' => ['items_id' => $id], 'LIMIT' => 1]) as $r) {
                    $row = $r;
                }
                foreach ($def['fields'] as $f) {
                    // Same as the Fields plugin form: no value saved yet means "No".
                    $flags[] = [
                        'name'  => $f['name'],
                        'label' => $f['label'],
                        'value' => (int) ($row[$f['name']] ?? 0) === 1,
                    ];
                }
            }
            return $flags;
        } catch (\Throwable $e) {
            return [];
        }
    }

    /**
     * Link to the asset. For computers it opens the Device Timeline tab when that plugin is active.
     */
    public static function assetUrl(string $itemtype, int $id): string
    {
        $url = $itemtype::getFormURLWithID($id);
        $tl  = 'GlpiPlugin\\Devicetimeline\\Timeline';
        if ($itemtype === 'Computer' && class_exists($tl) && \Plugin::isPluginActive('devicetimeline')) {
            $url .= '&forcetab=' . rawurlencode($tl . '$1');
        }
        return $url;
    }

    public static function normalizeCode(string $code): string
    {
        // Strip control characters some scanners append, and surrounding spaces.
        $code = preg_replace('/[\x00-\x1F\x7F]/u', '', $code) ?? '';
        return trim($code);
    }

    /**
     * Turn what the camera read into the serial number to look for.
     *
     * Handles GS1 codes, which many vendors print as QR codes:
     *  - GS1 Digital Link URLs, e.g. https://dpp.asus.com/01/04711636415392/21/ABC123
     *  - GS1 element strings, e.g. "(01)04711636415392(21)ABC123" or raw with ]C1/]d2/]Q3 and GS separators
     * and labels that start with "S/N:", "SN" or "Serial:".
     *
     * @return array{code: string, raw: string, note: string}
     *   note: '' (plain code), 'gs1' (serial taken from a GS1 code),
     *         'opaque' (GS1 serial looks like an encoded id, not the printed S/N),
     *         'url' (a link that holds no serial number)
     */
    public static function extractSerial(string $raw): array
    {
        $raw   = trim($raw);
        $plain = self::normalizeCode($raw);
        $out   = ['code' => $plain, 'raw' => $plain, 'note' => ''];

        $serial = null;

        // 1. GS1 Digital Link: .../01/<GTIN>/.../21/<serial>
        if (preg_match('#^https?://#i', $plain)) {
            $path = (string) parse_url($plain, PHP_URL_PATH);
            $segs = array_values(array_filter(explode('/', $path), static fn ($s) => $s !== ''));
            $isGs1 = false;
            foreach ($segs as $i => $seg) {
                if ($seg === '01' && isset($segs[$i + 1]) && preg_match('/^\d{8,14}$/', $segs[$i + 1])) {
                    $isGs1 = true;
                }
            }
            if ($isGs1) {
                foreach ($segs as $i => $seg) {
                    if ($seg === '21' && isset($segs[$i + 1])) {
                        $serial = rawurldecode($segs[$i + 1]);
                        break;
                    }
                }
            }
            if ($serial === null) {
                parse_str((string) parse_url($plain, PHP_URL_QUERY), $query);
                if (isset($query['21']) && is_string($query['21'])) {
                    $serial = $query['21'];
                }
            }
            if ($serial === null) {
                $out['note'] = 'url';
                return $out;
            }
        } elseif (preg_match('/\(21\)([^()]+)/', $plain, $m)) {
            // 2. Human-readable GS1: (01)...(21)SERIAL
            $serial = $m[1];
        } else {
            // 3. Raw GS1 element string (FNC1 = GS / \x1D)
            $gs1 = preg_replace('/^\](C1|d2|Q3|e0)/', '', $raw) ?? $raw;
            if (str_contains($raw, "\x1D") || $gs1 !== $raw) {
                $serial = self::gs1Field(ltrim($gs1, "\x1D"), '21');
            }
        }

        if ($serial !== null) {
            $serial = self::normalizeCode($serial);
            if ($serial !== '') {
                $out['code'] = $serial;
                // Some vendors (e.g. ASUS) put an encoded id here instead of the printed serial.
                $out['note'] = preg_match('/^[A-Za-z0-9_-]{30,}$/', $serial) ? 'opaque' : 'gs1';
                return $out;
            }
        }

        // 4. Label prefixes: "S/N: ABC123", "SN ABC123", "Serial No. ABC123"
        // "SN" needs a separator, so a serial that itself starts with "SN" is kept whole.
        if (preg_match('/^(?:s\/n\s*[:#.]?|sn\s*[:#.]|sn\s|serial(?:\s*(?:no\.?|number))?\s*[:#.]?)\s*(\S.{2,})$/i', $plain, $m)) {
            $out['code'] = trim($m[1]);
        }
        return $out;
    }

    /** Read one Application Identifier from a raw GS1 element string. */
    private static function gs1Field(string $data, string $wanted): ?string
    {
        // Fixed-length AIs (data length without the AI). Anything else is variable, ended by GS.
        $fixed = ['00' => 18, '01' => 14, '02' => 14, '11' => 6, '12' => 6, '13' => 6, '15' => 6, '16' => 6, '17' => 6, '20' => 2];
        $pos = 0;
        $len = strlen($data);
        while ($pos < $len) {
            $ai = substr($data, $pos, 2);
            if (!ctype_digit($ai)) {
                return null;
            }
            $pos += 2;
            if (isset($fixed[$ai])) {
                $value = substr($data, $pos, $fixed[$ai]);
                $pos  += $fixed[$ai];
            } elseif (in_array($ai, ['10', '21', '22'], true)) {
                $end   = strpos($data, "\x1D", $pos);
                $value = $end === false ? substr($data, $pos) : substr($data, $pos, $end - $pos);
                $pos   = $end === false ? $len : $end + 1;
            } else {
                return null; // unknown AI: stop rather than guess
            }
            if ($ai === $wanted) {
                return $value;
            }
            if ($pos < $len && $data[$pos] === "\x1D") {
                $pos++;
            }
        }
        return null;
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
                'SELECT' => ['id', 'name', 'serial', 'otherserial', 'entities_id', 'manufacturers_id'],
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
                    'url'         => self::assetUrl($type, (int) $row['id']),
                    'flags'       => self::fieldFlags($type, (int) $row['id']),
                    'manufacturer' => \Dropdown::getDropdownName('glpi_manufacturers', (int) ($row['manufacturers_id'] ?? 0)),
                    'canupdate'   => $item->can($row['id'], UPDATE),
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

        if (!in_array($field, self::FIELDS, true)) {
            return ['ok' => false, 'message' => __('Invalid request', 'serialscanner')];
        }
        if (!in_array($itemtype, self::ITEMTYPES, true) || $id <= 0) {
            return ['ok' => false, 'message' => __('Choose the asset from the list first.', 'serialscanner')];
        }
        if ($code === '') {
            return ['ok' => false, 'message' => __('The scanned code is empty.', 'serialscanner')];
        }

        /** @var CommonDBTM $item */
        $item = new $itemtype();
        if (!$item->getFromDB($id)) {
            return ['ok' => false, 'message' => __('This asset no longer exists.', 'serialscanner')];
        }
        if (!$item->can($id, UPDATE)) {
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
    /**
     * Set a "Fields" plugin Yes/No field (e.g. LADP) of an asset.
     * Goes through the Fields plugin's own class when it is loaded, so its hooks run
     * (and the Device Timeline plugin records who changed it).
     *
     * @return array{ok: bool, message: string}
     */
    public static function setFlag(string $itemtype, int $id, string $field, bool $value): array
    {
        /** @var DBmysql $DB */
        global $DB;

        if (!in_array($itemtype, self::ITEMTYPES, true) || $id <= 0) {
            return ['ok' => false, 'message' => __('Invalid request', 'serialscanner')];
        }
        /** @var CommonDBTM $item */
        $item = new $itemtype();
        if (!$item->getFromDB($id)) {
            return ['ok' => false, 'message' => __('This asset no longer exists.', 'serialscanner')];
        }
        if (!$item->can($id, UPDATE)) {
            return ['ok' => false, 'message' => __('You are not allowed to update this item.', 'serialscanner')];
        }

        self::fieldFlags($itemtype, $id); // loads the field definitions
        $def = null;
        $label = $field;
        foreach (self::$flagDefs[$itemtype] ?? [] as $d) {
            foreach ($d['fields'] as $f) {
                if ($f['name'] === $field) {
                    $def   = $d;
                    $label = $f['label'];
                }
            }
        }
        if ($def === null) {
            return ['ok' => false, 'message' => __('Invalid request', 'serialscanner')];
        }

        $val   = $value ? 1 : 0;
        $where = ['items_id' => $id, 'itemtype' => $itemtype];
        $ok    = false;
        try {
            $class = 'PluginFields' . ucfirst(strtolower($itemtype)) . $def['cname'];
            if (class_exists($class) && is_subclass_of($class, \CommonDBTM::class)) {
                /** @var CommonDBTM $obj */
                $obj = new $class();
                if ($obj->getFromDBByCrit($where)) {
                    $ok = (bool) $obj->update(['id' => $obj->getID(), $field => $val]);
                } else {
                    $ok = (bool) $obj->add($where + ['plugin_fields_containers_id' => $def['ctid'], $field => $val]);
                }
            }
            if (!$ok) {
                $exists = count($DB->request(['FROM' => $def['table'], 'WHERE' => $where, 'LIMIT' => 1])) > 0;
                $ok = $exists
                    ? (bool) $DB->update($def['table'], [$field => $val], $where)
                    : (bool) $DB->insert($def['table'], $where + ['plugin_fields_containers_id' => $def['ctid'], $field => $val]);
            }
        } catch (\Throwable $e) {
            $ok = false;
        }
        if (!$ok) {
            return ['ok' => false, 'message' => __('The item could not be updated.', 'serialscanner')];
        }

        // Let the Device Timeline plugin record the change with the user's name right away.
        if (class_exists('GlpiPlugin\\Devicetimeline\\Timeline') && method_exists('GlpiPlugin\\Devicetimeline\\Timeline', 'syncFlags')) {
            try {
                \GlpiPlugin\Devicetimeline\Timeline::syncFlags((string) ($_SESSION['glpiname'] ?? '-'));
            } catch (\Throwable $e) {
                // not critical
            }
        }

        return ['ok' => true, 'message' => sprintf(__('%1$s set to %2$s.', 'serialscanner'), $label, $value ? __('Yes') : __('No'))];
    }
}
