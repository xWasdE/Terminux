import { initializeApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getAuth, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import { getFirestore, doc, getDoc, onSnapshot } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

const firebaseConfig = {
    apiKey: "AIzaSyCX-X3ri95oQtO53tgEyAwqHuu1mmYKONM",
    authDomain: "terminux-wms.firebaseapp.com",
    projectId: "terminux-wms",
    storageBucket: "terminux-wms.firebasestorage.app",
    messagingSenderId: "427323493367",
    appId: "1:427323493367:web:8c0f7bdd21fe5b83c3bcf2"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

export function withTimeout(promise, ms = 5000, label = "Timeout") {
    return Promise.race([
        promise,
        new Promise((_, reject) => setTimeout(() => reject(new Error(label)), ms))
    ]);
}

export function safeStorageSet(key, value) {
    try {
        localStorage.setItem(key, value);
        return true;
    } catch (e) {
        try {
            Object.keys(localStorage).forEach(k => {
                if (k.startsWith('terminux_catalog_')) localStorage.removeItem(k);
            });
            localStorage.setItem(key, value);
            return true;
        } catch (err) {
            return false;
        }
    }
}

export function clearUserSessionCache() {
    try {
        localStorage.removeItem('terminux_user_profile');
        Object.keys(localStorage).forEach(k => {
            if (k.startsWith('terminux_catalog_')) localStorage.removeItem(k);
        });
    } catch (e) {}
}

const path = window.location.pathname.toLowerCase();
const isRoot = path === '/' || path === '' || path.endsWith('/index.html') || path === '/index.html' || path.includes('bakim.html');

if (!isRoot) {
    let requiredModule = null;
    if (path.includes('sayim.html')) requiredModule = 'sayim';
    else if (path.includes('sevkiyat.html')) requiredModule = 'sevkiyat';
    else if (path.includes('lens.html') && !path.includes('admin')) requiredModule = 'lens';
    else if (path.includes('adres.html') && !path.includes('admin')) requiredModule = 'adres';
    else if (path.includes('depoyonetimi.html') && !path.includes('admin')) requiredModule = 'depo';

    onAuthStateChanged(auth, async (user) => {
        try {
            if (user) {
                let userData = null;
                try {
                    const userDoc = await withTimeout(getDoc(doc(db, "users", user.uid)), 5000);
                    if (userDoc.exists()) {
                        userData = userDoc.data();
                        safeStorageSet('terminux_user_profile', JSON.stringify({
                            uid: user.uid,
                            email: user.email,
                            role: userData.role || 'user',
                            location: userData.location || 'bodrum',
                            status: userData.status || 'active',
                            modules: userData.modules || {}
                        }));
                    } else {
                        clearUserSessionCache();
                        await signOut(auth);
                        window.location.replace('/index.html');
                        return;
                    }
                } catch (netErr) {
                    const cached = localStorage.getItem('terminux_user_profile');
                    if (cached) {
                        userData = JSON.parse(cached);
                    }
                }

                if (userData) {
                    if (userData.status !== 'active') {
                        clearUserSessionCache();
                        await signOut(auth);
                        window.location.replace('/index.html');
                        return;
                    }

                    localStorage.setItem('user_loc', userData.location || 'bodrum');
                    localStorage.setItem('user_role', userData.role || 'user');

                    if (userData.role !== 'admin' && userData.role !== 'superadmin' && requiredModule) {
                        if (!userData.modules || userData.modules[requiredModule] !== true) {
                            window.location.replace('/index.html');
                            return;
                        }
                    }
                }

                onSnapshot(doc(db, "system", "settings"), (docSnap) => {
                    if (docSnap.exists() && docSnap.data().maintenanceMode === true) {
                        if (!sessionStorage.getItem('bypass_maintenance')) {
                            if (!path.includes('bakim.html') && !path.includes('admin')) {
                                window.location.replace('/bakim.html');
                            }
                        }
                    }
                }, () => {});
            } else {
                let allowPublicLens = false;
                if (path.includes('lens.html') && !path.includes('admin')) {
                    try {
                        const settingsSnap = await withTimeout(getDoc(doc(db, "system", "settings")), 4000);
                        if (settingsSnap.exists() && settingsSnap.data().publicLensEnabled === true) {
                            allowPublicLens = true;
                        }
                    } catch (e) {}
                }

                if (!allowPublicLens) {
                    clearUserSessionCache();
                    window.location.replace('/index.html');
                }
            }
        } catch (error) {
            if (!localStorage.getItem('terminux_user_profile')) {
                window.location.replace('/index.html');
            }
        }
    });
}

export { app, auth, db, onAuthStateChanged };
