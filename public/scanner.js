/* Serial Scanner - camera scan, lookup, and handoff to the "save to asset" form. */
(function () {
    'use strict';

    var cfg = window.SerialScannerConfig || {};
    var t = cfg.i18n || {};
    var running = false;
    var busy = false;
    var lastCode = '';
    var lastAt = 0;
    // 'barcode' = 1D barcodes only (labels with both a QR and an S/N barcode),
    // 'all' = every format. The choice is remembered on this phone.
    // Default: barcodes, because serial numbers are almost always printed as a barcode.
    var mode = 'barcode';
    try { mode = localStorage.getItem('serialscanner.mode') === 'all' ? 'all' : 'barcode'; } catch (e) {}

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

    /* ------------------------------------------------------------ camera + decoding
     * Decoder: ZXing C++ compiled to WebAssembly (zxing-wasm). It reads dense
     * Code 128 serial barcodes from phone cameras much better than the older
     * JavaScript port. Falls back to the browser's own BarcodeDetector.
     */
    var stream = null;
    var video = null;
    var loopTimer = null;
    var decoding = false;
    var decoderPromise = null;
    var nativeDetectors = {};
    var canvas = document.createElement('canvas');
    var ctx = canvas.getContext('2d', { willReadFrequently: true });

    var FORMATS = {
        barcode: ['Code128', 'Code39', 'Code93', 'EAN-13', 'EAN-8', 'UPC-A', 'UPC-E', 'ITF', 'Codabar'],
        all: ['QRCode', 'DataMatrix', 'PDF417', 'Aztec', 'Code128', 'Code39', 'Code93', 'EAN-13', 'EAN-8', 'UPC-A', 'UPC-E', 'ITF', 'Codabar']
    };
    var NATIVE = {
        barcode: ['code_128', 'code_39', 'code_93', 'ean_13', 'ean_8', 'upc_a', 'upc_e', 'itf', 'codabar'],
        all: ['qr_code', 'data_matrix', 'pdf417', 'aztec', 'code_128', 'code_39', 'code_93', 'ean_13', 'ean_8', 'upc_a', 'upc_e', 'itf', 'codabar']
    };

    function zxingDecode() {
        var img = ctx.getImageData(0, 0, canvas.width, canvas.height);
        return window.ZXingWASM.readBarcodes(img, {
            formats: FORMATS[mode], tryHarder: true, maxNumberOfSymbols: 1
        }).then(function (r) {
            var hit = r.filter(function (x) { return x.isValid && x.text; })[0];
            return hit ? hit.text : null;
        });
    }

    function nativeDecode() {
        if (!nativeDetectors[mode]) {
            nativeDetectors[mode] = window.BarcodeDetector.getSupportedFormats().then(function (sup) {
                return new window.BarcodeDetector({ formats: NATIVE[mode].filter(function (f) { return sup.indexOf(f) >= 0; }) });
            });
        }
        return nativeDetectors[mode].then(function (d) { return d.detect(canvas); }).then(function (r) {
            return r.length ? r[0].rawValue : null;
        });
    }

    function getDecoder() {
        if (decoderPromise) { return decoderPromise; }
        decoderPromise = new Promise(function (resolve, reject) {
            function fallback() {
                if ('BarcodeDetector' in window) { resolve(nativeDecode); } else { reject(new Error('nodecoder')); }
            }
            if (!window.ZXingWASM) { fallback(); return; }
            try {
                Promise.resolve(window.ZXingWASM.prepareZXingModule({
                    overrides: {
                        locateFile: function (path, prefix) {
                            return /\.wasm$/.test(path) ? cfg.wasmUrl : prefix + path;
                        }
                    },
                    fireImmediately: true
                })).then(function () { resolve(zxingDecode); }, fallback);
            } catch (e) {
                fallback();
            }
        });
        decoderPromise.catch(function () { decoderPromise = null; });
        return decoderPromise;
    }

    /** Scan area in video pixels: a wide low strip for barcodes, a larger box otherwise. */
    function scanBox() {
        var vw = video.videoWidth, vh = video.videoHeight;
        var bw = Math.round(vw * 0.94);
        var bh = mode === 'barcode' ? Math.min(Math.round(vh * 0.5), Math.round(bw * 0.3)) : Math.min(Math.round(vh * 0.85), Math.round(bw * 0.8));
        return { x: Math.round((vw - bw) / 2), y: Math.round((vh - bh) / 2), w: bw, h: bh, vw: vw, vh: vh };
    }

    function drawBox() {
        var el = $('ss-box');
        if (!el || !video || !video.videoWidth) { return; }
        var b = scanBox();
        el.style.left = (b.x / b.vw * 100) + '%';
        el.style.top = (b.y / b.vh * 100) + '%';
        el.style.width = (b.w / b.vw * 100) + '%';
        el.style.height = (b.h / b.vh * 100) + '%';
    }

    function tick(decode) {
        if (!running) { return; }
        if (!busy && !decoding && video.videoWidth) {
            var b = scanBox();
            var scale = Math.min(1, 1600 / b.w);
            canvas.width = Math.round(b.w * scale);
            canvas.height = Math.round(b.h * scale);
            ctx.drawImage(video, b.x, b.y, b.w, b.h, 0, 0, canvas.width, canvas.height);
            decoding = true;
            decode().then(function (text) {
                decoding = false;
                if (text && running) { onScan(text); }
            }, function () { decoding = false; });
        }
        loopTimer = setTimeout(function () { tick(decode); }, 120);
    }

    function startCamera() {
        if (!window.isSecureContext) {
            showCameraMsg(t.insecure);
            return;
        }
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            showCameraMsg(t.nocamera);
            return;
        }
        showCameraMsg('');
        navigator.mediaDevices.getUserMedia({
            audio: false,
            // Higher resolution helps with long, thin serial barcodes.
            video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }
        }).then(function (s) {
            stream = s;
            var box = $('ss-reader');
            box.innerHTML = '<video playsinline muted autoplay></video><div id="ss-box" class="ss-box"></div>';
            video = box.querySelector('video');
            video.srcObject = s;
            video.addEventListener('loadedmetadata', drawBox);
            return video.play();
        }).then(function () {
            running = true;
            setToggle(true);
            drawBox();
            return getDecoder();
        }).then(function (decode) {
            tick(decode);
        }).catch(function (err) {
            var noDecoder = err && err.message === 'nodecoder';
            stopCamera();
            showCameraMsg(noDecoder ? t.nodecoder : t.nocamera);
        });
    }

    function setMode(m) {
        mode = m === 'barcode' ? 'barcode' : 'all';
        try { localStorage.setItem('serialscanner.mode', mode); } catch (e) {}
        document.querySelectorAll('[data-ss-mode]').forEach(function (b) {
            var on = b.getAttribute('data-ss-mode') === mode;
            b.classList.toggle('active', on);
            b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        var hint = $('ss-mode-hint');
        if (hint) { hint.textContent = mode === 'barcode' ? t.hint_barcode : t.hint_all; }
        drawBox();
        return Promise.resolve();
    }

    function stopCamera() {
        running = false;
        clearTimeout(loopTimer);
        if (stream) {
            stream.getTracks().forEach(function (tr) { tr.stop(); });
            stream = null;
        }
        video = null;
        var box = $('ss-reader');
        if (box) { box.innerHTML = ''; }
        setToggle(false);
        return Promise.resolve();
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

        if (!results.length && (data.note === 'opaque' || data.note === 'url')) {
            // Not a usable serial: do not offer to save it, send the user to the S/N barcode.
            html += '<button type="button" id="ss-rescan" class="btn btn-primary btn-lg w-100 mt-1">' +
                '<i class="ti ti-barcode me-2"></i>' + esc(t.scan_sn) + '</button>';
            box.innerHTML = html;
            prefillAssign('', false);
            prefillCreate('', false);
            $('ss-rescan').addEventListener('click', function () {
                setMode('barcode').then(function () {
                    box.innerHTML = '';
                    startCamera();
                    $('ss-reader').scrollIntoView({ behavior: 'smooth', block: 'center' });
                });
            });
            return;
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

        document.querySelectorAll('[data-ss-mode]').forEach(function (b) {
            b.addEventListener('click', function () { setMode(b.getAttribute('data-ss-mode')); });
        });
        setMode(mode);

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
