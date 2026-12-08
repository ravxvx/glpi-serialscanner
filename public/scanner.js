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
     * Two decoders, used together when both exist:
     *  - the phone's own BarcodeDetector (Android: fast, works on the whole frame)
     *  - ZXing C++ in WebAssembly (zxing-wasm), which also reads dense Code 128 labels.
     * Each frame alternates between the whole picture and a full-resolution
     * band through the middle, so the code does not have to be aimed exactly.
     */
    var stream = null;
    var track = null;
    var video = null;
    var loopTimer = null;
    var frameNo = 0;
    var zxingPromise = null;
    var nativeDetectors = {};
    var zoomLevels = [];
    var zoomIdx = 0;
    var torchOn = false;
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

    /** The phone's BarcodeDetector for the current mode, or null. */
    function nativeDetector() {
        if (!('BarcodeDetector' in window)) { return Promise.resolve(null); }
        if (!nativeDetectors[mode]) {
            nativeDetectors[mode] = Promise.resolve(window.BarcodeDetector.getSupportedFormats()).then(function (sup) {
                var f = NATIVE[mode].filter(function (x) { return sup.indexOf(x) >= 0; });
                return f.length ? new window.BarcodeDetector({ formats: f }) : null;
            }).catch(function () { return null; });
        }
        return nativeDetectors[mode];
    }

    /** Resolves true when zxing-wasm is ready, false when it cannot load (e.g. blocked). */
    function zxingReady() {
        if (zxingPromise) { return zxingPromise; }
        zxingPromise = new Promise(function (resolve) {
            if (!window.ZXingWASM) { resolve(false); return; }
            try {
                Promise.resolve(window.ZXingWASM.prepareZXingModule({
                    overrides: {
                        locateFile: function (path, prefix) {
                            return /\.wasm$/.test(path) ? cfg.wasmUrl : prefix + path;
                        }
                    },
                    fireImmediately: true
                })).then(function () { resolve(true); }, function () { resolve(false); });
            } catch (e) {
                resolve(false);
            }
        });
        return zxingPromise;
    }

    /**
     * Copy part of the video into the canvas. Regions take turns:
     * 0 = whole frame (scaled down), 1 = upper half, 2 = lower half (both at full resolution),
     * 3 / 4 = whole frame turned by -8 / +8 degrees, for a phone held at a slight angle.
     */
    function grab(region) {
        var vw = video.videoWidth, vh = video.videoHeight;
        var y = 0, h = vh, scale;
        if (region >= 3) {
            scale = Math.min(1, 1280 / vw);
            canvas.width = Math.round(vw * scale);
            canvas.height = Math.round(vh * scale);
            ctx.save();
            ctx.fillStyle = '#808080';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.translate(canvas.width / 2, canvas.height / 2);
            ctx.rotate((region === 3 ? -8 : 8) * Math.PI / 180);
            ctx.drawImage(video, -canvas.width / 2, -canvas.height / 2, canvas.width, canvas.height);
            ctx.restore();
            return;
        }
        if (region === 0) {
            scale = Math.min(1, 1280 / vw);
        } else {
            h = Math.round(vh * 0.55);
            y = region === 1 ? 0 : vh - h;
            scale = Math.min(1, 1920 / vw);
        }
        canvas.width = Math.round(vw * scale);
        canvas.height = Math.round(h * scale);
        ctx.drawImage(video, 0, y, vw, h, 0, 0, canvas.width, canvas.height);
    }

    function zxingRead(tryHarder) {
        var img = ctx.getImageData(0, 0, canvas.width, canvas.height);
        return window.ZXingWASM.readBarcodes(img, {
            formats: FORMATS[mode], tryHarder: tryHarder, tryRotate: true, maxNumberOfSymbols: 1
        }).then(function (r) {
            var hit = r.filter(function (x) { return x.isValid && x.text; })[0];
            return hit ? hit.text : null;
        });
    }

    function decodeFrame(native, zx) {
        var n = frameNo++;
        // 1. Phone detector on the live frame: cheap, so every time.
        var p = native
            ? native.detect(video).then(function (r) { return r.length ? r[0].rawValue : null; }, function () { return null; })
            : Promise.resolve(null);
        return p.then(function (text) {
            if (text || !zx) { return text; }
            // 2. zxing: with a native detector only every 2nd frame, to keep the camera smooth.
            if (native && n % 2) { return null; }
            grab((native ? n >> 1 : n) % 5);
            return zxingRead(true);
        });
    }

    function loop(native, zx) {
        if (!running) { return; }
        if (busy || !video || !video.videoWidth) {
            loopTimer = setTimeout(function () { loop(native, zx); }, 100);
            return;
        }
        decodeFrame(native, zx).then(function (text) {
            if (text && running) { onScan(text); return; }
            loopTimer = setTimeout(function () { loop(native, zx); }, 10);
        }, function () {
            loopTimer = setTimeout(function () { loop(native, zx); }, 100);
        });
    }

    function drawBox() {
        var el = $('ss-box');
        if (!el) { return; }
        // Only a guide: the whole picture is searched.
        var h = mode === 'barcode' ? 40 : 70;
        el.style.left = '3%';
        el.style.width = '94%';
        el.style.top = ((100 - h) / 2) + '%';
        el.style.height = h + '%';
    }

    /* ---- camera controls: continuous focus, zoom, torch (when the phone supports them) */
    function setupControls() {
        var caps = {};
        try { caps = track.getCapabilities ? track.getCapabilities() : {}; } catch (e) {}
        var adv = [];
        if (caps.focusMode && caps.focusMode.indexOf('continuous') >= 0) { adv.push({ focusMode: 'continuous' }); }
        if (caps.exposureMode && caps.exposureMode.indexOf('continuous') >= 0) { adv.push({ exposureMode: 'continuous' }); }
        if (adv.length) { track.applyConstraints({ advanced: adv }).catch(function () {}); }

        var bar = $('ss-cam-tools');
        if (!bar) { return; }
        bar.innerHTML = '';
        zoomLevels = [];
        if (caps.zoom && caps.zoom.max > caps.zoom.min) {
            [1, 1.5, 2, 3].forEach(function (z) {
                if (z >= caps.zoom.min && z <= caps.zoom.max) { zoomLevels.push(z); }
            });
            if (zoomLevels.length > 1) {
                zoomIdx = 0;
                var zb = document.createElement('button');
                zb.type = 'button';
                zb.className = 'btn btn-sm btn-light ss-tool';
                zb.textContent = zoomLevels[0] + '×';
                zb.title = t.zoom;
                zb.addEventListener('click', function () {
                    zoomIdx = (zoomIdx + 1) % zoomLevels.length;
                    track.applyConstraints({ advanced: [{ zoom: zoomLevels[zoomIdx] }] }).catch(function () {});
                    zb.textContent = zoomLevels[zoomIdx] + '×';
                });
                bar.appendChild(zb);
            }
        }
        if (caps.torch) {
            var tb = document.createElement('button');
            tb.type = 'button';
            tb.className = 'btn btn-sm btn-light ss-tool';
            tb.innerHTML = '<i class="ti ti-bulb"></i>';
            tb.title = t.torch;
            tb.addEventListener('click', function () {
                torchOn = !torchOn;
                track.applyConstraints({ advanced: [{ torch: torchOn }] }).catch(function () {});
                tb.classList.toggle('btn-warning', torchOn);
                tb.classList.toggle('btn-light', !torchOn);
            });
            bar.appendChild(tb);
        }
    }

    function startCamera() {
        showStart(true);
        if (!window.isSecureContext) {
            showCameraMsg(t.insecure);
            return;
        }
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            showCameraMsg(t.nocamera);
            return;
        }
        showCameraMsg('');
        frameNo = 0;
        torchOn = false;
        navigator.mediaDevices.getUserMedia({
            audio: false,
            // Full HD: thin serial barcodes need the pixels.
            video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } }
        }).then(function (s) {
            stream = s;
            track = s.getVideoTracks()[0];
            var box = $('ss-reader');
            box.innerHTML = '<video playsinline muted autoplay></video><div id="ss-box" class="ss-box"></div><div id="ss-cam-tools" class="ss-cam-tools"></div>';
            video = box.querySelector('video');
            video.srcObject = s;
            // Tapping the picture asks the camera to focus again.
            video.addEventListener('click', function () {
                track.applyConstraints({ advanced: [{ focusMode: 'single-shot' }] })
                    .then(function () { return track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }); })
                    .catch(function () {});
            });
            return video.play();
        }).then(function () {
            running = true;
            setToggle(true);
            drawBox();
            setupControls();
            return Promise.all([nativeDetector(), zxingReady()]);
        }).then(function (d) {
            var native = d[0], zx = d[1];
            if (!native && !zx) { throw new Error('nodecoder'); }
            loop(native, zx);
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
        track = null;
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

    /** Yes/No fields (e.g. LADP) as coloured badges: green tick, red cross, grey when empty. */
    function flagsHtml(flags, big) {
        if (!flags || !flags.length) { return ''; }
        return '<div class="ss-flags' + (big ? ' ss-flags-big' : '') + '">' + flags.map(function (f) {
            var cls = f.value === true ? 'ss-flag-yes' : (f.value === false ? 'ss-flag-no' : 'ss-flag-unset');
            var icon = f.value === true ? 'ti-circle-check' : (f.value === false ? 'ti-circle-x' : 'ti-help-circle');
            var word = f.value === true ? t.yes : (f.value === false ? t.no : '-');
            return '<span class="ss-flag ' + cls + '"><i class="ti ' + icon + '"></i>' + esc(f.label) + ': ' + esc(word) + '</span>';
        }).join('') + '</div>';
    }

    // Copies text inside a tap. Synchronous first (works on phones even if focus changes right after).
    function copyText(text) {
        var ok = false;
        try {
            var ta = document.createElement('textarea');
            ta.value = text;
            ta.setAttribute('readonly', '');
            ta.style.position = 'fixed';
            ta.style.top = '-1000px';
            document.body.appendChild(ta);
            ta.select();
            ta.setSelectionRange(0, text.length);
            ok = document.execCommand('copy');
            document.body.removeChild(ta);
        } catch (e) { ok = false; }
        if (navigator.clipboard && navigator.clipboard.writeText) {
            try { navigator.clipboard.writeText(text).catch(function () {}); ok = true; } catch (e) {}
        }
        return ok;
    }

    function bindCopy(root) {
        root.querySelectorAll('.ss-copy').forEach(function (b) {
            b.addEventListener('click', function () {
                var ok = copyText(b.getAttribute('data-copy'));
                b.querySelector('span').textContent = ok ? t.copied : t.copy;
                if (ok) { setTimeout(function () { b.querySelector('span').textContent = t.copy; }, 2000); }
            });
        });
    }

    /** Start/Stop camera row: hidden while a result is shown ("New scan" takes its place). */
    function showStart(show) {
        var b = $('ss-toggle');
        var row = b && b.parentNode;
        if (row) { row.classList.toggle('d-none', !show); }
    }

    function renderResults(code, results, data) {
        data = data || {};
        showStart(false);
        var box = $('ss-results');
        var html = '<div class="ss-code d-flex align-items-center gap-2"><span class="flex-fill">' + esc(code) + '</span>' +
            '<button type="button" class="btn btn-sm btn-outline-secondary ss-copy" data-copy="' + esc(code) + '">' +
            '<i class="ti ti-copy me-1"></i><span>' + esc(t.copy) + '</span></button></div>';
        // "New scan" right under the number, so it is visible without scrolling
        // (except for unusable codes, which get their own "Scan the S/N barcode" button).
        if (results.length || (data.note !== 'opaque' && data.note !== 'url')) {
            html += newScanHtml('mb-3');
        }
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
            bindCopy(box);
            prefillAssign('', false);
            prefillCreate('', false);
            if ($('ss-assign-toggle')) { $('ss-assign-toggle').classList.add('d-none'); }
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
            bindCopy(box);
            bindNewScan(box);
            // A link without a serial is not worth creating an asset from.
            var canCreate = data.note !== 'url' && !!$('ss-create-card');
            prefillCreate(code, canCreate);
            // New device: only the "Add asset" form. Saving to an existing asset stays
            // folded away behind a small button, so it does not ask to pick an asset.
            prefillAssign(code, !canCreate);
            var toggle = $('ss-assign-toggle');
            if (toggle) { toggle.classList.toggle('d-none', !canCreate); }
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
                (results.length > 1 ? flagsHtml(r.flags) : '') +
                '</div><i class="ti ti-chevron-right"></i></div></a>';
        });
        html += '</div>';
        box.innerHTML = html;
        bindCopy(box);

        // Matches found: keep the save form available but out of the way.
        prefillAssign(code, false);
        prefillCreate(code, false);
        if ($('ss-assign-toggle')) { $('ss-assign-toggle').classList.add('d-none'); }

        if (results.length === 1) {
            // Single match: big Yes/No panel (e.g. LADP) and an Open button. No automatic redirect.
            var one = results[0];
            var extra = document.createElement('div');
            var isAsus = /asus/i.test(one.manufacturer || '') || !one.manufacturer;
            var sn = one.serial || code;
            var setHtml = '';
            if (one.canupdate && one.flags && one.flags.length && $('ss-flag-form')) {
                setHtml = '<div class="ss-setflags mt-3"><div class="small text-muted mb-1">' + esc(t.setflags) + '</div>' +
                    one.flags.map(function (f) {
                        var to = !f.value;
                        return '<button type="button" class="btn btn-lg ' + (to ? 'btn-success' : 'btn-danger') +
                            ' w-100 mb-2 ss-setflag" data-field="' + esc(f.name) + '" data-value="' + (to ? '1' : '0') + '">' +
                            '<i class="ti ' + (to ? 'ti-circle-check' : 'ti-circle-x') + ' me-2"></i>' +
                            esc((t.setto || '%1$s: %2$s').replace('%1$s', f.label).replace('%2$s', to ? t.yes : t.no)) + '</button>';
                    }).join('') + '</div>';
            }
            var noLadp = (one.flags || []).some(function (f) { return /ladp/i.test(f.label + ' ' + (f.name || '')) && f.value === false; });
            extra.innerHTML = flagsHtml(one.flags, true) +
                (noLadp ? '<div class="alert alert-warning ss-noladp mt-2 mb-0"><i class="ti ti-alert-triangle me-2"></i>' + esc(t.noladp) + '</div>' : '') +
                (isAsus ? '<button type="button" class="btn btn-lg w-100 mt-3 ss-asus">' +
                    '<i class="ti ti-shield-check me-2"></i>' + esc(t.asuscheck) + '</button>' +
                    '<div class="alert alert-info py-2 mt-2 mb-0 d-none ss-asus-msg"></div>' : '') +
                setHtml +
                '<a class="btn btn-outline-primary btn-lg w-100 mt-3 ss-open" href="' + esc(one.url) + '">' +
                '<i class="ti ti-external-link me-2"></i>' + esc(t.openasset) + '</a>';
            box.appendChild(extra);

            bindAsus(extra.querySelector('.ss-asus'), extra.querySelector('.ss-asus-msg'), function () { return sn; });
            extra.querySelectorAll('.ss-setflag').forEach(function (b) {
                b.addEventListener('click', function () {
                    var form = $('ss-flag-form');
                    form.elements.itemtype.value = one.itemtype;
                    form.elements.items_id.value = one.id;
                    form.elements.field.value = b.getAttribute('data-field');
                    form.elements.value.value = b.getAttribute('data-value');
                    form.elements.code.value = code;
                    b.disabled = true;
                    form.submit();
                });
            });
        }
        bindNewScan(box);
    }

    function newScanHtml(spacing) {
        return '<button type="button" class="btn btn-primary btn-lg w-100 ' + (spacing || '') + ' ss-newscan">' +
            '<i class="ti ti-camera me-2"></i>' + esc(t.newscan) + '</button>';
    }

    function bindNewScan(root) {
        root.querySelectorAll('.ss-newscan').forEach(function (b) {
            b.addEventListener('click', newScan);
        });
    }

    /** Clear the last result and open the camera for the next device. */
    function newScan() {
        $('ss-results').innerHTML = '';
        $('ss-code').value = '';
        prefillCreate('', false);
        prefillAssign('', false);
        var toggle = $('ss-assign-toggle');
        if (toggle) { toggle.classList.add('d-none'); }
        var msg = $('ss-assign-msg');
        if (msg) { msg.classList.add('d-none'); }
        lastCode = '';
        // Drop ?code=... so a reload does not show the previous device again.
        try {
            if (window.history && history.replaceState && /[?&]code=/.test(location.search)) {
                history.replaceState(null, '', location.pathname);
            }
        } catch (e) {}
        $('ss-reader').scrollIntoView({ behavior: 'smooth', block: 'center' });
        if (!running) { startCamera(); }
    }

    /** ASUS warranty button: copy the serial, then open the ASUS page. */
    function bindAsus(btn, msg, getSn) {
        if (!btn || btn.getAttribute('data-ss-bound')) { return; }
        btn.setAttribute('data-ss-bound', '1');
        btn.addEventListener('click', function () {
            var sn = getSn();
            // Copy BEFORE opening the new tab: once the ASUS tab has focus, this page may no
            // longer write to the clipboard (that is why 1.9.0 did not copy on phones).
            var ok = copyText(sn);
            msg.innerHTML = '<div class="w-100">' + esc(ok ? t.asuscopied : (t.asuscopyfail || '%s').replace('%s', '')) +
                '<div class="ss-asus-sn mt-2">' + esc(sn) + '</div></div>';
            msg.classList.remove('d-none');
            window.open(cfg.asusUrl, '_blank', 'noopener');
        });
    }

    /** New-asset form: show the Yes/No switches (LADP, BYOD) of the chosen asset type. */
    function syncCreateFlags() {
        var sel = $('ss-create-type');
        if (!sel) { return; }
        document.querySelectorAll('[data-ss-flagtype]').forEach(function (el) {
            el.classList.toggle('d-none', el.getAttribute('data-ss-flagtype') !== sel.value);
        });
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
        var createType = $('ss-create-type');
        if (createType) {
            createType.addEventListener('change', syncCreateFlags);
            syncCreateFlags();
        }
        bindAsus($('ss-create-asus'), $('ss-create-asus-msg'), function () {
            return ($('ss-create-serial') || {}).value || $('ss-code').value;
        });
        var assignToggle = $('ss-assign-toggle');
        if (assignToggle) {
            assignToggle.addEventListener('click', function () {
                assignToggle.classList.add('d-none');
                var c = $('ss-assign-card');
                if (c) {
                    c.classList.remove('d-none');
                    c.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }
            });
        }
        $('ss-manual').addEventListener('submit', function (e) {
            e.preventDefault();
            lookup($('ss-code').value);
        });
        window.addEventListener('pagehide', stopCamera);

        // Back from saving a Yes/No field: show the same asset again.
        if (cfg.initialCode) {
            lookup(cfg.initialCode);
        }
    }
})();
