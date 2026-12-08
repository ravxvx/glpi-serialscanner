<?php

/**
 * Phone-friendly page: scan a barcode / QR code, find matching assets,
 * or write the code into an asset's serial or inventory number.
 *
 * Optional GET parameters to preselect the target asset:
 *   ?itemtype=Computer&id=12
 */

use GlpiPlugin\Serialscanner\Scanner;

include('../../../inc/includes.php');

Session::checkLoginUser();
if (!Scanner::canView()) {
    Html::displayRightError();
}

$page_url = Scanner::getSearchURL();

// ---- Assign a scanned code to an asset (classic form POST, CSRF checked by GLPI) ----
if (isset($_POST['assign'])) {
    $result = Scanner::assign(
        (string) ($_POST['itemtype'] ?? ''),
        (int) ($_POST['items_id'] ?? 0),
        (string) ($_POST['field'] ?? 'serial'),
        (string) ($_POST['code'] ?? ''),
        !empty($_POST['overwrite'])
    );
    Session::addMessageAfterRedirect(
        htmlspecialchars($result['message']),
        false,
        $result['ok'] ? INFO : ERROR
    );
    Html::redirect($result['ok'] ? $result['url'] : $page_url);
}

// ---- Create a new asset with the scanned serial ----
if (isset($_POST['create'])) {
    $result = Scanner::create(
        (string) ($_POST['itemtype'] ?? ''),
        (string) ($_POST['name'] ?? ''),
        (string) ($_POST['serial'] ?? ''),
        (string) ($_POST['otherserial'] ?? ''),
        (int) ($_POST['locations_id'] ?? 0),
        (int) ($_POST['states_id'] ?? 0)
    );
    // Yes/No fields ticked in the form (e.g. LADP after checking the ASUS warranty).
    if ($result['ok'] && !empty($result['id'])) {
        $itemtype = (string) ($_POST['itemtype'] ?? '');
        $ticked   = $_POST['flags'][$itemtype] ?? [];
        if (is_array($ticked)) {
            foreach (array_keys($ticked) as $field) {
                $flag = Scanner::setFlag($itemtype, (int) $result['id'], (string) $field, true);
                if (!$flag['ok']) {
                    Session::addMessageAfterRedirect(htmlspecialchars($flag['message']), false, ERROR);
                }
            }
        }
    }
    Session::addMessageAfterRedirect(
        htmlspecialchars($result['message']),
        false,
        $result['ok'] ? INFO : ERROR
    );
    // Go back to the scanner with the new serial, so the asset shows up there with its
    // Yes/No fields (LADP, BYOD), the ASUS warranty check and the "Set ...: Yes" buttons,
    // the same as for an asset that was already in the database.
    $code = Scanner::normalizeCode((string) ($_POST['serial'] ?? ''));
    Html::redirect(
        isset($result['url']) && $code !== ''
            ? $page_url . '?code=' . rawurlencode($code)
            : $page_url
    );
}

// ---- Set a Yes/No field (e.g. LADP) from the scan result ----
if (isset($_POST['setflag'])) {
    $result = Scanner::setFlag(
        (string) ($_POST['itemtype'] ?? ''),
        (int) ($_POST['items_id'] ?? 0),
        (string) ($_POST['field'] ?? ''),
        !empty($_POST['value'])
    );
    Session::addMessageAfterRedirect(
        htmlspecialchars($result['message']),
        false,
        $result['ok'] ? INFO : ERROR
    );
    $code = Scanner::normalizeCode((string) ($_POST['code'] ?? ''));
    Html::redirect($page_url . ($code !== '' ? '?code=' . rawurlencode($code) : ''));
}

// ---- Page ----
$updatable = Scanner::getUpdatableTypes();
$creatable = Scanner::getCreatableTypes();

// Optional preselected target asset (e.g. a link from an asset's page).
$target = null;
$pre_type = (string) ($_GET['itemtype'] ?? '');
$pre_id   = (int) ($_GET['id'] ?? 0);
if ($pre_id > 0 && in_array($pre_type, $updatable, true)) {
    $candidate = new $pre_type();
    if ($candidate->getFromDB($pre_id) && $candidate->can($pre_id, UPDATE)) {
        $target = $candidate;
    }
}

$asset_url = Scanner::webDir() . '/front/asset.php';

Html::header(Scanner::getTypeName(), $_SERVER['PHP_SELF'], 'tools', Scanner::class);

echo '<link rel="stylesheet" href="' . htmlspecialchars($asset_url) . '?f=css&v=' . PLUGIN_SERIALSCANNER_VERSION . '">';

$config = [
    'searchUrl' => Scanner::webDir() . '/ajax/search.php',
    'wasmUrl'   => $asset_url . '?f=wasm&v=zx2.2.4',
    'autoOpen'  => true,
    'initialCode' => Scanner::normalizeCode((string) ($_GET['code'] ?? '')),
    'asusUrl'   => 'https://www.asus.com/support/warranty-status-inquiry/',
    'i18n'      => [
        'start'        => __('Start camera', 'serialscanner'),
        'stop'         => __('Stop camera', 'serialscanner'),
        'searching'    => __('Searching…', 'serialscanner'),
        'none'         => __('No asset has this serial or inventory number.', 'serialscanner'),
        'found'        => __('Found %d asset(s)', 'serialscanner'),
        'serial'       => __('Serial number'),
        'otherserial'  => __('Inventory number'),
        'open'         => __('Open', 'serialscanner'),
        'error'        => __('Search failed. Check your connection and try again.', 'serialscanner'),
        'nocamera'     => __('The camera could not be started. Allow camera access in your browser, and make sure GLPI is opened over HTTPS.', 'serialscanner'),
        'insecure'     => __('The camera only works when GLPI is opened over HTTPS.', 'serialscanner'),
        'rawcode'      => __('Scanned', 'serialscanner'),
        'note_gs1'     => __('The QR code held a GS1 link. The serial number was taken from it.', 'serialscanner'),
        'note_opaque'  => __('This QR code holds a coded ID from the manufacturer, not the serial number printed on the label.', 'serialscanner'),
        'note_url'     => __('This code is a web link, not a serial number. Scan the barcode next to "S/N" on the label instead.', 'serialscanner'),
        'scan_sn'      => __('Scan the barcode next to "S/N"', 'serialscanner'),
        'hint_barcode' => __('Barcodes only: point at the barcode next to "S/N", it does not need to be exact. QR codes are ignored. Tap the picture to focus.', 'serialscanner'),
        'hint_all'     => __('All codes: barcodes, QR and Data Matrix.', 'serialscanner'),
        'yes'          => __('Yes'),
        'no'           => __('No'),
        'openasset'    => __('Open the asset', 'serialscanner'),
        'zoom'         => __('Zoom', 'serialscanner'),
        'torch'        => __('Light', 'serialscanner'),
        'nodecoder'    => __('This browser cannot read barcodes. Type the number instead, or use Chrome.', 'serialscanner'),
        'chooseasset'  => __('Choose the asset from the list first.', 'serialscanner'),
        'asuscheck'    => __('Check warranty on the ASUS website', 'serialscanner'),
        'asuscopied'   => __('Serial number copied. On the ASUS page press and hold the serial field and choose Paste, tick the consent box and look for "Accidental Damage Protection".', 'serialscanner'),
        'asuscopyfail' => __('Copy the serial number by hand: %s', 'serialscanner'),
        'setto'        => __('Set %1$s: %2$s', 'serialscanner'),
        'setflags'     => __('Update after checking:', 'serialscanner'),
        'copy'         => __('Copy', 'serialscanner'),
        'copied'       => __('Copied', 'serialscanner'),
        'newscan'      => __('New scan', 'serialscanner'),
        'noladp'       => __('No LADP: a loan device is needed if this device goes for repair.', 'serialscanner'),
    ],
];
?>
<div class="container-fluid ss-wrap">
  <div class="card ss-card">
    <div class="card-header">
      <h3 class="card-title"><i class="ti ti-barcode me-2"></i><?php echo htmlspecialchars(Scanner::getTypeName()); ?></h3>
    </div>
    <div class="card-body">

      <?php if ($target !== null) : ?>
        <div class="alert alert-info ss-target">
          <?php echo sprintf(
              htmlspecialchars(__('Scanning for: %s', 'serialscanner')),
              '<strong>' . htmlspecialchars($target::getTypeName(1) . ' - ' . $target->getName()) . '</strong>'
          ); ?>
        </div>
      <?php endif; ?>

      <div id="ss-reader" class="ss-reader"></div>
      <div id="ss-camera-msg" class="alert alert-warning d-none"></div>

      <div class="btn-group w-100 mt-3" role="group">
        <button type="button" class="btn btn-outline-secondary" data-ss-mode="barcode"><i class="ti ti-barcode me-1"></i><?php echo htmlspecialchars(__('Barcode (S/N)', 'serialscanner')); ?></button>
        <button type="button" class="btn btn-outline-secondary" data-ss-mode="all"><i class="ti ti-qrcode me-1"></i><?php echo htmlspecialchars(__('All codes', 'serialscanner')); ?></button>
      </div>
      <div id="ss-mode-hint" class="form-hint mt-1"></div>

      <div class="d-flex gap-2 my-3">
        <button type="button" id="ss-toggle" class="btn btn-primary flex-fill">
          <i class="ti ti-camera me-1"></i><span><?php echo htmlspecialchars(__('Start camera', 'serialscanner')); ?></span>
        </button>
      </div>

      <form id="ss-manual" class="input-group mb-3" autocomplete="off">
        <input type="text" id="ss-code" class="form-control" inputmode="text"
               placeholder="<?php echo htmlspecialchars(__('Or type the number', 'serialscanner')); ?>">
        <button class="btn btn-outline-secondary" type="submit"><i class="ti ti-search"></i></button>
      </form>

      <div id="ss-results" aria-live="polite"></div>
    </div>
  </div>

  <?php if ($target === null && count($creatable) > 0) : ?>
  <div class="card ss-card mt-3 d-none" id="ss-create-card">
    <div class="card-header">
      <h3 class="card-title"><i class="ti ti-plus me-2"></i><?php echo htmlspecialchars(__('Add a new asset with this number', 'serialscanner')); ?></h3>
    </div>
    <div class="card-body">
      <form method="post" action="<?php echo htmlspecialchars($page_url); ?>">
        <div class="mb-3">
          <label class="form-label"><?php echo htmlspecialchars(__('Serial number')); ?></label>
          <input type="text" name="serial" id="ss-create-serial" class="form-control" required>
        </div>
        <div class="mb-3">
          <label class="form-label"><?php echo htmlspecialchars(__('Type')); ?></label>
          <select name="itemtype" class="form-select" id="ss-create-type">
            <?php foreach ($creatable as $type) : ?>
              <option value="<?php echo htmlspecialchars($type); ?>"><?php echo htmlspecialchars($type::getTypeName(1)); ?></option>
            <?php endforeach; ?>
          </select>
        </div>
        <div class="mb-3">
          <label class="form-label"><?php echo htmlspecialchars(__('Name')); ?></label>
          <input type="text" name="name" class="form-control" autocomplete="off"
                 placeholder="<?php echo htmlspecialchars(__('e.g. LAPTOP-ROOM12-03', 'serialscanner')); ?>">
        </div>
        <div class="mb-3">
          <label class="form-label"><?php echo htmlspecialchars(__('Inventory number')); ?></label>
          <input type="text" name="otherserial" class="form-control" autocomplete="off">
        </div>
        <button type="button" class="btn btn-primary btn-lg w-100 mb-2 ss-asus" id="ss-create-asus">
          <i class="ti ti-shield-check me-2"></i><?php echo htmlspecialchars(__('Check warranty on the ASUS website', 'serialscanner')); ?>
        </button>
        <div class="alert alert-info py-2 mb-3 d-none ss-asus-msg" id="ss-create-asus-msg"></div>
        <?php foreach ($creatable as $type) :
            $type_flags = Scanner::fieldFlags($type, 0);
            if ($type_flags === []) {
                continue;
            } ?>
          <div class="mb-3 ss-create-flags d-none" data-ss-flagtype="<?php echo htmlspecialchars($type); ?>">
            <label class="form-label"><?php echo htmlspecialchars(__('Update after checking:', 'serialscanner')); ?></label>
            <?php foreach ($type_flags as $f) :
                $fid = 'ss-cf-' . htmlspecialchars($type . '-' . $f['name']); ?>
              <input class="btn-check ss-cflag-input" type="checkbox" value="1" autocomplete="off"
                     name="flags[<?php echo htmlspecialchars($type); ?>][<?php echo htmlspecialchars($f['name']); ?>]"
                     id="<?php echo $fid; ?>">
              <label class="btn btn-lg w-100 mb-2 ss-cflag" for="<?php echo $fid; ?>">
                <span class="ss-cflag-off"><i class="ti ti-circle-x me-2"></i><?php echo htmlspecialchars($f['label'] . ': ' . __('No')); ?></span>
                <span class="ss-cflag-on"><i class="ti ti-circle-check me-2"></i><?php echo htmlspecialchars($f['label'] . ': ' . __('Yes')); ?></span>
              </label>
            <?php endforeach; ?>
          </div>
        <?php endforeach; ?>
        <div class="mb-3 ss-picker">
          <label class="form-label"><?php echo htmlspecialchars(__('Location')); ?></label>
          <?php Location::dropdown(['name' => 'locations_id', 'entity' => Session::getActiveEntity()]); ?>
        </div>
        <div class="mb-3 ss-picker">
          <label class="form-label"><?php echo htmlspecialchars(__('Status')); ?></label>
          <?php State::dropdown(['name' => 'states_id', 'entity' => Session::getActiveEntity()]); ?>
        </div>
        <div class="form-hint mb-3"><?php echo htmlspecialchars(sprintf(
            __('Created in the entity: %s. Other details can be filled in on the asset page.', 'serialscanner'),
            Dropdown::getDropdownName('glpi_entities', Session::getActiveEntity())
        )); ?></div>
        <button type="submit" name="create" value="1" class="btn btn-success w-100">
          <i class="ti ti-plus me-1"></i><?php echo htmlspecialchars(__('Add asset', 'serialscanner')); ?>
        </button>
      <?php Html::closeForm(); ?>
    </div>
  </div>
  <?php if (count($updatable) > 0) : ?>
  <button type="button" id="ss-assign-toggle" class="btn btn-link w-100 mt-2 d-none">
    <i class="ti ti-pencil me-1"></i><?php echo htmlspecialchars(__('Or save this number to an existing asset', 'serialscanner')); ?>
  </button>
  <?php endif; ?>
  <?php endif; ?>

  <?php if (count($updatable) > 0) : ?>
  <div class="card ss-card mt-3 d-none" id="ss-assign-card">
    <div class="card-header">
      <h3 class="card-title"><i class="ti ti-pencil me-2"></i><?php echo htmlspecialchars($target === null ? __('Or save this number to an existing asset', 'serialscanner') : __('Save this number to an asset', 'serialscanner')); ?></h3>
    </div>
    <div class="card-body">
      <form method="post" action="<?php echo htmlspecialchars($page_url); ?>">
        <div class="mb-3">
          <label class="form-label"><?php echo htmlspecialchars(__('Scanned code', 'serialscanner')); ?></label>
          <input type="text" name="code" id="ss-assign-code" class="form-control" required>
        </div>

        <div class="mb-3">
          <label class="form-label"><?php echo htmlspecialchars(__('Asset', 'serialscanner')); ?></label>
          <?php if ($target !== null) : ?>
            <input type="hidden" name="itemtype" value="<?php echo htmlspecialchars($target::getType()); ?>">
            <input type="hidden" name="items_id" value="<?php echo (int) $target->getID(); ?>">
            <div class="form-control-plaintext"><?php echo htmlspecialchars($target::getTypeName(1) . ' - ' . $target->getName()); ?></div>
          <?php else : ?>
            <div class="ss-picker">
              <?php Dropdown::showSelectItemFromItemtypes([
                  'itemtypes'     => $updatable,
                  'itemtype_name' => 'itemtype',
                  'items_id_name' => 'items_id',
                  'entity_restrict' => $_SESSION['glpiactiveentities'] ?? -1,
              ]); ?>
            </div>
          <?php endif; ?>
        </div>

        <div class="mb-3">
          <label class="form-label"><?php echo htmlspecialchars(__('Save as', 'serialscanner')); ?></label>
          <select name="field" class="form-select">
            <option value="serial"><?php echo htmlspecialchars(__('Serial number')); ?></option>
            <option value="otherserial"><?php echo htmlspecialchars(__('Inventory number')); ?></option>
          </select>
        </div>

        <div class="form-check mb-3">
          <input class="form-check-input" type="checkbox" name="overwrite" value="1" id="ss-overwrite">
          <label class="form-check-label" for="ss-overwrite"><?php echo htmlspecialchars(__('Overwrite an existing number', 'serialscanner')); ?></label>
        </div>

        <div id="ss-assign-msg" class="alert alert-danger d-none"></div>
        <button type="submit" name="assign" value="1" class="btn btn-success w-100">
          <i class="ti ti-device-floppy me-1"></i><?php echo htmlspecialchars(__('Save')); ?>
        </button>
      <?php Html::closeForm(); ?>
    </div>
  </div>
  <?php endif; ?>
</div>

<form id="ss-flag-form" method="post" action="<?php echo htmlspecialchars($page_url); ?>" class="d-none">
  <input type="hidden" name="itemtype">
  <input type="hidden" name="items_id">
  <input type="hidden" name="field">
  <input type="hidden" name="value">
  <input type="hidden" name="code">
  <input type="hidden" name="setflag" value="1">
<?php Html::closeForm(); ?>

<script>window.SerialScannerConfig = <?php echo json_encode($config, JSON_HEX_TAG | JSON_HEX_AMP | JSON_UNESCAPED_UNICODE); ?>;</script>
<script src="<?php echo htmlspecialchars($asset_url); ?>?f=lib&v=zx2.2.4"></script>
<script src="<?php echo htmlspecialchars($asset_url); ?>?f=js&v=<?php echo PLUGIN_SERIALSCANNER_VERSION; ?>"></script>
<?php
Html::footer();
