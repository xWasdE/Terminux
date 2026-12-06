import { app, auth, db, onAuthStateChanged, withTimeout, safeStorageSet, clearUserSessionCache } from './core-auth.js?v=5';
import { signInWithEmailAndPassword, signOut } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import { doc, getDoc, setDoc, collection, getDocs, updateDoc, onSnapshot, query, where, limit } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

const MERKEZ_API_ADRESI = "https://anchor-crushing-constant.ngrok-free.dev";
window.GROQ_API_KEY = null;
window.activeAiRequests = {};
window.workingGroqModel = null;
window.availableGroqModels = null;

const scannerScript = document.createElement('script');
scannerScript.src = "https://unpkg.com/html5-qrcode";
document.head.appendChild(scannerScript);

const jsbScript = document.createElement('script');
jsbScript.src = "https://cdn.jsdelivr.net/npm/jsbarcode@3.11.5/dist/JsBarcode.all.min.js";
document.head.appendChild(jsbScript);

window.lightboxImages = [];
window.lightboxIndex = 0;
window.aiDescriptionEnabled = true;

let productCatalog = [];
let searchTimeout = null;
let catalogLoadPromise = null;
let isCatalogLoading = false;
let currentScreenState = 'loading';
let versionListenerAttached = false;
window.currentRenderedProduct = null;

const cleanLiveInput = (raw) => {
    if (raw === null || raw === undefined) return "";
    return String(raw)
        .replace(/[\x00-\x1F\x7F\u001d]/g, '')
        .replace(/^\][A-Za-z][0-9A-Za-z]/, '')
        .replace(/^JD(?=\d{5,})/i, '')
        .replace(/^[A-Za-z](?=\d{5,})/, '');
};

const cleanScannedBarcode = (raw, isCameraScan = false) => {
    if (raw === null || raw === undefined) return "";
    let cleaned = String(raw)
        .replace(/[\x00-\x1F\x7F\u001d]/g, '')
        .trim();

    cleaned = cleaned.replace(/^\][A-Za-z][0-9A-Za-z]/, '');
    cleaned = cleaned.replace(/^JD(?=\d{5,})/i, '');

    if (isCameraScan) {
        cleaned = cleaned.replace(/^[^0-9]+(?=\d{5,})/, '');
    } else {
        cleaned = cleaned.replace(/^[A-Za-z](?=\d{5,})/, '');
    }

    return cleaned.trim();
};

const trToLower = (text) => {
    if (text === null || text === undefined) return "";
    return String(text).replace(/İ/g, 'i').replace(/I/g, 'ı').toLocaleLowerCase('tr-TR');
};

const foldTurkish = (text) => {
    return trToLower(text)
        .replace(/ı/g, 'i')
        .replace(/ğ/g, 'g')
        .replace(/ü/g, 'u')
        .replace(/ş/g, 's')
        .replace(/ö/g, 'o')
        .replace(/ç/g, 'c');
};

const normCode = (text) => {
    return trToLower(text).replace(/[\s\-_./]+/g, '');
};

const checkIsReuse = (item) => {
    const s = trToLower(item.surecTipi || "").trim();
    const r = trToLower(item.reuse || "").trim();
    return Boolean(item.isReuse) || s === 'r' || s === 'reuse' || r === 'reuse';
};

const buildSearchIndex = (item) => {
    const isReuse = checkIsReuse(item);
    const raw = (item.urunAdi || "") + " " + (item.urunKodu || "") + " " + (item.barkod || "") + " " + (item.refNo || "") + " " + (item.altGrup || "") + (isReuse ? " REUSE" : "");
    const lower = trToLower(raw);
    const folded = foldTurkish(raw);
    return lower === folded ? lower : (lower + " " + folded);
};

const setCatalogStatus = (msg, color = '#00ccff', show = true) => {
    const bar = document.getElementById('catalog-status-bar');
    if (!bar) return;
    if (!show || !msg) {
        bar.style.display = 'none';
        bar.innerHTML = '';
        return;
    }
    bar.style.display = 'flex';
    bar.style.color = color;
    bar.innerHTML = '<span>●</span><span>' + msg + '</span>';
};

const setScreen = (type) => {
    const loadSc = document.getElementById('loading-screen');
    const logSc = document.getElementById('login-screen');
    const appSc = document.getElementById('app-screen');

    currentScreenState = type;

    if (loadSc) {
        loadSc.classList.add('hidden');
        loadSc.style.display = 'none';
    }
    if (type === 'login') {
        if (appSc) { appSc.classList.add('hidden'); appSc.style.display = 'none'; }
        if (logSc) { logSc.classList.remove('hidden'); logSc.style.display = 'flex'; }
    } else if (type === 'app') {
        if (logSc) { logSc.classList.add('hidden'); logSc.style.display = 'none'; }
        if (appSc) { appSc.classList.remove('hidden'); appSc.style.display = 'flex'; }
    }
};

setTimeout(() => {
    if (currentScreenState === 'loading') {
        const cachedProfile = localStorage.getItem('terminux_user_profile');
        if (cachedProfile) {
            try {
                const p = JSON.parse(cachedProfile);
                applyUserProfileToUI(p);
                setScreen('app');
                buildCatalog(false);
                return;
            } catch (e) {}
        }
        setScreen('login');
    }
}, 3500);

(() => {
    try {
        const cachedProfile = localStorage.getItem('terminux_user_profile');
        if (cachedProfile) {
            const p = JSON.parse(cachedProfile);
            if (p && p.uid && p.status === 'active') {
                applyUserProfileToUI(p);
                setScreen('app');
            }
        }
    } catch (e) {}
})();

function applyUserProfileToUI(ud) {
    const opName = document.getElementById('operator-name');
    if (opName && ud.email) {
        opName.textContent = ud.email.split('@')[0].toUpperCase();
    }

    if (ud.role === 'admin' || ud.role === 'superadmin') {
        const adminBtn = document.getElementById('btn-admin-panel');
        if (adminBtn) adminBtn.style.display = 'inline-block';
    }

    localStorage.setItem('user_role', ud.role || 'user');
    localStorage.setItem('user_loc', ud.location || 'bodrum');

    const locSelector = document.getElementById('loc-selector');
    const opLoc = document.getElementById('operator-loc');

    if (ud.role === 'superadmin' || ud.location === 'tumu') {
        if (locSelector) {
            locSelector.style.display = 'inline-block';
            const savedLoc = localStorage.getItem('active_loc') || 'bodrum';
            if (!locSelector.innerHTML.trim()) {
                locSelector.innerHTML = '<option value="' + savedLoc + '">' + savedLoc.toUpperCase() + '</option>';
            }
            locSelector.value = savedLoc;
        }
        if (opLoc) opLoc.style.display = 'none';
    } else {
        if (locSelector) locSelector.style.display = 'none';
        const fixedLoc = ud.location || 'bodrum';
        localStorage.setItem('active_loc', fixedLoc);
        if (opLoc) {
            opLoc.innerText = fixedLoc.toUpperCase();
            opLoc.style.display = 'inline-block';
        }
    }
}

window.openLightbox = (index) => {
    if (!window.lightboxImages || window.lightboxImages.length === 0) return;
    window.lightboxIndex = index;
    document.getElementById('lightbox-img').src = window.lightboxImages[window.lightboxIndex];
    document.getElementById('lightbox-modal').style.display = 'flex';
    const showArrows = window.lightboxImages.length > 1 ? 'block' : 'none';
    document.querySelector('.lightbox-prev').style.display = showArrows;
    document.querySelector('.lightbox-next').style.display = showArrows;
};

window.closeLightbox = () => {
    document.getElementById('lightbox-modal').style.display = 'none';
    document.getElementById('lightbox-img').src = "";
};

window.changeLightbox = (dir) => {
    window.lightboxIndex += dir;
    if (window.lightboxIndex >= window.lightboxImages.length) window.lightboxIndex = 0;
    if (window.lightboxIndex < 0) window.lightboxIndex = window.lightboxImages.length - 1;
    document.getElementById('lightbox-img').src = window.lightboxImages[window.lightboxIndex];
};

let html5QrCode = null;

function findCatalogDirectMatch(rawCode) {
    const cleaned = cleanScannedBarcode(rawCode, false);
    const searchCode = trToLower(cleaned);
    const searchNorm = normCode(cleaned);
    let found = productCatalog.find(m =>
        trToLower(m.docId) === searchCode ||
        trToLower(m.urunKodu) === searchCode ||
        trToLower(m.barkod) === searchCode ||
        trToLower(m.refNo) === searchCode ||
        (searchNorm.length >= 4 && (
            normCode(m.docId) === searchNorm ||
            normCode(m.urunKodu) === searchNorm ||
            normCode(m.barkod) === searchNorm ||
            normCode(m.refNo) === searchNorm
        ))
    );
    if (!found && /^[A-Za-z]{1,2}\d{6,}$/.test(cleaned)) {
        const digitsOnly = cleaned.replace(/^[A-Za-z]+/, '');
        const digitsLower = trToLower(digitsOnly);
        found = productCatalog.find(m =>
            trToLower(m.docId) === digitsLower ||
            trToLower(m.urunKodu) === digitsLower ||
            trToLower(m.barkod) === digitsLower
        );
    }
    return found;
}

window.openScanner = () => {
    document.getElementById('scanner-modal').style.display = 'flex';
    if (!html5QrCode) { html5QrCode = new Html5Qrcode("reader", { verbose: false }); }
    const config = { fps: 10, qrbox: { width: 250, height: 250 } };
    html5QrCode.start({ facingMode: "environment" }, config,
        async (decodedText) => {
            const rawCode = cleanScannedBarcode(decodedText, true);
            const searchInputEl = document.getElementById('main-search');
            window.closeScanner();
            if (!rawCode) return;
            if (searchInputEl) {
                searchInputEl.value = '';
            }
            const dropdown = document.getElementById('dropdown-results');
            if (dropdown) dropdown.style.display = 'none';

            if (productCatalog.length === 0 && catalogLoadPromise) {
                try { await withTimeout(catalogLoadPromise, 4000); } catch (e) {}
            }

            const directMatch = findCatalogDirectMatch(rawCode);
            if (directMatch) {
                fetchAndDisplayProduct(String(directMatch.docId || directMatch.urunKodu));
            } else {
                fetchAndDisplayProduct(rawCode);
            }
        }, () => {}
    ).catch(() => { window.closeScanner(); });
};

window.closeScanner = () => {
    document.getElementById('scanner-modal').style.display = 'none';
    if (html5QrCode && html5QrCode.isScanning) {
        html5QrCode.stop().then(() => { html5QrCode.clear(); }).catch(() => {});
    }
};

const loginForm = document.getElementById('login-form');
const usernameInput = document.getElementById('username');
const passwordInput = document.getElementById('password');
const operatorName = document.getElementById('operator-name');
const searchInput = document.getElementById('main-search');
const dropdown = document.getElementById('dropdown-results');
const resultContainer = document.getElementById('result-container');

if (loginForm) {
    const mobileHeader = document.createElement('div');
    mobileHeader.className = 'mobile-login-header';
    mobileHeader.innerHTML = '<div style="color:#fff; font-size:28px; font-weight:900; letter-spacing:1px; margin-bottom:5px;">TERMINUX</div><div style="color:#0f0; font-size:12px; font-weight:bold; letter-spacing:3px; margin-bottom:30px;">WMS TERMINAL</div>';
    loginForm.insertBefore(mobileHeader, loginForm.firstChild);
}

const noImageSvg = "data:image/svg+xml;charset=UTF-8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='100' height='100'%3E%3Crect width='100' height='100' fill='%23111' rx='8'/%3E%3Ctext x='50' y='55' font-family='Arial' font-size='11' font-weight='bold' fill='%23ff3333' text-anchor='middle'%3EGÖRSEL BULUNAMADI%3C/text%3E%3C/svg%3E";

async function loadTelegramImage(imgElement, fileId, index, retryCount = 0) {
    if (fileId.startsWith('data:image')) {
        imgElement.src = fileId;
        window.lightboxImages[index] = fileId;
        imgElement.onclick = () => openLightbox(index);
        return;
    }

    const WORKER_URL = "https://terminux-cdn.u-keserbi.workers.dev";
    const fullUrl = WORKER_URL + '/?file_id=' + fileId;

    imgElement.src = fullUrl;
    window.lightboxImages[index] = fullUrl;
    imgElement.onclick = () => openLightbox(index);

    imgElement.onerror = () => {
        if (retryCount < 2) {
            setTimeout(() => {
                loadTelegramImage(imgElement, fileId, index, retryCount + 1);
            }, 1500);
        } else {
            imgElement.src = noImageSvg;
            window.lightboxImages[index] = noImageSvg;
            imgElement.onerror = null;
        }
    };
}

document.addEventListener('click', async (e) => {
    if (e.target && (e.target.id === 'btn-logout' || e.target.closest('#btn-logout') || e.target.innerText?.trim().toUpperCase() === 'GÜVENLİ ÇIKIŞ')) {
        try {
            clearUserSessionCache();
            await signOut(auth);
            window.location.reload();
        } catch (err) {
            window.location.reload();
        }
    }
});

onSnapshot(doc(db, "system", "settings"), (docSnap) => {
    if (docSnap.exists()) {
        const data = docSnap.data();
        window.aiDescriptionEnabled = data.aiDescriptionEnabled !== undefined ? data.aiDescriptionEnabled : true;
        if (data.groqApiKey) {
            window.GROQ_API_KEY = String(data.groqApiKey).replace(/['"\s]/g, '').trim();
        }

        const btnLens = document.getElementById('btn-lens-redirect');
        if (btnLens) btnLens.style.display = data.publicLensEnabled ? 'block' : 'none';

        const path = window.location.pathname.toLowerCase();
        if (data.maintenanceMode === true && !sessionStorage.getItem('bypass_maintenance')) {
            if (!path.includes('bakim.html') && !path.includes('admin')) window.location.replace('/bakim.html');
        }
    }
}, () => {});

const locSelector = document.getElementById('loc-selector');
if (locSelector) {
    locSelector.addEventListener('change', (e) => {
        localStorage.setItem('active_loc', e.target.value);
        productCatalog = [];
        buildCatalog(true);
    });
}

onAuthStateChanged(auth, async (user) => {
    const path = window.location.pathname.toLowerCase();

    if (user) {
        if (operatorName) operatorName.textContent = user.email.split('@')[0].toUpperCase();

        let ud = null;
        try {
            const uDoc = await withTimeout(getDoc(doc(db, "users", user.uid)), 5000, "UserDocTimeout");
            if (uDoc.exists()) {
                ud = uDoc.data();
                safeStorageSet('terminux_user_profile', JSON.stringify({
                    uid: user.uid,
                    email: user.email,
                    role: ud.role || 'user',
                    location: ud.location || 'bodrum',
                    status: ud.status || 'active',
                    modules: ud.modules || {}
                }));
            } else {
                clearUserSessionCache();
                await signOut(auth);
                setScreen('login');
                return;
            }
        } catch (e) {
            const cachedProfile = localStorage.getItem('terminux_user_profile');
            if (cachedProfile) {
                try { ud = JSON.parse(cachedProfile); } catch (parseErr) {}
            }
        }

        if (!ud) {
            ud = {
                email: user.email,
                role: localStorage.getItem('user_role') || 'user',
                location: localStorage.getItem('user_loc') || 'bodrum',
                status: 'active',
                modules: {}
            };
        }

        if (ud.status !== 'active') {
            clearUserSessionCache();
            await signOut(auth);
            setScreen('login');
            return;
        }

        applyUserProfileToUI({ ...ud, email: user.email });
        setScreen('app');

        if (ud.role === 'superadmin' || ud.location === 'tumu') {
            if (locSelector) {
                withTimeout(getDoc(doc(db, "system", "locations")), 5000).then((docSnap) => {
                    let locs = docSnap.exists() ? docSnap.data().list || [{ id: 'bodrum', name: 'Bodrum Depo' }] : [{ id: 'bodrum', name: 'Bodrum Depo' }];
                    let html = '';
                    locs.forEach(l => html += '<option value="' + l.id + '">' + l.name.toUpperCase() + '</option>');
                    locSelector.innerHTML = html;
                    const activeLoc = localStorage.getItem('active_loc') || (locs[0] ? locs[0].id : 'bodrum');
                    locSelector.value = activeLoc;
                    localStorage.setItem('active_loc', activeLoc);
                }).catch(() => {});
            }
        } else {
            const opLoc = document.getElementById('operator-loc');
            if (opLoc) {
                withTimeout(getDoc(doc(db, "system", "locations")), 5000).then((snap) => {
                    let locName = (ud.location || 'BODRUM').toUpperCase();
                    if (snap.exists()) {
                        const list = snap.data().list || [];
                        const found = list.find(l => l.id === (ud.location || 'bodrum'));
                        if (found) locName = found.name.toUpperCase();
                    }
                    opLoc.innerText = locName;
                    opLoc.style.display = 'inline-block';
                }).catch(() => {});
            }
        }

        if (!versionListenerAttached) {
            versionListenerAttached = true;
            onSnapshot(doc(db, "system", "version"), (snapshot) => {
                if (snapshot.exists()) {
                    const data = snapshot.data();
                    const al = localStorage.getItem('active_loc') || 'bodrum';
                    const cacheTime = localStorage.getItem('terminux_catalog_time_' + al);
                    if (!cacheTime || data.lastUpdate > parseInt(cacheTime)) {
                        buildCatalog(true);
                    }
                }
            }, () => {});
        }

        buildCatalog(false).then(() => {
            if (searchInput && document.activeElement !== searchInput) {
                searchInput.focus();
            }
        });
    } else {
        clearUserSessionCache();
        const isRoot = path === '/' || path === '' || path.includes('index.html') || path.includes('bakim.html');
        if (!isRoot) {
            let allowPublicLens = false;
            if (path.includes('lens.html')) {
                try {
                    const settingsSnap = await withTimeout(getDoc(doc(db, "system", "settings")), 4000);
                    if (settingsSnap.exists() && settingsSnap.data().publicLensEnabled === true) allowPublicLens = true;
                } catch (e) {}
            }
            if (!allowPublicLens) return window.location.replace('/index.html');
        }
        setScreen('login');
    }
});

if (loginForm) {
    loginForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const loginBtn = loginForm.querySelector('button[type="submit"]');
        const turnstileResponse = document.querySelector('[name="cf-turnstile-response"]');

        if (!turnstileResponse || !turnstileResponse.value) {
            alert("Güvenlik İhlali: Lütfen bot olmadığınızı doğrulamak için güvenlik kutucuğunu onaylayın.");
            if (loginBtn) { loginBtn.textContent = "Giriş Yap"; loginBtn.classList.remove('btn-loading'); loginBtn.disabled = false; }
            return;
        }

        if (!usernameInput || !passwordInput) return;
        const finalEmail = usernameInput.value.indexOf('@') !== -1 ? usernameInput.value.trim() : usernameInput.value.trim() + '@terminux.com.tr';

        if (loginBtn) { loginBtn.textContent = "GİRİŞ YAPILIYOR..."; loginBtn.classList.add('btn-loading'); loginBtn.disabled = true; }

        try {
            await signInWithEmailAndPassword(auth, finalEmail, passwordInput.value);
            if (loginBtn) { loginBtn.textContent = "Giriş Yap"; loginBtn.classList.remove('btn-loading'); loginBtn.disabled = false; }
        } catch (error) {
            alert("Yetkilendirme Hatası: Kullanıcı adı veya şifre geçersiz.");
            if (window.turnstile) window.turnstile.reset();
            if (loginBtn) { loginBtn.textContent = "Giriş Yap"; loginBtn.classList.remove('btn-loading'); loginBtn.disabled = false; }
        }
    });
}

function triggerActiveSearchIfNeeded() {
    if (searchInput && searchInput.value.trim().length >= 2) {
        searchInput.dispatchEvent(new Event('input'));
    }
}

async function buildCatalog(forceUpdate = false) {
    if (catalogLoadPromise && !forceUpdate) {
        return catalogLoadPromise;
    }

    catalogLoadPromise = (async () => {
        isCatalogLoading = true;
        let activeLoc = localStorage.getItem('active_loc') || localStorage.getItem('user_loc') || 'bodrum';
        if (activeLoc === 'tumu') activeLoc = 'bodrum';

        const CACHE_KEY = 'terminux_catalog_cache_' + activeLoc;
        const CACHE_TIME_KEY = 'terminux_catalog_time_' + activeLoc;

        try {
            const cachedData = localStorage.getItem(CACHE_KEY);
            const cacheTime = localStorage.getItem(CACHE_TIME_KEY);
            const now = Date.now();

            if (!forceUpdate && cachedData && cacheTime && (now - parseInt(cacheTime) < 14400000)) {
                const parsed = JSON.parse(cachedData);
                if (Array.isArray(parsed) && parsed.length > 0 && parsed[0].isReuse !== undefined) {
                    productCatalog = parsed.map(item => {
                        const isReuse = checkIsReuse(item);
                        const enriched = { ...item, isReuse };
                        enriched.searchString = enriched.searchString || buildSearchIndex(enriched);
                        return enriched;
                    });
                    isCatalogLoading = false;
                    setCatalogStatus('', '', false);
                    triggerActiveSearchIfNeeded();
                    return;
                }
            }
        } catch (e) {
            localStorage.removeItem(CACHE_KEY);
            localStorage.removeItem(CACHE_TIME_KEY);
        }

        if (productCatalog.length === 0) {
            setCatalogStatus('Ürün veritabanı senkronize ediliyor (' + activeLoc.toUpperCase() + ')...', '#00ccff', true);
        }

        const colAnaName = activeLoc === 'merkez' ? 'ana_depo' : 'ana_depo_' + activeLoc;
        const colAmName = activeLoc === 'merkez' ? 'ameliyathane' : 'ameliyathane_' + activeLoc;

        let attempt = 0;
        const maxAttempts = 3;

        while (attempt < maxAttempts) {
            attempt++;
            try {
                const [anaSnap, amSnap] = await withTimeout(
                    Promise.all([
                        getDocs(collection(db, colAnaName)),
                        getDocs(collection(db, colAmName))
                    ]),
                    12000,
                    "CatalogFetchTimeout"
                );

                const tempMap = new Map();

                const processDoc = (d) => {
                    const data = d.data();
                    const existing = tempMap.get(d.id);
                    const gorseller = (data.utsGorseller && data.utsGorseller.length > 0) ? data.utsGorseller : (existing ? existing.utsGorseller : []);
                    const barkodVal = String(data.barkod || (existing ? existing.barkod : "")).trim();
                    const surecVal = String(data.surecTipi || (existing ? existing.surecTipi : "")).trim();
                    const reuseVal = String(data.reuse || (existing ? existing.reuse : "")).trim();
                    const docIsReuse = checkIsReuse({ surecTipi: surecVal, reuse: reuseVal });

                    if (!existing) {
                        const baseItem = {
                            docId: d.id,
                            urunKodu: String(data.urunKodu || d.id || "").trim(),
                            urunAdi: String(data.urunAdi || "").trim(),
                            barkod: barkodVal,
                            refNo: String(data.refNo || "BULUNAMADI").trim(),
                            altGrup: String(data.altGrup || "").trim(),
                            surecTipi: surecVal,
                            reuse: reuseVal,
                            isReuse: docIsReuse,
                            utsGorseller: gorseller
                        };
                        baseItem.searchString = buildSearchIndex(baseItem);
                        tempMap.set(d.id, baseItem);
                    } else {
                        existing.utsGorseller = gorseller;
                        let updated = false;
                        if (!existing.barkod && barkodVal) {
                            existing.barkod = barkodVal;
                            updated = true;
                        }
                        if (!existing.surecTipi && surecVal) {
                            existing.surecTipi = surecVal;
                            updated = true;
                        }
                        if (!existing.reuse && reuseVal) {
                            existing.reuse = reuseVal;
                            updated = true;
                        }
                        if (docIsReuse && !existing.isReuse) {
                            existing.isReuse = true;
                            updated = true;
                        }
                        if (updated) {
                            existing.searchString = buildSearchIndex(existing);
                        }
                    }
                };

                anaSnap.forEach(processDoc);
                amSnap.forEach(processDoc);

                productCatalog = Array.from(tempMap.values());

                if (productCatalog.length > 0) {
                    const compactForStorage = productCatalog.map(({ searchString, ...rest }) => rest);
                    safeStorageSet(CACHE_KEY, JSON.stringify(compactForStorage));
                    safeStorageSet(CACHE_TIME_KEY, Date.now().toString());
                }

                setCatalogStatus('', '', false);
                triggerActiveSearchIfNeeded();

                if (forceUpdate && document.getElementById('main-search')) {
                    const toast = document.createElement('div');
                    toast.style.cssText = "position:fixed; top:20px; left:50%; transform:translateX(-50%); background:#00ff00; color:#000; padding:10px 20px; border-radius:20px; font-weight:bold; font-size:12px; z-index:99999; box-shadow:0 5px 15px rgba(0,255,0,0.3);";
                    toast.innerText = "Lokasyon Veritabanı Güncellendi (" + activeLoc.toUpperCase() + ")";
                    document.body.appendChild(toast);
                    setTimeout(() => toast.remove(), 3000);
                }
                break;
            } catch (error) {
                if (attempt < maxAttempts) {
                    setCatalogStatus('Ağ yavaş, veritabanı yeniden deneniyor (' + attempt + '/' + maxAttempts + ')...', '#ffbc00', true);
                    await new Promise(r => setTimeout(r, attempt * 1500));
                } else {
                    setCatalogStatus('Veritabanı bağlantısı zayıf. Arama doğrudan sunucudan yapılacak.', '#ff3333', true);
                }
            }
        }

        isCatalogLoading = false;
        catalogLoadPromise = null;
    })();

    return catalogLoadPromise;
}

document.addEventListener('click', (e) => {
    if (searchInput && dropdown && !searchInput.contains(e.target) && !dropdown.contains(e.target) && !e.target.closest('.search-item')) {
        dropdown.style.display = 'none';
    }
});

if (searchInput) {
    searchInput.addEventListener('input', (e) => {
        const rawVal = cleanScannedBarcode(e.target.value, false);
        const val = trToLower(rawVal);
        const foldedVal = foldTurkish(rawVal);
        clearTimeout(searchTimeout);
        if (val.length < 2) { dropdown.style.display = 'none'; return; }

        searchTimeout = setTimeout(() => {
            if (productCatalog.length === 0 && isCatalogLoading) {
                dropdown.innerHTML = '<div style="padding: 20px; color: #00ccff; font-size: 14px;">Veritabanı yükleniyor, sonuçlar otomatik gelecek...</div>';
                dropdown.style.display = 'block';
                return;
            }

            dropdown.innerHTML = '<div style="padding: 20px; color: #666; font-size: 16px;">Sorgulanıyor...</div>';
            dropdown.style.display = 'block';

            const terms = val.split(/\s+/);
            const foldedTerms = foldedVal.split(/\s+/);

            let matches = productCatalog.filter(m =>
                terms.every(t => m.searchString.indexOf(t) !== -1) ||
                foldedTerms.every(t => m.searchString.indexOf(t) !== -1)
            ).slice(0, 20);

            if (matches.length > 0) {
                dropdown.innerHTML = matches.map(m => {
                    const isReuse = checkIsReuse(m);
                    const reuseBadge = isReuse ? ' <span style="display:inline-block; background:rgba(255,51,51,0.18); color:#ff3333; border:1px solid #ff3333; font-size:11px; font-weight:800; padding:2px 7px; border-radius:4px; margin-left:6px; vertical-align:middle; letter-spacing:0.5px;">REUSE</span>' : '';
                    return '<div class="search-item" data-id="' + m.docId + '" style="padding: 15px 20px; border-bottom: 1px solid #1a1a1a; cursor: pointer;"><div style="color: #fff; font-size: 15px; font-weight: 600;">' + m.urunAdi + reuseBadge + '</div><div style="color: #888; font-size: 11px; font-family: monospace; margin-top:6px;">KOD: <span style="color:#0f0;">' + m.urunKodu + '</span> | REF: ' + m.refNo + (m.barkod ? ' | BARKOD: ' + m.barkod : '') + '</div></div>';
                }).join('');

                document.querySelectorAll('.search-item').forEach(item => {
                    item.addEventListener('click', () => {
                        searchInput.value = '';
                        dropdown.style.display = 'none';
                        fetchAndDisplayProduct(item.getAttribute('data-id'));
                    });
                });
            } else {
                dropdown.innerHTML = '<div style="padding: 20px; color: #f33; font-size: 15px;">Kayıt bulunamadı. Tam kod/barkod ile doğrudan sunucuda aramak için <b>Enter</b> tuşuna basın.</div>';
            }
        }, 120);
    });

    searchInput.addEventListener('keydown', async (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            clearTimeout(searchTimeout);
            dropdown.style.display = 'none';
            const rawCode = cleanScannedBarcode(searchInput.value, false);
            if (!rawCode) return;
            searchInput.value = '';

            if (productCatalog.length === 0 && catalogLoadPromise) {
                try { await withTimeout(catalogLoadPromise, 4000); } catch (err) {}
            }

            const directMatch = findCatalogDirectMatch(rawCode);
            if (directMatch) fetchAndDisplayProduct(directMatch.docId);
            else fetchAndDisplayProduct(rawCode);
        }
    });
}

window.openPrintModal = () => { if (window.currentRenderedProduct) document.getElementById('print-modal').style.display = 'flex'; };
window.closePrintModal = () => { document.getElementById('print-modal').style.display = 'none'; };

window.executePrint = () => {
    const data = window.currentRenderedProduct;
    let printQty = parseInt(document.getElementById('print-qty-input').value);
    if (!printQty || printQty <= 0) return;

    let targetBarcode = data.urunKodu;
    let printContainer = document.getElementById('print-container');
    if (!printContainer) { printContainer = document.createElement('div'); printContainer.id = 'print-container'; document.body.appendChild(printContainer); }
    printContainer.innerHTML = '';

    for (let i = 0; i < printQty; i++) {
        const label = document.createElement('div'); label.className = 'mini-label';
        label.innerHTML = '<div class="p-name">' + data.urunAdi + '</div><svg id="print-bc-' + i + '"></svg><div class="p-code">' + data.urunKodu + '</div>';
        printContainer.appendChild(label);
    }
    if (window.JsBarcode) { for (let i = 0; i < printQty; i++) { JsBarcode('#print-bc-' + i, targetBarcode, { format: "CODE128", width: 1.2, height: 30, displayValue: false, margin: 0 }); } }
    closePrintModal(); setTimeout(() => { window.print(); }, 300);
};

window.forceFetchImages = () => {
    if (window.currentRenderedProduct && window.currentRenderedProduct.barkod) {
        const data = window.currentRenderedProduct;
        data.utsGorseller = [];
        window.autoFetchCentral(data, data.barkod);
    }
};

async function resolveGroqModels(apiKey) {
    if (window.workingGroqModel) return [window.workingGroqModel];
    if (window.availableGroqModels && window.availableGroqModels.length > 0) return window.availableGroqModels;
    try {
        const res = await fetch("https://api.groq.com/openai/v1/models", {
            method: "GET",
            headers: {
                "Authorization": "Bearer " + apiKey,
                "Accept": "application/json"
            }
        });
        if (res.ok) {
            const json = await res.json();
            if (json && Array.isArray(json.data)) {
                const excluded = /whisper|tts|guard|embed|audio|playai|orpheus|moderation|vision/i;
                let models = json.data
                    .filter(m => m && m.id && m.active !== false && !excluded.test(m.id))
                    .map(m => m.id);

                const preferredOrder = ["llama", "qwen", "gemma", "mixtral", "gpt-oss", "deepseek", "kimi", "compound"];
                models.sort((a, b) => {
                    const aIdx = preferredOrder.findIndex(p => a.toLowerCase().includes(p));
                    const bIdx = preferredOrder.findIndex(p => b.toLowerCase().includes(p));
                    const scoreA = aIdx === -1 ? 99 : aIdx;
                    const scoreB = bIdx === -1 ? 99 : bIdx;
                    return scoreA - scoreB;
                });

                if (models.length > 0) {
                    window.availableGroqModels = models;
                    return models;
                }
            }
        }
    } catch (e) {}
    return ["llama-3.3-70b-versatile", "llama-3.1-8b-instant", "gemma2-9b-it", "mixtral-8x7b-32768"];
}

window.getAiDescription = async (data) => {
    const descContainer = document.getElementById('ai-desc-container');
    if (!descContainer) return;

    if (!window.GROQ_API_KEY) {
        try {
            const settingsDoc = await getDoc(doc(db, "system", "settings"));
            if (settingsDoc.exists() && settingsDoc.data().groqApiKey) {
                window.GROQ_API_KEY = String(settingsDoc.data().groqApiKey).replace(/['"\s]/g, '').trim();
            }
        } catch (e) {}
    }

    if (!window.GROQ_API_KEY) return;

    const reqKey = String(data.urunKodu || data.docId);
    if (window.activeAiRequests && window.activeAiRequests[reqKey]) return;
    window.activeAiRequests = window.activeAiRequests || {};
    window.activeAiRequests[reqKey] = true;

    const cleanApiKey = String(window.GROQ_API_KEY).replace(/['"\s]/g, '').trim();
    descContainer.innerHTML = '<div style="color:#888; font-size:12px; font-style:italic; padding:10px 0;">Ürün analizi yapılıyor...</div>';

    try {
        const cleanProductName = String(data.urunAdi || "Medikal Ürün").replace(/[\r\n\t"]/g, ' ').trim();
        const promptText = "Sen bir medikal ve cerrahi ürün uzmanısın. Şu ürünün cerrahi/medikal olarak ne işe yaradığını, hangi alanda ve ne amaçla kullanıldığını en fazla 2 kısa cümleyle Türkçe olarak açıkla. Asla selamlama veya giriş kullanma, sadece açıklamayı yaz: " + cleanProductName;

        const candidateModels = await resolveGroqModels(cleanApiKey);
        let successText = null;

        for (let i = 0; i < Math.min(candidateModels.length, 4); i++) {
            const modelId = candidateModels[i];
            try {
                const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
                    method: "POST",
                    headers: {
                        "Authorization": "Bearer " + cleanApiKey,
                        "Content-Type": "application/json"
                    },
                    body: JSON.stringify({
                        model: modelId,
                        messages: [
                            { role: "user", content: promptText }
                        ],
                        temperature: 0.3
                    })
                });

                if (response.ok) {
                    const resData = await response.json();
                    if (resData.choices && resData.choices.length > 0 && resData.choices[0].message && resData.choices[0].message.content) {
                        let rawContent = resData.choices[0].message.content;
                        rawContent = rawContent.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
                        if (rawContent) {
                            successText = rawContent;
                            window.workingGroqModel = modelId;
                            break;
                        }
                    }
                }
            } catch (innerErr) {}
        }

        if (successText) {
            descContainer.innerHTML = '<div style="background:#1a1a1a; padding:15px; border-radius:8px; border-left:4px solid #b026ff; color:#ddd; font-size:13px; line-height:1.5; box-shadow: 0 4px 10px rgba(0,0,0,0.2);"><div style="color:#b026ff; font-weight:bold; margin-bottom:5px; font-size:11px; letter-spacing:1px;">ÜRÜN ÖZETİ</div>' + successText + '</div>';
            if (data.urunKodu) {
                setDoc(doc(db, "global_katalog", String(data.urunKodu)), { aiAciklama: successText }, { merge: true }).catch(() => {});
            }
        } else {
            descContainer.innerHTML = '';
        }
    } catch (e) {
        descContainer.innerHTML = '';
    } finally {
        delete window.activeAiRequests[reqKey];
    }
};

window.autoFetchCentral = async (data, barkod) => {
    const id = data.docId;
    const gorselContainer = document.getElementById('gorsel-container');
    let statusEl = document.getElementById('fetch-status-' + id);
    if (gorselContainer) {
        gorselContainer.innerHTML = '';
        statusEl = document.createElement('div'); statusEl.id = 'fetch-status-' + id;
        statusEl.style.cssText = "color:#00ccff; font-size:13px; font-weight:bold; padding: 10px 0; width:100%;";
        statusEl.innerHTML = "Sisteme bağlanılıyor..."; gorselContainer.appendChild(statusEl);
    }

    let dbUrls = [];
    try {
        const urlParams = new URLSearchParams({
            barkod: barkod,
            urunKodu: data.fetchUrunKodu || data.urunKodu,
            urunAdi: data.urunAdi,
            refNo: data.refNo
        });
        const response = await fetch(MERKEZ_API_ADRESI + '/api/uts?' + urlParams.toString(), { headers: { "Bypass-Tunnel-Reminder": "true", "ngrok-skip-browser-warning": "true" } });
        if (!response.body) throw new Error();
        const reader = response.body.getReader(); const decoder = new TextDecoder(); let partialChunk = "";

        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            partialChunk += decoder.decode(value, { stream: true });
            const lines = partialChunk.split('\n\n'); partialChunk = lines.pop();

            for (const line of lines) {
                if (line.startsWith('data: ')) {
                    const resData = JSON.parse(line.substring(6));
                    if (resData.type === "INFO") { if (statusEl) statusEl.innerHTML = '<span style="color:#00ccff;">' + resData.msg + '</span>'; }
                    else if (resData.type === "COUNT") { if (statusEl) statusEl.innerHTML = '<span style="color:#ffbc00;">' + resData.count + ' adet görsel bulundu. Aktarım başlatılıyor...</span>'; }
                    else if (resData.type === "PROGRESS") { if (statusEl) statusEl.innerHTML = '<span style="color:#00ff00;">' + resData.total + ' görsel bulundu. ' + resData.current + '. görsel yüklendi. (' + resData.current + '/' + resData.total + ')</span>'; }
                    else if (resData.type === "DONE") { dbUrls = resData.data; break; }
                    else if (resData.type === "ERROR") { throw new Error(resData.msg); }
                }
            }
        }

        if (partialChunk.trim()) {
            const lines = partialChunk.split('\n\n');
            for (const line of lines) {
                if (line.startsWith('data: ')) {
                    const resData = JSON.parse(line.substring(6));
                    if (resData.type === "DONE") { dbUrls = resData.data; }
                }
            }
        }
    } catch (e) {
        if (statusEl) statusEl.innerHTML = '<span style="color:#ffbc00; font-size:13px; font-weight:bold;">Görsel isteğiniz yöneticiye bildirildi, en kısa sürede eklenecektir. (Sunucu Kapalı veya Hata)</span>';
        return;
    }

    if (dbUrls.length === 0) {
        dbUrls.push(noImageSvg);
        if (statusEl) statusEl.innerHTML = '<span style="color:#ffbc00; font-size:13px; font-weight:bold;">Görsel bulunamadı, isteğiniz yöneticiye bildirildi.</span>';
    } else {
        if (statusEl) {
            statusEl.innerHTML = '<span style="color:#00ff00;">✅ Görseller başarıyla hazırlandı! Ekrana yansıtılıyor...</span>';
            setTimeout(() => { if (statusEl) statusEl.style.display = 'none'; }, 3000);
        }
    }

    const updateData = { utsGorseller: dbUrls };
    try {
        await setDoc(doc(db, "global_katalog", data.urunKodu), updateData, { merge: true });

        let activeLoc = localStorage.getItem('active_loc') || localStorage.getItem('user_loc') || 'bodrum';
        if (activeLoc === 'tumu') activeLoc = 'bodrum';
        const colAnaName = activeLoc === 'merkez' ? 'ana_depo' : 'ana_depo_' + activeLoc;
        const colAmName = activeLoc === 'merkez' ? 'ameliyathane' : 'ameliyathane_' + activeLoc;

        const anaRef = doc(db, colAnaName, id);
        const amRef = doc(db, colAmName, id);
        const [anaSnap, amSnap] = await Promise.all([getDoc(anaRef), getDoc(amRef)]);

        if (anaSnap.exists()) await updateDoc(anaRef, updateData);
        if (amSnap.exists()) await updateDoc(amRef, updateData);

        const catItem = productCatalog.find(m => m.docId === id);
        if (catItem) {
            catItem.utsGorseller = dbUrls;
            const CACHE_KEY = 'terminux_catalog_cache_' + activeLoc;
            const compactForStorage = productCatalog.map(({ searchString, ...rest }) => rest);
            safeStorageSet(CACHE_KEY, JSON.stringify(compactForStorage));
        }
    } catch (dbError) {}

    if (gorselContainer) {
        const imgWrapperDiv = document.createElement('div');
        imgWrapperDiv.style.cssText = "display: flex; gap: 15px; margin-top: 15px; flex-wrap: wrap; width: 100%;";
        gorselContainer.appendChild(imgWrapperDiv);
        window.lightboxImages = [];

        if (dbUrls[0] === noImageSvg) {
            window.lightboxImages.push(noImageSvg);
            imgWrapperDiv.innerHTML += '<img src="' + noImageSvg + '" onclick="openLightbox(0)" style="width: 100px; height: 100px; object-fit: cover; border-radius: 8px; border: 1px solid #333; cursor: pointer; box-shadow: 0 4px 10px rgba(0,0,0,0.5);">';
        } else {
            for (let idx = 0; idx < dbUrls.length; idx++) {
                window.lightboxImages.push(dbUrls[idx]);
                const imgId = 'img-fetch-' + id + '-' + idx;
                const loadingSvg = "data:image/svg+xml;charset=UTF-8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='100' height='100'%3E%3Crect width='100' height='100' fill='%23111' rx='8'/%3E%3Ctext x='50' y='55' font-family='Arial' font-size='11' font-weight='bold' fill='%23555' text-anchor='middle'%3EY%C3%9CKLEN%C4%B0YOR...%3C/text%3E%3C/svg%3E";
                imgWrapperDiv.insertAdjacentHTML('beforeend', '<img id="' + imgId + '" src="' + loadingSvg + '" onclick="openLightbox(' + idx + ')" style="width: 100px; height: 100px; object-fit: cover; border-radius: 8px; border: 1px solid #333; cursor: pointer; box-shadow: 0 4px 10px rgba(0,0,0,0.5);">');
            }
            for (let idx = 0; idx < dbUrls.length; idx++) {
                const imgEl = document.getElementById('img-fetch-' + id + '-' + idx);
                if (imgEl) {
                    await loadTelegramImage(imgEl, dbUrls[idx], idx);
                    await new Promise(r => setTimeout(r, 350));
                }
            }
        }
    }
};

window.editField = (id, type) => {
    document.getElementById('txt-container-' + type + '-' + id).style.display = 'none';
    document.getElementById('edit-' + type + '-' + id).style.display = 'flex';
};

window.cancelEdit = (id, type) => {
    document.getElementById('txt-container-' + type + '-' + id).style.display = 'flex';
    document.getElementById('edit-' + type + '-' + id).style.display = 'none';
};

window.saveUpdate = async (id, type, forcedVal = null, silent = false) => {
    const inputEl = document.getElementById('man-' + type + '-' + id);
    const newVal = forcedVal || (inputEl ? inputEl.value.trim() : null);
    if (!newVal) return;

    const updateData = {};
    if (type === 'b') { updateData.barkod = newVal; updateData.utsGorseller = []; }
    else if (type === 'r') { updateData.refNo = newVal; }
    else if (type === 'm') { updateData.miatTarihi = newVal; }

    try {
        let activeLoc = localStorage.getItem('active_loc') || localStorage.getItem('user_loc') || 'bodrum';
        if (activeLoc === 'tumu') activeLoc = 'bodrum';
        const colAnaName = activeLoc === 'merkez' ? 'ana_depo' : 'ana_depo_' + activeLoc;
        const colAmName = activeLoc === 'merkez' ? 'ameliyathane' : 'ameliyathane_' + activeLoc;

        const anaRef = doc(db, colAnaName, id);
        const amRef = doc(db, colAmName, id);
        const [anaSnap, amSnap] = await Promise.all([getDoc(anaRef), getDoc(amRef)]);

        if (anaSnap.exists()) await updateDoc(anaRef, updateData);
        if (amSnap.exists()) await updateDoc(amRef, updateData);

        const catItem = productCatalog.find(m => m.docId === id);
        if (catItem) {
            if (type === 'b') { catItem.barkod = newVal; catItem.utsGorseller = []; }
            if (type === 'r') catItem.refNo = newVal;
            catItem.searchString = buildSearchIndex(catItem);
            const CACHE_KEY = 'terminux_catalog_cache_' + activeLoc;
            const compactForStorage = productCatalog.map(({ searchString, ...rest }) => rest);
            safeStorageSet(CACHE_KEY, JSON.stringify(compactForStorage));
        }
        if (!silent) fetchAndDisplayProduct(id);
    } catch (err) {}
};

function createEditUI(id, type, val, placeholder, colorClass, canEdit) {
    const isSet = val && val !== "TANIMLI DEĞİL" && val !== "BULUNAMADI" && val !== "-" && val !== "TAM EŞLEŞME YOK" && val !== "SONUÇ YOK";
    let editBtnHTML = canEdit ? '<button onclick="editField(\'' + id + '\', \'' + type + '\')" class="btn-edit">DÜZENLE</button>' : '';

    if (isSet) {
        return '<div id="txt-container-' + type + '-' + id + '" class="flex-edit">' +
               '<span style="color: ' + colorClass + ';" class="value-text mobile-break">' + val + '</span>' +
               editBtnHTML +
               '</div>' +
               '<div id="edit-' + type + '-' + id + '" class="flex-edit" style="display:none;">' +
               '<input type="text" id="man-' + type + '-' + id + '" value="' + val + '" class="input-style">' +
               '<div class="edit-btn-group">' +
               '<button onclick="saveUpdate(\'' + id + '\', \'' + type + '\')" class="btn-save" style="background:#ffbc00; color:#000;">KAYDET</button>' +
               '<button onclick="cancelEdit(\'' + id + '\', \'' + type + '\')" class="btn-cancel">İPTAL</button>' +
               '</div>' +
               '</div>';
    } else {
        if (!canEdit) return '<div class="value-text" style="color:#555;">YETKİ YOK</div>';
        return '<div class="flex-edit">' +
               '<input type="text" id="man-' + type + '-' + id + '" placeholder="' + placeholder + '" class="input-style">' +
               '<button onclick="saveUpdate(\'' + id + '\', \'' + type + '\')" class="btn-save">KAYDET</button>' +
               '</div>';
    }
}

const isValidImageArray = (arr) => {
    return Array.isArray(arr) && arr.length > 0 && !arr.some(url => !url || url.includes("GÖRSEL BULUNAMADI") || url.includes("no-image") || url.includes("svg+xml"));
};

async function findDocsByFieldFallback(colAnaName, colAmName, searchVal) {
    const fields = ['barkod', 'urunKodu', 'refNo'];
    for (const field of fields) {
        try {
            const [anaQ, amQ] = await Promise.all([
                getDocs(query(collection(db, colAnaName), where(field, '==', searchVal), limit(1))),
                getDocs(query(collection(db, colAmName), where(field, '==', searchVal), limit(1)))
            ]);
            if (!anaQ.empty || !amQ.empty) {
                const matchedId = !anaQ.empty ? anaQ.docs[0].id : amQ.docs[0].id;
                const [anaDoc, amDoc] = await Promise.all([
                    getDoc(doc(db, colAnaName, matchedId)),
                    getDoc(doc(db, colAmName, matchedId))
                ]);
                return { resolvedId: matchedId, anaDoc, amDoc };
            }
        } catch (e) {}
    }
    return null;
}

window.fetchAndDisplayProduct = async (code) => {
    const safeCode = cleanScannedBarcode(code, false);
    if (!safeCode) return;

    if (resultContainer) {
        resultContainer.style.display = 'block';
        resultContainer.innerHTML = '<div style="color: #666; font-size: 24px;">Kayıtlar Senkronize Ediliyor...</div>';
    }

    try {
        let activeLoc = localStorage.getItem('active_loc') || localStorage.getItem('user_loc') || 'bodrum';
        if (activeLoc === 'tumu') activeLoc = 'bodrum';
        const colAnaName = activeLoc === 'merkez' ? 'ana_depo' : 'ana_depo_' + activeLoc;
        const colAmName = activeLoc === 'merkez' ? 'ameliyathane' : 'ameliyathane_' + activeLoc;

        let resolvedId = safeCode;
        let [anaDoc, amDoc] = await withTimeout(
            Promise.all([
                getDoc(doc(db, colAnaName, safeCode)),
                getDoc(doc(db, colAmName, safeCode))
            ]),
            8000,
            "ProductDocTimeout"
        );

        if (!anaDoc.exists() && !amDoc.exists()) {
            const fallbackRes = await findDocsByFieldFallback(colAnaName, colAmName, safeCode);
            if (fallbackRes) {
                resolvedId = fallbackRes.resolvedId;
                anaDoc = fallbackRes.anaDoc;
                amDoc = fallbackRes.amDoc;
            }
        }

        const anaData = anaDoc.exists() ? anaDoc.data() : null;
        const amData = amDoc.exists() ? amDoc.data() : null;
        const baseData = anaData || amData;

        if (baseData) {
            let targetCode = String(baseData.urunKodu || resolvedId).trim();
            let globalData = null;

            try {
                let globalDoc = await getDoc(doc(db, "global_katalog", targetCode));
                if (!globalDoc.exists() && targetCode !== resolvedId) {
                    globalDoc = await getDoc(doc(db, "global_katalog", resolvedId));
                }
                if (globalDoc.exists()) globalData = globalDoc.data();
            } catch (gErr) {}

            let finalImages = [];

            if (globalData && isValidImageArray(globalData.utsGorseller)) {
                finalImages = globalData.utsGorseller;
            }
            if (finalImages.length === 0 && anaData && isValidImageArray(anaData.utsGorseller)) {
                finalImages = anaData.utsGorseller;
            }
            if (finalImages.length === 0 && amData && isValidImageArray(amData.utsGorseller)) {
                finalImages = amData.utsGorseller;
            }

            const mergedData = {
                docId: resolvedId,
                urunKodu: targetCode,
                barkod: String((anaData && anaData.barkod) || (amData && amData.barkod) || baseData.barkod || "").trim(),
                urunAdi: baseData.urunAdi || "-",
                refNo: baseData.refNo || "BULUNAMADI",
                altGrup: (anaData && anaData.altGrup) ? anaData.altGrup : ((amData && amData.altGrup) ? amData.altGrup : "-"),
                surecTipi: baseData.surecTipi || "-",
                miatTarihi: baseData.miatTarihi || "-",
                utsGorseller: finalImages,
                aiAciklama: globalData ? globalData.aiAciklama : null,
                minAlert: baseData.minAlert || 0,
                max: baseData.max || 0,
                hasAna: anaDoc.exists(),
                anaMiktar: anaData ? parseInt(anaData.miktar) : 0,
                anaStokAdresi: anaData ? (anaData.stokAdresi || "-") : "-",
                anaDummy: anaData ? (anaData.dummy || "DUMMY DEĞİL") : "DUMMY DEĞİL",
                anaReuse: anaData ? (anaData.reuse || "REUSE DEĞİL") : "REUSE DEĞİL",
                hasAm: amDoc.exists(),
                amMiktar: amData ? parseInt(amData.miktar) : 0,
                amStokAdresi: amData ? (amData.stokAdresi || "-") : "-",
                amDummy: amData ? (amData.dummy || "DUMMY DEĞİL") : "DUMMY DEĞİL",
                amReuse: amData ? (amData.reuse || "REUSE DEĞİL") : "REUSE DEĞİL"
            };

            mergedData.fetchUrunKodu = mergedData.urunKodu;

            let crossRefText = "";
            let exactName = trToLower(mergedData.urunAdi).trim();
            const invalidCodes = ["TANIMLI DEĞİL", "EŞLEŞME YOK", "REF BULUNAMADI", "TAM EŞLEŞME YOK", "SONUÇ YOK", "-"];
            const hasValidOwnBarcode = mergedData.barkod && !invalidCodes.includes(mergedData.barkod) && mergedData.barkod !== mergedData.urunKodu && mergedData.barkod.length > 8;

            if (mergedData.surecTipi === "R") {
                let sifirUrun = productCatalog.find(p => p.docId !== resolvedId && p.surecTipi !== "R" && trToLower(p.urunAdi).trim() === exactName);
                if (!sifirUrun && hasValidOwnBarcode) {
                    sifirUrun = productCatalog.find(p => p.docId !== resolvedId && p.surecTipi !== "R" && p.barkod === mergedData.barkod);
                }

                if (sifirUrun) {
                    crossRefText = '<div style="font-size: 12px; color: #ffbc00; margin-top: 5px;">SIFIR KODU: <b style="color:#fff;">' + sifirUrun.urunKodu + '</b></div>';
                    mergedData.fetchUrunKodu = sifirUrun.urunKodu;

                    let isSifirBarkodValid = sifirUrun.barkod && !invalidCodes.includes(sifirUrun.barkod) && sifirUrun.barkod !== sifirUrun.urunKodu && sifirUrun.barkod.length > 8;
                    if (!hasValidOwnBarcode && isSifirBarkodValid) {
                        mergedData.barkod = sifirUrun.barkod;
                        window.saveUpdate(mergedData.docId, 'b', sifirUrun.barkod, true);
                    }

                    if (finalImages.length === 0) {
                        if (isValidImageArray(sifirUrun.utsGorseller)) {
                            finalImages = sifirUrun.utsGorseller;
                        } else if (sifirUrun.urunKodu) {
                            try {
                                const sifirGlobalDoc = await getDoc(doc(db, "global_katalog", String(sifirUrun.urunKodu)));
                                if (sifirGlobalDoc.exists() && isValidImageArray(sifirGlobalDoc.data().utsGorseller)) {
                                    finalImages = sifirGlobalDoc.data().utsGorseller;
                                }
                                if (sifirGlobalDoc.exists() && !mergedData.aiAciklama && sifirGlobalDoc.data().aiAciklama) {
                                    mergedData.aiAciklama = sifirGlobalDoc.data().aiAciklama;
                                }
                            } catch (sErr) {}
                        }
                    }
                }
            } else {
                let reuseUrun = productCatalog.find(p => p.docId !== resolvedId && p.surecTipi === "R" && trToLower(p.urunAdi).trim() === exactName);
                if (!reuseUrun && hasValidOwnBarcode) {
                    reuseUrun = productCatalog.find(p => p.docId !== resolvedId && p.surecTipi === "R" && p.barkod === mergedData.barkod);
                }
                if (reuseUrun) crossRefText = '<div style="font-size: 12px; color: #ff3333; margin-top: 5px;">REUSE KODU: <b style="color:#fff;">' + reuseUrun.urunKodu + '</b></div>';
            }

            if (finalImages.length === 0 && mergedData.barkod && !invalidCodes.includes(mergedData.barkod) && mergedData.barkod.length > 8) {
                const sameBarcodePeers = productCatalog.filter(p => p.docId !== resolvedId && p.barkod === mergedData.barkod);
                for (const peer of sameBarcodePeers) {
                    if (isValidImageArray(peer.utsGorseller)) {
                        finalImages = peer.utsGorseller;
                        break;
                    }
                    if (peer.urunKodu) {
                        try {
                            const peerGlobalDoc = await getDoc(doc(db, "global_katalog", String(peer.urunKodu)));
                            if (peerGlobalDoc.exists() && isValidImageArray(peerGlobalDoc.data().utsGorseller)) {
                                finalImages = peerGlobalDoc.data().utsGorseller;
                                break;
                            }
                        } catch (pErr) {}
                    }
                }
            }

            if (finalImages.length > 0 && mergedData.utsGorseller.length === 0) {
                mergedData.utsGorseller = finalImages;
                const updateData = { utsGorseller: finalImages };
                setDoc(doc(db, "global_katalog", mergedData.urunKodu), updateData, { merge: true }).catch(() => {});
                if (anaDoc.exists()) updateDoc(doc(db, colAnaName, mergedData.docId), updateData).catch(() => {});
                if (amDoc.exists()) updateDoc(doc(db, colAmName, mergedData.docId), updateData).catch(() => {});
                const catItem = productCatalog.find(m => m.docId === resolvedId);
                if (catItem) catItem.utsGorseller = finalImages;
            }

            mergedData.utsGorseller = finalImages;
            mergedData.crossRefText = crossRefText;

            renderCard(mergedData);

            let targetBarcode = mergedData.urunKodu;
            if (mergedData.barkod && invalidCodes.indexOf(mergedData.barkod) === -1) targetBarcode = mergedData.barkod;

            if (targetBarcode && targetBarcode !== mergedData.urunKodu) {
                if (finalImages.length === 0) {
                    window.autoFetchCentral(mergedData, targetBarcode);
                }
            }

        } else {
            if (resultContainer) {
                resultContainer.innerHTML = '<div class="card-main" style="text-align:center; border-color:#330000; background:#110000;"><div style="color: #ff3333; font-size: 28px; font-weight: 800; margin-bottom: 10px;">KAYIT BULUNAMADI</div><div style="color: #888; font-size: 16px; font-family: monospace;">Sorgulanan Parametre: <span style="color:#fff;">' + safeCode + '</span></div></div>';
            }
        }
    } catch (err) {
        if (resultContainer) {
            resultContainer.innerHTML = '<div style="color: #ff3333; font-size: 18px; text-align: center; padding: 20px;">Ağ hatası veya bağlantı problemi oluştu. Lütfen bağlantınızı kontrol edip tekrar deneyin.</div>';
        }
    }
};

function renderCard(data) {
    window.currentRenderedProduct = data;

    const userRole = localStorage.getItem('user_role') || 'user';
    const isSuperAdmin = (userRole === 'superadmin');
    const isAdmin = (userRole === 'admin' || userRole === 'superadmin');

    const min = parseInt(data.minAlert) || 0;
    const getS = (val, has) => (!has ? { c: '#fb0', t: 'TANIMSIZ' } : { c: val <= min ? '#ff3333' : '#fff', t: val });
    const sAna = getS(data.anaMiktar, data.hasAna);
    const sAm = getS(data.amMiktar, data.hasAm);

    const invalidCodes = ["TANIMLI DEĞİL", "EŞLEŞME YOK", "REF BULUNAMADI", "TAM EŞLEŞME YOK", "SONUÇ YOK", "-"];
    const hasValidBarcode = data.barkod && invalidCodes.indexOf(data.barkod) === -1;
    const isKurumaOzel = hasValidBarcode && (data.barkod === data.urunKodu || data.barkod.length <= 8);
    const hasImage = data.utsGorseller && data.utsGorseller.length > 0 && !data.utsGorseller.includes(noImageSvg);

    const canEditBarkod = isSuperAdmin || (!hasImage || isKurumaOzel || !hasValidBarcode);
    const canEditRef = isAdmin;

    const barkodUI = createEditUI(data.urunKodu, 'b', data.barkod, 'Barkod Girişi', '#ccc', canEditBarkod);
    const barkodEkSVG = hasValidBarcode ? `<div style="background: #fff; padding: 4px; border-radius: 4px; margin-top: 8px; display: inline-block; box-shadow: 0 4px 10px rgba(0,0,0,0.3);"><svg id="ui-barcode-real" style="max-height: 28px; width: auto;"></svg></div>` : ``;

    const refUI = createEditUI(data.urunKodu, 'r', data.refNo, 'Ref Numarası', '#fff', canEditRef);
    const miatUI = createEditUI(data.urunKodu, 'm', data.miatTarihi, 'GG.AA.YYYY', '#ff3333', true);

    let gorselHTML = '';

    if (data.utsGorseller && data.utsGorseller.length > 0) {
        let internalImgs = '';
        window.lightboxImages = [];
        data.utsGorseller.forEach((url, index) => {
            window.lightboxImages.push(url);
            const imgId = 'img-render-' + data.docId + '-' + index;
            const loadingSvg = "data:image/svg+xml;charset=UTF-8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='100' height='100'%3E%3Crect width='100' height='100' fill='%23111' rx='8'/%3E%3Ctext x='50' y='55' font-family='Arial' font-size='11' font-weight='bold' fill='%23555' text-anchor='middle'%3EY%C3%9CKLEN%C4%B0YOR...%3C/text%3E%3C/svg%3E";
            internalImgs += '<img id="' + imgId + '" src="' + loadingSvg + '" onclick="openLightbox(' + index + ')" style="width: 100px; height: 100px; object-fit: cover; border-radius: 8px; border: 1px solid #333; cursor: pointer; box-shadow: 0 4px 10px rgba(0,0,0,0.5);">';
        });
        gorselHTML = '<div style="display: flex; gap: 15px; flex-wrap: wrap; width: 100%;">' + internalImgs + '</div>';

        setTimeout(async () => {
            for (let index = 0; index < data.utsGorseller.length; index++) {
                const imgEl = document.getElementById('img-render-' + data.docId + '-' + index);
                if (imgEl) {
                    await loadTelegramImage(imgEl, data.utsGorseller[index], index);
                    await new Promise(r => setTimeout(r, 350));
                }
            }
        }, 100);
    } else if (isKurumaOzel) {
        gorselHTML = '<div style="color:#ffbc00; font-size:13px; font-weight:bold; padding: 10px 0; width:100%;">BU ÜRÜN KURUMA ÖZELDİR, GÖRSEL BULUNMAMAKTADIR.</div>';
    } else if (hasValidBarcode) {
        gorselHTML = '<div style="color:#00ccff; font-size:12px; font-weight:bold; padding: 10px 0; width:100%;">Senkronizasyon Bekleniyor...</div>';
    } else {
        gorselHTML = '<div style="display:flex; flex-direction:column; gap:10px;"><div style="width: 100px; height: 100px; background: #111; border: 1px dashed #333; border-radius: 8px; display: flex; align-items: center; justify-content: center; color: #555; font-size: 11px; font-weight: bold; text-align: center; line-height:1.4;">BARKOD<br>YOK</div><div style="color:#ff3333; font-size:12px; font-weight:bold;">GÖRSEL EŞLEŞMESİ İÇİN LÜTFEN BARKOD GİRİNİZ.</div></div>';
    }

    let sAnaHTML = '';
    if (data.hasAna) {
        const anaDummyColor = data.anaDummy === 'DUMMY' ? '#ffbc00' : '#00ff00';
        const anaReuseColor = data.anaReuse === 'REUSE' ? '#ff3333' : '#00ccff';
        sAnaHTML = '<div style="font-size: 13px; color: #555; margin-top: 15px;">MİN: ' + data.minAlert + ' | MAX: ' + data.max + '</div>' +
                   '<div style="width: 100%; height: 1px; background: #1a1a1a; margin: 15px 0;"></div>' +
                   '<div style="text-align: left; padding: 0 10px;">' +
                   '<div style="font-size: 13px; color: #666; margin-bottom: 5px;">ADRES: <span style="color: #fff;">' + data.anaStokAdresi + '</span></div>' +
                   '<div style="font-size: 13px; color: #666; margin-bottom: 5px;">DUMMY: <span style="color: ' + anaDummyColor + ';">' + data.anaDummy + '</span></div>' +
                   '<div style="font-size: 13px; color: #666;">CİHAZ: <span style="color: ' + anaReuseColor + ';">' + data.anaReuse + '</span></div>' +
                   data.crossRefText +
                   '</div>';
    }

    let sAmHTML = '';
    if (data.hasAm) {
        const amDummyColor = data.amDummy === 'DUMMY' ? '#ffbc00' : '#00ff00';
        const amReuseColor = data.amReuse === 'REUSE' ? '#ff3333' : '#00ccff';
        sAmHTML = '<div style="font-size: 13px; color: #555; margin-top: 15px;">MİN: ' + data.minAlert + ' | MAX: ' + data.max + '</div>' +
                  '<div style="width: 100%; height: 1px; background: #1a1a1a; margin: 15px 0;"></div>' +
                  '<div style="text-align: left; padding: 0 10px;">' +
                  '<div style="font-size: 13px; color: #666; margin-bottom: 5px;">ADRES: <span style="color: #fff;">' + data.amStokAdresi + '</span></div>' +
                  '<div style="font-size: 13px; color: #666; margin-bottom: 5px;">DUMMY: <span style="color: ' + amDummyColor + ';">' + data.amDummy + '</span></div>' +
                  '<div style="font-size: 13px; color: #666;">CİHAZ: <span style="color: ' + amReuseColor + ';">' + data.amReuse + '</span></div>' +
                  data.crossRefText +
                  '</div>';
    }

    let reFetchBtnHTML = '';
    if (isSuperAdmin && hasValidBarcode && !isKurumaOzel) {
        reFetchBtnHTML = '<button onclick="window.forceFetchImages()" style="margin-left:15px; background:transparent; border:1px solid #ffbc00; color:#ffbc00; border-radius:6px; padding:3px 10px; font-size:10px; cursor:pointer; font-weight:bold;">YENİDEN TARA</button>';
    }

    let aiContainerHTML = window.aiDescriptionEnabled ? '<div id="ai-desc-container" style="margin-top: 15px; width: 100%;"></div>' : '';

    if (resultContainer) {
        resultContainer.innerHTML = '<div class="card-wrapper">' +
            '<div class="card-main">' +
            '<div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 35px; gap: 20px; flex-wrap: wrap;">' +
            '<div style="flex: 1; min-width: 250px;">' +
            '<div class="label-text">ÜRÜN BİLGİSİ</div>' +
            '<div class="title-text">' + data.urunAdi + '</div>' +
            aiContainerHTML +
            '</div>' +
            '<button onclick="openPrintModal()" class="btn-save btn-print-mobile" style="background: #00ccff; color: #000; padding: 14px 28px; font-size: 13px; width: auto; white-space: nowrap; box-shadow: 0 4px 15px rgba(0,204,255,0.2);">ETİKET YAZDIR</button>' +
            '</div>' +
            '<div class="grid-details">' +
            '<div>' +
            '<div class="label-text">ÜRÜN KODU</div>' +
            '<div class="value-text" style="color:#00ff00; margin-bottom: 12px;">' + data.urunKodu + '</div>' +
            '<div style="background: #fff; padding: 6px; border-radius: 4px; display: inline-block; box-shadow: 0 4px 10px rgba(0,0,0,0.3);">' +
            '<svg id="ui-barcode-urunkodu" style="max-height: 42px; width: auto;"></svg>' +
            '</div>' +
            '</div>' +
            '<div><div class="label-text">REF NO</div><div>' + refUI + '</div></div>' +
            '<div><div class="label-text">BARKOD</div><div>' + barkodUI + '</div>' + barkodEkSVG + '</div>' +
            '<div><div class="label-text">MİAT TARİHİ</div><div>' + miatUI + '</div></div>' +
            '<div><div class="label-text">ALT GRUP</div><div class="value-text" style="color:#ffbc00;">' + data.altGrup + '</div></div>' +
            '<div><div class="label-text">SÜREÇ TİPİ</div><div class="value-text" style="color:#ccc;">' + data.surecTipi + '</div></div>' +
            '</div>' +
            '<div style="margin-top: 40px; border-top: 1px solid #1a1a1a; padding-top: 30px;">' +
            '<div class="label-text" style="margin-bottom:15px; display:flex; align-items:center;">ÜRÜN GÖRSELLERİ' + reFetchBtnHTML + '</div>' +
            '<div id="gorsel-container" style="min-height: 100px;">' +
            gorselHTML +
            '</div>' +
            '</div>' +
            '</div>' +
            '<div class="card-sidebar">' +
            '<div class="stock-box">' +
            '<div class="label-text" style="margin-bottom:15px; font-size:14px;">ANA DEPO STOK</div>' +
            '<div class="stock-value" style="color:' + sAna.c + ';">' + sAna.t + '</div>' +
            sAnaHTML +
            '</div>' +
            '<div class="stock-box">' +
            '<div class="label-text" style="margin-bottom:15px; font-size:14px;">AMELİYATHANE STOK</div>' +
            '<div class="stock-value" style="color:' + sAm.c + ';">' + sAm.t + '</div>' +
            sAmHTML +
            '</div>' +
            '</div>' +
            '</div>';
    }

    if (window.aiDescriptionEnabled) {
        if (!data.aiAciklama) {
            window.getAiDescription(data);
        } else {
            const descContainer = document.getElementById('ai-desc-container');
            if (descContainer) {
                descContainer.innerHTML = '<div style="background:#1a1a1a; padding:15px; border-radius:8px; border-left:4px solid #b026ff; color:#ddd; font-size:13px; line-height:1.5; box-shadow: 0 4px 10px rgba(0,0,0,0.2);"><div style="color:#b026ff; font-weight:bold; margin-bottom:5px; font-size:11px; letter-spacing:1px;">ÜRÜN ÖZETİ</div>' + data.aiAciklama + '</div>';
            }
        }
    }

    setTimeout(() => {
        if (window.JsBarcode) {
            if (data.urunKodu) JsBarcode("#ui-barcode-urunkodu", data.urunKodu, { format: "CODE128", width: 1.5, height: 40, displayValue: false, lineColor: "#000", background: "transparent", margin: 0 });
            if (hasValidBarcode && data.barkod) JsBarcode("#ui-barcode-real", data.barkod, { format: "CODE128", width: 1.2, height: 28, displayValue: false, lineColor: "#000", background: "transparent", margin: 0 });
        }
    }, 150);
}

document.addEventListener('input', (e) => {
    if (e.target.id === 'scan-code' || e.target.id === 'main-search' || e.target.id === 'search-input') {
        let val = e.target.value;
        let cleaned = cleanLiveInput(val).trimStart();
        if (val !== cleaned) { e.target.value = cleaned; }
    }
});

document.addEventListener('DOMContentLoaded', () => {
    const burgerBtn = document.getElementById('burger-menu-btn');
    const navMenu = document.getElementById('header-nav-menu');

    if (burgerBtn && navMenu) {
        burgerBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            navMenu.classList.toggle('active');
        });

        document.addEventListener('click', (e) => {
            if (navMenu.classList.contains('active') && !navMenu.contains(e.target) && !burgerBtn.contains(e.target)) {
                navMenu.classList.remove('active');
            }
        });
    }
});
