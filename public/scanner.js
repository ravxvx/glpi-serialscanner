/* Serial Scanner - camera scan, lookup, and handoff to the "save to asset" form. */
(function () {
    'use strict';

    var cfg = window.SerialScannerConfig || {};
    var t = cfg.i18n || {};
    var reader = null;
    var running = false;
    var busy = false;
    var lastCode = '';
    var lastAt = 0;

    var $ = function (id) { return document.getElementById(id); };
    var esc = function (s) {
        var d = document.createElement('div');
        d.textContent = s == null ? '' : String(s);
        return d.innerHTML;
    };

    function showCameraMsg(text) {
        var el = $('ss-camera-msg');
        if (!el) { return; }
        el.textContent = text || '';
        el.classList.toggle('d-none', !text);
    }

    function setToggle(isRunning) {
        var btn = $('ss-toggle');
        btn.querySelector('span').textContent = isRunning ? t.stop : t.start;
        btn.classList.toggle('btn-primary', !isRunning);
        btn.classList.toggle('btn-outline-danger', isRunning);
    }

    function formats() {
        if (typeof Html5QrcodeSupportedFormats === 'undefined') { return undefined; }
        var F = Html5QrcodeSupportedFormats;
        return [F.QR_CODE, F.DATA_MATRIX, F.CODE_128, F.CODE_39, F.CODE_93,
                F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E, F.ITF, F.CODABAR, F.PDF_417];
    }

    function startCamera() {
        if (!window.isSecureContext) {
            showCameraMsg(t.insecure);
            return;
        }
        if (!reader) {
            reader = new Html5Qrcode('ss-reader', {
                formatsToSupport: formats(),
                experimentalFeatures: { useBarCodeDetectorIfSupported: true },
                verbose: false
            });
        }
        showCameraMsg('');
        reader.start(
            { facingMode: 'environment' },
            {
                fps: 10,
                // Wide box: most serial labels are 1D barcodes.
                qrbox: function (w, h) {
                    var bw = Math.floor(Math.min(w * 0.9, 420));
                    return { width: bw, height: Math.floor(Math.min(h * 0.6, bw * 0.6)) };
                }
            },
            onScan,
            function () { /* per-frame "not found" - ignore */ }
        ).then(function () {
            running = true;
            setToggle(true);
        }).catch(function () {
            showCameraMsg(t.nocamera);
        });
    }

    function stopCamera() {
        if (!reader || !running) { return Promise.resolve(); }
        return reader.stop().then(function () {
            running = false;
            setToggle(false);
        }).catch(function () {});
    }

    function onScan(text) {
        var now = Date.now();
        if (busy || (text === lastCode && now - lastAt < 3000)) { return; }
        lastCode = text;
        lastAt = now;
        if (navigator.vibrate) { navigator.vibrate(80); }
        stopCamera();
        lookup(text);
    }

    function prefillCreate(code, show) {
        var card = $('ss-create-card');
        var input = $('ss-create-serial');
        if (!card || !input) { return; }
        input.value = code;
        card.classList.toggle('d-none', !show);
    }

    function prefillAssign(code, show) {
        var card = $('ss-assign-card');
        var input = $('ss-assign-code');
        if (!card || !input) { return; }
        input.value = code;
        // With a preselected asset the save form is the point of the page: always show it.
        card.classList.toggle('d-none', !(show || cfg.targetMode));
        if (cfg.targetMode) { card.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
    }

    function renderResults(code, results, data) {
        data = data || {};
        var box = $('ss-results');
        var html = '<div class="ss-code">' + esc(code) + '</div>';
        if (data.raw && data.raw !== code) {
            html += '<div class="small text-muted mb-2 ss-raw">' + esc(t.rawcode) + ': ' + esc(data.raw) + '</div>';
        }
        if (data.note && t['note_' + data.note]) {
            html += '<div class="alert alert-' + (data.note === 'gs1' ? 'info' : 'warning') + ' py-2 mb-2">' + esc(t['note_' + data.note]) + '</div>';
        }

        if (!results.length) {
            html += '<div class="alert alert-warning mb-0">' + esc(t.none) + '</div>';
            box.innerHTML = html;
            prefillAssign(code, true);
            // A link without a serial is not worth creating an asset from.
            prefillCreate(code, data.note !== 'url');
            var card = (data.note !== 'url' && $('ss-create-card')) || $('ss-assign-card');
            if (card) { card.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
            return;
        }

        html += '<div class="text-muted small mb-2">' + esc((t.found || '%d').replace('%d', results.length)) + '</div>';
        html += '<div class="list-group">';
        results.forEach(function (r) {
            html += '<a class="list-group-item list-group-item-action ss-hit" href="' + esc(r.url) + '">' +
                '<div class="d-flex align-items-center">' +
                '<i class="' + esc(r.icon || 'ti ti-device-desktop') + ' fs-2 me-3"></i>' +
                '<div class="flex-fill">' +
                '<div class="fw-bold">' + esc(r.name) + '</div>' +
                '<div class="small text-muted">' + esc(r.typename) + (r.entity ? ' · ' + esc(r.entity) : '') + '</div>' +
                '<div class="small">' + esc(t.serial) + ': ' + esc(r.serial || '-') +
                ' · ' + esc(t.otherserial) + ': ' + esc(r.otherserial || '-') + '</div>' +
                '</div><i class="ti ti-chevron-right"></i></div></a>';
        });
        html += '</div>';
        box.innerHTML = html;

        // Matches found: keep the save form available but out of the way.
        prefillAssign(code, false);
        prefillCreate(code, false);

        if (results.length === 1 && cfg.autoOpen) {
            // Single exact match: jump straight to the asset.
            window.location.href = results[0].url;
        }
    }

    function lookup(raw) {
        // Keep GS (\x1D) separators for the server: GS1 codes need them.
        var sent = (raw || '').replace(/[\x00-\x1C\x1E\x1F\x7F]/g, '').trim();
        var code = sent.replace(/\x1D/g, '');
        if (!code) { return; }
        busy = true;
        $('ss-code').value = code;
        $('ss-results').innerHTML = '<div class="text-muted">' + esc(t.searching) + '</div>';

        fetch(cfg.searchUrl + '?code=' + encodeURIComponent(sent), {
            credentials: 'same-origin',
            headers: { 'Accept': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }
        }).then(function (r) {
            if (!r.ok) { throw new Error('HTTP ' + r.status); }
            return r.json();
        }).then(function (data) {
            if (data.code) { $('ss-code').value = data.code; }
            renderResults(data.code || code, data.results || [], data);
        }).catch(function () {
            $('ss-results').innerHTML = '<div class="alert alert-danger mb-0">' + esc(t.error) + '</div>';
            prefillAssign(code, true);
        }).then(function () {
            busy = false;
        });
    }

    document.addEventListener('DOMContentLoaded', init);
    if (document.readyState !== 'loading') { init(); }

    var inited = false;
    function init() {
        if (inited) { return; }
        inited = true;

        // When a target asset is preselected, never auto-redirect: the user came to save a number.
        if (document.querySelector('.ss-target')) {
            cfg.autoOpen = false;
            cfg.targetMode = true;
            var card = $('ss-assign-card');
            if (card) { card.classList.remove('d-none'); }
        }

        $('ss-toggle').addEventListener('click', function () {
            if (running) { stopCamera(); } else { startCamera(); }
        });
        var assignForm = document.querySelector('#ss-assign-card form');
        if (assignForm) {
            assignForm.addEventListener('submit', function (e) {
                var id = assignForm.querySelector('[name="items_id"]');
                if (!id || !id.value || id.value === '0') {
                    e.preventDefault();
                    var msg = $('ss-assign-msg');
                    msg.textContent = t.chooseasset;
                    msg.classList.remove('d-none');
                    msg.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }
            });
        }
        $('ss-manual').addEventListener('submit', function (e) {
            e.preventDefault();
            lookup($('ss-code').value);
        });
        window.addEventListener('pagehide', stopCamera);
    }
})();
