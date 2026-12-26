// ========================================
// DAXEN - STARTER VERSION
// 상품 관리 + 재고 관리 + 판매 관리
// 실제 누적 매출 / 실제 누적 이익 대시보드
// ========================================

const $ = (id) => document.getElementById(id);

function createId() {
    return "rs_" + Date.now() + "_" + Math.random().toString(36).slice(2, 9);
}

// ========================================
// Supabase 및 저장소 설정
// ========================================

const SUPABASE_URL = "https://fnhvaepttummlgtpqqzi.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_L8cxzL08LASOjCGt1L9nZA___CVe95I";

// Local default: existing account, read-only. Explicit ?test=1 uses DAXEN-TEST.
const DAXEN_LIVE = location.origin === "https://roundstore.github.io" && location.pathname.startsWith("/daxen/");
const DAXEN_LOCAL = location.protocol === "http:" && ["localhost","127.0.0.1","[::1]"].includes(location.hostname);
const DAXEN_TEST = DAXEN_LOCAL && new URLSearchParams(location.search).get("test")==="1";
const DAXEN_READONLY = DAXEN_LOCAL && !DAXEN_TEST;
// Fail closed at the transport boundary, even if a UI or persistence guard is missed.
async function previewReadOnlyFetch(input, init = {}) {
    const url = new URL(typeof input==="string" || input instanceof URL ? input : input.url);
    const method = String(init.method || input?.method || "GET").toUpperCase();
    const allowed = url.origin===SUPABASE_URL && (
        (method==="GET" && ["/rest/v1/user_data","/rest/v1/user_profiles","/auth/v1/user"].includes(url.pathname)) ||
        (method==="POST" && url.pathname==="/auth/v1/token" && ["password","refresh_token"].includes(url.searchParams.get("grant_type"))) ||
        (method==="POST" && url.pathname==="/auth/v1/logout" && url.searchParams.get("scope")==="local")
    );
    if (!allowed) throw new Error("읽기 전용 미리보기에서는 서버 변경이 차단됩니다.");
    return fetch(input,{...init,redirect:"error"});
}
const TEST_URL = "https://lwfntmntkwixbegjiibl.supabase.co";
const TEST_KEY_STORAGE = "daxen-test-publishable-v1";
const validTestKey = key => /^sb_publishable_[A-Za-z0-9_-]{15,}$/.test(key || "") && key !== SUPABASE_PUBLISHABLE_KEY;
let testKey = "";
if (DAXEN_TEST) {
    try { testKey = localStorage.getItem(TEST_KEY_STORAGE) || ""; } catch {}
    if (!validTestKey(testKey)) { try { testKey = sessionStorage.getItem(TEST_KEY_STORAGE) || ""; } catch {} }
}
const testConnected = DAXEN_TEST && validTestKey(testKey);
const supabaseClient = window.supabase && (DAXEN_LIVE || DAXEN_READONLY || testConnected) ? (
    DAXEN_LIVE ? window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY) :
    DAXEN_READONLY ? window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
        auth:{storage:sessionStorage,storageKey:"daxen-readonly-auth-v1",detectSessionInUrl:false},
        global:{fetch:previewReadOnlyFetch}
    }) :
    window.supabase.createClient(TEST_URL, testKey, {auth:{storage:sessionStorage,storageKey:"daxen-test-auth-v1",detectSessionInUrl:false}})
) : null;
const ACCOUNT_DATA = DAXEN_TEST ? "dx_preview_user_data" : "user_data";
const ACCOUNT_PROFILE = DAXEN_TEST ? "dx_preview_profiles" : "user_profiles";

let online={products:[],sales:[]};
function joinedSales(){return salesHistory.concat(online.sales)}
function joinedProducts(){return products.concat(online.products)}

const STORAGE_KEYS = {
    products: "roundStoreProducts",
    inventory: "roundStoreInventoryHistory",
    sales: "roundStoreSalesHistory"
};

const SESSION_KEYS = {
    products: "daxenTrialProducts",
    inventory: "daxenTrialInventoryHistory",
    sales: "daxenTrialSalesHistory",
    active: "daxenTrialActive",
    pendingExit: "daxenTrialPendingExit"
};
const LEGACY_TRIAL_KEYS = ["roundStoreTrialProducts", "roundStoreTrialInventoryHistory", "roundStoreTrialSalesHistory"];
let currentMode = "free";
let subscriptionPlan = "free";
let userProfile = null;
let pendingMode = "pro";

let authListenerRegistered = false;
let explicitLogout = false;

let currentUser = null;
let storageMode = "locked";

let cloudSaveTimer = null;
let cloudSaveInProgress = false;
let cloudSaveAgain = false;
let cloudSaveQueue = Promise.resolve();

let products = [];
let inventoryHistory = [];
let salesHistory = [];

let editingIndex = null;
let editingHistoryId = null;

let appInitialized = false;

// ========================================
// 데이터 저장 및 불러오기
// ========================================

function parseArray(value) {
    try {
        const parsed = JSON.parse(value || "[]");
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

function readGuestData() {
    return {
        products: parseArray(sessionStorage.getItem(SESSION_KEYS.products)),
        inventoryHistory: parseArray(sessionStorage.getItem(SESSION_KEYS.inventory)),
        salesHistory: parseArray(sessionStorage.getItem(SESSION_KEYS.sales))
    };
}

function readLegacyBrowserData() {
    return {
        products: parseArray(localStorage.getItem(STORAGE_KEYS.products)),
        inventoryHistory: parseArray(localStorage.getItem(STORAGE_KEYS.inventory)),
        salesHistory: parseArray(localStorage.getItem(STORAGE_KEYS.sales))
    };
}

function hasAnyData(data) {
    return (
        data.products.length > 0 ||
        data.inventoryHistory.length > 0 ||
        data.salesHistory.length > 0
    );
}

function setData(data) {
    products = Array.isArray(data.products) ? data.products : [];
    inventoryHistory = Array.isArray(data.inventoryHistory) ? data.inventoryHistory : [];
    salesHistory = Array.isArray(data.salesHistory) ? data.salesHistory : [];

    products = products.map(product => ({
        ...product,
        price: Number(product.price) || 0,
        cost: Number(product.cost) || 0,
        stock: Number(product.stock) || 0
    }));
}

function clearGuestData() {
    sessionStorage.removeItem("daxenTrialUI");
    window.DaxenBatch?.clearGuestDraft();
    sessionStorage.removeItem("daxen.operations.v1.daxenTrialUI");
    Object.values(SESSION_KEYS).forEach(key => sessionStorage.removeItem(key));
    LEGACY_TRIAL_KEYS.forEach(key => sessionStorage.removeItem(key));
}

function cleanupTrialAfterNavigation() {
    if (sessionStorage.getItem(SESSION_KEYS.pendingExit) !== "1") return;
    const navigation = performance.getEntriesByType?.("navigation")?.[0];
    const authCallback = new URLSearchParams(window.location.search).has("code") ||
        window.location.hash.includes("access_token=") ||
        window.location.hash.includes("type=recovery");
    if (navigation?.type === "reload" || authCallback) {
        sessionStorage.removeItem(SESSION_KEYS.pendingExit);
        return;
    }
    clearGuestData();
}

window.addEventListener("pagehide", () => {
    if (storageMode === "guest") sessionStorage.setItem(SESSION_KEYS.pendingExit, "1");
});
window.addEventListener("pageshow", event => {
    if (event.persisted && sessionStorage.getItem(SESSION_KEYS.pendingExit) === "1") {
        clearGuestData();
        window.location.reload();
    }
});

function beginFreshTrialIfNeeded() {
    if (sessionStorage.getItem(SESSION_KEYS.active) !== "1") {
        clearGuestData();
        sessionStorage.setItem(SESSION_KEYS.active, "1");
    }
}

function writeGuestData() {
    try {
        sessionStorage.setItem(SESSION_KEYS.products, JSON.stringify(products));
        sessionStorage.setItem(SESSION_KEYS.inventory, JSON.stringify(inventoryHistory));
        sessionStorage.setItem(SESSION_KEYS.sales, JSON.stringify(salesHistory));

        return true;
    } catch (error) {
        console.error("무료체험 데이터 저장 실패:", error);
        showToast("임시 저장 공간이 부족합니다. 데이터를 내보내거나 계정에 저장해 주세요.", "error");
        return false;
    }
}


function persistCurrentData() {
    if (DAXEN_READONLY && storageMode==="cloud") {
        showToast("읽기 전용 미리보기에서는 변경할 수 없습니다.","error");
        return false;
    }
    if (storageMode === "guest") {
        return writeGuestData();
    }

    if (storageMode === "cloud") {
        if (!currentUser?.id) {
            return false;
        }

        try {
            const backup = {
                userId: currentUser.id,
                products: JSON.parse(JSON.stringify(products)),
                inventory_history: JSON.parse(JSON.stringify(inventoryHistory)),
                sales_history: JSON.parse(JSON.stringify(salesHistory)),
                savedAt: new Date().toISOString()
            };

            localStorage.setItem(
                `daxenPendingCloudSave:${currentUser.id}`,
                JSON.stringify(backup)
            );

            scheduleCloudSave();
            return true;
        } catch (error) {
            console.error("DAXEN 임시 백업 실패:", error);
            return false;
        }
    }

    return false;
}


function saveProducts() {
    return persistCurrentData();
}

function saveInventoryHistory() {
    return persistCurrentData();
}

function saveSalesHistory() {
    return persistCurrentData();
}

function saveAllData() {
    return persistCurrentData();
}

// ========================================
// 클라우드 저장
// ========================================


function scheduleCloudSave() {
    if (DAXEN_READONLY) return;
    if (storageMode !== "cloud" || !currentUser) return;

    clearTimeout(cloudSaveTimer);

    $("account-status").textContent="● 계정 저장 대기 중";
    cloudSaveTimer = setTimeout(async () => {
        const saved = await saveCloudData();

        if (!saved) {
            console.warn(
                "DAXEN: 클라우드 저장 실패. 브라우저 임시 백업을 확인하세요."
            );
        }
    }, 500);
}



function saveCloudData() {
    if (DAXEN_READONLY) return Promise.resolve(false);
    if (storageMode !== "cloud" || !currentUser?.id) {
        return Promise.resolve(false);
    }

    const userId = currentUser.id;

    const runSave = async () => {
        if (storageMode !== "cloud" || currentUser?.id !== userId) {
            return false;
        }

        let payload;

        try {
            payload = {
                user_id: userId,
                products: JSON.parse(JSON.stringify(products)),
                inventory_history: JSON.parse(JSON.stringify(inventoryHistory)),
                sales_history: JSON.parse(JSON.stringify(salesHistory)),
                updated_at: new Date().toISOString()
            };
        } catch (error) {
            console.error("저장 데이터 생성 실패:", error);
            return false;
        }

        try {
            const { error } = await supabaseClient
                .from(ACCOUNT_DATA)
                .upsert(payload, { onConflict: "user_id" });

            if (error) {
                throw error;
            }

            // 서버 저장 성공 후 동일한 백업만 삭제
            try {
                const backupKey = `daxenPendingCloudSave:${userId}`;
                const rawBackup = localStorage.getItem(backupKey);

                if (rawBackup) {
                    const backup = JSON.parse(rawBackup);

                    const sameData =
                        backup.userId === userId &&
                        JSON.stringify(backup.products) === JSON.stringify(payload.products) &&
                        JSON.stringify(backup.inventory_history) === JSON.stringify(payload.inventory_history) &&
                        JSON.stringify(backup.sales_history) === JSON.stringify(payload.sales_history);

                    if (sameData) {
                        localStorage.removeItem(backupKey);
                    }
                }
            } catch (backupError) {
                console.error("임시 백업 확인 실패:", backupError);
            }

            if (currentUser?.id === userId && storageMode === "cloud") {
                const status = $("account-status");

                if (status) {
                    const latest = JSON.stringify(products)===JSON.stringify(payload.products) && JSON.stringify(inventoryHistory)===JSON.stringify(payload.inventory_history) && JSON.stringify(salesHistory)===JSON.stringify(payload.sales_history);
                    status.textContent = latest ? "● 계정에 저장됨" : "● 저장 대기 중";
                }
            }

            return true;

        } catch (error) {
            console.error("클라우드 저장 실패:", error);

            if (currentUser?.id === userId) {
                const status = $("account-status");

                if (status) {
                    status.textContent = "● 서버 저장 실패";showToast("계정 저장 실패 · 연결을 확인하세요.","error");
                }

                showAuthMessage(
                    "클라우드 저장에 실패했습니다. 브라우저 임시 백업은 유지됩니다.",
                    false
                );
            }

            return false;
        }
    };

    const saveTask = cloudSaveQueue.then(runSave, runSave);

    cloudSaveQueue = saveTask.then(
        () => undefined,
        () => undefined
    );

    return saveTask;
}


// ========================================
// 인증 메시지
// ========================================


// ========================================
// 인증 메시지
// ========================================

function showAuthMessage(message, success = false) {
    const el = $("auth-message");

    if (!el) return;

    el.textContent = message;
    el.classList.toggle("success", success);
}

function showApp(modeLabel) {
    window.DaxenShop?.reset();
    if (DAXEN_TEST) {
        $("test-env-badge").textContent = storageMode === "guest" ? "체험" : "TEST · " + (currentUser?.email?.toLowerCase()==="test-a@example.com" ? "A" : "B");
    }
    if (DAXEN_READONLY) {
        const readonly = storageMode==="cloud";
        $("test-env-badge").hidden=!readonly;
        $("test-env-badge").textContent="읽기 전용";
        document.body.classList.toggle("dx-readonly",readonly);
    }
    const authScreen = $("auth-screen");
    const mainApp = $("main-app");

    if (authScreen) {
        authScreen.classList.add("hidden");
        authScreen.style.display = "none";
    }

    const enteringApp=mainApp&&!mainApp.classList.contains("is-active");
    if(enteringApp)window.DaxenMotion?.intro?.(storageMode==="cloud"&&!!currentUser?.id);
    mainApp?.classList.add("is-active");

    const status = $("account-status");
    if (status) status.textContent = modeLabel;

    const logout = $("logout-button");
    const convertButton = $("convert-account-button");

    if (logout) {
        logout.textContent = storageMode === "guest" ? "체험 종료" : "로그아웃";
    }
    if (convertButton) convertButton.style.display = storageMode === "guest" ? "inline-flex" : "none";

    loadPreferences();
    suite.reset();
    initializeApp();
    try {
        resetDaxenChat();
    } catch (error) {
        console.warn("DAXEN AI 화면 초기화 실패:", error);
    }
    updatePlanUI();
    window.DaxenShop?.state();
    window.DaxenMotion?.refresh(true);
    if(enteringApp&&storageMode==="cloud"&&currentUser?.id&&!DAXEN_READONLY){
        const id=currentUser.id;
        window.DaxenDesign?.celebrateAccount(id,DAXEN_TEST?"test":"account",()=>storageMode==="cloud"&&currentUser?.id===id&&mainApp.classList.contains("is-active"));
    }
}

// ========================================
// 회원 계정 활성화
// ========================================

async function loadUserProfile(user) {
    const fallbackKey = `daxenProfile:${user.id}`;
    const fallback = (() => {
        try { return JSON.parse(localStorage.getItem(fallbackKey) || "{}"); }
        catch { return {}; }
    })();

    const { data, error } = await supabaseClient
        .from(ACCOUNT_PROFILE)
        .select("selected_mode, subscription_plan")
        .eq("user_id", user.id)
        .maybeSingle();

    if (error) {
        console.warn("프로필 테이블을 읽지 못했습니다. 로컬 설정을 사용합니다.", error);
        userProfile = { selected_mode: fallback.selected_mode || null, subscription_plan: "free" };
    } else if (data) {
        userProfile = data;
    } else {
        userProfile = { selected_mode: null, subscription_plan: "free" };
        const { error: insertError } = DAXEN_READONLY ? {} : await supabaseClient.from(ACCOUNT_PROFILE).upsert({
            user_id: user.id,
            selected_mode: null,
            subscription_plan: "free",
            updated_at: new Date().toISOString()
        }, { onConflict: "user_id" });
        if (insertError) console.warn("프로필 기본값 저장 실패:", insertError);
    }

    currentMode = ["pro", "business", "free"].includes(userProfile?.selected_mode)
        ? userProfile.selected_mode : "free";
    subscriptionPlan = ["free", "pro", "business"].includes(userProfile?.subscription_plan)
    ? userProfile.subscription_plan
    : "free";
}


async function saveSelectedMode(mode) {
    if (!["pro", "business", "free"].includes(mode)) {
        return false;
    }

    if (DAXEN_READONLY || !currentUser?.id) {
        currentMode = mode;
        updatePlanUI();
        return true;
    }

    const userId = currentUser.id;

    const profile = {
        user_id: userId,
        selected_mode: mode,
        subscription_plan: subscriptionPlan || "free",
        updated_at: new Date().toISOString()
    };

    try {
        const { error } = await supabaseClient
            .from(ACCOUNT_PROFILE)
            .upsert(profile, { onConflict: "user_id" });

        if (error) {
            throw error;
        }

        currentMode = mode;
        userProfile = { ...userProfile, ...profile };

        try {
            localStorage.setItem(
                `daxenProfile:${userId}`,
                JSON.stringify(profile)
            );
        } catch (storageError) {
            console.warn("로컬 프로필 백업 실패:", storageError);
        }

        updatePlanUI();
        return true;

    } catch (error) {
        console.error("모드 저장 실패:", error);

        showAuthMessage(
            "모드 저장에 실패했습니다. 인터넷 연결을 확인해 주세요.",
            false
        );

        return false;
    }
}

function mergeGuestDataIntoAccount(guestData, cloudData) {
    const merge = (a, b) => {
        const map = new Map();
        [...a, ...b].forEach(item => map.set(String(item.id || createId()), item));
        return [...map.values()];
    };
    return {
        products: merge(cloudData.products, guestData.products),
        inventoryHistory: merge(cloudData.inventoryHistory, guestData.inventoryHistory),
        salesHistory: merge(cloudData.salesHistory, guestData.salesHistory)
    };
}

async function activateUser(user) {
    window.DaxenBatch?.loading(true);
    try { return await activateUserData(user); } finally { window.DaxenBatch?.loading(false); }
}
async function activateUserData(user) {
    window.DaxenShop?.reset();
    currentUser = user;
    if (DAXEN_READONLY) {
        storageMode="locked";
        try {
            const {data:saved,error}=await supabaseClient.from(ACCOUNT_DATA)
                .select("products, inventory_history, sales_history, updated_at").eq("user_id",user.id).maybeSingle();
            if(error)throw error;
            setData(structuredClone({products:saved?.products||[],inventoryHistory:saved?.inventory_history||[],salesHistory:saved?.sales_history||[]}));
            // Normalize only the in-memory copy; never fetch or restore pending backups.
            migrateExistingData(false);
            await loadUserProfile(user);
            storageMode="cloud";
            showApp("● 기존 계정 · 읽기 전용");
            showAuthMessage("로그인되었습니다.",true);
        }catch(error){
            currentUser=null;storageMode="locked";setData({products:[],inventoryHistory:[],salesHistory:[]});
            document.body.classList.remove("dx-readonly");
            $("main-app").classList.remove("is-active");
            $("auth-screen").classList.remove("hidden");$("auth-screen").style.display="grid";
            showAuthMessage(error.message||"계정 데이터를 조회하지 못했습니다.");
        }
        return;
    }
    try {
        const { data: saved, error } = await supabaseClient
            .from(ACCOUNT_DATA)
            .select("products, inventory_history, sales_history, updated_at")
            .eq("user_id", user.id)
            .maybeSingle();
        if (error) throw error;

        
const cloudData = {
    products: saved?.products || [],
    inventoryHistory: saved?.inventory_history || [],
    salesHistory: saved?.sales_history || []
};

const guestData =
    sessionStorage.getItem(SESSION_KEYS.active) === "1"
        ? readGuestData()
        : {
            products: [],
            inventoryHistory: [],
            salesHistory: []
        };
        
let finalData = cloudData;

// 로그인한 계정의 브라우저에 남아 있는 미저장 백업 확인
const backupKey = `daxenPendingCloudSave:${user.id}`;
let pendingBackup = null;

try {
    const rawBackup = localStorage.getItem(backupKey);

    if (rawBackup) {
        const parsedBackup = JSON.parse(rawBackup);

        if (
            parsedBackup.userId === user.id &&
            Array.isArray(parsedBackup.products) &&
            Array.isArray(parsedBackup.inventory_history) &&
            Array.isArray(parsedBackup.sales_history) &&
            !Number.isNaN(Date.parse(parsedBackup.savedAt))
        ) {
            pendingBackup = {
                products: parsedBackup.products,
                inventoryHistory: parsedBackup.inventory_history,
                salesHistory: parsedBackup.sales_history,
                savedAt: parsedBackup.savedAt
            };
        }
    }
} catch (backupError) {
    console.error("브라우저 백업 확인 실패:", backupError);
}

if (pendingBackup) {
    const backupTime = Date.parse(pendingBackup.savedAt);
    const cloudTime = saved?.updated_at
        ? Date.parse(saved.updated_at)
        : 0;

    if (backupTime > cloudTime) {
        const restoreBackup = await daxenConfirm(
            "이 브라우저에 서버에 저장되지 않은 최신 백업이 있습니다.\n\n브라우저 백업 데이터를 계정에 복구할까요?"
        );

        if (restoreBackup) {
            finalData = pendingBackup;
        }
    }
}

        
if (pendingBackup && finalData === pendingBackup) {
    // 사용자가 최신 브라우저 백업 복구를 선택했으므로
    // 무료체험 데이터 병합은 건너뜀
} else if (hasAnyData(guestData)) {
    if (!hasAnyData(cloudData)) {
        if (await daxenConfirm("무료체험에서 만든 상품·재고·판매 데이터를 계정으로 옮길까요?")) {
            finalData = guestData;
        }
    } else if (await daxenConfirm("현재 계정 데이터가 있습니다. 무료체험 데이터도 계정에 추가할까요?")) {
        finalData = mergeGuestDataIntoAccount(guestData, cloudData);
    }
}


        // 로그인 중에는 검증이 끝나기 전까지 저장하지 않는다.
        clearTimeout(cloudSaveTimer);
        storageMode = "locked";
        const originalSnapshot = JSON.stringify(cloudData);
        setData(finalData);
        migrateExistingData(false);
        if (!recalculateProductStocks()) {
            throw new Error("재고 기록을 검증하지 못했습니다. 서버 데이터는 변경하지 않았습니다.");
        }
        const changed = JSON.stringify({ products, inventoryHistory, salesHistory }) !== originalSnapshot;
        storageMode = "cloud";
        if (!saved || changed || finalData !== cloudData) {
            const savedSuccessfully = await saveCloudData();
            if (!savedSuccessfully) throw new Error("계정 데이터 저장에 실패했습니다. 무료체험 데이터는 보존했습니다.");
        }

        await loadUserProfile(user);
        clearGuestData();
    } catch (error) {
        console.error("계정 활성화 실패:", error);
        if (DAXEN_TEST && ["PGRST205","42P01","42501"].includes(error.code)) {
            error = new Error("저장 공간에 접근하지 못했어요. DAXEN-TEST에서 저장 설정 SQL을 실행한 뒤 다시 로그인하세요.");
        }
        showAuthMessage(error.message || "계정 데이터를 불러오지 못했습니다. Supabase 설정을 확인해 주세요.");
        currentUser = null;
        storageMode = "locked";
        return;
    }

    // Authentication and the account data have already been validated above.
    // A rendering exception must not silently invalidate that successful load.
    showAuthMessage("로그인되었습니다.", true);
    try {
        showApp("● 계정 저장 사용 중");
        if (!userProfile?.selected_mode && !hasSeenPlanPicker() && !$("view17").open) openModePicker(true);
    } catch (error) {
        console.error("DAXEN 화면 초기화 실패:", error);
        if ($("account-status")) $("account-status").textContent = "● 계정 연결됨 · 화면 초기화 확인";
        showToast("일부 화면의 초기화에 실패했습니다. 새로고침 후 확인해 주세요.", "error");
    }
}

// ========================================
// 무료체험: 탭 세션 임시 저장
// ========================================

async function startGuestMode() {
    window.DaxenShop?.reset();
    beginFreshTrialIfNeeded();
    setData(readGuestData());
    currentUser = null;
    currentMode = "free";
    subscriptionPlan = "free";
    storageMode = "guest";
    showApp("● 무료체험 · 이 탭에서만 임시 저장");
}

// ========================================
// 회원가입 및 로그인
// ========================================

function setupAuthUI() {
    let authMode = "login";

    const loginTab = $("show-login");
    const signupTab = $("show-signup");
    const submit = $("auth-submit");
    const form = $("auth-form");

    function setAuthMode(mode) {
        const changed=authMode!==mode;
        authMode = mode;
        if(changed){const card=document.querySelector("#auth-screen .login-side");if(card){card.classList.remove("dx-auth-switch-in");void card.offsetWidth;card.classList.add("dx-auth-switch-in")}}
        if (DAXEN_LOCAL) {
            $("auth-password").value = "";
            document.querySelector("#auth-screen .auth-description").textContent = mode==="login"
                ? "상품, 재고, 판매를 한곳에서 관리하세요."
                : "회원가입 화면 미리보기 · 계정은 생성되지 않아요.";
        }

        loginTab?.classList.toggle("active", mode === "login");
        signupTab?.classList.toggle("active", mode === "signup");

        if (submit) {
            submit.textContent = mode === "login" ? "로그인" : "회원가입";
        }

        if ($("auth-title")) {
            $("auth-title").textContent =
                mode === "login"
                    ? "로그인" : "회원가입";
            $("auth-password").type="password";$("reveal").textContent="보기";$("forgot-password").hidden=DAXEN_LOCAL||mode!=="login";
        }

        if ($("auth-password")) {
            $("auth-password").autocomplete =
                mode === "login" ? "current-password" : "new-password";
            $("auth-password").placeholder = mode === "login" ? "비밀번호 입력" : "12자 이상";
            if (mode === "signup") $("auth-password").minLength = 12;
            else $("auth-password").removeAttribute("minlength");
        }

        showAuthMessage("");
    }

    if (DAXEN_LOCAL) setAuthMode("login");
    loginTab?.addEventListener("click", () => setAuthMode("login"));
    signupTab?.addEventListener("click", () => setAuthMode("signup"));

    $("start-guest")?.addEventListener("click", startGuestMode);

    form?.addEventListener("submit", async event => {
        event.preventDefault();
        event.stopPropagation();

        if (!submit || submit.disabled) return;
        if (DAXEN_LOCAL && authMode === "signup") return showAuthMessage("회원가입은 화면 미리보기만 가능합니다.");

        const email = $("auth-email")?.value.trim();
        const password = $("auth-password")?.value;
        if (DAXEN_TEST && !["test-a@example.com","test-b@example.com"].includes(email?.toLowerCase())) return showAuthMessage("DAXEN-TEST 전용 test-a@example.com 또는 test-b@example.com 계정을 입력해주세요.");

        if (!supabaseClient) return showAuthMessage(DAXEN_TEST ? (testConnected ? "로그인 모듈을 불러오지 못했어요. 인터넷 연결을 확인하세요." : "테스트 서버 연결이 필요합니다. 개발자 설정(dev-setup.html)을 확인하세요.") : "검증용 파일에서는 무료체험만 가능합니다.");

        if (!email || !password) {
            showAuthMessage("이메일과 비밀번호를 입력해 주세요.");
            return;
        }

        if (authMode === "signup" && password.length < 12) {
            showAuthMessage("비밀번호는 12자 이상이어야 합니다.");
            return;
        }

        submit.disabled = true;
        const controls = DAXEN_LOCAL ? [...document.querySelectorAll("#auth-email,#auth-password,#show-signup,#show-login,#start-guest")] : [];
        controls.forEach(control => control.disabled=true);

        showAuthMessage(
            authMode === "login" ? "로그인 중..." : "회원가입 처리 중...",
            true
        );

        try {
            if (authMode === "signup") {
                const { data, error } = await supabaseClient.auth.signUp({
                    email,
                    password,
                    options: {
                        emailRedirectTo: `${window.location.origin}${window.location.pathname}`
                    }
                });

                if (error) throw error;

                if (data.session && data.user) {
                    await activateUser(data.user);
                } else {
                    showAuthMessage(
                        "가입 요청이 완료됐습니다. 이메일 인증 링크를 확인한 뒤 로그인해 주세요.",
                        true
                    );
                }
            } else {
                const { data, error } = await supabaseClient.auth.signInWithPassword({
                    email,
                    password
                });

                if (error) throw error;

                await activateUser(data.user);
            }
        } catch (error) {
            console.error(error);

            showAuthMessage(
                DAXEN_TEST ? testLoginError(error) : error.message || "요청을 처리하지 못했습니다. 입력 내용을 확인해 주세요."
            );
        } finally {
            controls.forEach(control => control.disabled=false);
            submit.disabled = false;
            $("auth-password").value = "";
        }
    });

    $("convert-account-button")?.addEventListener("click", () => {
        const authScreen = $("auth-screen");
        const mainApp = $("main-app");
        if (mainApp) mainApp.classList.remove("is-active");
        if (authScreen) {
            authScreen.style.display = "grid";
            authScreen.classList.remove("hidden");
        }
        $("show-signup")?.click();
        $("auth-email")?.focus();
        if (!DAXEN_TEST) showAuthMessage("계정을 만들면 현재 무료체험 데이터를 계정에 저장할 수 있습니다.", true);
    });

    $("forgot-password")?.addEventListener("click", async () => {
        if (!supabaseClient || DAXEN_LOCAL) return showAuthMessage("이메일 재설정은 이 테스트 화면에서 실행하지 않습니다.");
        const email = $("auth-email")?.value.trim();
        if (!email) {
            showAuthMessage("비밀번호 재설정 이메일을 받을 이메일 주소를 먼저 입력해 주세요.");
            $("auth-email")?.focus();
            return;
        }
        try {
            const { error } = await supabaseClient.auth.resetPasswordForEmail(email, {
                redirectTo: `${window.location.origin}${window.location.pathname}`
            });
            if (error) throw error;
            showAuthMessage("비밀번호 재설정 링크를 이메일로 보냈습니다. 메일함을 확인해 주세요.", true);
        } catch (error) {
            showAuthMessage(error.message || "재설정 이메일을 보내지 못했습니다.");
        }
    });

   
$("logout-button")?.addEventListener("click", async () => {
    if (!DAXEN_READONLY && storageMode === "cloud" && currentUser?.id) {
        clearTimeout(cloudSaveTimer);

        const saved = await saveCloudData();

        if (!saved) {
            showAuthMessage(
                "저장에 실패해 로그아웃을 취소했습니다. 인터넷 연결을 확인해 주세요.",
                false
            );
            showToast("저장 실패로 로그아웃을 취소했습니다.", "error");
            return;
        }
    }

    if (storageMode === "guest") {
        clearGuestData();
    } else {
        explicitLogout = true;
        let error;
        try { ({error}=await supabaseClient.auth.signOut(DAXEN_LOCAL ? {scope:"local"} : undefined)); } catch(e) {error=e;} finally {explicitLogout=false;}

        if (error) {
            showAuthMessage(
                "로그아웃에 실패했습니다. 다시 시도해 주세요.",
                false
            );
            showToast("로그아웃 실패. 다시 시도해 주세요.", "error");
            return;
        }
    }

    window.DaxenShop?.reset();
    currentUser = null;
    storageMode = "locked";
    document.body.classList.remove("dx-readonly");

    products = [];
    inventoryHistory = [];
    salesHistory = [];
    resetDaxenChat();

    const mainApp = $("main-app");
    const authScreen = $("auth-screen");

    mainApp?.classList.remove("is-active");

    if (authScreen) {
        authScreen.style.display = "grid";
        authScreen.classList.remove("hidden");
    }

    closeModal("settings-modal");
    $("auth-form")?.reset();
    if (DAXEN_LOCAL) setAuthMode("login");

    showAuthMessage("로그아웃되었습니다.", true);
});

}

// ========================================
// 기존 로그인 복구
// ========================================

function testLoginError(error) {
    if (/invalid api key|invalid apikey/i.test(error?.message || "")) {
        return "공개 키가 맞지 않아요. 개발자 설정(dev-setup.html)을 확인하세요.";
    }
    if (error?.code==="invalid_credentials" || /invalid login credentials/i.test(error?.message || "")) return "이메일 또는 비밀번호를 확인하세요.";
    if (error?.status===429) return "로그인 요청이 많아요. 잠시 후 다시 시도하세요.";
    return "테스트 서버에 로그인하지 못했어요. 인터넷 연결과 공개 키를 확인하세요.";
}

async function restoreAuthSession() {
    cleanupTrialAfterNavigation();
    setupAuthUI();
    setupDaxenControls();
    shopInit();
    if (DAXEN_READONLY) {
        const writes="#catalog-add,#product-entry,.grid-save,.grid-delete,.history-edit-button,.history-delete-button,.sales-edit-button,.sales-delete-button,.return-action,.return-undo,[data-operation],[data-tool=bulk],[data-tool=variants],[data-tool=cart],[data-tool=supply],[data-tool=ops],#stock-commit,#sales-commit,#catalog-register-submit,#return-dialog";
        document.addEventListener("click",event=>{
            if(storageMode==="cloud" && event.target.closest?.(writes)){
                event.preventDefault();event.stopImmediatePropagation();
                showToast("읽기 전용 미리보기 · 기존 데이터는 변경되지 않습니다.","error");
            }
        },true);
        document.addEventListener("submit",event=>{
            if(storageMode==="cloud" && event.target.matches("form:not(#limit-form,#catalog-filter-form)")){
                event.preventDefault();event.stopImmediatePropagation();
                showToast("읽기 전용 미리보기 · 저장할 수 없습니다.","error");
            }
        },true);
    }
    if (DAXEN_LOCAL) {
        $("change-password-form").closest(".settings-section").hidden=true;
        $("delete-account").closest(".settings-section").hidden=true;
        $("test-env-badge").hidden = !DAXEN_TEST;
    }
    if (!supabaseClient) {
        $("auth-preview-note").hidden=DAXEN_LOCAL;
        if (DAXEN_READONLY) showAuthMessage("로그인 모듈을 불러오지 못했습니다. 새로고침해주세요.");
        return;
    }

    if (!authListenerRegistered) {
        authListenerRegistered = true;
        supabaseClient.auth.onAuthStateChange((event,session) => {
            if(event==="SIGNED_OUT" || (currentUser?.id && session?.user?.id && session.user.id!==currentUser.id)) {
                window.DaxenShop?.reset();
                if(currentUser?.id&&!explicitLogout) {
                    storageMode="locked";clearTimeout(cloudSaveTimer);
                    $("main-app").classList.remove("is-active");
                    setTimeout(()=>location.reload(),0);
                }
            }
            if (event === "PASSWORD_RECOVERY") openModal("password-reset-modal");
        });
    }

    const {
        data: { session },
        error
    } = await supabaseClient.auth.getSession();

    if (error) {
        console.error(error);
        return;
    }

    if (session?.user) {
        await activateUser(session.user);
    }
}

// ========================================
// 공통 기능
// ========================================

function formatMoney(number) {
    return "₩ " + Math.round(Number(number) || 0).toLocaleString("ko-KR");
}

function escapeHTML(value) {
    return String(value).replace(/[&<>"']/g, character => {
        const entities = {
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#39;"
        };

        return entities[character];
    });
}

// ========================================
// 월별 매출 계산
// ========================================

function getCurrentMonthRange(at=Date.now()) {
    const now = new Date(at);

    const start = new Date(
        now.getFullYear(),
        now.getMonth(),
        1
    );

    const nextMonth = new Date(
        now.getFullYear(),
        now.getMonth() + 1,
        1
    );

    const totalDays = new Date(
        now.getFullYear(),
        now.getMonth() + 1,
        0
    ).getDate();

    return {
        start: start.getTime(),
        end: nextMonth.getTime(),
        elapsedDays: now.getDate(),
        totalDays,
        monthLabel: `${now.getMonth() + 1}월`
    };
}

function getCurrentMonthSales() {
    const month = getCurrentMonthRange();

    return financialEvents().filter(sale => {
        const createdAt = Number(sale.createdAt);

        return (
            Number.isFinite(createdAt) &&
            createdAt >= month.start &&
            createdAt < month.end
        );
    });
}

function hasValidCostSnapshot(sale) {
    return (
        sale.costSnapshot !== undefined &&
        sale.costSnapshot !== null &&
        Number.isFinite(Number(sale.costSnapshot))
    );
}

// ========================================
// 기존 데이터 보정
// ========================================

function migrateExistingData(persist = true) {
    let changed = false;
    const now = Date.now();

    products.forEach(product => {
        if (!product.id) {
            product.id = createId();
            changed = true;
        }
    });

    inventoryHistory.forEach((history, index) => {
        if (!history.id) {
            history.id = createId();
            changed = true;
        }

        if (!history.productId) {
            const product = products.find(item => item.name === history.productName);

            if (product) {
                history.productId = product.id;
                changed = true;
            }
        }

        if (!history.createdAt) {
            history.createdAt = now - index;
            changed = true;
        }

        history.quantity = Number(history.quantity) || 0;

        history.type = history.type === "in" ? "in" : "out";

        if (history.type === "out" && history.salePrice === undefined) {
            const product = products.find(item => item.id === history.productId);

            history.salePrice = product ? product.price : 0;
            changed = true;
        }
    });

    salesHistory.forEach((sale, index) => {
        if (!sale.id) {
            sale.id = createId();
            changed = true;
        }

        if (!sale.createdAt) {
            sale.createdAt = now - index;
            changed = true;
        }

        sale.quantity = Number(sale.quantity) || 0;
        sale.salePrice = Number(sale.salePrice) || 0;
        sale.total = sale.quantity * sale.salePrice;

        const product = products.find(item => item.id === sale.productId);

        if (product && sale.productName !== product.name) {
            sale.productName = product.name;
            changed = true;
        }
    });

    products.forEach(product => {
        if (product.baseStock === undefined) {
            const inventoryMovement = inventoryHistory
                .filter(history => history.productId === product.id)
                .reduce((total, history) => {
                    return total + (
                        history.type === "in"
                            ? Number(history.quantity)
                            : -Number(history.quantity)
                    );
                }, 0);

            const salesMovement = salesHistory
                .filter(sale => sale.productId === product.id)
                .reduce((total, sale) => {
                    return total + Number(sale.quantity) - returnSummary(sale).restock;
                }, 0);

            product.baseStock = product.stock - inventoryMovement + salesMovement;

            changed = true;
        } else {
            product.baseStock = Number(product.baseStock) || 0;
        }
    });

    if (changed && persist) {
        saveAllData();
    }
}

// ========================================
// 재고 자동 계산
// ========================================


function recalculateProductStocks() {
    const stockMap = new Map();

    products.forEach(product => {
        stockMap.set(product.id, Number(product.baseStock) || 0);
    });

    let returnEvents;
    try {
        returnEvents=salesHistory.flatMap(sale=>returnSummary(sale).entries.filter(r=>r.restock).map(r=>({...r,productId:sale.productId,eventType:"return",type:"in",originalIndex:inventoryHistory.length+salesHistory.length})));
    }catch(error){console.error("반품 검증 실패",error);return false;}
    const events = [
        ...inventoryHistory.map((history, index) => ({
            ...history,
            eventType: "inventory",
            originalIndex: index
        })),

        ...salesHistory.map((sale, index) => ({
            ...sale,
            eventType: "sale",
            originalIndex: index + inventoryHistory.length
        })),...returnEvents
    ].sort((a, b) => {
        const timeA = Number(a.createdAt);
        const timeB = Number(b.createdAt);

        const validTimeA = Number.isFinite(timeA) ? timeA : 0;
        const validTimeB = Number.isFinite(timeB) ? timeB : 0;

        if (validTimeA !== validTimeB) {
            return validTimeA - validTimeB;
        }

        return a.originalIndex - b.originalIndex;
    });

    const inventoryStockAfter = new Map();
    const salesStockAfter = new Map();
    const returnStockAfter=new Map();

    for (const event of events) {
        if (!stockMap.has(event.productId)) continue;

        const quantity = Number(event.quantity);

        if (!Number.isInteger(quantity) || quantity <= 0) {
            console.error("잘못된 재고 수량:", event);
            return false;
        }

        let stock = stockMap.get(event.productId);

        if (event.eventType === "sale") {
            stock -= quantity;
        } else if (event.type === "in") {
            stock += quantity;
        } else if (event.type === "out") {
            stock -= quantity;
        } else {
            console.error("알 수 없는 재고 기록:", event);
            return false;
        }

        if (stock < 0) {
            console.error("재고가 음수가 되는 기록:", event);
            return false;
        }

        stockMap.set(event.productId, stock);

        if (event.eventType === "sale") {
            salesStockAfter.set(event.id, stock);
        } else if(event.eventType==="inventory"){
            inventoryStockAfter.set(event.id, stock);
        }else if(event.eventType==="return"){returnStockAfter.set(event.id,stock);}
    }

    products.forEach(product => {
        product.stock = stockMap.get(product.id) ?? 0;
    });

    inventoryHistory.forEach(history => {
        if (inventoryStockAfter.has(history.id)) {
            history.stockAfter = inventoryStockAfter.get(history.id);
        }
    });

    salesHistory.forEach(sale => {
        if (salesStockAfter.has(sale.id)) {
            sale.stockAfter = salesStockAfter.get(sale.id);
        }
        for(const r of returnSummary(sale).entries)if(returnStockAfter.has(r.id))r.stockAfter=returnStockAfter.get(r.id);
    });

    return true;
}


// ========================================
// 페이지 이동
// ========================================

const workspacePages = {
    "shop-section":["쇼핑몰 연결","온라인 주문과 재고 동기화"],
    "dashboard-section": ["대시보드", "판매와 재고를 한눈에 관리하세요."],
    "product-section": ["상품 관리", "상품 정보와 가격을 관리하세요."],
    "inventory-section": ["상품 상세", "상품별 재고와 판매 기록을 관리하세요."],
    "sales-section": ["판매 관리", "판매 등록과 판매·반품 기록을 한곳에서 관리하세요."],
    "ai-section": ["DAXEN AI", "상품 분석과 비즈니스 질문을 한곳에서."]
};
function showWorkspacePage(id) {
    if (!Object.hasOwn(workspacePages, id) || !$(id)) return;
    Object.keys(workspacePages).forEach(key => {
        const section = $(key);
        if (section) section.hidden = key !== id;
    });
    document.querySelectorAll(".menu-item").forEach(item => {
        const active = item.getAttribute("href") === "#" + (id==="inventory-section" ? "product-section" : id);
        item.classList.toggle("active", active);
        if (active) item.setAttribute("aria-current", "page");
        else item.removeAttribute("aria-current");
    });
    $("page-title").textContent = workspacePages[id][0];
    $("page-description").textContent = workspacePages[id][1];
    closeFloats();
    if (id === "ai-section") renderDaxenAI();
    if (id === "sales-section") renderSalesHistory();
    window.scrollTo(0, 0);
    if (id === "dashboard-section" && prefs) renderSalesChart();
    window.DaxenMotion?.page(id);
}
function setupNavigation() {
    document.querySelectorAll(".menu-item").forEach(item => {
        item.addEventListener("click", event => {
            const id = (item.getAttribute("href") || "").slice(1);
            if (!Object.hasOwn(workspacePages, id)) return;
            event.preventDefault();
            showWorkspacePage(id);
        });
    });
    showWorkspacePage("dashboard-section");
}

// ========================================
// 상품 선택 목록
// ========================================

const isActiveProduct = p => p.archived !== true;
let productFilter = "active";
let productDirectMode = false;
let detailProductId = null;

function updateInventoryOptions() {
    const select = $("inventory-product");

    if (!select) return;

    const previousValue = select.value;

    select.innerHTML = `<option value="">상품을 선택하세요</option>`;

    products.filter(isActiveProduct).forEach(product => {
        const option = document.createElement("option");

        option.value = product.id;
        option.textContent = product.name;

        select.appendChild(option);
    });

    if (products.some(product => isActiveProduct(product) && product.id === previousValue)) {
        select.value = previousValue;
    }
}

function updateSalesOptions() {
    const select = $("sales-product");

    if (!select) return;

    const previousValue = select.value;

    select.innerHTML = `<option value="">상품을 선택하세요</option>`;

    products.filter(isActiveProduct).forEach(product => {
        const option = document.createElement("option");

        option.value = product.id;
        option.textContent = product.name;

        select.appendChild(option);
    });

    if (products.some(product => isActiveProduct(product) && product.id === previousValue)) {
        select.value = previousValue;
    }

    updateSalesPrice();
    syncSalesPicker();
}

// ========================================
// 판매 가격 및 총액 계산
// ========================================

function updateSalesPrice() {
    const productSelect = $("sales-product");
    const priceInput = $("sales-price");

    if (!productSelect || !priceInput) return;

    const product = products.find(item => item.id === productSelect.value);

    priceInput.value = product ? product.price : "";

    updateSalesTotal();
}

let salesUnit = 1;
function updateSalesTotal() {
    const q = $("sales-quantity"), priceInput = $("sales-price");
    if (!q || !priceInput) return;
    const product = products.find(p => p.id === $("sales-product").value && isActiveProduct(p));
    const quantity = Number(q.value), price = Number(priceInput.value);
    const validQuantity = Number.isSafeInteger(quantity) && quantity >= 1;
    const validPrice = priceInput.value !== "" && Number.isFinite(price) && price >= 0;
    const valid = product && validQuantity && quantity <= product.stock && validPrice && Number.isFinite(quantity * price);
    $("sales-stock").textContent = product ? `현재 재고 ${product.stock}개` : "상품을 선택하세요.";
    $("sales-remaining").textContent = product && validQuantity && quantity <= product.stock ? `${product.stock-quantity}개` : "—";
    $("sales-profit").textContent = valid ? formatMoney((price-product.cost)*quantity) : "—";
    $("sales-total").textContent = validQuantity && validPrice && Number.isFinite(quantity*price) ? formatMoney(quantity*price) : "0원";
    $("sales-commit").disabled = !valid || $("sales-commit").dataset.savePending==="true";
    $("sales-minus").disabled = !product || !validQuantity || quantity-salesUnit < 1;
    $("sales-plus").disabled = !product || !validQuantity || quantity+salesUnit > product.stock;
    if (product) q.max = product.stock; else q.removeAttribute("max");
}

// ========================================
// 재고 알림 스타일 및 영역
// ========================================

function renderDashboardWorkspace(lowStockProducts,now){
    const stock=$("dx-stock-notices"),recent=$("dx-recent-sales");
    if(!stock||!recent)return;
    const empty=(head,detail)=>{
        const box=dxaiNode("div","","dx-dash-empty");box.append(dxaiNode("strong",head),dxaiNode("span",detail));return box;
    };
    stock.replaceChildren();
    if(!lowStockProducts.length)stock.append(empty("✓ 재고 정상","현재 재고가 부족한 상품이 없어요."));
    else for(const product of [...lowStockProducts].sort((a,b)=>a.stock-b.stock).slice(0,3)){
        const row=dxaiNode("div","","dx-dash-row"),info=dxaiNode("div"),b=action("확인 →",()=>goToInventory(product));
        info.append(dxaiNode("strong",product.name),dxaiNode("span","현재 재고 "+product.stock+"개"));
        row.append(info,b);stock.append(row);
    }
    recent.replaceChildren();
    const rows=joinedSales().filter(r=>Number.isFinite(+r.createdAt)&&+r.createdAt<=now).sort((a,b)=>b.createdAt-a.createdAt).slice(0,3);
    if(!rows.length)recent.append(empty("아직 판매 기록이 없어요.","판매를 등록하면 최근 내역이 표시됩니다."));
    else for(const sale of rows){
        const row=dxaiNode("div","","dx-dash-row"),info=dxaiNode("div"),date=new Date(+sale.createdAt);
        info.append(dxaiNode("strong",sale.productName||products.find(p=>p.id===sale.productId)?.name||"상품"),
            dxaiNode("span",date.toLocaleDateString("ko-KR",{month:"numeric",day:"numeric"})+" · "+Number(sale.quantity).toLocaleString("ko-KR")+"개 판매"));
        row.append(info,dxaiNode("b",formatMoney(Number(sale.salePrice)*Number(sale.quantity))));
        recent.append(row);
    }
}
function setupDashboardWorkspace(){
    const writable=()=>["guest","cloud"].includes(storageMode)&&!(DAXEN_READONLY&&storageMode==="cloud");
    $("dx-quick-alerts").onclick=()=>$("stock-card-open").click();
    $("dx-quick-sales-history").onclick=()=>{showWorkspacePage("sales-section");$("sale-history-period").value="all";renderSalesHistory()};
    $("dx-quick-product").onclick=()=>{if(writable()){showWorkspacePage("product-section");openCatalogRegister()}};
    $("dx-quick-sale").onclick=()=>{if(writable()){showWorkspacePage("sales-section");suite.open("cart")}};
    $("dx-quick-stock").onclick=()=>{if(writable()){showWorkspacePage("product-section");showToast("재고를 조정할 상품의 상세 관리를 선택하세요.")}};
    $("dx-quick-ai").onclick=()=>showWorkspacePage("ai-section");
}
function updateDashboard() {
    const productCount = new Set(joinedProducts().filter(isActiveProduct).map(p=>p.familyId||p.id)).size;

    const lowStockProducts = joinedProducts().filter(product => {
        return isActiveProduct(product) && product.stock <= prefs.limit;
    });

    const lowStockCount = lowStockProducts.length;

    const scope=reportScope(),now=scope.now, daily=window.DaxenAnalytics.dailyRanges(now);
    syncReportDates();
    const month=getCurrentMonthRange(now);
    const events=financialEvents().filter(e=>+e.createdAt<=now);
    const today=events.filter(e=>+e.createdAt>=daily.start), monthly=events.filter(e=>+e.createdAt>=month.start);
    const sum=(arr,key)=>arr.reduce((v,e)=>v+e[key],0);
    const gross=arr=>arr.some(e=>e.profit==null)?"원가 누락":formatMoney(sum(arr,'profit'));
    const put=(id,value)=>{if($(id))$(id).textContent=value;};
    put("all-total-sales-label",scope.historical?"선택일 매출":"오늘 매출");
    put("dash-day-note",scope.historical?"환불 반영 · 마감 기준":"환불 반영 · 오늘 집계 중");
    put("dash-month-note",scope.historical?"선택 날짜까지의 월 누적":"이번 달 환불 반영 매출");
    put("dash-stock-label",scope.historical?"현재 재고 부족 상품":"재고 부족 상품");
    put("dash-product-label",scope.historical?"현재 등록 상품":"등록 상품");
    put("dash-lifetime-label",scope.historical?"선택일까지 누적 매출":"전체 누적 매출");
    put("dash-lifetime-profit-label",scope.historical?"선택일까지 누적 매출총이익":"전체 누적 매출총이익");
    put("dash-chart-note",scope.historical?"선택일까지 · 환불일 기준 순매출":"오늘 포함 · 환불일 기준 순매출");
    put("month-total-sales-label",month.monthLabel+" 누적 매출");
    put("month-total-profit-label",scope.historical?"선택일 매출총이익":"오늘 매출총이익");
    put("total-sales",formatMoney(sum(today,'revenue')));
    put("month-total-sales",formatMoney(sum(monthly,'revenue')));
    put("total-profit",gross(today));
    put("lifetime-revenue",formatMoney(sum(events,'revenue')));
    put("lifetime-profit",gross(events));
    put("month-profit-note",today.some(e=>e.profit==null)?"원가 미기록 포함 · 이익 확인 필요":"환불 반영 · 비용 차감 전");

    // 상품 수
    if ($("product-count")) {
        $("product-count").textContent = productCount + "개";
    }

    // 재고 부족 상품 수
    if ($("low-stock")) {
        $("low-stock").textContent = lowStockCount + "개";
    }

    if ($("alert-count")) {
        $("alert-count").textContent = lowStockCount + "건";
    }

    // 대시보드 재고 알림
    const alertEmpty = $("alert-empty");
    const alertList = $("alert-list");

    if (alertEmpty) {
        alertEmpty.style.display =
            lowStockCount > 0 ? "none" : "flex";
    }

    if (alertList) {
        if (lowStockCount === 0) {
            alertList.innerHTML = "";
        } else {
            alertList.innerHTML = lowStockProducts.map(product => {
                const type = product.stock <= 3
                    ? "danger"
                    : "warning";

                return `
                    <div
                        class="consultant-card ${type} dashboard-alert-item"
                        data-product-id="${escapeHTML(product.id)}"
                    >
                        <strong>${escapeHTML(product.name)}</strong>
                        <p>
                            현재 재고가 ${product.stock}개입니다.
                            재고 상태를 확인해 주세요.
                        </p>
                    </div>
                `;
            }).join("");

            alertList.querySelectorAll(".dashboard-alert-item").forEach(card => {
                card.addEventListener("click", () => {
                    const product = joinedProducts().find(item => {
                        return item.id === card.dataset.productId;
                    });

                    if (product) goToInventory(product);
                });
            });
        }
    }

    renderDashboardWorkspace(lowStockProducts,now);
    refreshShell();
    renderSalesChart();
}

// ========================================
// 상품 목록
// ========================================

function catalogOverview(records,limit){
    return records.filter(isActiveProduct).reduce((out,p)=>{
        const stock=Number(p.stock),price=Number(p.price),cost=Number(p.cost);
        out.active++;
        if(Number.isFinite(stock)&&stock>=0){
            out.stock+=stock;
            if(stock<=limit)out.low++;
            if(Number.isFinite(price)&&Number.isFinite(cost))out.profit+=(price-cost)*stock;
        }
        return out;
    },{active:0,stock:0,low:0,profit:0});
}
function renderProducts() {
    updateInventoryOptions();
    updateSalesOptions();
    const list = $("product-list");
    if (!list) return;
    list.replaceChildren();
    const query = ($("product-search")?.value || "").trim().toLowerCase();
    const limit=Number(prefs?.limit??5),overview=catalogOverview(products,limit);
    const catalogText=(id,value)=>{const node=$(id);if(node)node.textContent=value;};
    catalogText("catalog-active-count",overview.active.toLocaleString("ko-KR")+"개");
    catalogText("catalog-stock-total",overview.stock.toLocaleString("ko-KR")+"개");
    catalogText("catalog-low-count",overview.low.toLocaleString("ko-KR")+"개");
    catalogText("catalog-low-threshold",limit.toLocaleString("ko-KR")+"개 이하 · 품절 포함");
    catalogText("catalog-profit-total",formatMoney(overview.profit));
    const totalProfit=$("catalog-profit-total");if(totalProfit)totalProfit.dataset.tone=overview.profit<0?"loss":"gain";
    const filter=window.DaxenDesign.getFilter();
    const groups=window.DaxenDesign.catalogGroups(products,productFilter,query,filter);
    const matched=groups.reduce((n,g)=>n+g.length,0);
    for(const group of groups){
        if(!group[0][0].familyId){list.appendChild(makeProductRow(...group[0]));continue}
        const p=group[0][0],head=list.insertRow(),cell=head.insertCell();cell.colSpan=6;head.className='sxGroup';
        const count=group.reduce((a,[x])=>a+x.stock,0);
        let expanded=false,children=[];
        const panel=dxaiNode('div','','optionGroupHead'),title=dxaiNode('div','','optionGroupTitle'),actions=dxaiNode('div','','optionGroupActions');
        title.append(dxaiNode('span','옵션 상품','optionLabel'),dxaiNode('strong',p.familyName||p.name),dxaiNode('small',group.length+'개 옵션 · 재고 '+count+'개'));
        const toggle=action('옵션 펼치기',()=>{
            if(expanded){children.forEach(x=>x.remove());children=[]}
            else{children=group.map(([x,i])=>{const row=makeProductRow(x,i);row.classList.add('optionChild');return row});head.after(...children)}
            expanded=!expanded;toggle.setAttribute('aria-expanded',String(expanded));toggle.textContent=expanded?'옵션 접기':'옵션 펼치기';
        },'outline-button');
        toggle.setAttribute('aria-expanded','false');
        actions.append(toggle,action('옵션 관리 →',()=>goToInventory(p),'detail-link'));
        panel.append(title,actions);cell.append(panel);
        if(query||filter.price!=='all'||filter.sort!=='default'||(group.length<=4&&matched<=10))toggle.click();
    }
    $("product-entry").replaceChildren(...(productFilter === "archived" ? [] : [makeProductRow(null, null)]));
    $("product-entry").hidden=!productDirectMode||productFilter==="archived";
    $("catalog-direct").setAttribute("aria-pressed",String(productDirectMode));
    $("catalog-direct").textContent=productDirectMode?"목록 모드":"빠른 입력";
    $("product-section").classList.toggle("direct-mode",productDirectMode);
    const empty=$("catalog-no-results");empty.hidden=list.children.length>0||!products.length;
    empty.textContent=query||filter.price!=="all"?"조건에 맞는 상품이 없어요.":"해당 판매 상태의 상품이 없어요.";
    document.querySelectorAll("[data-filter]").forEach(b => { b.setAttribute("aria-pressed", String(b.dataset.filter === productFilter)); });
    $("product-filter-count").textContent = `조회 상품 ${matched.toLocaleString("ko-KR")}개 · 옵션 포함`;
    refreshProductDetail();
    updateDashboard();
    window.DaxenBatch?.sync();
}

function makeProductRow(product, index) {
    const row = document.createElement("tr");
    row.className = product ? "grid-product-row" : "grid-new-row";
    let editing=!product||(productDirectMode&&isActiveProduct(product)),pending=false;
    row.classList.toggle("isEditing",editing);
    if (product) row.dataset.productId = product.id;
    const fields = {};
    for (const [key, label] of [["name","상품명"],["price","판매가"],["cost","원가"],["stock","초기 재고"]]) {
        const cell = row.insertCell();
        if (product && key === "stock") {
            const stock=Number(product.stock),low=Number(prefs?.limit??5);
            const text=dxaiNode("strong",stock.toLocaleString("ko-KR")+"개","catalog-stock-count");
            const state=stock===0?"품절":stock<=low?"부족":"정상";
            const badge=dxaiNode("small",isActiveProduct(product)?state:"판매 종료","catalog-stock-badge");
            badge.dataset.state=!isActiveProduct(product)?"archived":stock===0?"out":stock<=low?"low":"ok";
            cell.append(text,badge);
            cell.title = "상품 상세에서 변경하세요.";
            continue;
        }
        const input = document.createElement("input");
        input.className = "grid-cell-input";
        input.type = key === "name" ? "text" : "number";
        input.setAttribute("aria-label", label);
        input.placeholder = label + " 입력";
        input.required = true;
        if (key !== "name") { input.min = "0"; input.step = key === "stock" ? "1" : "any"; }
        input.value = product ? product[key] : "";
        if (product && (!isActiveProduct(product)||(product.familyId&&key==="name"))) input.readOnly = true;
        fields[key] = input;
        if(product){
            const display=key==="name"?action(product.name,()=>goToInventory(product),"catalog-name catalog-display"):dxaiNode("span",formatMoney(product[key]),"catalog-money catalog-display");
            cell.append(display);
        }
        cell.appendChild(input);

    }
    if (product && !isActiveProduct(product)) {
        const records = financialEvents().filter(s => s.productId === product.id);
        const info = document.createElement("small"); info.className="archive-summary";
        info.textContent = `누적 판매 ${records.reduce((a,s)=>a+Number(s.quantity),0)}개 · 매출 ${formatMoney(records.reduce((a,s)=>a+s.revenue,0))}`;
        row.cells[0].appendChild(info);
    }
    if(product?.familyId&&Array.isArray(product.attrs)){
        const chips=dxaiNode('div','','optionAttributeList');
        product.attrs.filter(a=>Array.isArray(a)&&a.length>=2).forEach(([key,value])=>chips.append(dxaiNode('span',key+': '+value,'optionAttribute')));
        row.cells[0].append(chips);
    }
    if(product?.sku)row.cells[0].append(dxaiNode("small",product.sku,"return-note"));
    const profit = row.insertCell();
    profit.className = "grid-profit";
    const actions = row.insertCell();
    const save = document.createElement("button");
    save.type = "button";
    save.className = "grid-save row-save";
    save.textContent = "저장";
    save.setAttribute("aria-label","상품 변경 저장");
    actions.className="catalog-actions";
    const editGroup=dxaiNode("div","","catalog-edit-actions");
    editGroup.append(save);
    const cancel=action("취소",()=>setEditing(false),"catalog-cancel");
    if(product)editGroup.append(cancel);
    actions.append(editGroup);
    const values = () => ({name: fields.name.value.trim(), price: Number(fields.price.value), cost: Number(fields.cost.value), stock: product ? product.stock : Number(fields.stock.value)});
    function refresh() {
        const v = values();
        const valid = Object.values(fields).every(f => f.value.trim() && f.checkValidity()) && v.name && [v.price,v.cost,v.stock].every(n=>Number.isFinite(n)&&n>=0) && Number.isInteger(v.stock);
        const expected=(v.price-v.cost)*v.stock;
        profit.textContent = valid ? formatMoney(expected) : "—";
        profit.dataset.tone=valid?(expected<0?"loss":"gain"):"neutral";
        save.disabled = (product && !isActiveProduct(product)) || !valid || (product && ["name","price","cost"].every(k=>v[k]===product[k]));
    }
    function setEditing(on){
        if(!product||!isActiveProduct(product)||pending)return;
        editing=on||productDirectMode;
        if(!on)for(const [key,f] of Object.entries(fields))f.value=product[key];
        row.classList.toggle("isEditing",editing);refresh();
        if(on)(product.familyId?fields.price:fields.name).focus();
    }
    async function commit() {
        refresh();
        if(save.disabled||pending)return;
        pending=true;save.disabled=true;
        try{
            await persistProductValues(values(),product,index,save);
        }finally{pending=false;refresh();}
    }
    for (const input of Object.values(fields)) {
        input.addEventListener("input", refresh);
        input.addEventListener("keydown", e=>{
            if(e.isComposing || e.keyCode===229) return;
            if(e.key==="Enter") {e.preventDefault(); if(editing)commit();}
            if(e.key==="Escape") {e.preventDefault(); if(product)setEditing(false);else{for(const f of Object.values(fields))f.value="";refresh();}}
        });
    }
    save.addEventListener("click",commit);
    if(product) {
        const link=action("상세 관리",()=>goToInventory(product),"catalog-detail");
        const quick=dxaiNode("div","","catalog-row-actions");
        quick.append(link);
        if(isActiveProduct(product)){
            const edit=action("",()=>setEditing(true),"catalog-edit");
            edit.setAttribute("aria-label",product.name+" 수정");edit.title="상품 수정";quick.append(edit);
        }
        const trash=action("",()=>{
            if(products[index]!==product||!["guest","cloud"].includes(storageMode)||(typeof DAXEN_READONLY!=="undefined"&&DAXEN_READONLY&&storageMode==="cloud"))return;
            deleteProduct(index);
        },"catalog-trash");
        trash.setAttribute("aria-label",product.name+" 영구 삭제");trash.title="영구 삭제";quick.append(trash);
        actions.prepend(quick);
        const archiveLabel=isActiveProduct(product)?"판매 종료":"판매 재개";
        const trigger=action("⋯",()=>{
            if(products[index]!==product||!["guest","cloud"].includes(storageMode)||DAXEN_READONLY&&storageMode==="cloud")return;
            const safe=fn=>()=>{if(products[index]===product&&["guest","cloud"].includes(storageMode)&&!(DAXEN_READONLY&&storageMode==="cloud"))fn()};
            const options=[];
            if(isActiveProduct(product))options.push({label:"입출고 관리",run:safe(()=>{goToInventory(product);chooseOperation("stock");document.querySelector(".operation-tabs")?.scrollIntoView({block:"start"})})});
            options.push({label:archiveLabel,run:safe(()=>toggleProductArchive(index))});
            window.DaxenDesign.openProductActions(product.name,options);
        },"productMore dx-product-more");
        trigger.setAttribute("aria-label",product.name+" 추가 관리");
        trigger.setAttribute("aria-haspopup","dialog");
        actions.appendChild(trigger);
    }
    refresh();
    if(product)window.DaxenBatch?.decorateRow(row,product);
    return row;
}

async function showProductSaveFeedback(button){
    if(!button)return;
    const originalText=button.textContent,originalLabel=button.getAttribute("aria-label");
    button.dataset.saveFeedback="saved";
    button.textContent="저장 완료";
    button.setAttribute("aria-label","저장 완료");
    try{
        if(button.animate && !(typeof matchMedia==="function"&&matchMedia("(prefers-reduced-motion: reduce)").matches)){
            await button.animate([{transform:"scale(1)"},{transform:"scale(1.10)",offset:.36},{transform:"scale(1)"}],{duration:320,easing:"cubic-bezier(.22,.75,.27,1)"}).finished;
        }else{
            // Keep the confirmation readable even when motion is disabled.
            await new Promise(resolve=>setTimeout(resolve,320));
        }
    }catch(_error){/* Cancellation must never affect a successful save. */}
    finally{
        delete button.dataset.saveFeedback;
        button.textContent=originalText;
        if(originalLabel===null)button.removeAttribute("aria-label");else button.setAttribute("aria-label",originalLabel);
    }
}

async function confirmOperationFeedback(button,successMessage,identity){
    let confirmed=storageMode!=="cloud";
    try{
        if(storageMode==="cloud"){
            clearTimeout(cloudSaveTimer);
            confirmed=await saveCloudData();
        }
        if(identity!==storageMode+":"+String(currentUser?.id||""))return false;
        if(!confirmed){showToast("서버 저장 실패 · 이 기기의 임시 백업은 유지됩니다. 저장 상태를 확인해 주세요.","error");return false}
        await showProductSaveFeedback(button);
        if(identity!==storageMode+":"+String(currentUser?.id||""))return false;
        showToast(successMessage);
        return true;
    }catch(error){
        console.warn("DAXEN: 저장 확인 실패",error);
        if(identity===storageMode+":"+String(currentUser?.id||""))showToast("서버 저장 상태를 확인해 주세요.","error");
        return false;
    }
}
async function persistProductValues(v,product=null,index=null,feedbackButton=null){
    const identity=storageMode+":"+String(currentUser?.id||"");
    const valid=typeof v.name==="string"&&v.name.trim()&&[v.price,v.cost,v.stock].every(n=>Number.isFinite(n)&&n>=0)&&Number.isSafeInteger(v.stock);
    if(!valid||!["guest","cloud"].includes(storageMode)){showToast("입력값과 저장 상태를 확인해 주세요.","error");return false}
    if(product&&(!isActiveProduct(product)||products[index]!==product)){showToast("상품 목록이 변경되었습니다. 다시 입력해 주세요.","error");return false}
    if(v.cost>v.price&&!await daxenConfirm("원가가 판매 가격보다 높습니다. 계속할까요?"))return false;
    if(identity!==storageMode+":"+String(currentUser?.id||"")||product&&products[index]!==product)return false;
    if(product?.familyId)v={...v,name:product.name};
    const snapshot=JSON.stringify({products,inventoryHistory,salesHistory});
    if(product){
        products[index]={...product,name:v.name,price:v.price,cost:v.cost};
        inventoryHistory.forEach(h=>{if(h.productId===product.id)h.productName=v.name});
        salesHistory.forEach(h=>{if(h.productId===product.id)h.productName=v.name});
    }else products.push({id:createId(),...v,baseStock:v.stock});
    if(!recalculateProductStocks()||!saveAllData()){
        const previous=JSON.parse(snapshot);
        products=previous.products;inventoryHistory=previous.inventoryHistory;salesHistory=previous.salesHistory;
        renderProducts();renderInventoryHistory();renderSalesHistory();
        $("product-grid-status").textContent="저장 실패 · 다시 입력해 주세요";
        showToast("저장에 실패했습니다. 다시 시도해 주세요.","error");return false;
    }
    const cloud=storageMode==="cloud";
    let confirmed=!cloud;
    if(cloud)$("account-status").textContent="● 계정 저장 대기 중";
    if(feedbackButton&&cloud){
        // Use the existing serialized cloud writer; retain the local backup on failure.
        clearTimeout(cloudSaveTimer);
        confirmed=await saveCloudData();
    }
    if(identity!==storageMode+":"+String(currentUser?.id||""))return true;
    if(!product){productFilter="active";$("product-search").value="";window.DaxenDesign?.resetFilter()}
    if(feedbackButton&&confirmed){
        await showProductSaveFeedback(feedbackButton);
        if(identity!==storageMode+":"+String(currentUser?.id||""))return true;
    }
    renderProducts();renderInventoryHistory();renderSalesHistory();
    $("product-grid-status").textContent=cloud?(confirmed?"계정에 저장 완료":feedbackButton?"서버 저장 실패 · 임시 백업 유지":"변경 반영 · 계정 저장 상태 확인"):"임시 저장 완료";
    if(!product&&productDirectMode&&!$("catalog-register").open)$("product-entry").querySelector("input")?.focus();
    if(!product&&(!feedbackButton||confirmed))showToast("상품을 등록했어요.");
    return true;
}

function openCatalogRegister(){
    if(!["guest","cloud"].includes(storageMode))return;
    const dialog=$("catalog-register"),form=$("catalog-single-form");
    if(dialog.open||$("catalog-register-submit").disabled)return;
    form.reset();$("catalog-register-profit").textContent="—";window.DaxenBatch?.restoreDraft();dialog.showModal();
}

async function deleteProduct(index) {
    const product = products[index];
    if (!product || !product.id || !["guest", "cloud"].includes(storageMode)) return;
    if (products.filter(p => p.id === product.id).length !== 1) {
        showToast("상품 식별자가 중복되어 삭제할 수 없습니다.", "error");
        return;
    }
    const inventory = inventoryHistory.filter(h => h.productId === product.id);
    const sales = salesHistory.filter(h => h.productId === product.id);
    const incoming = inventory.filter(h => h.type === "in").length;
    const outgoing = inventory.filter(h => h.type === "out").length;
    if (!await daxenConfirm(`'${product.name}' 상품을 삭제할까요?\n\n입고 ${incoming}건 / 출고 ${outgoing}건\n전체 입출고 ${inventory.length}건 / 판매 ${sales.length}건\n관련 기록도 함께 삭제됩니다.`)) return;
    if ((inventory.length || sales.length) && !await daxenConfirm("최종 확인: 관련 기록이 영구 삭제되며 매출·이익 통계도 변경됩니다. 판매 종료 목적이라면 취소해 주세요.\n\n정말 전체 삭제할까요?")) return;
    if (products[index] !== product) return;
    const snapshot = JSON.stringify({products, inventoryHistory, salesHistory});
    products = products.filter(p => p.id !== product.id);
    inventoryHistory = inventoryHistory.filter(h => h.productId !== product.id);
    salesHistory = salesHistory.filter(h => h.productId !== product.id);
    if (!recalculateProductStocks() || !saveAllData()) {
        const previous = JSON.parse(snapshot);
        products = previous.products;
        inventoryHistory = previous.inventoryHistory;
        salesHistory = previous.salesHistory;
        if (storageMode === "guest") writeGuestData();
        renderProducts(); renderInventoryHistory(); renderSalesHistory();
        showToast("삭제를 저장하지 못했습니다. 화면 데이터를 복구했습니다. 저장 상태를 확인해 주세요.", "error");
        return;
    }
    if (storageMode === "cloud") $("account-status").textContent = "● 계정 저장 대기 중";
    renderProducts(); renderInventoryHistory(); renderSalesHistory();
    $("product-grid-status").textContent = storageMode === "cloud" ? "삭제 반영 · 계정 저장 상태 확인" : "임시 저장 완료";
    window.DaxenBatch?.offerUndo(snapshot,"상품 삭제");
}

async function toggleProductArchive(index) {
    const product = products[index];
    if (!product || !["guest", "cloud"].includes(storageMode)) return;
    const ending = isActiveProduct(product);
    if (!await daxenConfirm(`${product.name} 상품을 ${ending ? "판매 종료" : "판매 재개"}할까요? 기존 매출과 재고 기록은 유지됩니다.`)) return;
    if (products[index] !== product) return;
    const snapshot=JSON.stringify({products,inventoryHistory,salesHistory});
    products[index] = {...product, archived: ending, archivedAt: ending ? new Date().toISOString() : null};
    if (!saveAllData()) {
        products[index] = product;
        if (storageMode === "guest") writeGuestData();
        showToast("저장 실패: 상품 상태를 변경하지 못했습니다.", "error"); return;
    }
    if (storageMode === "cloud") $("account-status").textContent = "● 계정 저장 대기 중";
    productFilter = ending ? "archived" : "active";
    $("product-search").value = "";
    renderProducts(); renderInventoryHistory(); renderSalesHistory();
    $("product-grid-status").textContent = ending ? "판매 종료됨 · 기존 매출과 기록 유지" : "판매 재개됨";
    showToast(ending ? "판매 종료 탭으로 이동했습니다. 기존 기록은 유지됩니다." : "판매 중 탭으로 이동했습니다.");
    window.DaxenBatch?.offerUndo(snapshot,ending?"판매 종료":"판매 재개");
}
function setupProductEvents() {
    document.querySelectorAll("[data-filter]").forEach(b => b.addEventListener("click", () => {productFilter=b.dataset.filter; renderProducts();}));
    $("open-product-list").addEventListener("click", () => { productFilter="active"; $("product-search").value=""; showWorkspacePage("product-section"); renderProducts(); });
    $("product-search").addEventListener("input", renderProducts);
    $("catalog-add").onclick=openCatalogRegister;
    $("catalog-direct").onclick=()=>{productDirectMode=!productDirectMode;renderProducts();if(productDirectMode)$("product-entry").querySelector("input")?.focus()};
    const dlg=$("catalog-register"),form=$("catalog-single-form");
    $("catalog-register-close").onclick=()=>{if(!$("catalog-register-submit").disabled)dlg.close()};
    dlg.addEventListener("cancel",e=>{if($("catalog-register-submit").disabled)e.preventDefault()});
    $("catalog-option-register").addEventListener("click",()=>dlg.close());
    const read=()=>({name:$("catalog-name").value.trim(),price:Number($("catalog-price").value),cost:Number($("catalog-cost").value),stock:Number($("catalog-stock").value)});
    form.oninput=()=>{window.DaxenBatch?.saveDraft();const v=read();$("catalog-register-profit").textContent=form.checkValidity()&&v.name?formatMoney((v.price-v.cost)*v.stock):"—"};
    form.onsubmit=async e=>{
        e.preventDefault();const btn=$("catalog-register-submit"),v=read();
        if(btn.disabled||!form.checkValidity()||!v.name)return;
        btn.disabled=true;
        try{if(await persistProductValues(v,null,null,btn)){window.DaxenBatch?.clearDraft();dlg.close()}}finally{btn.disabled=false}
    };
}

// ========================================
// 재고 관리 이벤트
// ========================================

let stockAdjustmentUnit = 1;
function updateStockAdjustment() {
    const input = $("inventory-quantity");
    const product = products.find(p => p.id === detailProductId && isActiveProduct(p));
    const delta = Number(input.value);
    const valid = !!product && input.value !== "" && Number.isSafeInteger(delta) && Number.isSafeInteger(product.stock + delta) && product.stock + delta >= 0;
    $("stock-preview").textContent = valid ? `${delta > 0 ? "입고 " + delta + "개" : delta < 0 ? "출고 " + Math.abs(delta) + "개" : "변경 없음"} · 변경 후 재고 ${product.stock + delta}개` : "유효한 정수 수량을 입력해 주세요. 재고는 0개 이상이어야 합니다.";
    $("stock-preview").classList.toggle("invalid", !valid);
    $("stock-commit").disabled = !valid || delta === 0 || $("stock-commit").dataset.savePending==="true";
    $("stock-minus").disabled = !product || !Number.isSafeInteger(delta - stockAdjustmentUnit) || product.stock + delta - stockAdjustmentUnit < 0;
    $("stock-limit-note").hidden = !product || !Number.isSafeInteger(delta) || product.stock + delta - stockAdjustmentUnit >= 0;
    $("stock-plus").disabled = !product || !Number.isSafeInteger(delta + stockAdjustmentUnit) || !Number.isSafeInteger(product.stock + delta + stockAdjustmentUnit);
}
function resetStockAdjustment() {
    stockAdjustmentUnit = 1;
    $("inventory-quantity").value = "0";
    $("inventory-memo").value = "";
    document.querySelectorAll("[data-stock-unit]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.stockUnit === "1")));
    updateStockAdjustment();
}
function setupStockAdjustment() {
    const input = $("inventory-quantity");
    input.addEventListener("input", updateStockAdjustment);
    document.querySelectorAll("[data-stock-unit]").forEach(b => b.addEventListener("click", () => {
        stockAdjustmentUnit = Number(b.dataset.stockUnit);
        document.querySelectorAll("[data-stock-unit]").forEach(t => t.setAttribute("aria-pressed", String(t === b)));
        updateStockAdjustment();
    }));
    for (const [id, sign] of [["stock-minus", -1], ["stock-plus", 1]]) $(id).addEventListener("click", () => {
        const next = Number(input.value) + sign * stockAdjustmentUnit;
        const product = products.find(p => p.id === detailProductId && isActiveProduct(p));
        if (product && Number.isSafeInteger(next) && Number.isSafeInteger(product.stock + next) && product.stock + next >= 0) input.value = String(next);
        updateStockAdjustment();
    });
    $("stock-clear").addEventListener("click", resetStockAdjustment);
}

function setupInventoryEvents() {
    const form = $("inventory-form");
    const historyList = $("inventory-history");

    form?.addEventListener("submit", async event => {
        event.preventDefault();
        event.stopPropagation();
        const button=$("stock-commit");if(button.dataset.savePending==="true")return;
        const identity=storageMode+":"+String(currentUser?.id||"");

        const productId = $("inventory-product").value;
        const delta = Number($("inventory-quantity").value);
        const type = delta < 0 ? "out" : "in";
        const quantity = Math.abs(delta);

        const product = products.find(item => item.id === productId && isActiveProduct(item));

        if (!product) {
            showToast("상품을 선택해 주세요.", "error");
            return;
        }

        if (!Number.isSafeInteger(quantity) || quantity <= 0 || !Number.isSafeInteger(product.stock + delta)) {
            showToast("수량은 1 이상의 정수로 입력해 주세요.", "error");
            return;
        }

        if (type !== "in" && type !== "out") {
            showToast("입출고 유형을 선택해 주세요.", "error");
            return;
        }

        if (type === "out" && product.stock < quantity) {
            showToast("현재 재고보다 많은 수량을 출고할 수 없습니다.", "error");
            return;
        }

        const history = {
            id: createId(),
            productId: product.id,
            productName: product.name,
            type,
            quantity,
            memo: $("inventory-memo").value.trim().slice(0, 200),
            createdAt: Date.now(),
            date: new Date().toLocaleString("ko-KR")
        };

        if (type === "out") {
            history.salePrice = product.price;
        }

        inventoryHistory.push(history);

        if (!recalculateProductStocks()) {
            inventoryHistory.pop();
            recalculateProductStocks();

            showToast("재고를 계산할 수 없습니다. 입력 내용을 확인해 주세요.", "error");

            return;
        }

        if (!saveAllData()) {
            inventoryHistory.pop();
            recalculateProductStocks();

            return;
        }

        button.dataset.savePending="true";button.disabled=true;
        form.reset();
        resetStockAdjustment();

        renderProducts();
        renderInventoryHistory();

        try{await confirmOperationFeedback(button,type==="in"?"입고가 등록되었습니다!":"출고가 등록되었습니다!",identity)}
        finally{delete button.dataset.savePending;updateStockAdjustment()}
    });

    historyList?.addEventListener("click", event => {
        const editButton = event.target.closest(".inventory-edit-button");
        const deleteButton = event.target.closest(".inventory-delete-button");

        if (editButton) {
            editInventoryHistory(editButton.dataset.id);
        }

        if (deleteButton) {
            deleteInventoryHistory(deleteButton.dataset.id);
        }
    });

    setupInventoryEditModal();
}

// ========================================
// 재고 기록 수정 모달
// ========================================

function setupInventoryEditModal() {
    const modal = $("inventory-edit-modal");
    const form = $("inventory-edit-form");
    const closeButton = $("close-inventory-modal");

    closeButton?.addEventListener("click", () => {
        modal?.classList.remove("show");
        editingHistoryId = null;
    });

    modal?.addEventListener("click", event => {
        if (event.target === modal) {
            modal.classList.remove("show");
            editingHistoryId = null;
        }
    });

    form?.addEventListener("submit", event => {
        event.preventDefault();
        event.stopPropagation();

        const history = inventoryHistory.find(item => {
            return item.id === editingHistoryId;
        });

        if (!history) {
            showToast("수정할 기록을 찾을 수 없습니다.", "error");
            return;
        }

        const newType = $("edit-inventory-type").value;
        const newQuantity = Number($("edit-inventory-quantity").value);

        if (newType !== "in" && newType !== "out") {
            showToast("입출고 유형을 확인해 주세요.", "error");
            return;
        }

        if (!Number.isInteger(newQuantity) || newQuantity <= 0) {
            showToast("수량은 1 이상의 정수로 입력해 주세요.", "error");
            return;
        }

        const previousProducts = JSON.parse(JSON.stringify(products));
        const previousInventory = JSON.parse(JSON.stringify(inventoryHistory));

        history.type = newType;
        history.quantity = newQuantity;
        history.memo = $("edit-inventory-memo").value.trim().slice(0, 200);

        if (!recalculateProductStocks()) {
            products = previousProducts;
            inventoryHistory = previousInventory;

            showToast("이렇게 수정하면 재고가 음수가 되어 변경할 수 없습니다.", "error");

            return;
        }

        if (!saveAllData()) {
            products = previousProducts;
            inventoryHistory = previousInventory;

            return;
        }

        modal?.classList.remove("show");
        editingHistoryId = null;

        renderProducts();
        renderInventoryHistory();

        showToast("입출고 기록이 수정되었습니다. · 저장 상태를 확인해 주세요.");
    });
}

function editInventoryHistory(historyId) {
    const history = inventoryHistory.find(item => item.id === historyId);

    if (!history) {
        showToast("수정할 입출고 기록을 찾을 수 없습니다.", "error");
        return;
    }

    editingHistoryId = historyId;

    $("edit-inventory-type").value = history.type;
    $("edit-inventory-quantity").value = history.quantity;
    $("edit-inventory-memo").value = typeof history.memo === "string" ? history.memo : "";

    $("inventory-edit-modal")?.classList.add("show");
}

// ========================================
// 재고 기록 삭제
// ========================================

async function deleteInventoryHistory(historyId) {
    const index = inventoryHistory.findIndex(history => {
        return history.id === historyId;
    });

    if (index === -1) {
        showToast("삭제할 입출고 기록을 찾을 수 없습니다.", "error");
        return;
    }

    if (!await daxenConfirm("이 입출고 기록을 삭제할까요?\n삭제하면 재고가 다시 계산됩니다.")) {
        return;
    }

    if (inventoryHistory[index]?.id !== historyId) return;
    const previousProducts = JSON.parse(JSON.stringify(products));
    const previousHistory = JSON.parse(JSON.stringify(inventoryHistory));

    inventoryHistory.splice(index, 1);

    if (!recalculateProductStocks()) {
        products = previousProducts;
        inventoryHistory = previousHistory;

        showToast("기록을 삭제할 수 없습니다.", "error");

        return;
    }

    if (!saveAllData()) {
        products = previousProducts;
        inventoryHistory = previousHistory;

        return;
    }

    renderProducts();
    renderInventoryHistory();

    showToast("입출고 기록이 삭제되었습니다. · 저장 상태를 확인해 주세요.");
}

// ========================================
// 재고 기록 화면
// ========================================

function renderInventoryHistory() {
    const historyList = $("inventory-history");

    if (!historyList) return;

    historyList.innerHTML = "";

    const sortedHistory = [...inventoryHistory.filter(h => h.productId === detailProductId),...salesHistory.filter(s=>s.productId===detailProductId).flatMap(s=>returnSummary(s).entries.filter(r=>r.restock).map(r=>({...r,type:"in",returnSale:s})))].sort((a, b) => {
        return Number(b.createdAt) - Number(a.createdAt);
    });

    if (sortedHistory.length === 0) {
        historyList.innerHTML = `
            <tr>
                <td colspan="5">아직 입출고 기록이 없습니다.</td>
            </tr>
        `;

        return;
    }

    sortedHistory.forEach(history => {
        const row = document.createElement("tr");

        const typeText = history.returnSale?"반품 복구":history.type === "in" ? "입고" : "출고";
        const typeClass = history.type === "in" ? "in" : "out";

        const dateText = history.date || new Date(
            Number(history.createdAt)
        ).toLocaleString("ko-KR");

        row.innerHTML = `
            <td>${escapeHTML(dateText)}</td>



            <td>
                <span class="history-type ${typeClass}">
                    ${typeText}
                </span>
                ${typeof history.memo === "string" && history.memo.trim() ? `<div class="inventory-record-memo">${escapeHTML(history.memo)}</div>` : ""}
            </td>

            <td>${Number(history.quantity)}개</td>

            <td>${Number(history.stockAfter ?? 0)}개</td>

            <td>
                <button
                    class="inventory-edit-button history-edit-button"
                    data-id="${escapeHTML(history.id)}"
                >수정</button>

                <button
                    class="inventory-delete-button history-delete-button"
                    data-id="${escapeHTML(history.id)}"
                >삭제</button>
            </td>
        `;

        if(history.returnSale){const cell=row.cells[4];cell.replaceChildren(action("반품 내역 보기",()=>document.querySelector('[data-detail-tab="sales"]').click(),"return-action"));}
        historyList.appendChild(row);
    });
}

// ========================================
// 판매 관리 이벤트
// ========================================

function setupSalesEvents() {
    const form = $("sales-form");
    const productSelect = $("sales-product");
    const quantityInput = $("sales-quantity");
    const priceInput = $("sales-price");
    const historyList = $("sales-history");

    document.querySelectorAll("[data-sales-unit]").forEach(button => button.addEventListener("click", () => {
        salesUnit = Number(button.dataset.salesUnit);
        document.querySelectorAll("[data-sales-unit]").forEach(b => b.setAttribute("aria-pressed", String(b === button)));
        updateSalesTotal();
    }));
    for (const [id, direction] of [["sales-minus", -1], ["sales-plus", 1]]) {
        $(id)?.addEventListener("click", () => {
            const product = products.find(p => p.id === productSelect.value && isActiveProduct(p));
            const next = Number(quantityInput.value) + direction * salesUnit;
            if (product && Number.isSafeInteger(next) && next >= 1 && next <= product.stock) quantityInput.value = next;
            updateSalesTotal();
        });
    }
    productSelect?.addEventListener("change", updateSalesPrice);
    quantityInput?.addEventListener("input", updateSalesTotal);
    priceInput?.addEventListener("input", updateSalesTotal);

    form?.addEventListener("submit", async event => {
        event.preventDefault();
        event.stopPropagation();
        const button=$("sales-commit");if(button.dataset.savePending==="true")return;
        const identity=storageMode+":"+String(currentUser?.id||"");

        const productId = $("sales-product").value;
        if (productId !== detailProductId || $("inventory-section").hidden) return;
        const quantity = Number($("sales-quantity").value);
        const salePrice = Number($("sales-price").value);

        const product = products.find(item => item.id === productId && isActiveProduct(item));

        if (!product) {
            showToast("상품을 선택해 주세요.", "error");
            return;
        }

        if (!Number.isSafeInteger(quantity) || quantity <= 0) {
            showToast("판매 수량은 1 이상의 정수로 입력해 주세요.", "error");
            return;
        }

        if (priceInput.value === "" || !Number.isFinite(salePrice) || salePrice < 0 || !Number.isFinite(quantity * salePrice)) {
            showToast("판매 가격을 올바르게 입력해 주세요.", "error");
            return;
        }

        if (product.stock < quantity) {
            showToast("현재 재고가 부족합니다.", "error");
            return;
        }

        const sale = {
            id: createId(),
            productId: product.id,
            productName: product.name,
            quantity,
            salePrice,
            total: quantity * salePrice,
            memo: $("sales-memo").value.trim().slice(0, 200),
            costSnapshot: product.cost,
            createdAt: Date.now(),
            date: new Date().toLocaleString("ko-KR")
        };

        salesHistory.push(sale);

        if (!recalculateProductStocks()) {
            salesHistory.pop();
            recalculateProductStocks();

            showToast("재고를 계산할 수 없습니다. 입력 내용을 확인해 주세요.", "error");

            return;
        }

        if (!saveAllData()) {
            salesHistory.pop();
            recalculateProductStocks();

            return;
        }

        button.dataset.savePending="true";button.disabled=true;
        form.reset();

        renderProducts();
        renderSalesHistory();

        try{await confirmOperationFeedback(button,"판매가 등록되었습니다!",identity)}
        finally{delete button.dataset.savePending;updateSalesTotal()}
    });

    historyList?.addEventListener("click", event => {
        const editButton = event.target.closest(".sales-edit-button");
        const deleteButton = event.target.closest(".sales-delete-button");

        if (editButton) {
            editSale(editButton.dataset.id);
        }

        if (deleteButton) {
            deleteSale(deleteButton.dataset.id);
        }
    });
}

// ========================================
// 판매 기록 화면
// ========================================

function renderSalesHistory() {
    const historyList = $("sales-history");

    if (!historyList) return;

    historyList.innerHTML = "";

    const now=Date.now(),day=window.DaxenAnalytics.dailyRanges(now).start;
    const range=$("sale-history-period")?.value||"today";
    const rawDay=$("sale-history-day")?.value;
    const storedDay=rawDay?Number(rawDay):NaN;
    const from=new Date(range==="day"&&Number.isFinite(storedDay)&&storedDay<=day?storedDay:day);
    from.setHours(0,0,0,0);
    const anchor=+from, daily=range==="day"||range==="today";
    const nextDay=new Date(anchor);nextDay.setDate(nextDay.getDate()+1);
    const cutoff=daily?Math.min(now,+nextDay-1):now;
    const statsStart=daily?anchor:day,statsEnd=daily?cutoff:now;
    const events=financialEvents().filter(e=>+e.createdAt>=statsStart&&+e.createdAt<=statsEnd);
    const put=(id,value)=>{const el=$(id);if(el)el.textContent=value;};
    const dateLabel=from.toLocaleDateString("ko-KR",{year:"numeric",month:"2-digit",day:"2-digit"});
    const scopeLabel=daily&&anchor!==day?"선택일":"오늘";
    put("sale-revenue-title",scopeLabel+" 순매출");
    put("sale-qty-title",scopeLabel+" 판매량");
    put("sale-refund-title",scopeLabel+" 환불액");
    put("sale-page-revenue",formatMoney(events.reduce((a,e)=>a+e.revenue,0)));
    put("sale-page-qty",events.filter(e=>e.kind==="sale").reduce((a,e)=>a+e.quantity,0)+"개");
    put("sale-page-refund",formatMoney(events.filter(e=>e.kind==="return").reduce((a,e)=>a+e.refund,0)));
    put("sale-day-label",dateLabel);
    const nextButton=$("sale-day-next");if(nextButton)nextButton.disabled=anchor>=day;
    const term=String($("sale-history-find")?.value||"").toLowerCase().replace(/\s/g,"");
    put("sale-period-label",({today:"오늘 판매",day:"선택 날짜","7":"최근 7일","30":"최근 30일",all:"전체 기간"})[range]||"오늘 판매");
    $("sale-period-picker")?.querySelectorAll?.("[data-sale-range]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.saleRange===range)));
    if(range==="7"||range==="30")from.setDate(from.getDate()-Number(range)+1);
    const sortedHistory = joinedSales().filter(s=>(range==="all"||(+s.createdAt>=+from&&+s.createdAt<=cutoff))&&
        (!term||String((s.productName||"")+" "+(s.memo||"")).toLowerCase().replace(/\s/g,"").includes(term))).sort((a,b)=>Number(b.createdAt)-Number(a.createdAt));

    put("sales-result-count",sortedHistory.length.toLocaleString("ko-KR")+"건");
    if (sortedHistory.length === 0) {
        historyList.innerHTML = '<tr class="sale-empty-row"><td colspan="6"><strong>'+(!term&&daily?(anchor===day?"오늘":"선택한 날짜에")+" 판매 기록이 없습니다.":joinedSales().length?"조건에 맞는 판매 기록이 없습니다.":"아직 판매 기록이 없습니다.")+'</strong>'+(!term&&daily?'<small>화살표 또는 기간 선택으로 다른 날짜를 확인하세요.</small>':"")+'</td></tr>';
        return;
    }

    sortedHistory.forEach(sale => {
        const row = document.createElement("tr");

        const dateText = sale.date || new Date(
            Number(sale.createdAt)
        ).toLocaleString("ko-KR");

        const dateParts=String(dateText).match(/^(.*?)\s+((?:오전|오후)\s+.*|\d{1,2}:\d{2}(?::\d{2})?)$/);
        const shownDate=escapeHTML(dateParts?dateParts[1]:dateText);
        const shownTime=dateParts?`<small class="sale-time">${escapeHTML(dateParts[2])}</small>`:"";

        row.innerHTML = `
            <td><span class="sale-date">${shownDate}</span>${shownTime}</td>

            <td><span class="sale-name">${escapeHTML(sale.productName || "삭제된 상품")}</span>${sale.memo ? `<div class="inventory-record-memo">${escapeHTML(String(sale.memo))}</div>` : ""}</td>

            <td>${Number(sale.quantity)}개</td>

            <td>${formatMoney(sale.salePrice)}</td>

            <td>${formatMoney(sale.quantity * sale.salePrice)}</td>

            <td>
                <div class="history-action-buttons">
                    <button
                        class="sales-edit-button"
                        data-id="${escapeHTML(sale.id)}"
                    >수정</button>

                    <button
                        class="sales-delete-button"
                        data-id="${escapeHTML(sale.id)}"
                    >삭제</button>
                </div>
            </td>
        `;

        row.cells[1].append(dxaiNode("small",sale.costSnapshot==null?"원가 미기록":"판매 당시 원가 "+formatMoney(sale.costSnapshot)+" / 개","cost17"));
        decorateSaleRow(row,sale,4);
        row.cells[1].prepend(dxaiNode("small",sale.auto?"자동":"수동",sale.auto?"dxAuto":"dxManual"));
        if(sale.auto)row.cells[5].replaceChildren(action("주문 보기",()=>showWorkspacePage("shop-section"),"dxLink"));
        historyList.appendChild(row);
    });
}

// ========================================
// 판매 기록 수정
// ========================================

async function editSale(saleId) {
    const sale = salesHistory.find(item => item.id === saleId);

    if (!sale) {
        showToast("수정할 판매 기록을 찾을 수 없습니다.", "error");
        return;
    }

    if(returnSummary(sale).quantity)return showToast("반품 기록이 연결되어 있어 수정할 수 없습니다. 반품 기록을 먼저 확인하세요.","error");
    const values = await daxenFields("판매 기록 수정", "판매 수량과 개당 판매 가격을 수정하세요.", [
        {label:"판매 수량", type:"number", value:sale.quantity, min:1, step:1},
        {label:"판매 단가 (원)", type:"number", value:sale.salePrice, min:0, step:"any"},
        {label:"메모 (선택 사항)", type:"text", value:sale.memo || "", required:false, maxLength:200}
    ]);
    if (!values || !salesHistory.includes(sale) || returnSummary(sale).quantity) return;
    const newQuantity = Number(values[0]);
    const newSalePrice = Number(values[1]);
    const newMemo = values[2].trim().slice(0,200);
    if (!Number.isInteger(newQuantity) || newQuantity <= 0 || !Number.isFinite(newSalePrice) || newSalePrice < 0 || !Number.isFinite(newQuantity * newSalePrice)) {
        showToast("수량과 판매 가격을 확인해 주세요.", "error"); return;
    }

    if (
        newQuantity === Number(sale.quantity) &&
        newSalePrice === Number(sale.salePrice) && newMemo === (sale.memo || "")
    ) {
        showToast("변경된 내용이 없습니다.", "error");
        return;
    }

    const previousProducts = JSON.parse(JSON.stringify(products));
    const previousSales = JSON.parse(JSON.stringify(salesHistory));

    sale.quantity = newQuantity;
    sale.salePrice = newSalePrice;
    sale.memo = newMemo;
    sale.total = newQuantity * newSalePrice;

    if (!recalculateProductStocks()) {
        products = previousProducts;
        salesHistory = previousSales;

        showToast("수정할 수 없습니다. 변경 후 재고가 음수가 됩니다.", "error");

        return;
    }

    if (!saveAllData()) {
        products = previousProducts;
        salesHistory = previousSales;

        return;
    }

    renderProducts();
    renderSalesHistory();

    showToast("판매 기록이 수정되었습니다. · 저장 상태를 확인해 주세요.");
}

// ========================================
// 판매 기록 삭제
// ========================================

async function deleteSale(saleId) {
    const index = salesHistory.findIndex(sale => sale.id === saleId);

    if (index === -1) {
        showToast("삭제할 판매 기록을 찾을 수 없습니다.", "error");
        return;
    }

    if(returnSummary(salesHistory[index]).quantity)return showToast("반품 기록이 연결된 판매는 삭제할 수 없습니다.","error");
    if (!await daxenConfirm(
        "이 판매 기록을 삭제할까요?\n삭제하면 해당 상품의 재고가 복구됩니다."
    )) {
        return;
    }

    if (salesHistory[index]?.id !== saleId || returnSummary(salesHistory[index]).quantity) return;
    const previousProducts = JSON.parse(JSON.stringify(products));
    const previousSales = JSON.parse(JSON.stringify(salesHistory));

    salesHistory.splice(index, 1);

    if (!recalculateProductStocks()) {
        products = previousProducts;
        salesHistory = previousSales;

        showToast("판매 기록을 삭제할 수 없습니다.", "error");

        return;
    }

    if (!saveAllData()) {
        products = previousProducts;
        salesHistory = previousSales;

        return;
    }

    renderProducts();
    renderSalesHistory();

    showToast("판매 기록이 삭제되었습니다. 재고가 복구되었습니다! · 저장 상태를 확인해 주세요.");
}

// ========================================
// 재고 관리 화면으로 이동
// ========================================

function goToInventory(product) {
    if(product?.auto)return showWorkspacePage("shop-section");
    if (!product || !products.some(p=>p.id===product.id)) return;
    detailProductId = product.id;
    $("sales-form").reset();
    chooseOperation("stock");
    document.querySelector('[data-detail-tab="inventory"]')?.click();
    $("inventory-form").reset();
    resetStockAdjustment();
    showWorkspacePage("inventory-section");
    refreshProductDetail();
    renderInventoryHistory();
}
function refreshProductDetail() {
    const product=products.find(p=>p.id===detailProductId);
    if (!product) { if (!$ ("inventory-section").hidden) showWorkspacePage("product-section"); detailProductId=null; $("detail-sales").replaceChildren(); return; }
    const active=isActiveProduct(product);
    drawProduct(product);
    suite.family(product);
    $("detail-name").textContent=product.name;
    $("detail-status").textContent=active?"판매 중":"판매 종료";
    $("detail-archived").hidden=active;
    $("detail-operation-card").hidden=!active;
    $("detail-workspace").classList.toggle("archive-layout",!active);
    $("inventory-form").hidden=!active;
    $("sales-form").hidden=!active;
    $("sales-product").value=active?product.id:"";
    updateSalesPrice();
    syncSalesPicker();
    $("inventory-product").value=active?product.id:"";
    updateStockAdjustment();
    const records=salesHistory.filter(s=>s.productId===product.id).sort((a,b)=>Number(b.createdAt)-Number(a.createdAt));
    const netRecords=financialEvents().filter(e=>e.productId===product.id);
    const summary=$("detail-summary"); summary.replaceChildren();
    for(const [label,value] of [["현재 재고",product.stock+"개"],["판매 가격",formatMoney(product.price)],["원가",formatMoney(product.cost)],["순판매량",netRecords.reduce((a,s)=>a+s.quantity,0)+"개"],["누적 매출",formatMoney(netRecords.reduce((a,s)=>a+s.revenue,0))]]) {const card=document.createElement("div"); const caption=document.createElement("small");caption.textContent=label;const strong=document.createElement("strong");strong.textContent=value;card.append(caption,strong);summary.append(card);}
    const list=$("detail-sales");list.replaceChildren();
    for(const sale of records){const row=list.insertRow();for(const value of [sale.date||new Date(Number(sale.createdAt)).toLocaleString("ko-KR"),sale.quantity+"개",formatMoney(sale.salePrice),formatMoney(sale.quantity*sale.salePrice)])row.insertCell().textContent=value;if(sale.memo){const memo=document.createElement("div");memo.className="inventory-record-memo";memo.textContent=sale.memo;row.cells[0].append(memo);}const cell=row.insertCell(),actions=document.createElement("div");actions.className="history-action-buttons";cell.append(actions);for(const [label,fn] of [["수정",editSale],["삭제",deleteSale]]){const b=document.createElement("button");b.type="button";b.className=label==="수정"?"sales-edit-button":"sales-delete-button";b.textContent=label;b.onclick=()=>fn(sale.id);actions.append(b);}decorateSaleRow(row,sale,3);}
    if(!records.length){const cell=list.insertRow().insertCell();cell.colSpan=5;cell.textContent="판매 기록이 없습니다.";}
}

// ========================================
// DAXEN 모드, 설정, 데이터 내보내기
// ========================================

function showToast(message, type = "success") {
    let toast = $("daxen-toast");
    if (!toast) {
        toast = document.createElement("div");
        toast.id = "daxen-toast";
        toast.setAttribute("role", "status");
        document.body.appendChild(toast);
    }
    toast.textContent = message;
    toast.className = `daxen-toast ${type} show`;
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => toast.classList.remove("show"), 3000);
}

function openModal(id) {
    const modal = $(id);
    if (!modal) return;
    modal.classList.add("is-open");
    modal.setAttribute("aria-hidden", "false");
}

function closeModal(id) {
    const modal = $(id);
    if (!modal) return;
    modal.classList.remove("is-open");
    modal.setAttribute("aria-hidden", "true");
}

function hasSeenPlanPicker() {
    try { return !!currentUser?.id && localStorage.getItem(`daxenPlanSeen:${currentUser.id}`) === "1"; }
    catch { return false; }
}
function rememberPlanPicker() {
    try { if (currentUser?.id) localStorage.setItem(`daxenPlanSeen:${currentUser.id}`, "1"); }
    catch { /* Browser storage unavailable */ }
}
function openModePicker(force = false) {
    if (!currentUser && storageMode !== "guest") return;
    suite.planCards();
}

const MODE_DETAILS = {
    pro: {
        eyebrow: "FOR INDIVIDUAL SELLERS",
        title: "DAXEN PRO",
        description: "개인 판매자와 소규모 온라인 쇼핑몰이 운영 데이터를 더 깊게 분석하고 반복 업무를 효율화하도록 설계하는 모드입니다. 구독 가격은 출시 전 확정해 안내합니다.",
        features: ["30일·90일·전체 기간 매출 분석", "상품별 매출 및 수익 분석", "고급 재고 알림과 운영 리포트", "반복 업무 자동화 기능"]
    },
    business: {
        eyebrow: "FOR GROWING TEAMS",
        title: "DAXEN BUSINESS",
        description: "팀원과 함께 사업체를 운영하고 여러 사용자의 작업과 데이터를 한곳에서 관리하도록 설계하는 모드입니다. 구독 가격은 출시 전 확정해 안내합니다.",
        features: ["팀원 초대 및 역할별 권한 관리", "사업체 단위 데이터 공유", "통합 대시보드와 운영 리포트", "여러 사용자 작업 및 관리 기능"]
    }
};

function openModeDetails(mode) {
    const detail = MODE_DETAILS[mode];
    if (!detail) return;
    pendingMode = mode;
    $("mode-detail-eyebrow").textContent = detail.eyebrow;
    $("mode-detail-title").textContent = detail.title;
    $("mode-detail-description").textContent = detail.description;
    $("mode-detail-features").innerHTML = detail.features.map(item => `<li>${escapeHTML(item)}</li>`).join("");
    closeModal("mode-picker-modal");
    openModal("mode-detail-modal");
}

function updatePlanUI() {
    const modeText = currentMode === "business" ? "BUSINESS" : currentMode === "pro" ? "PRO" : "FREE";
    const planText = subscriptionPlan === "business" ? "BUSINESS PLAN" : subscriptionPlan === "pro" ? "PRO PLAN" : "FREE PLAN";
    const profileLabel = $("profile-plan-label");
    if (profileLabel) profileLabel.textContent = $("sxDev")&&!$("sxDev").hidden ? $("sxPlan").value+" · 미리보기" : planText;
    const settingsMode = $("settings-mode-label");
    if(settingsMode){
        const tier=$("sxDev").hidden?subscriptionPlan.toUpperCase():$("sxPlan").value;
        settingsMode.textContent=tier+" · 월 "+({FREE:"0",PRO:"9,900",BUSINESS:"29,900"}[tier])+"원 (예상)"+($("sxDev").hidden?"":" · 미리보기");
    }
    const email = $("settings-email");
    if (email) email.textContent = currentUser?.email || "무료체험 · 계정 연결 전";
    const status = $("account-status");
    if (!DAXEN_READONLY && $("sxDev").hidden && status && storageMode === "cloud" && (currentMode === "pro" || currentMode === "business") && subscriptionPlan !== currentMode) {
        status.textContent = `● ${modeText} 모드 · FREE 기능 사용 중`;
    }
}

function setupDaxenControls() {
    document.querySelectorAll(".mode-detail-button").forEach(button => {
        button.addEventListener("click", () => openModeDetails(button.dataset.mode));
    });
    $("close-mode-picker")?.addEventListener("click", () => {
        rememberPlanPicker();
        closeModal("mode-picker-modal");
    });
    $("close-mode-detail")?.addEventListener("click", () => {
        closeModal("mode-detail-modal");
        openModePicker(true);
    });
    $("back-to-mode-picker")?.addEventListener("click", () => {
        closeModal("mode-detail-modal");
        openModePicker(true);
    });
    $("continue-free")?.addEventListener("click", async () => {
        // FREE is already available; do not write subscription entitlements.
        rememberPlanPicker();
        currentMode = "free";
        closeModal("mode-picker-modal");
        updatePlanUI();
    });
    $("select-mode")?.addEventListener("click", async () => {
        const saved = await saveSelectedMode(pendingMode);
        closeModal("mode-detail-modal");
        closeModal("mode-picker-modal");
        if (subscriptionPlan !== pendingMode) {
            showToast(`${pendingMode.toUpperCase()} 모드를 선택했습니다. 현재는 FREE 기능으로 이용할 수 있습니다.`);
        } else {
            showToast(`${pendingMode.toUpperCase()} 모드가 선택되었습니다.`);
        }
        updatePlanUI();
    });

    $("open-settings")?.addEventListener("click", () => {
        updatePlanUI();
        openModal("settings-modal");
    });
    $("close-settings")?.addEventListener("click", () => closeModal("settings-modal"));
    $("change-mode")?.addEventListener("click", () => {
        closeModal("settings-modal");
        openModePicker(true);
    });

    ["mode-picker-modal", "mode-detail-modal", "settings-modal"].forEach(id => {
        $(id)?.addEventListener("click", event => {
            if (event.target === $(id) && id !== "mode-picker-modal") closeModal(id);
        });
    });

    $("change-password-form")?.addEventListener("submit", async event => {
        event.preventDefault();
        if (DAXEN_LOCAL) return showToast("테스트 계정의 비밀번호 변경은 Supabase에서 관리해주세요.","error");
        if (!currentUser) return showToast("비밀번호 변경은 로그인한 계정에서만 사용할 수 있습니다.", "error");
        const password = $("new-password").value;
        const confirmPassword = $("confirm-new-password").value;
        if (password.length < 12) return showToast("비밀번호는 12자 이상이어야 합니다.", "error");
        if (password !== confirmPassword) return showToast("새 비밀번호가 서로 일치하지 않습니다.", "error");
        const { error } = await supabaseClient.auth.updateUser({ password });
        if (error) return showToast(error.message || "비밀번호 변경에 실패했습니다.", "error");
        $("change-password-form").reset();
        showToast("비밀번호가 변경되었습니다.", "success");
    });

    $("password-reset-form")?.addEventListener("submit", async event => {
        event.preventDefault();
        if (DAXEN_LOCAL) return showToast("미리보기에서는 비밀번호를 변경하지 않습니다.","error");
        const password = $("reset-new-password").value;
        const confirmPassword = $("reset-confirm-password").value;
        if (password.length < 12) return showToast("비밀번호는 12자 이상이어야 합니다.", "error");
        if (password !== confirmPassword) return showToast("비밀번호가 서로 일치하지 않습니다.", "error");
        const { error } = await supabaseClient.auth.updateUser({ password });
        if (error) return showToast(error.message || "비밀번호 재설정에 실패했습니다.", "error");
        closeModal("password-reset-modal");
        $("password-reset-form").reset();
        await daxenNotice("새 비밀번호가 저장되었습니다. 다시 로그인해 주세요.");
        await supabaseClient.auth.signOut();
        window.location.reload();
    });

    $("delete-account")?.addEventListener("click", async () => {
        if (DAXEN_LOCAL) return showToast("테스트 계정 삭제는 Supabase에서 관리해주세요.","error");
        if (!currentUser) return showToast("계정에 로그인한 상태에서만 삭제할 수 있습니다.", "error");
        const confirmation = (await daxenFields("계정 삭제", "계정 삭제는 되돌릴 수 없습니다. 계속하려면 DELETE를 입력하세요.", [{label:"DELETE 입력", type:"text", value:""}], true))?.[0];
        if (confirmation !== "DELETE") return;
        const { data, error } = await supabaseClient.functions.invoke("delete-account", { body: { confirm: "DELETE" } });
        if (error || data?.error) {
            console.error(error || data?.error);
            return showToast("계정 삭제에 실패했습니다. Edge Function과 서버 설정을 확인해 주세요.", "error");
        }
        clearGuestData();
        currentUser = null;
        storageMode = "locked";
        closeModal("settings-modal");
        await supabaseClient.auth.signOut();
        window.location.reload();
    });

    $("export-csv")?.addEventListener("click", exportAllCSV);
    $("export-excel")?.addEventListener("click", exportAllExcel);
}

function downloadBlob(filename, blob) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function csvEscape(value) {
    const raw = String(value ?? "");
    const text = typeof value==="string" && /^[\s]*[=+@-]/.test(raw) ? "'"+raw : raw;
    return `"${text.replace(/"/g, '""')}"`;
}

function exportAllCSV() {
    const datasets = [
        { name: "products", rows: products.map(p => ({ 상품명:p.name, SKU:p.sku || "", 판매가:p.price, 원가:p.cost, 현재재고:p.stock, 기본재고:p.baseStock, 판매상태:isActiveProduct(p)?"판매 중":"판매 종료" })) },
        { name: "inventory", rows: inventoryHistory.map(h => ({ 날짜:h.date || new Date(Number(h.createdAt)).toLocaleString("ko-KR"), 상품명:h.productName, 유형:h.type === "in" ? "입고" : "출고", 수량:h.quantity, 변경후재고:h.stockAfter ?? "", 메모:h.memo || "" })) },
        { name: "sales", rows: salesHistory.map(s => ({ 판매ID:s.id, 날짜:s.date || new Date(Number(s.createdAt)).toLocaleString("ko-KR"), 상품명:s.productName, 판매수량:s.quantity, 판매단가:s.salePrice, 총매출:Number(s.quantity) * Number(s.salePrice), 반품수량:returnSummary(s).quantity, 환불액:returnSummary(s).refund, 순매출:Number(s.quantity)*Number(s.salePrice)-returnSummary(s).refund, 원가:s.costSnapshot ?? "", 메모:s.memo || "" })) }
    ];
    datasets.push({name:"returns",rows:returnExportRows()});
    const stamp = new Date().toISOString().slice(0,10);
    datasets.forEach(dataset => {
        const headers = dataset.rows.length ? Object.keys(dataset.rows[0]) : (dataset.name === "returns" ? ["판매ID","반품ID","상품명","판매일","반품일","반품수량","환불액","정상재고복구","메모"] : dataset.name === "products" ? ["상품명","SKU","판매가","원가","현재재고","기본재고"] : dataset.name === "inventory" ? ["날짜","상품명","유형","수량","변경후재고","메모"] : ["날짜","상품명","판매수량","판매단가","총매출","원가"]);
        const csv = [headers.map(csvEscape).join(","), ...dataset.rows.map(row => headers.map(key => csvEscape(row[key])).join(","))].join("\r\n");
        downloadBlob(`DAXEN_${dataset.name}_${stamp}.csv`, new Blob(["\uFEFF", csv], { type:"text/csv;charset=utf-8" }));
    });
    showToast("상품·재고·판매 CSV 파일을 내보냈습니다.");
}

function exportAllExcel() {
    if (!window.XLSX) return showToast("Excel 내보내기 라이브러리를 불러오지 못했습니다. 인터넷 연결을 확인해 주세요.", "error");
    const workbook = XLSX.utils.book_new();
    const sheets = [
        ["상품", products.map(p => ({ 상품명:p.name, SKU:p.sku || "", 판매가:p.price, 원가:p.cost, 현재재고:p.stock, 기본재고:p.baseStock, 판매상태:isActiveProduct(p)?"판매 중":"판매 종료" }))],
        ["재고기록", inventoryHistory.map(h => ({ 날짜:h.date || new Date(Number(h.createdAt)).toLocaleString("ko-KR"), 상품명:h.productName, 유형:h.type === "in" ? "입고" : "출고", 수량:h.quantity, 변경후재고:h.stockAfter ?? "", 메모:h.memo || "" }))],
        ["판매기록", salesHistory.map(s => ({ 판매ID:s.id, 날짜:s.date || new Date(Number(s.createdAt)).toLocaleString("ko-KR"), 상품명:s.productName, 판매수량:s.quantity, 판매단가:s.salePrice, 총매출:Number(s.quantity) * Number(s.salePrice), 반품수량:returnSummary(s).quantity, 환불액:returnSummary(s).refund, 순매출:Number(s.quantity)*Number(s.salePrice)-returnSummary(s).refund, 원가:s.costSnapshot ?? "", 메모:s.memo || "" }))]
    ];
    sheets.push(["반품기록",returnExportRows()]);
    sheets.forEach(([name, rows]) => {
        const sheet = XLSX.utils.json_to_sheet(rows);
        XLSX.utils.book_append_sheet(workbook, sheet, name);
    });
    XLSX.writeFile(workbook, `DAXEN_데이터_${new Date().toISOString().slice(0,10)}.xlsx`);
    showToast("Excel 파일을 내보냈습니다.");
}

function renderSalesChart(){suite.overview()}
// ========================================
// DAXEN 초기화
// ========================================

const DAXEN_THEME_KEY = "daxenTheme";

function applyTheme(theme) {
    const selectedTheme = theme === "dark" ? "dark" : "light";

    document.documentElement.setAttribute("data-theme", selectedTheme);
    document.querySelector('meta[name="theme-color"]')
        ?.setAttribute(
            "content",
            selectedTheme === "dark" ? "#111111" : "#f5f6f8"
        );
}

function initializeTheme() {
    let savedTheme = "dark";

    try {
        savedTheme = localStorage.getItem(DAXEN_THEME_KEY) || "dark";
    } catch (error) {
        console.warn("테마 설정을 불러오지 못했습니다.", error);
    }

    applyTheme(savedTheme);

}
 
function setThemePreference(theme) {
    const selectedTheme = theme === "dark" ? "dark" : "light";
    applyTheme(selectedTheme);
    try {
        localStorage.setItem(DAXEN_THEME_KEY, selectedTheme);
    } catch (error) {
        console.warn("테마 설정을 저장하지 못했습니다.", error);
    }
}

function initializeApp() {
    if (appInitialized) {
        detailProductId=null;
        showWorkspacePage("dashboard-section");
        renderProducts();
        renderInventoryHistory();
        renderSalesHistory();
        updateDashboard();

        return;
    }

    appInitialized = true;

    initializeTheme();
    
    if (storageMode === "guest") {
        migrateExistingData(false);
        if (recalculateProductStocks()) saveAllData();
    }

    setupUnified();

    setupNavigation();
    setupDashboardWorkspace();
    try {
        setupDaxenAI();
    } catch (error) {
        console.error("DAXEN AI 기능 초기화 실패:", error);
    }
    document.querySelectorAll('[data-detail-tab]').forEach(b=>b.addEventListener('click',()=>{document.querySelectorAll('[data-detail-tab]').forEach(t=>t.setAttribute('aria-pressed',String(t===b))); $("detail-inventory-pane").hidden=b.dataset.detailTab!=="inventory"; $("detail-sales-pane").hidden=b.dataset.detailTab!=="sales";}));
    setupStockAdjustment();
    $("detail-back").addEventListener("click",()=>showWorkspacePage("product-section"));
    setupProductEvents();
    setupInventoryEvents();
    setupSalesEvents();

    $("all-sales-back").onclick=()=>showWorkspacePage("product-section");
    $("sale-history-find").oninput=renderSalesHistory;
    const periodPicker=$("sale-period-picker"),periodSummary=periodPicker.querySelector("summary");
    $("sale-history-period").onchange=renderSalesHistory;
    const selectSalesDay=shift=>{
        const today=window.DaxenAnalytics.dailyRanges(Date.now()).start;
        const range=$("sale-history-period").value,raw=$("sale-history-day").value;
        const previous=range==="day"&&raw&&Number.isFinite(Number(raw))?Number(raw):today;
        const date=new Date(shift===0?today:previous);
        date.setDate(date.getDate()+shift);
        const selected=Math.min(+date,today);
        $("sale-history-day").value=selected===today?"":String(selected);
        $("sale-history-period").value=selected===today?"today":"day";
        periodPicker.open=false;
        renderSalesHistory();
        const scroll=document.querySelector(".sales-record-scroll");if(scroll)scroll.scrollTop=0;
    };
    $("sale-day-prev").onclick=()=>selectSalesDay(-1);
    $("sale-day-next").onclick=()=>selectSalesDay(1);
    $("sale-day-today").onclick=()=>selectSalesDay(0);
    periodPicker.addEventListener("click",e=>{
        const button=e.target.closest("[data-sale-range]");
        if(!button)return;
        $("sale-history-period").value=button.dataset.saleRange;
        $("sale-history-day").value="";
        periodPicker.open=false;
        renderSalesHistory();
        const scroll=document.querySelector(".sales-record-scroll");if(scroll)scroll.scrollTop=0;
        periodSummary.focus();
    });
    periodPicker.addEventListener("keydown",e=>{if(e.key==="Escape"&&periodPicker.open){e.preventDefault();periodPicker.open=false;periodSummary.focus();}});
    document.addEventListener("click",e=>{if(periodPicker.open&&!periodPicker.contains(e.target))periodPicker.open=false;});
    document.querySelectorAll("[data-operation]").forEach(b=>b.onclick=()=>chooseOperation(b.dataset.operation));
    setupSalesPicker();

    renderProducts();
    renderInventoryHistory();
    renderSalesHistory();

    updateDashboard();

    console.log("DAXEN STARTER 버전이 실행되었습니다.");
}

// ========================================
// 앱 시작
// ========================================

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", restoreAuthSession);
} else {
    restoreAuthSession();
}
// Native dialog: scoped to product and history actions, no auth changes.
function daxenConfirm(message) {
    const dialog = $("dx-confirm");
    if (dialog.open) return Promise.resolve(false);
    $("dx-confirm-message").textContent = message;
    const danger = /삭제/.test(message);
    $("dx-confirm-title").textContent = danger ? "삭제 확인" : "작업 확인";
    $("dx-confirm-ok").textContent = danger ? "삭제" : "확인";
    $("dx-confirm-ok").classList.toggle("danger", danger);
    return new Promise(resolve => {
        dialog.returnValue = "cancel";
        dialog.addEventListener("close", () => resolve(dialog.returnValue === "ok"), {once:true});
        dialog.showModal();
    });
}

function daxenFields(title, message, fields, danger = false) {
    const dialog = $("dx-fields");
    if (dialog.open) return Promise.resolve(null);
    $("dx-fields-title").textContent = title;
    $("dx-fields-message").textContent = message;
    const area = $("dx-fields-inputs"); area.replaceChildren();
    const inputs = fields.map(field => {
        const label = document.createElement("label"); label.textContent = field.label;
        const input = document.createElement("input"); input.type = field.type; input.value = field.value; input.required = field.required !== false;
        if (field.maxLength !== undefined) input.maxLength = field.maxLength;
        if (field.min !== undefined) input.min = field.min;
        if (field.step !== undefined) input.step = field.step;
        label.appendChild(input); area.appendChild(label); return input;
    });
    const ok = $("dx-fields-ok"); ok.textContent = danger ? "계정 삭제" : "수정 저장"; ok.classList.toggle("danger", danger);
    return new Promise(resolve => {
        dialog.returnValue = "cancel";
        dialog.addEventListener("close", () => { const values = dialog.returnValue === "ok" ? inputs.map(i => i.value) : null; area.replaceChildren(); resolve(values); }, {once:true});
        dialog.showModal(); inputs[0]?.focus();
    });
}
function daxenNotice(message) {
    const dialog = $("dx-notice"); $("dx-notice-message").textContent = message;
    return new Promise(resolve => { dialog.addEventListener("close", resolve, {once:true}); dialog.showModal(); });
}

// Searchable sales product picker; native select remains the source of truth.
function syncSalesPicker() {
    const select = $("sales-product"), label = $("sales-picker-label");
    if (!select || !label) return;
    const product = products.find(p => p.id === select.value && isActiveProduct(p));
    label.textContent = product ? product.name : "상품을 선택하세요";
    if ($("sales-picker-dialog")?.open) renderSalesPicker();
}
function renderSalesPicker() {
    const query = $("sales-picker-search").value.trim().toLocaleLowerCase();
    const results = $("sales-picker-results"), empty = $("sales-picker-empty");
    const active = products.filter(isActiveProduct);
    const matches = active.filter(p => String(p.name).toLocaleLowerCase().includes(query));
    results.replaceChildren();
    empty.hidden = matches.length > 0;
    empty.textContent = active.length ? "검색 결과가 없습니다." : "판매 중인 상품이 없습니다. 상품 관리에서 등록해 주세요.";
    for (const product of matches) {
        const button = document.createElement("button");
        button.type = "button"; button.className = "sales-picker-option";
        const selected = $("sales-product").value === product.id;
        button.setAttribute("aria-pressed", String(selected));
        const info = document.createElement("span"), name = document.createElement("strong"), price = document.createElement("small"), stock = document.createElement("span");
        name.textContent = product.name; price.textContent = formatMoney(product.price);
        stock.className = "sales-picker-stock"; stock.textContent = product.stock > 0 ? `재고 ${product.stock}개` : "품절 · 0개";
        if (product.stock <= 0) stock.classList.add("is-empty");
        info.append(name, price); button.append(info, stock);
        button.addEventListener("click", () => {
            const select = $("sales-product");
            if (!Array.from(select.options).some(o => o.value === product.id)) return;
            select.value = product.id;
            select.dispatchEvent(new Event("change", {bubbles:true}));
            syncSalesPicker(); $("sales-picker-dialog").close();
        });
        results.append(button);
    }
}
function setupSalesPicker() {
    const select = $("sales-product"), picker = $("sales-picker"), dialog = $("sales-picker-dialog"), trigger = $("sales-picker-trigger"), search = $("sales-picker-search");
    if (!select || !picker || !dialog || !trigger || !search || typeof dialog.showModal !== "function") return;
    trigger.addEventListener("click", () => {
        if (dialog.open) return;
        search.value = ""; renderSalesPicker(); dialog.showModal(); trigger.setAttribute("aria-expanded", "true"); search.focus();
    });
    search.addEventListener("input", renderSalesPicker);
    $("sales-picker-close").addEventListener("click", () => dialog.close());
    dialog.addEventListener("click", e => { if (e.target === dialog) { const r = dialog.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close(); } });
    dialog.addEventListener("close", () => { trigger.setAttribute("aria-expanded", "false"); trigger.focus(); });
    select.addEventListener("change", syncSalesPicker);
    select.required = false; select.hidden = true; picker.hidden = false;
    syncSalesPicker();
}


// DAXEN AI workspace — read-only, deterministic analytics. No external AI service.
const dxaiDefaults = {brief:['weekRevenue','weekProfit','weekMargin','low'],personal:['today','allRevenue','allProfit','quantity','margin','turnover','refunds','returned']};
const dxaiGrades = {excellent:['우수 상품','green'],potential:['잠재력 상품','blue'],risk:['위험 상품','amber'],weak:['부진 상품','red'],stagnant:['장기 미판매 점검','red'],unknown:['평가 보류','neutral'],archived:['판매 종료','neutral']};
let reportDate=null;
function reportScope(){return window.DaxenAnalytics.dateScope(reportDate);}
function syncReportDates(){
    const scope=reportScope(),today=window.DaxenAnalytics.dateKey();
    for(const id of ['dash','ai']){
        const input=$(id+'-dateinput');if(!input)continue;
        input.max=today;input.value=scope.key;
        $(id+'-prev').disabled=scope.key==='1900-01-01';
        $(id+'-next').disabled=!scope.historical;$(id+'-today').disabled=!scope.historical;
        $(id+'-datestatus').textContent=scope.historical?'보존된 판매 기록 · 해당 날짜 마감 기준':'실시간 집계 · 오늘';
    }
}
function setReportDate(key){
    try{const scope=window.DaxenAnalytics.dateScope(key);reportDate=scope.historical?scope.key:null;}catch{syncReportDates();return;}
    syncReportDates();updateDashboard();if(!$('ai-section').hidden)renderDaxenAI();
    window.DaxenMotion?.refresh();
}
function setupReportDates(){
    for(const id of ['dash','ai']){
        const input=$(id+'-dateinput');if(!input)continue;
        input.onchange=()=>setReportDate(input.value);
        for(const [direction,step] of [['prev',-1],['next',1]])$(id+'-'+direction).onclick=()=>{
            const d=new Date(reportScope().key+'T00:00:00');d.setDate(d.getDate()+step);setReportDate(window.DaxenAnalytics.dateKey(d));
        };
        $(id+'-today').onclick=()=>setReportDate(null);
    }
    syncReportDates();
}
const dxaiPages = {brief:['오늘의 사업 브리핑','판매와 재고 데이터를 분석해 중요한 정보를 정리했어요.'],questions:['AI 질문 검색','궁금한 내용을 검색하고 분석 결과를 확인하세요.'],products:['상품 평가','어떤 상품을 개선해야 할지 확인하세요.'],personal:['나의 분석','내 비즈니스에 중요한 지표를 모아 보세요.'],growth:['성장 시뮬레이션','판매 규모와 재입고 계획을 검토해 보세요.'],insights:['AI 인사이트','기록에서 발견한 문제와 추천 사항을 확인하세요.']};
let dxaiReport=null, dxaiPage='brief', dxaiChartDays=7, dxaiQuestionFilter='전체', dxaiProductFilter='all', dxaiConfig='brief', dxaiPrefs=null, dxaiChartGeometry=null;
const dxaiNode=(tag,text='',cls='')=>{const el=document.createElement(tag);el.textContent=text;if(cls)el.className=cls;if(/^[▲▼] /.test(text))el.className+=text[0]==="▲"?" rise":" fall";return el;};
const dxaiNumber=n=>n==null?'데이터 부족':Number(n).toLocaleString('ko-KR',{maximumFractionDigits:1});
const dxaiMoney=n=>n==null?'데이터 부족':Math.round(n).toLocaleString('ko-KR')+'원';
const dxaiQty=n=>n==null?'데이터 부족':dxaiNumber(n)+'개';
const dxaiPercent=n=>n==null?'데이터 부족':dxaiNumber(n)+'%';
const dxaiSigned=(n,suffix='%')=>n==null?'비교 데이터 부족':(n>0?'▲ +':n<0?'▼ ':'')+dxaiNumber(n)+suffix;
const dxaiEmpty=message=>dxaiNode('div',message,'dxai-empty');
const dxaiNormalize=s=>String(s).toLowerCase().replace(/\s|[?？!.,·]/g,'').replace(/률/g,'율');
const dxaiDate=t=>new Date(t).toLocaleDateString('ko-KR',{month:'numeric',day:'numeric'});
function getDaxenAnalyticsReport(options={}){
    if(!['cloud','guest'].includes(storageMode))throw Error('데이터 준비 상태: '+storageMode+' (로그인 데이터가 준비되지 않았습니다.)');
    if(storageMode==='cloud'&&!currentUser?.id)throw Error('계정 식별 정보를 확인하지 못했습니다.');
    if(typeof window.DaxenAnalytics?.workspace!=='function')throw Error('analytics.js를 확인해 주세요.');
    const A=window.DaxenAnalytics;
    if(options.historical){
        const now=options.now;
        return {...A.workspace(joinedProducts(),A.salesAsOf(joinedSales(),now),inventoryHistory.filter(h=>+h.createdAt<=now),{...options,limit:prefs.limit}),historical:true};
    }
    return A.workspace(joinedProducts(),joinedSales(),inventoryHistory,{...options,limit:prefs.limit});
}
function dxaiPrefKey(){return storageMode==='cloud'&&currentUser?.id?'daxen.ai.preferences.v1:'+currentUser.id:null;}
function dxaiLoadPrefs(){
    const defaults=Object.fromEntries(Object.entries(dxaiDefaults).map(([k,v])=>[k,[...v]]));
    const key=dxaiPrefKey();
    if(!key)return defaults;
    try{const saved=JSON.parse(localStorage.getItem(key)||'null');for(const k of Object.keys(defaults)){if(Array.isArray(saved?.[k])){const chosen=[...new Set(saved[k].filter(id=>Object.hasOwn(dxaiMetrics,id)))];if(chosen.length)defaults[k]=chosen;}}}catch{}
    return defaults;
}
function dxaiSavePrefs(){const key=dxaiPrefKey();if(key)try{localStorage.setItem(key,JSON.stringify(dxaiPrefs));}catch{showToast('브라우저 설정을 저장하지 못했어요. 현재 세션에만 적용됩니다.','error');}}
function resetDaxenChat(){
    if($("view17")?.open)$("view17").close();
    if($("sxDialog")?.open)$("sxDialog").close();
    $("sxContent")?.replaceChildren();
    $("viewBody")?.replaceChildren();
    // Called at every account/guest activation; clear all previous account UI.
    reportDate=null;syncReportDates();
    dxaiReport=null;dxaiPrefs=dxaiLoadPrefs();dxaiPage='brief';dxaiChartDays=7;dxaiQuestionFilter='전체';dxaiProductFilter='all';dxaiChartGeometry=null;
    for(const id of ['vKpi','vShare','headline','ring','leaders','quick-panels','dxai-brief-metrics','dxai-personal-metrics','dxai-brief-insights','dxai-all-insights','dxai-grade-summary','dxai-products','dxai-question-list','dxai-answer','dxai-contribution','dxai-growth-result','dxai-restock-result','dxai-chart-value','dxai-config-options']) $(id)?.replaceChildren();
    for(const id of ['dxai-question-search','dxai-product-search'])if($(id))$(id).value='';
    for(const [id,value] of Object.entries({'dxai-growth-input':2,'dxai-target-days':30,'dxai-lead-days':0,'dxai-safety-days':0}))if($(id))$(id).value=value;
    if($('dxai-answer-panel'))$('dxai-answer-panel').hidden=true;
    const canvas=$('dxai-chart');if(canvas){canvas.width=canvas.width;canvas.setAttribute('aria-label','일별 매출 추이');}
    const dialog=$('dxai-config-dialog');if(dialog?.open)dialog.close('cancel');
    dxaiShowPage('brief',false);
}
const dxaiMetrics={
    refunds:{name:'누적 환불액',icon:'↩',value:r=>dxaiMoney(r.all.refund),note:r=>dxaiQty(r.all.returnedQuantity)+' 반품'},
    returned:{name:'누적 반품 수량',icon:'↩',value:r=>dxaiQty(r.all.returnedQuantity),note:()=> '실제 판매 기록에 연결된 반품'},
    weekRevenue:{name:'최근 7일 매출',icon:'₩',value:r=>dxaiMoney(r.week.revenue),note:r=>dxaiSigned(r.weekRevenueChange),delta:r=>r.weekRevenueChange},
    weekProfit:{name:'최근 7일 매출총이익',icon:'↗',value:r=>dxaiMoney(r.week.profit),note:r=>r.week.missing?'원가 누락 기록 '+r.week.missing+'건':dxaiSigned(r.weekProfitChange),delta:r=>r.weekProfitChange},
    weekMargin:{name:'최근 7일 마진율',icon:'%',value:r=>dxaiPercent(r.week.margin),note:r=>dxaiSigned(r.weekMarginChange,'%p'),delta:r=>r.weekMarginChange},
    low:{name:'재고 부족 상품',icon:'▦',value:r=>dxaiQty(r.low.length),note:()=> '현재 재고 '+prefs.limit+'개 이하',tone:r=>r.low.length?'amber':''},
    today:{name:'오늘 매출',icon:'₩',value:r=>dxaiMoney(r.today.revenue),note:()=> '오늘 0시부터 현재까지'},
    allRevenue:{name:'누적 매출',icon:'₩',value:r=>dxaiMoney(r.all.revenue),note:()=> '전체 판매 기록'},
    allProfit:{name:'누적 매출총이익',icon:'↗',value:r=>dxaiMoney(r.all.profit),note:r=>r.all.missing?'원가 누락 '+r.all.missing+'건':'판매가 − 기록된 원가'},
    margin:{name:'누적 마진율',icon:'%',value:r=>dxaiPercent(r.all.margin),note:()=> '매출 가중 실현 마진'},
    quantity:{name:'누적 순판매량',icon:'≡',value:r=>dxaiQty(r.all.quantity),note:()=> '반품 차감 · 판매 종료 상품 포함'},
    turnover:{name:'30일 재고 회전 (수량)',icon:'↻',value:r=>r.turnover==null?'데이터 부족':dxaiNumber(r.turnover)+'회',note:()=> '판매 중 상품 · 단위 수량 기준'},
    month:{name:'최근 30일 매출',icon:'₩',value:r=>dxaiMoney(r.month.revenue),note:()=> '오늘 제외, 기록 합계'},
    active:{name:'판매 중 상품',icon:'▦',value:r=>dxaiQty(r.products.filter(p=>!p.archived).length),note:()=> '판매 종료 제외'}
};
function dxaiMetric(name,value,note,icon='✦',tone=''){
    const el=dxaiNode('div','','dxai-metric'),head=dxaiNode('div','','dxai-metric-head');
    head.append(dxaiNode('span',name),dxaiNode('span',icon,'dxai-metric-icon'));
    el.append(head,dxaiNode('strong',value,'dxai-metric-value'),dxaiNode('span',note,'dxai-metric-note '+tone));return el;
}
function dxaiRenderMetrics(kind){
    if(!dxaiReport)return;const area=$('dxai-'+kind+'-metrics');area.replaceChildren();
    for(const id of dxaiPrefs[kind]){
        if(dxaiReport.historical&&['low','active','turnover'].includes(id))continue;
        const m=dxaiMetrics[id],d=m.delta?.(dxaiReport),tone=m.tone?.(dxaiReport)||(d>0?'green':d<0?'red':'');
        const card=dxaiMetric(dxaiReport.historical&&id==="today"?"선택일 매출":m.name,m.value(dxaiReport),dxaiReport.historical&&id==="today"?"해당 날짜 마감 기준":m.note(dxaiReport),m.icon,tone);
        if(id==='low'){const b=dxaiNode('button','확인하기 ›','dxai-text-button');b.type='button';b.addEventListener('click',()=>dxaiShowPage('insights'));card.append(b);}
        area.append(card);
    }
    if(dxaiReport.historical&&!area.children.length)area.append(dxaiEmpty("과거 조회에서 재고 기반 지표는 제공하지 않아요."));
}
function dxaiSelectProduct(p){if(!dxaiReport||!['guest','cloud'].includes(storageMode))return;const product=joinedProducts().find(x=>x.id===p.productId);if(product)goToInventory(product);}
function dxaiInsights(r){
    const rows=r.products.filter(p=>!p.archived),items=[];
    for(const p of rows.filter(p=>p.stock===0||p.risk==='low_stock').sort((a,b)=>a.stock-b.stock)){
        items.push({tone:p.stock===0?'red':'amber',icon:'!',title:p.name+(p.stock===0?' · 품절':' · 재고 확인'),desc:'현재 '+dxaiQty(p.stock)+(p.daysUntilStockout!==null&&p.stock>0?' · 약 '+dxaiNumber(p.daysUntilStockout)+'일 후 소진 추정':'')+'. 재입고 일정과 수량을 확인하세요.',p});
    }
    for(const p of rows.filter(p=>p.demandDirection==='increasing').sort((a,b)=>b.trendPercent-a.trendPercent))items.push({tone:'red',icon:'↗',title:p.name+' · 판매량 증가',desc:'최근 7일 '+dxaiSigned(p.trendPercent)+' (직전 7일 비교). 재고 확보와 마진을 확인하세요.',p});
    for(const p of rows.filter(p=>p.demandDirection==='decreasing').sort((a,b)=>a.trendPercent-b.trendPercent))items.push({tone:'blue',icon:'↘',title:p.name+' · 판매량 감소',desc:'최근 7일 '+dxaiSigned(p.trendPercent)+' (직전 7일 비교). 가격과 노출을 확인하세요.',p});
    for(const p of rows.filter(p=>['risk','weak','stagnant'].includes(p.grade)))items.push({tone:p.grade==='risk'?'amber':'red',icon:'◈',title:p.name+' · '+dxaiGrades[p.grade][0],desc:p.advice,p});
    if(r.invalidRecords)items.push({tone:'amber',icon:'!',title:'분석 제외 기록 '+r.invalidRecords+'건',desc:'잘못된 날짜, 수량, 가격 또는 상품 연결을 확인하세요.'});
    if(r.all.missing)items.push({tone:'amber',icon:'!',title:'실제 판매 원가 누락',desc:r.all.missing+'건의 원가가 없어 해당 이익과 마진 지표를 확정할 수 없어요.'});
    if(r.today&&r.yesterdaySameTime){
      const a=r.today.revenue,b=r.yesterdaySameTime.revenue;
      if(b>0&&a!==b)items.push({tone:a>b?'red':'blue',icon:a>b?'▲':'▼',title:'오늘 순매출 '+(a>b?'+':'−')+Math.abs((a-b)*100/b).toFixed(1)+'%',desc:'어제 같은 시간 대비 '+dxaiMoney(Math.abs(a-b))+(a>b?' 증가':' 감소')+' · 오늘 집계 중'});
      const range=window.DaxenAnalytics.dailyRanges(Date.parse(r.asOf)),d=range.start,y=range.previousStart;
      const totals=new Map(rows.map(p=>[p.productId,{p,a:0,b:0,v:0}]));
      for(const e of financialEvents()){
       const t=totals.get(e.productId);if(!t||+e.createdAt<+y||+e.createdAt>Date.now())continue;
       if(+e.createdAt>=+d){t.a+=e.quantity;t.v+=e.revenue}else if(+e.createdAt<range.previousEnd)t.b+=e.quantity
      }
      const list=[...totals.values()],top=list.sort((x,y)=>y.v-x.v)[0],drop=list.filter(t=>t.b>0&&t.a<t.b).sort((x,y)=>x.a-x.b-y.a+y.b)[0];
      if(top?.v>0)items.push({tone:'amber',icon:'★',title:'오늘 순매출 1위 · '+top.p.name,desc:'판매 중 상품 기준 · '+dxaiMoney(top.v),p:top.p});
      if(drop)items.push({tone:'blue',icon:'▼',title:drop.p.name+' · 순판매량 감소',desc:'어제 같은 시간 '+drop.b+'개 → 오늘 현재 '+drop.a+'개',p:drop.p});
      if(rows.length&&!r.low.length)items.push({tone:'green',icon:'✓',title:'재고 정상',desc:'재고 부족 상품이 없어요.'})
    }
    return items;
}
function dxaiRenderInsights(){
    const items=dxaiInsights(dxaiReport);
    for(const [id,limit] of [['dxai-brief-insights',4],['dxai-all-insights',Infinity]]){
        const area=$(id);area.replaceChildren();
        if(!items.length){area.append(dxaiEmpty(dxaiReport.products.length?'현재 확인된 경고가 없어요. 기록이 충분하지 않으면 추세 분석은 보류됩니다.':'상품과 판매 기록을 등록하면 분석이 시작됩니다.'));continue;}
        for(const item of items.slice(0,limit)){
            const el=dxaiNode(item.p?'button':'div','','dxai-insight');
            if(item.p){el.type='button';el.addEventListener('click',()=>dxaiSelectProduct(item.p));}
            const text=dxaiNode('div','','dxai-insight-text');text.append(dxaiNode('strong',item.title),dxaiNode('span',item.desc));el.append(dxaiNode('span',item.icon,'dxai-insight-icon '+item.tone),text);
            if(item.p)el.append(dxaiNode('span','›','dxai-chevron'));area.append(el);
        }
    }
}
function dxaiRenderGradeSummary(){
    const area=$('dxai-grade-summary');area.replaceChildren();
    for(const [key,[name,tone]] of Object.entries(dxaiGrades).filter(([k])=>k!=='archived')){
        const count=dxaiReport.products.filter(p=>p.grade===key).length;
        const b=dxaiNode('button','','dxai-grade '+tone);b.type='button';b.append(dxaiNode('span',name),dxaiNode('strong',dxaiQty(count)));
        b.addEventListener('click',()=>{dxaiProductFilter=key;$('dxai-product-search').value='';dxaiShowPage('products');});area.append(b);
    }
}
function dxaiRenderFilters(area,items,chosen,onChange){
    area.replaceChildren();
    for(const [id,label] of items){const b=dxaiNode('button',label);b.type='button';b.setAttribute('aria-pressed',String(id===chosen));b.addEventListener('click',()=>onChange(id));area.append(b);}
}
function dxaiProductRow(p){
    const [grade,tone]=dxaiGrades[p.grade],el=dxaiNode('article','','dxai-product'),head=dxaiNode('div','','dxai-product-head'),metrics=dxaiNode('div','','dxai-product-metrics');
    const label=dxaiNode('div');label.append(dxaiNode('strong',p.name),dxaiNode('span',grade,'dxai-grade-label '+tone));
    const b=dxaiNode('button','상세 관리 ›','dxai-text-button');b.type='button';b.addEventListener('click',()=>dxaiSelectProduct(p));head.append(label,b);
    for(const [name,value] of [['30일 순판매량',dxaiQty(p.monthly.quantity)],['30일 매출',dxaiMoney(p.monthly.revenue)],['30일 마진율',dxaiPercent(p.monthly.margin)],['현재 재고',dxaiQty(p.stock)],['7일 판매 변화',dxaiSigned(p.trendPercent)],['30일 재고 회전',p.turnover==null?'데이터 부족':dxaiNumber(p.turnover)+'회']]){
        const m=dxaiNode('div');m.append(dxaiNode('small',name),dxaiNode('strong',value));metrics.append(m);
    }
    el.append(head,metrics,dxaiNode('p',p.advice,'dxai-product-advice'));return el;
}
function dxaiRenderProducts(){
    if(!dxaiReport)return;
    dxaiRenderFilters($('dxai-product-filters'),[['all','전체'],...Object.entries(dxaiGrades).map(([k,v])=>[k,v[0]])],dxaiProductFilter,id=>{dxaiProductFilter=id;dxaiRenderProducts();});
    const search=dxaiNormalize($('dxai-product-search').value), rows=dxaiReport.products.filter(p=>(dxaiProductFilter==='all'||p.grade===dxaiProductFilter)&&dxaiNormalize(p.name).includes(search)).sort((a,b)=>Number(a.archived)-Number(b.archived)||b.monthly.quantity-a.monthly.quantity);
    const area=$('dxai-products');area.replaceChildren();
    if(!rows.length)area.append(dxaiEmpty(dxaiReport.products.length?'해당 조건의 상품이 없습니다.':'상품을 등록하면 평가가 시작됩니다.'));
    for(const p of rows)area.append(dxaiProductRow(p));
}
function dxaiRank(rows,value,formatter,{asc=false,positive=false}={}){
    const ranked=rows.filter(p=>value(p)!=null&&(!positive||value(p)>0)).sort((a,b)=>asc?value(a)-value(b):value(b)-value(a));
    if(!ranked.length)return {summary:'분석할 판매 기록 또는 비교 데이터가 부족합니다.',rows:[]};
    const best=value(ranked[0]),ties=ranked.filter(p=>value(p)===best).length;
    return {summary:ranked[0].name+(ties>1?' 외 '+(ties-1)+'개 상품 공동':'')+' · '+formatter(best),rows:ranked.slice(0,10).map(p=>({p,value:formatter(value(p))})),note:ranked.length>10?'상위 10개 표시 (전체 '+ranked.length+'개 상품)':''};
}
const dxaiQuestions=[
 {id:'best',c:'판매',q:'지금까지 가장 많이 팔린 상품은?',tags:'누적 전체 판매량 베스트 인기 순위 많이 팔린',answer:r=>dxaiRank(r.products,p=>p.quantity,dxaiQty,{positive:true})},
 {id:'todaybest',c:'판매',q:'오늘 가장 많이 팔린 상품은?',tags:'오늘 일간 판매량 베스트',answer:r=>dxaiRank(r.products,p=>p.today.quantity,dxaiQty,{positive:true})},
 {id:'todayworst',c:'판매',q:'오늘 가장 적게 팔린 상품은?',tags:'오늘 최소 판매량 적게 안팔린',answer:r=>r.today.count?dxaiRank(r.products.filter(p=>!p.archived),p=>p.today.quantity,dxaiQty,{asc:true}):{summary:'오늘 판매 기록이 아직 없습니다.'}},
 {id:'worst',c:'판매',q:'최근 30일 가장 적게 팔린 상품은?',tags:'저조 적게 부진 판매량 최저',answer:r=>dxaiRank(r.products.filter(p=>!p.archived&&p.coverage30),p=>p.monthly.quantity,dxaiQty,{asc:true})},
 {id:'up',c:'판매',q:'판매량이 가장 많이 증가한 상품은?',tags:'수요 추세 성장 상승 증가율 늘어',answer:r=>dxaiRank(r.products.filter(p=>!p.archived),p=>p.trendPercent>0?p.trendPercent:null,n=>dxaiSigned(n),{positive:true})},
 {id:'down',c:'판매',q:'판매량이 가장 많이 감소한 상품은?',tags:'수요 추세 하락 감소율 줄어 가장 적게 느는 역성장',answer:r=>dxaiRank(r.products.filter(p=>!p.archived),p=>p.trendPercent<0?p.trendPercent:null,n=>dxaiSigned(n),{asc:true})},
 {id:'growth',c:'매출',q:'내 쇼핑몰의 매출 성장률은?',tags:'사이트 성장률 전주 비교 매출 증가율',answer:r=>({summary:dxaiSigned(r.weekRevenueChange),detail:'최근 7일 '+dxaiMoney(r.week.revenue)+' / 직전 7일 '+dxaiMoney(r.prevWeek.revenue)+'. 오늘 제외. 이전 기간 기록과 비교 기준 매출이 필요합니다.'})},
 {id:'margin',c:'매출',q:'마진율이 가장 높은 상품은?',tags:'이익률 마진률 수익성 원가 이익 순위',answer:r=>dxaiRank(r.products,p=>p.margin,dxaiPercent)},
 {id:'revenue',c:'매출',q:'전체 매출과 이익은 얼마인가요?',tags:'총 매출 수익 총이익 마진 매출총이익',answer:r=>({summary:dxaiMoney(r.all.revenue),detail:'누적 매출총이익 '+dxaiMoney(r.all.profit)+' · 실현 마진율 '+dxaiPercent(r.all.margin)+(r.all.missing?' · 원가 누락 '+r.all.missing+'건으로 이익 확정 불가':'')})},
 {id:'turnover',c:'재고',q:'재고 회전율은 얼마인가요?',tags:'회전률 재고회전 평균 재고 회전 속도',answer:r=>({summary:r.turnover==null?'전체 회전율 계산에 필요한 기록이 부족합니다.':dxaiNumber(r.turnover)+'회',detail:'최근 30일 출고된 판매 수량(반품 차감 전) ÷ 기간 평균 재고 수량(시간 가중). 판매 중 상품만 포함하며 재무 회전율과는 다릅니다.',rows:r.products.filter(p=>!p.archived).sort((a,b)=>(b.turnover??-1)-(a.turnover??-1)).slice(0,10).map(p=>({p,value:p.turnover==null?'데이터 부족':dxaiNumber(p.turnover)+'회'}))})},
 {id:'restock',c:'재고',q:'어떤 상품을 먼저 재입고해야 하나요?',tags:'재고 부족 발주 품절 우선순위',answer:r=>({summary:r.low.length?'현재 재고 '+prefs.limit+'개 이하 '+dxaiQty(r.low.length):'현재 재고 '+prefs.limit+'개 이하인 상품이 없습니다.',rows:r.low.slice().sort((a,b)=>a.stock-b.stock).slice(0,10).map(p=>({p,value:'재고 '+dxaiQty(p.stock)})),detail:'입고 예정 수량을 반영하지 않으니 실제 발주 전에 확인하세요.'})},
 {id:'stockout',c:'재고',q:'재고가 언제 소진될까요?',tags:'품절예상 재고 예측 판매 기간 소진',answer:r=>dxaiRank(r.products.filter(p=>!p.archived),p=>p.daysUntilStockout,n=>n===0?'현재 품절':'약 '+dxaiNumber(n)+'일',{asc:true})},
 {id:'contribution',c:'매출',q:'어떤 상품이 매출에 가장 많이 기여했나요?',tags:'기여도 비율 비중 매출 순위 원그래프',answer:r=>dxaiRank(r.products,p=>r.all.revenue>0?p.revenue/r.all.revenue*100:null,dxaiPercent,{positive:true})},
 {id:'stagnant',c:'재고',q:'장기 미판매 점검이 필요한 상품은?',tags:'악성재고 정체 장기 미판매 부진 재고',answer:r=>({summary:dxaiQty(r.products.filter(p=>p.grade==='stagnant').length)+' · 확인된 점검 대상',detail:'30일 이상 기록 기간이 있고 최근 30일 판매가 없으며 재고가 남은 상품입니다. 악성 재고로 확정하는 것은 아닙니다.',rows:r.products.filter(p=>p.grade==='stagnant').map(p=>({p,value:dxaiQty(p.stock)}))})}
];
dxaiQuestions.push({id:'refunds',c:'매출',q:'반품 수량과 환불액은 얼마인가요?',tags:'반품 환불 반품률 환불액 불량',answer:r=>({summary:dxaiMoney(r.all.refund)+' · '+dxaiQty(r.all.returnedQuantity)+' 반품',detail:'누적 판매 등록 '+dxaiQty(r.all.soldQuantity)+' 중 반품 '+dxaiQty(r.all.returnedQuantity)+(r.all.soldQuantity?' ('+dxaiPercent(r.all.returnedQuantity/r.all.soldQuantity*100)+')':'')+' · 반품을 처리한 날짜에 매출과 이익을 조정합니다.'})});
function dxaiRenderQuestions(){
    dxaiRenderFilters($('dxai-question-filters'),['전체','판매','매출','재고'].map(c=>[c,c]),dxaiQuestionFilter,id=>{dxaiQuestionFilter=id;dxaiRenderQuestions();});
    const q=$('dxai-question-search').value.trim(),words=q.split(/\s+/).map(dxaiNormalize).filter(Boolean);
    const compact=dxaiNormalize(q).replace(/(이얼마야|은얼마야|는얼마야|얼마예요|얼마인가요|얼마야|알려줘|인가요|뭐야)$/,'');
    const matches=dxaiQuestions.filter(item=>{const text=dxaiNormalize(item.q+' '+item.tags);return (dxaiQuestionFilter==='전체'||dxaiQuestionFilter===item.c)&&(!words.length||text.includes(dxaiNormalize(q))||(compact.length>1&&text.includes(compact))||words.every(w=>text.includes(w)));});
    const area=$('dxai-question-list');area.replaceChildren();
    if(!matches.length){area.append(dxaiEmpty('일치하는 질문이 없어요. 짧은 키워드(예: 재고, 매출, 마진)로 검색해 보세요.'));return;}
    for(const item of matches){const b=dxaiNode('button','','dxai-question');b.type='button';b.append(dxaiNode('small',item.c,'dxai-question-category'),dxaiNode('span',item.q),dxaiNode('span','›','dxai-chevron'));b.addEventListener('click',()=>dxaiAnswer(item));area.append(b);}
}
function dxaiAnswer(item){
    if(!dxaiReport)return;
    const area=$('dxai-answer');area.replaceChildren();
    const result=item.answer(dxaiReport);
    area.append(dxaiNode('p',item.q,'dxai-answer-question'),dxaiNode('h4',result.summary,'dxai-answer-summary'));
    if(result.detail)area.append(dxaiNode('p',result.detail,'dxai-note'));
    if(result.rows?.length){const list=dxaiNode('div','','dxai-answer-list');for(const row of result.rows){const b=dxaiNode('button','','dxai-answer-row');b.type='button';b.append(dxaiNode('span',row.p.name),dxaiNode('strong',row.value));b.addEventListener('click',()=>dxaiSelectProduct(row.p));list.append(b);}area.append(list);}
    if(result.note)area.append(dxaiNode('p',result.note,'dxai-note'));
    $('dxai-answer-panel').hidden=false;$('dxai-answer-panel').scrollIntoView({block:'nearest',behavior:'smooth'});
}
function dxaiRenderContribution(){
    const area=$('dxai-contribution');area.replaceChildren();const total=dxaiReport.all.revenue;
    if(total<=0){area.append(dxaiEmpty('순매출 합계가 양수일 때 상품별 기여도를 표시합니다.'));return;}
    const rows=dxaiReport.products.filter(p=>p.revenue>0).sort((a,b)=>b.revenue-a.revenue),top=rows.slice(0,8),colors=['#407bff','#48a4f8','#36c4b7','#9d86ff','#ebad50','#e879a2','#879dae','#647cf5','#7b8aa0'];
    const items=top.map(p=>({name:p.name,value:p.revenue,p}));if(rows.length>8)items.push({name:'기타 '+(rows.length-8)+'개 상품',value:rows.slice(8).reduce((s,p)=>s+p.revenue,0)});
    const layout=dxaiNode('div','','dxai-contribution-layout'),donut=dxaiNode('div','','dxai-donut'),center=dxaiNode('div');center.append(dxaiNode('small','전체 매출'),dxaiNode('strong',dxaiMoney(total)));donut.append(center);
    let start=0;const stops=[];items.forEach((item,i)=>{const end=start+item.value/total*100;stops.push(colors[i]+' '+start+'% '+end+'%');start=end;});donut.style.background='conic-gradient('+stops.join(',')+')';const list=dxaiNode('div','','dxai-contribution-list');
    items.forEach((item,i)=>{const row=dxaiNode(item.p?'button':'div','','dxai-contribution-row');if(item.p){row.type='button';row.addEventListener('click',()=>dxaiSelectProduct(item.p));}const dot=dxaiNode('span','','dxai-dot');dot.style.background=colors[i];row.append(dot,dxaiNode('span',item.name),dxaiNode('strong',dxaiPercent(item.value/total*100)));row.title=dxaiMoney(item.value)+' · '+dxaiPercent(item.value/total*100);list.append(row);});
    layout.append(donut,list);area.append(layout);
}
function dxaiRenderGrowth(){
    if(!dxaiReport)return;const n=Number($('dxai-growth-input').value),area=$('dxai-growth-result');$('dxai-growth-label').textContent=dxaiNumber(n)+'배';area.replaceChildren();
    const m=dxaiReport.month;
    if(!dxaiReport.covered30||!m.count||m.revenue<=0||m.quantity<=0){area.append(dxaiEmpty('최근 30일 기준 시나리오를 계산하려면 30일 이상 기록과 양수인 순매출·순판매량이 필요합니다.'));return;}
    area.append(dxaiMetric('기준 30일 매출',dxaiMoney(m.revenue),'실제 기록','₩'),dxaiMetric('가정 30일 매출',dxaiMoney(m.revenue*n),'기준 대비 '+dxaiSigned((n-1)*100),'↗','green'),dxaiMetric('가정 매출총이익',dxaiMoney(m.profit===null?null:m.profit*n),'원가율 동일 가정','₩'),dxaiMetric('가정 판매량',dxaiQty(Math.round(m.quantity*n)),'수량 반올림','▦'));
}
function dxaiRenderRestock(){
    const area=$('dxai-restock-result');area.replaceChildren();
    const inputs=['dxai-target-days','dxai-lead-days','dxai-safety-days'].map(id=>$(id));
    if(inputs.some(e=>!e.value||!e.checkValidity())){area.append(dxaiEmpty('목표 기간은 1~365일, 입고·안전 기간은 0~365일의 정수로 입력하세요.'));return;}
    const [targetDays,leadTimeDays,safetyDays]=inputs.map(e=>Number(e.value));
    try{const r=getDaxenAnalyticsReport({targetDays,leadTimeDays,safetyDays}),rows=r.products.filter(p=>!p.archived);
        if(!rows.length){area.append(dxaiEmpty('판매 중인 상품이 없습니다.'));return;}
        const order={critical:0,high:1,medium:2,insufficient_data:3,low:4,unknown:5};
        for(const p of rows.sort((a,b)=>(order[a.reorderPriority]??9)-(order[b.reorderPriority]??9)||a.stock-b.stock)){
            const el=dxaiNode('article','','dxai-product'),head=dxaiNode('div','','dxai-product-head'),b=dxaiNode('button','상세 관리 ›','dxai-text-button');b.type='button';b.addEventListener('click',()=>dxaiSelectProduct(p));head.append(dxaiNode('strong',p.name),b);
            const ms=dxaiNode('div','','dxai-product-metrics');for(const [k,v] of [['현재 재고',dxaiQty(p.stock)],['일평균 판매',dxaiQty(p.dailyAverage)],['추가 발주 추정',dxaiQty(p.suggestedRestock)]]){const m=dxaiNode('div');m.append(dxaiNode('small',k),dxaiNode('strong',v));ms.append(m);}
            el.append(head,ms,dxaiNode('p',p.forecastStatus==='estimated'?'입고 예정 수량 및 계절성은 미반영됩니다.':'판매 기록이 30일 이상이고 최근 30일 중 3일 이상 판매 기록이 있어야 추정할 수 있어요.','dxai-product-advice'));area.append(el);
        }
    }catch(e){area.append(dxaiEmpty('재입고 계산을 완료하지 못했습니다.'));}
}
function chartTone(metric){
    const fallback={revenue:'#6aaf9e',profit:'#d0b47c',quantity:'#a1a9b6'}[metric]||'#a1a9b6';
    const v=getComputedStyle(document.documentElement).getPropertyValue('--market-'+metric).trim();
    return /^#[0-9a-f]{6}$/i.test(v)?v:fallback;
}
function dxaiDrawChart(){
    if(!dxaiReport||dxaiPage!=='brief'||$('ai-section').hidden)return;
    const canvas=$('dxai-chart'),rect=canvas.getBoundingClientRect();if(!rect.width||!rect.height)return;
    const dpr=Math.min(window.devicePixelRatio||1,2),w=rect.width,h=rect.height;canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);
    const ctx=canvas.getContext('2d');if(!ctx)return;ctx.scale(dpr,dpr);
    const rows=dxaiReport.chart.slice(-dxaiChartDays).map(r=>({...r,revenue:r[trendKey]}));
    const fmt=trendKey==='quantity'?dxaiQty:dxaiMoney;
    const mode=$('dxai-chart-mode')?.value||'line',bars=mode==='bar',cumulative=mode==='cumulative';
    const caption={revenue:'매출',profit:'매출총이익',quantity:'순판매량'}[trendKey]+(cumulative?' 기간 누적':'');
    $('trend-title').textContent=caption+' 추이';
    $('dxai-chart-caption').textContent='최근 '+dxaiChartDays+'일 · '+(dxaiReport.historical?'선택일 마감':bars?'오늘 집계 중(연한 막대)':'오늘 집계 중(점선)')+' · '+caption;
    const overlay=trendKey==='revenue'&&rows.every(r=>Number.isFinite(r.profit));
    $('dxaiProfitLegend').hidden=!overlay;
    $('dxai-chart-caption').textContent+=trendKey==='revenue'&&!overlay?' · 원가 누락으로 이익 비교 보류':'';
    if(rows.some(r=>!Number.isFinite(r.revenue))){dxaiChartGeometry=null;$('dxai-chart-value').textContent='판매 원가가 누락된 기간입니다.';canvas.setAttribute('aria-label','원가 누락');return;}
    const total=rows.reduce((v,r)=>v+r.revenue,0),profitTotal=overlay?rows.reduce((v,r)=>v+r.profit,0):null;
    if(cumulative){let sum=0,profit=0;for(const r of rows){r.revenue=(sum+=r.revenue);if(overlay)r.profit=(profit+=r.profit)}}
    const numbers=rows.flatMap(r=>overlay?[r.revenue,r.profit]:[r.revenue]),min=Math.min(0,...numbers),max=Math.max(...numbers,1),top=Math.ceil((max-min)/4)*4;
    const left=w<350?46:67,right=w-14,upper=21,bottom=h-30,style=getComputedStyle(document.documentElement),grid=style.getPropertyValue('--dx-line').trim(),ink=style.getPropertyValue('--dx-muted').trim(),blue=chartTone(trendKey);
    const moneyLabel=v=>v>=100000000?dxaiNumber(v/100000000)+'억':v>=10000?dxaiNumber(v/10000)+'만':dxaiNumber(v);
    ctx.font='11px sans-serif';ctx.fillStyle=ink;ctx.strokeStyle=grid;ctx.lineWidth=1;ctx.textAlign='right';
    for(let i=0;i<=4;i++){const yy=upper+(bottom-upper)*i/4;ctx.beginPath();ctx.moveTo(left,yy);ctx.lineTo(right,yy);ctx.stroke();ctx.fillText(moneyLabel(min+top*(4-i)/4),left-7,yy+4);}
    const points=rows.map((r,i)=>({x:left+(right-left)*(rows.length===1?.5:i/(rows.length-1)),y:bottom-(bottom-upper)*(r.revenue-min)/top,...r}));
    const path=()=>{ctx.beginPath();points.forEach((p,i)=>i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));};
    const zeroY=bottom-(bottom-upper)*(0-min)/top;
    const barWidth=Math.max(1,Math.min(18,(right-left)/Math.max(1,points.length)*.8)/(overlay?2:1));
    const drawBar=(p,y,tone,other=false)=>{ctx.fillStyle=tone;ctx.globalAlpha=!dxaiReport.historical&&p===points.at(-1)?.48:other?.65:.9;ctx.fillRect(p.x-barWidth/2+(overlay?(other?barWidth/2:-barWidth/2):0),Math.min(y,zeroY),barWidth,Math.abs(y-zeroY));ctx.globalAlpha=1};
    if(bars){for(const p of points)drawBar(p,p.y,blue)}else{
    path();ctx.lineTo(right,zeroY);ctx.lineTo(left,zeroY);ctx.closePath();const fade=ctx.createLinearGradient(0,upper,0,bottom);fade.addColorStop(0,blue+'26');fade.addColorStop(1,blue+'04');ctx.fillStyle=fade;ctx.fill();
    ctx.lineWidth=2;ctx.strokeStyle=blue;ctx.lineJoin='round';
    if(points.length>1){ctx.beginPath();points.slice(0,-1).forEach((p,i)=>i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));ctx.stroke();
      if(!dxaiReport.historical)ctx.setLineDash([5,4]);ctx.beginPath();ctx.moveTo(points.at(-2).x,points.at(-2).y);ctx.lineTo(points.at(-1).x,points.at(-1).y);ctx.stroke();ctx.setLineDash([]);}}
    for(const [i,p] of points.entries()){if(!bars&&(points.length<=7||i===points.length-1)){ctx.beginPath();ctx.arc(p.x,p.y,3.5,0,Math.PI*2);ctx.fillStyle=blue;ctx.fill();}if(i===0||i===points.length-1||i===Math.floor((points.length-1)/2)){ctx.fillStyle=ink;ctx.textAlign=i===0?'left':i===points.length-1?'right':'center';ctx.fillText(dxaiDate(p.date),p.x,bottom+19);}}
    if(overlay){
        const gold=chartTone('profit'),y=p=>bottom-(bottom-upper)*(p.profit-min)/top;
        ctx.strokeStyle=gold;ctx.lineWidth=2;
        if(bars){for(const p of points)drawBar(p,y(p),gold,true)}else if(points.length>1){ctx.beginPath();points.slice(0,-1).forEach((p,i)=>i?ctx.lineTo(p.x,y(p)):ctx.moveTo(p.x,y(p)));ctx.stroke();
            if(!dxaiReport.historical)ctx.setLineDash([5,4]);ctx.beginPath();ctx.moveTo(points.at(-2).x,y(points.at(-2)));ctx.lineTo(points.at(-1).x,y(points.at(-1)));ctx.stroke();ctx.setLineDash([]);}
        points.forEach((p,i)=>{if(!bars&&(points.length<=7||i===points.length-1)){ctx.beginPath();ctx.arc(p.x,y(p),3,0,Math.PI*2);ctx.fillStyle=gold;ctx.fill()}});
    }
    dxaiChartGeometry={points,fmt,caption,overlay};
    $('dxai-chart-value').textContent='기간 합계 '+fmt(total)+(overlay?' · 매출총이익 '+fmt(profitTotal):'')+' · '+(rows.some(r=>r.count)?'그래프에 마우스를 올리거나 터치해 날짜별 확인':'판매 기록 없음');
    canvas.setAttribute('aria-label',rows.map(r=>dxaiDate(r.date)+' '+caption+' '+fmt(r.revenue)+(overlay?' / 매출총이익 '+fmt(r.profit):'')).join(', '));
}
function dxaiShowPage(page,scroll=true){
    if(!Object.hasOwn(dxaiPages,page))return;const changed=dxaiPage!==page;dxaiPage=page;const [title,sub]=dxaiPages[page];$('dxai-title').textContent=page==='brief'&&reportScope().historical?'지난 사업 브리핑':title;$('dxai-subtitle').textContent=sub;
    document.querySelectorAll('[data-ai-page]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.aiPage===page)));
    document.querySelectorAll('[data-ai-pane]').forEach(el=>el.hidden=el.dataset.aiPane!==page);
    if(changed&&scroll&&reportScope().historical){renderDaxenAI();}
    if(dxaiReport){if(page==='brief'){if(scroll)renderBrief(dxaiReport);requestAnimationFrame(dxaiDrawChart);}if(page==='products')dxaiRenderProducts();if(page==='questions')dxaiRenderQuestions();if(page==='growth'){dxaiRenderGrowth();dxaiRenderRestock();}}
    if(scroll)$('ai-section').scrollIntoView({block:'start',behavior:'auto'});
    if(changed&&scroll)window.DaxenMotion?.brief();
}
function renderDaxenAI(){
    try{
        const scope=reportScope();syncReportDates();
        const historical=dxaiPage==='brief'&&scope.historical;
        dxaiReport=getDaxenAnalyticsReport(historical?scope:{});if(!dxaiPrefs)dxaiPrefs=dxaiLoadPrefs();
        $('dxai-error').hidden=true;$('dxai-body').hidden=false;
        $('dxai-date').textContent=new Date(dxaiReport.asOf).toLocaleDateString('ko-KR',{year:'numeric',month:'long',day:'numeric',weekday:'long'})+' 기준';
        $('dxai-disclaimer').textContent='규칙 기반 데이터 분석 · 생성형 AI가 아닙니다. 예상값과 추천은 참고용입니다. 매출과 이익은 환불일에 조정되며, 매출총이익은 기록된 원가 기준입니다. 수요 예측은 판매 등록 수량 기준입니다.'+(dxaiReport.invalidRecords?' 분석 제외 기록 '+dxaiReport.invalidRecords+'건.':'')+(historical?' 과거 실적은 현재 보존된 기록으로 다시 계산하며 삭제·취소 제외 기록 및 과거 재고는 복원하지 않습니다.':'');
        if(historical){dxaiRenderMetrics('brief');}
        else {dxaiRenderMetrics('brief');dxaiRenderMetrics('personal');dxaiRenderInsights();dxaiRenderGradeSummary();dxaiRenderContribution();dxaiRenderQuestions();dxaiRenderProducts();dxaiRenderGrowth();}
        $('dxai-answer-panel').hidden=true;
        document.querySelectorAll('[data-ai-chart-days]').forEach(b=>b.setAttribute('aria-pressed',String(Number(b.dataset.aiChartDays)===dxaiChartDays)));
        renderBrief(dxaiReport);
        dxaiShowPage(dxaiPage,false);
    }catch(e){
        dxaiReport=null;$('dxai-body').hidden=true;$('dxai-error').hidden=false;
        const errorArea=$('dxai-error');
        errorArea.replaceChildren(dxaiNode('p','분석 데이터를 불러올 수 없습니다. '+e.message));
        const retry=dxaiNode('button','다시 분석하기','dxai-button');
        retry.type='button';retry.style.marginTop='10px';retry.addEventListener('click',renderDaxenAI);
        errorArea.append(retry);
        // No account IDs or customer data in this diagnostic.
        console.warn('DAXEN AI:',e.message,{mode:storageMode,accountReady:!!currentUser?.id,engineReady:typeof window.DaxenAnalytics?.workspace==='function'});
    }
}
function dxaiOpenConfig(kind){
    if(!dxaiPrefs)return;dxaiConfig=kind;const area=$('dxai-config-options');area.replaceChildren();
    $('dxai-config-title').textContent=kind==='brief'?'브리핑 지표 설정':'나의 분석 지표 편집';
    for(const [id,m] of Object.entries(dxaiMetrics)){const label=dxaiNode('label'),input=dxaiNode('input');input.type='checkbox';input.value=id;input.checked=dxaiPrefs[kind].includes(id);label.append(input,dxaiNode('span',m.name));area.append(label);}
    $('dxai-config-dialog').showModal();
}
function setupDaxenAI(){
    setupReportDates();
    document.querySelectorAll('[data-ai-page]').forEach(b=>b.addEventListener('click',()=>dxaiShowPage(b.dataset.aiPage)));
    document.querySelectorAll('[data-ai-jump]').forEach(b=>b.addEventListener('click',()=>{if(b.dataset.aiJump==='products')dxaiProductFilter='all';dxaiShowPage(b.dataset.aiJump);}));
    document.querySelectorAll('[data-ai-config]').forEach(b=>b.addEventListener('click',()=>dxaiOpenConfig(b.dataset.aiConfig)));
    document.querySelectorAll('[data-ai-chart-days]').forEach(b=>b.addEventListener('click',()=>{dxaiChartDays=Number(b.dataset.aiChartDays);document.querySelectorAll('[data-ai-chart-days]').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));dxaiDrawChart();}));
    $('dxai-chart-mode')?.addEventListener('change',dxaiDrawChart);
    $('dxai-chart').addEventListener('pointermove',e=>{if(!dxaiChartGeometry)return;const x=e.clientX-$('dxai-chart').getBoundingClientRect().left,p=dxaiChartGeometry.points.reduce((a,b)=>Math.abs(a.x-x)<Math.abs(b.x-x)?a:b);$('dxai-chart-value').textContent=dxaiDate(p.date)+' '+dxaiChartGeometry.caption+' '+dxaiChartGeometry.fmt(p.revenue)+(dxaiChartGeometry.overlay?' · 매출총이익 '+dxaiMoney(p.profit):'');});
    $('dxai-chart').addEventListener('pointerleave',()=>dxaiDrawChart());
    $('dxai-question-search').addEventListener('input',dxaiRenderQuestions);
    $('dxai-product-search').addEventListener('input',dxaiRenderProducts);
    $('dxai-clear-answer').addEventListener('click',()=>$('dxai-answer-panel').hidden=true);
    $('dxai-growth-input').addEventListener('input',dxaiRenderGrowth);
    $('dxai-restock-run').addEventListener('click',dxaiRenderRestock);
    $('dxai-config-form').addEventListener('submit',e=>{
        if(e.submitter?.value!=='save')return;
        const selected=[...$('dxai-config-options').querySelectorAll('input:checked')].map(el=>el.value);
        if(!selected.length){e.preventDefault();$('dxai-config-options').querySelector('input').focus();showToast('지표를 한 개 이상 선택해주세요.','error');return;}
        dxaiPrefs[dxaiConfig]=selected;dxaiSavePrefs();dxaiRenderMetrics(dxaiConfig);
    });
    if(typeof ResizeObserver==='function')new ResizeObserver(()=>dxaiDrawChart()).observe($('dxai-chart').parentElement);
    new MutationObserver(()=>dxaiDrawChart()).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
}
// Shared workspace controls. Save preferences only, never business records.
let prefs, trendKey='revenue', inboxFilter='전체', itemDays=7, itemKey='quantity';
const prefKey=()=>storageMode==='cloud'&&currentUser?.id?'daxen.v3.ui.'+currentUser.id:'daxenTrialUI';
function savePrefs(){
    try{(storageMode==='cloud'?localStorage:sessionStorage).setItem(prefKey(),JSON.stringify(prefs));return true}
    catch{showToast('환경설정을 저장하지 못했습니다. 현재 화면에만 적용됩니다.','error');return false}
}
function loadPreferences(){
    if($("return-dialog").open)$("return-dialog").close();
    prefs={limit:5,notify:true,read:[],notices:[],noticeActive:[],fold:false,started:products.length>0||salesHistory.length>0,chartDays:'30',chartMode:'cumulative',chartMetric:'revenue',chartOverlay:true};
    try{const v=JSON.parse((storageMode==='cloud'?localStorage:sessionStorage).getItem(prefKey())||'{}');
        if(Number.isInteger(v.limit)&&v.limit>=0&&v.limit<=999999)prefs.limit=v.limit;
        if(Array.isArray(v.read))prefs.read=v.read.filter(k=>typeof k==='string');
        if(Array.isArray(v.notices))prefs.notices=v.notices.filter(r=>r&&typeof r.key==='string'&&typeof r.productId==='string'&&typeof r.name==='string'&&typeof r.msg==='string'&&['품절','재고 부족','안내'].includes(r.type)&&Number.isFinite(r.at)&&typeof r.read==='boolean');
        if(Array.isArray(v.noticeActive))prefs.noticeActive=v.noticeActive.filter(k=>typeof k==='string');
        for(const k of ['notify','fold','started','chartOverlay'])if(typeof v[k]==='boolean')prefs[k]=v[k];
        if(['1','7','30','90','12'].includes(v.chartDays))prefs.chartDays=v.chartDays;
        if(['cumulative','line','bar'].includes(v.chartMode))prefs.chartMode=v.chartMode;
        if(['revenue','profit','quantity'].includes(v.chartMetric))prefs.chartMetric=v.chartMetric;
    }catch{}
    inboxFilter='전체';window.DaxenDesign?.resetFilter();productFilter='active';$('product-search').value='';$('finder').value='';$('limit').value=prefs.limit;$('notify').checked=prefs.notify;
    $('matches').replaceChildren();$('item-analysis').replaceChildren();closeFloats();applyFold();selectPref(0);
}
function action(label,run,cls=''){
    const el=dxaiNode('button',label,cls);el.type='button';el.addEventListener('click',run);return el;
}
function applyFold(){
    $('main-app').classList.toggle('compact',prefs.fold);
    $('fold').textContent=prefs.fold?'›':'‹';$('fold').title=prefs.fold?'메뉴 펼치기':'메뉴 접기';$('fold').setAttribute('aria-label',$('fold').title);
}
function closeFloats(){
    $('matches').hidden=$('inbox').hidden=true;$('bell').setAttribute('aria-expanded','false');
}
function openQuestion(q){
    showWorkspacePage('ai-section');if(!dxaiReport)return;
    dxaiQuestionFilter='전체';$('dxai-question-search').value='';dxaiShowPage('questions');dxaiAnswer(q);
}
function searchAll(){
    closeFloats();const box=$('matches'),v=dxaiNormalize($('finder').value);box.replaceChildren();box.hidden=false;
    const group=(label,arr,fn,name)=>{if(!arr.length)return;box.append(dxaiNode('small',label+' · '+arr.length));for(const item of arr)box.append(action(name(item),()=>{closeFloats();$('finder').value='';fn(item)}))};
    const match=t=>dxaiNormalize(t).includes(v);
    const routes=Object.entries(workspacePages).filter(([id])=>id!=='inventory-section').map(([id,[name]])=>[name,()=>showWorkspacePage(id)]);
    routes.push(['판매 등록',()=>{showWorkspacePage('sales-section');suite.open('cart')}],['설정',()=>$('open-settings').click()],...Object.entries(dxaiPages).map(([k,[n]])=>[n,()=>{showWorkspacePage('ai-section');dxaiShowPage(k)}]));
    if(v)group('상품',products.filter(p=>match(p.name)||match(p.sku||'')),goToInventory,p=>p.name+' · '+(p.archived?'판매 종료':'재고 '+p.stock+'개'));
    group('메뉴',routes.filter(([n])=>match(n)),r=>r[1](),r=>r[0]);
    if(v)group('AI 질문',dxaiQuestions.filter(q=>match(q.q+q.tags)),openQuestion,q=>q.q);
    if(!box.childElementCount)box.append(dxaiEmpty('검색 결과가 없습니다.'));
}
function inboxItems(){
    const rows=joinedProducts().filter(p=>!p.archived&&p.stock<=prefs.limit).sort((a,b)=>a.stock-b.stock).map(p=>({p,type:p.stock===0?'품절':'재고 부족',msg:'현재 '+p.stock+'개 · 기준 '+prefs.limit+'개',key:JSON.stringify([p.id,p.stock,prefs.limit])}));
    if(salesHistory.length&&window.DaxenAnalytics?.analyze){
        const report=window.DaxenAnalytics.analyze(products,salesHistory,{limit:prefs.limit});
        for(const r of report.products)if(!r.archived&&r.stock>prefs.limit&&r.daysUntilStockout!==null&&r.daysUntilStockout<=7){
            rows.push({p:products.find(p=>p.id===r.productId),type:'안내',msg:'약 '+dxaiNumber(r.daysUntilStockout)+'일 내 소진 추정 · 재입고 검토',key:JSON.stringify([r.productId,r.stock,'forecast',r.recent30])});
        }
    }
    return rows;
}
function renderInbox(){
    const snapshot=window.DaxenDesign.syncNotices(prefs.notices,prefs.noticeActive,inboxItems(),prefs.read);
    prefs.notices=snapshot.notices;prefs.noticeActive=snapshot.active;
    if(snapshot.changed||prefs.read.length){prefs.read=[];savePrefs()}
    const rows=prefs.notices.slice().reverse(),left=rows.filter(r=>!r.read).length;
    $('unread').hidden=!prefs.notify||!left;$('unread').textContent=left>99?'99+':left;
    $('bell').setAttribute('aria-label','재고 알림 · 읽지 않음 '+left+'건');
    if(prefs.notify&&snapshot.unreadAdded)window.DaxenDesign.ringBell();
    const tabs=$('inbox-tabs'),list=$('inbox-list');tabs.replaceChildren();list.replaceChildren();
    const filter=t=>rows.filter(r=>t==='전체'||t===r.type);
    for(const t of ['전체','품절','재고 부족','안내']){
        const b=action(t+' '+filter(t).length,()=>{inboxFilter=t;renderInbox()});b.setAttribute('aria-pressed',String(inboxFilter===t));tabs.append(b);
    }
    for(const r of filter(inboxFilter)){
        const b=action('',()=>{
            r.read=true;savePrefs();renderInbox();
            const p=joinedProducts().find(p=>String(p.id)===r.productId);
            if(p){closeFloats();goToInventory(p)}
        },'notice-row');
        b.dataset.kind=r.type;b.classList.toggle('seen',r.read);
        const info=dxaiNode('span');info.append(dxaiNode('strong',r.name),dxaiNode('small',r.msg),dxaiNode('small',new Date(r.at).toLocaleString('ko-KR')));
        b.append(dxaiNode('b',r.type),info,dxaiNode('span',r.read?'✓':'›'));list.append(b);
    }
    if(!list.childElementCount)list.append(dxaiEmpty('해당 알림이 없습니다.'));
    $('read-all').disabled=!left;
}
function newProduct(){
    productFilter='active';$('product-search').value='';window.DaxenDesign?.resetFilter();showWorkspacePage('product-section');renderProducts();openCatalogRegister();
}
function refreshShell(){
    $('limit-message').textContent='재고 '+prefs.limit+'개 이하 상품';renderInbox();
    const guide=$('first-guide'),empty=$('no-products');guide.replaceChildren();empty.replaceChildren();
    empty.hidden=!!joinedProducts().length;
    if(!products.length)empty.append(dxaiNode('div','','bot'),dxaiNode('strong','등록된 상품이 없어요.'),action('첫 상품 등록',newProduct,'dxai-button dxai-primary'));
    guide.hidden=prefs.started||online.products.length>0;
    if(!guide.hidden){
        const done=[products.length>0,products.some(p=>p.baseStock>0)||inventoryHistory.some(h=>h.type==='in'),salesHistory.length>0,false];
        const steps=[
            ['상품 등록','첫 상품을 등록해 보세요.',newProduct],
            ['재고 입력','보유한 수량을 기록해 보세요.',()=>{const p=products.find(isActiveProduct);p?goToInventory(p):newProduct()}],
            ['판매 등록','판매 내역을 추가해 보세요.',()=>{if(products.some(isActiveProduct)){showWorkspacePage('sales-section');suite.open('cart')}else newProduct()}],
            ['분석 보기','매출과 재고 분석을 확인하세요.',()=>{prefs.started=true;savePrefs();guide.hidden=true;showWorkspacePage('ai-section')}]
        ];
        const completed=done.filter(Boolean).length,next=done.indexOf(false);
        const intro=dxaiNode('div','','dx-guide-intro'),art=dxaiNode('div','','dx-guide-art'),bot=dxaiNode('div','','bot');
        art.setAttribute('aria-hidden','true');art.append(bot);
        const copy=dxaiNode('div','','dx-guide-copy');
        copy.append(dxaiNode('h3','DAXEN 시작하기'),dxaiNode('p',steps[next][1]));
        intro.append(art,copy);
        const block=dxaiNode('div','','dx-guide-content'),head=dxaiNode('div','','dx-guide-head');
        const progress=dxaiNode('progress','','dx-guide-progress');progress.max=steps.length;progress.value=completed;
        progress.setAttribute('aria-label','시작하기 진행률');
        head.append(dxaiNode('strong',completed+' / '+steps.length+' 단계 완료','dx-guide-count'),progress,
            action('닫기',()=>{prefs.started=true;savePrefs();guide.hidden=true},'dx-guide-close'));
        const row=dxaiNode('div','','dx-guide-steps');
        steps.forEach(([label,description,fn],i)=>{
            const state=done[i]?'done':i===next?'current':'pending';
            const b=action('',fn,'dx-guide-step');
            b.dataset.state=state;b.setAttribute('aria-label',label+(done[i]?' · 완료':i===next?' · 다음 단계':''));
            if(i===next)b.setAttribute('aria-current','step');
            const number=dxaiNode('span',done[i]?'✓':String(i+1),'dx-guide-number');number.setAttribute('aria-hidden','true');
            b.append(number,dxaiNode('strong',label),dxaiNode('span',done[i]?'완료':i===next?'시작 →':'→','dx-guide-step-status'));
            if(DAXEN_READONLY&&storageMode==="cloud"&&i<3)b.disabled=true;
            row.append(b);
        });
        block.append(head,row);guide.append(intro,block);
    }
}
function selectPref(n){
    document.querySelectorAll('#pref-tabs button').forEach((b,i)=>b.setAttribute('aria-pressed',String(n===i)));
    document.querySelectorAll('#pref-views>.settings-section').forEach((el,i)=>el.hidden=![ [0,5],[1],[4],[2] ][n].includes(i));
}
function setupUnified(){
    const menu=document.querySelector('.sidebar .menu');
    for(const link of menu.querySelectorAll('a')){
        const label=link.textContent.replace('✦','').trim();link.title=label;link.setAttribute('aria-label',label);
        if(!link.querySelector('svg')){link.replaceChildren(dxaiNode('i','','ai-mark'));menu.insertBefore(link,menu.children[1]);}
        for(const n of [...link.childNodes])if(n.nodeType===3)n.remove();
        link.append(dxaiNode('span',label));
    }
    $('fold').onclick=()=>{prefs.fold=!prefs.fold;applyFold();savePrefs();requestAnimationFrame(dxaiDrawChart)};
    $('sidebar-plans').onclick=()=>openModePicker(true);
    $('finder').oninput=searchAll;$('finder').onfocus=searchAll;$('finder').onclick=searchAll;
    $('finder').onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing&&!$('matches').hidden)$('matches').querySelector('button')?.click()};
    $('bell').onclick=()=>{const open=$('inbox').hidden;closeFloats();if(open){renderInbox();$('inbox').hidden=false;$('bell').setAttribute('aria-expanded','true')}};
    $('read-all').onclick=()=>{prefs.notices.forEach(r=>r.read=true);savePrefs();renderInbox()};
    $('alert-prefs').onclick=()=>{closeFloats();$('open-settings').click();selectPref(2)};
    document.addEventListener('click',e=>{if(!e.target.closest('.finder,#bell,#inbox,#stock-card-open'))closeFloats()});
    document.addEventListener('keydown',e=>{if(e.key==='Escape'){closeFloats();if(!document.querySelector('dialog[open]'))closeModal('settings-modal')}});
    ['계정 정보','구독 및 요금제','알림 설정','데이터 관리'].forEach((t,i)=>$('pref-tabs').append(action(t,()=>selectPref(i))));
    selectPref(0);
    $('open-settings').addEventListener('click',()=>{selectPref(0);$('limit').value=prefs.limit;$('notify').checked=prefs.notify});
    $('limit-form').onsubmit=e=>{e.preventDefault();prefs.limit=Number($('limit').value);prefs.notify=$('notify').checked;
        if(savePrefs())showToast('알림 설정을 저장했어요.');updateDashboard();refreshProductDetail();if(!$('ai-section').hidden)renderDaxenAI();};
    for(const [k,t] of [['revenue','매출'],['profit','매출총이익'],['quantity','판매량']]){
        const b=action(t,()=>{trendKey=k;for(const x of $('trend-keys').children)x.setAttribute('aria-pressed',String(x===b));dxaiDrawChart()});
        b.dataset.metric=k;b.setAttribute('aria-pressed',String(k===trendKey));$('trend-keys').append(b);
    }
}
$('reveal').onclick=()=>{const input=$('auth-password');input.type=input.type==='password'?'text':'password';$('reveal').textContent=input.type==='password'?'보기':'숨기기'};
try{applyTheme(localStorage.getItem(DAXEN_THEME_KEY)||'dark')}catch{}
function delta(n){
    const el=dxaiNode('span',dxaiSigned(n),n>0?'rise':n<0?'fall':'flat');return el;
}
function series(p,days,key){
    const d=new Date();d.setHours(0,0,0,0);
    const day=t=>{const x=new Date(+t);return Date.UTC(x.getFullYear(),x.getMonth(),x.getDate())/86400000};
    const now=day(d),list=financialEvents().filter(s=>s.productId===p.id&&s.createdAt>0&&s.createdAt<=Date.now());
    const span=days||list.reduce((m,s)=>Math.max(m,now-day(s.createdAt)+1),1);
    const step=Math.max(1,Math.ceil(span/60)),values=Array(Math.ceil(span/step)).fill(0);
    for(const s of list){
        const offset=day(s.createdAt)-now+span-1;if(offset<0)continue;
        if(key==='profit'&&s.profit===null)return null;
        values[Math.floor(offset/step)]+=key==='quantity'?s.quantity:key==='profit'?s.profit:s.revenue;
    }
    return {values,step,span};
}
function spark(data,small=false){
    if(!data)return dxaiEmpty('원가 기록이 누락돼 이익을 계산할 수 없어요.');
    const {values:v,step,span}=data, box=dxaiNode('div','',small?'mini':'line-box');
    const c=dxaiNode('canvas');c.width=small?220:1200;c.height=small?68:230;box.append(c);
    const ctx=c.getContext('2d'),lo=Math.min(0,...v),hi=Math.max(1,...v),w=c.width,h=c.height;
    const x=i=>8+(w-16)*i/Math.max(1,v.length-1),y=n=>h-8-(h-16)*(n-lo)/(hi-lo);
    ctx.strokeStyle='#879aba40';ctx.lineWidth=1;
    for(let i=0;i<4;i++){ctx.beginPath();ctx.moveTo(0,8+(h-16)*i/3);ctx.lineTo(w,8+(h-16)*i/3);ctx.stroke()}
    ctx.beginPath();v.forEach((n,i)=>i?ctx.lineTo(x(i),y(n)):ctx.moveTo(x(i),y(n)));
    const tone=small&&v.at(-1)!==v.at(-2)?(v.at(-1)>v.at(-2)?'#f65769':'#489aff'):chartTone('quantity');ctx.lineJoin='round';ctx.strokeStyle=tone;ctx.lineWidth=small?5:4;ctx.stroke();
    if(v.length===1){ctx.fillStyle=tone;ctx.fillRect(4,y(v[0])-4,8,8)}
    ctx.lineTo(x(v.length-1),y(0));ctx.lineTo(x(0),y(0));ctx.closePath();ctx.fillStyle=tone+'19';ctx.fill();
    if(!small){
        const note=dxaiNode('small'),fmt=itemKey==='quantity'?dxaiQty:dxaiMoney;
        const display=i=>{const t=new Date();t.setDate(t.getDate()-span+1+i*step);const u=new Date(t);u.setDate(u.getDate()+step-1);
            note.textContent=dxaiDate(t)+(step>1?' ~ '+dxaiDate(Math.min(Date.now(),+u)):'')+' · '+fmt(v[i])+'   /   기간 합계 '+fmt(v.reduce((a,b)=>a+b,0))};
        display(v.length-1);c.onpointermove=e=>display(Math.max(0,Math.min(v.length-1,Math.round(e.offsetX/c.clientWidth*(v.length-1)))));box.append(note);
    }
    return box;
}
function productTrendChart(data,profitData){
    if(!data)return dxaiEmpty('원가 기록이 누락돼 이익을 계산할 수 없어요.');
    const {values,step,span}=data,box=dxaiNode('div','','productTrendChart'),graph=dxaiNode('div','','productTrendPlot'),hint=dxaiNode('small');
    hint.setAttribute('aria-live','polite');
    const fmt=itemKey==='quantity'?dxaiQty:dxaiMoney;
    const label=i=>{const t=new Date();t.setDate(t.getDate()-span+1+i*step);return (t.getMonth()+1)+'.'+t.getDate()};
    const total=dxaiNode('div','','productTrendTotal');
    total.append(dxaiNode('small',(itemKey==='quantity'?'순판매량':itemKey==='profit'?'매출총이익':'순매출')+' · 기간 합계'),dxaiNode('strong',fmt(values.reduce((a,b)=>a+b,0))));
    const secondary=itemKey==='revenue'&&profitData?.values.length===values.length?profitData.values:null;
    if(secondary){const extra=dxaiNode('div','','productProfitTotal');extra.append(dxaiNode('small','매출총이익 · 기간 합계'),dxaiNode('strong',fmt(secondary.reduce((a,b)=>a+b,0))));total.append(extra);}
    box.append(total,graph,hint);
    if(step>1)box.append(dxaiNode('small',step+'일 단위 집계 · 날짜는 구간 시작일'));
    suite.plot(graph,values,label,fmt,hint,itemKey,{partial:true,secondary});
    return box;
}
function drawProduct(p){
    const root=$('item-analysis');root.replaceChildren();
    if(!window.DaxenAnalytics?.analyze)return;
    const r=window.DaxenAnalytics.analyze([p],salesHistory,{limit:prefs.limit}).products[0];
    const head=dxaiNode('div','','bar'),change=delta(r.trendPercent);
    change.title='오늘을 제외한 직전 두 주 판매량 비교';
    head.append(dxaiNode('h3','상품별 판매 추이'),change);
    const tools=dxaiNode('div','','switches detail-chart-controls'),metrics=dxaiNode('div','','metric-switches'),periods=dxaiNode('div','','period-switches');
    metrics.setAttribute('role','group');metrics.setAttribute('aria-label','그래프 지표');periods.setAttribute('role','group');periods.setAttribute('aria-label','그래프 기간');
    for(const [key,label] of [['quantity','판매량'],['revenue','매출'],['profit','매출총이익'],[7,'7일'],[30,'30일'],[0,'전체']]){
        const b=action(label,()=>{if(typeof key==='number')itemDays=key;else itemKey=key;drawProduct(p)});
        if(typeof key==='string')b.dataset.metric=key;
        b.setAttribute('aria-pressed',String(key===itemKey||key===itemDays));(typeof key==='string'?metrics:periods).append(b);
    }
    tools.append(metrics,periods);
    const margin=r.revenue>0&&r.grossProfit!==null?dxaiPercent(100*r.grossProfit/r.revenue):'데이터 부족';
    const text='누적 매출총이익 '+dxaiMoney(r.grossProfit)+' · 마진율 '+margin;
    const meta=dxaiNode('p',text,'detail-chart-meta');
    root.append(head,meta,tools,productTrendChart(series(p,itemDays,itemKey),itemKey==='revenue'?series(p,itemDays,'profit'):null));
    if(!p.archived)root.append(dxaiNode('p',p.stock===0?'품절 · 입고 일정을 확인하세요.':r.daysUntilStockout!=null?'최근 30일 판매 속도 기준 약 '+dxaiNumber(r.daysUntilStockout)+'일 후 소진 추정':p.stock<=prefs.limit?'재고 부족 · 현재 '+p.stock+'개 남았습니다.':'판매 기록이 쌓이면 재고 소진 시점을 추정합니다.','advice'));
}
function renderBrief(r){
    const active=r.products.filter(p=>!p.archived);
    const historical=!!r.historical,asOf=Date.parse(r.asOf),list=financialEvents().filter(e=>+e.createdAt<=asOf),now=new Date(asOf),mid=new Date(now.getFullYear(),now.getMonth(),now.getDate()),prev=new Date(+mid);
    prev.setDate(prev.getDate()-1);
    const month=new Date(now.getFullYear(),now.getMonth(),1),last=new Date(now.getFullYear(),now.getMonth()-1,1);
    const cur=list.filter(e=>e.createdAt>=month),old=list.filter(e=>e.createdAt>=last&&e.createdAt<month);
    const total=(arr,k='revenue')=>arr.some(e=>e[k]==null)?null:arr.reduce((v,e)=>v+e[k],0);
    const dayLabel=historical?'선택일':'오늘',compareLabel=historical?'전날 전체 대비':'어제 같은 시간 대비';
    for(const id of ['ai-grade-details','leaders','quick-panels','ai-insight-jump'])if($(id))$(id).hidden=historical;
    if($('ai-metrics-note'))$('ai-metrics-note').textContent=historical?'선택일 이전 7일 · 직전 7일 비교':'최근 7일(오늘 제외) · 직전 7일 비교';
    if($('ai-share-note'))$('ai-share-note').textContent=dayLabel+' 순매출 · '+compareLabel;
    const rate=(x,y)=>delta(y>0&&x!=null?(x-y)*100/y:null);
    const daily=window.DaxenAnalytics.dailyRanges(+now);
    const kpi=$('vKpi');kpi.replaceChildren();
    const cards=[
     [dayLabel+' 매출',dxaiMoney(r.today.revenue),rate(r.today.revenue,r.yesterdaySameTime.revenue),compareLabel,'M3 6a9 3 0 1 0 18 0a9 3 0 1 0-18 0M3 6v12c0 4 18 4 18 0V6M3 12c0 4 18 4 18 0'],
     [historical?(now.getMonth()+1)+'월 선택일까지 누적 매출':'이번 달 누적 매출',dxaiMoney(total(cur)),rate(total(cur),total(old)),'전월 전체 대비','M4 20v-6h3v6zM11 20V9h3v11zM18 20V3h3v17z'],
     [dayLabel+' 매출총이익',dxaiMoney(r.today.profit),rate(r.today.profit,r.yesterdaySameTime.profit),compareLabel,'M7 3h10v5q0 7-5 7T7 8zM7 5H3q0 6 5 6M17 5h4q0 6-5 6M12 15v6M7 21h10'],
     ['재고 부족 상품',dxaiQty(r.low.length),dxaiNode('span',r.low.length?'재입고 확인':active.length?'✓ 재고 정상':'등록 대기'),'','M12 2 2 7v10l10 5 10-5V7zM2 7l10 5 10-5M12 12v10M7 5l10 5'],
     ['등록 상품',dxaiQty(new Set(joinedProducts().filter(p=>!p.archived).map(p=>p.familyId||p.id)).size),dxaiNode('span','판매 중 · 옵션 통합'),'','M2 12 12 2h10v10L12 22zM16 7h1v1h-1z']
    ];
    for(const [name,value,change,period,path] of historical?cards.slice(0,3):cards){
      const card=dxaiNode('article');card.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="'+path+'"/></svg>';
      const note=dxaiNode('small',period?period+'  ':'');note.append(change);
      card.append(dxaiNode('span',name),dxaiNode('strong',value),note);kpi.append(card)
    }
    const title=$('headline');title.replaceChildren();
    const h=dxaiNode('strong',dayLabel+' 매출 '+dxaiMoney(r.today.revenue)+'  ·  순판매량 '+dxaiQty(r.today.quantity));
    const line=dxaiNode('p',compareLabel+'  ');line.append(rate(r.today.revenue,r.yesterdaySameTime.revenue),dxaiNode('span','   ·   '+dayLabel+' 매출총이익 '+dxaiMoney(r.today.profit)));
    title.append(h,line);
    const map=new Map();
    for(const e of list){
      if(e.createdAt<prev||(e.createdAt<mid&&+e.createdAt>=daily.previousEnd))continue;
      const p=products.find(x=>x.id===e.productId),id=p?.familyId||e.productId;
      if(!map.has(id))map.set(id,{name:p?.familyName||p?.name||e.productName,v:0,b:0});
      map.get(id)[e.createdAt>=mid?'v':'b']+=e.revenue
    }
    const sorted=[...map.values()].sort((a,b)=>b.v-a.v),net=total(list.filter(e=>e.createdAt>=mid)),ok=net>0&&sorted.every(x=>x.v>=0);
    const share=$('vShare'),donut=dxaiNode('div','','vDonut'),legend=dxaiNode('div','','vLegend');
    share.replaceChildren(donut,legend);let at=0;
    const stops=sorted.map(({name,v,b},i)=>{
      const c=['#3985ff','#16d9ae','#ad50ff','#ffb735','#ff5781'][i]||'hsl('+i*137+' 70% 60%)',pct=ok?v/net*100:0;
      const row=dxaiNode('div'),nameBox=dxaiNode('span',name);row.style.setProperty('--dot',c);
      nameBox.append(dxaiNode('small',dxaiMoney(v)+(ok?' · '+pct.toFixed(1)+'%':'')));
      row.append(nameBox,b>0?rate(v,b):dxaiNode('span','—'));legend.append(row);
      return c+' '+at+'% '+(at+=pct)+'%'
    });
    if(ok)donut.style.background='conic-gradient('+stops.join(',')+')';
    donut.append(dxaiNode('strong',dayLabel+' 순매출\n'+dxaiMoney(net)));
    if(!ok)legend.append(dxaiNode('small','순매출이 없거나 음수 상품이 있어 비중을 생략했어요.'));
    if($('ai-insight-note'))$('ai-insight-note').textContent=historical?'선택일 판매·환불 기록 분석':'지금 확인할 내용';
    if(historical){
      const area=$('dxai-brief-insights');area.replaceChildren();
      const insight=(name,description)=>{const block=dxaiNode('div','','dxai-insight');const copy=dxaiNode('span','','dxai-insight-text');copy.append(dxaiNode('strong',name),dxaiNode('span',description));block.append(dxaiNode('span','✦','dxai-insight-icon blue'),copy);area.append(block)};
      insight('전날 대비 순매출',r.yesterdaySameTime.revenue>0?dxaiSigned((r.today.revenue-r.yesterdaySameTime.revenue)*100/r.yesterdaySameTime.revenue):'비교할 전날 매출이 부족해요.');
      const top=sorted.find(p=>p.v>0);if(top)insight('순매출 상위 상품',top.name+' · '+dxaiMoney(top.v));
      insight('환불 기록',dxaiMoney(r.today.refund)+' · '+dxaiQty(r.today.returnedQuantity)+' 반품');
      return;
    }
    const colors=['#31c898','#5199ff','#f0b53d','#ff6b79','#ba83f7','#8193ad'];
    let offset=0;const slices=[];
    [...$('dxai-grade-summary').children].forEach((b,i)=>{
        const n=active.filter(p=>p.grade===Object.keys(dxaiGrades)[i]).length, end=offset+(active.length?100*n/active.length:0);
        if(n)slices.push(colors[i]+' '+offset+'% '+end+'%');offset=end;
        b.style.setProperty('--dot',colors[i]);b.lastChild.textContent=n+'개'+(active.length?' · '+dxaiNumber(100*n/active.length)+'%':'');
    });
    const ring=$('ring');ring.style.background=slices.length?'conic-gradient('+slices.join(',')+')':'var(--ai-border)';ring.replaceChildren(dxaiNode('strong','판매 중\n'+active.length+'개'));
    const leaders=$('leaders');leaders.replaceChildren(dxaiNode('h4','주요 상품 · 7일 추이 / 어제 같은 시간 대비'));
    for(const p of active.sort((a,b)=>b.recent7-a.recent7).slice(0,3)){
        const b=action('',()=>dxaiSelectProduct(p),'leader');b.append(dxaiNode('span',p.name),spark(series({id:p.productId},7,'quantity'),true),rate(p.today?.quantity,total(list.filter(e=>e.productId===p.productId&&e.createdAt>=prev&&e.createdAt<daily.previousEnd),'quantity')));leaders.append(b)
    }
    if(!active.length)leaders.append(action('상품 등록',newProduct,'dxai-button'));
    const quick=$('quick-panels');quick.replaceChildren();
    const tile=(name,page)=>{const a=dxaiNode('article','','dxai-panel');a.append(action(name+'  ›',()=>dxaiShowPage(page),'tile-title'));quick.append(a);return a};
    const q=tile('AI 질문 검색','questions'),input=dxaiNode('input');input.placeholder='재고, 마진율, 성장률 검색';input.setAttribute('aria-label','브리핑 질문 검색');input.type='search';q.append(input);
    const qs=dxaiNode('div');q.append(qs);
    const show=()=>{qs.replaceChildren();const v=dxaiNormalize(input.value);const list=v?dxaiQuestions.filter(i=>dxaiNormalize(i.q+i.tags).includes(v)):[dxaiQuestions[0],dxaiQuestions[10],dxaiQuestions[9]];
        for(const item of list.slice(0,3))qs.append(action(item.q,()=>openQuestion(item),'quick-question'));if(!list.length)qs.append(dxaiEmpty('일치하는 질문이 없습니다.'))};
    input.oninput=show;show();
    const personal=tile('나의 분석','personal');
    for(const id of dxaiPrefs.personal.slice(0,4)){const m=dxaiMetrics[id],row=dxaiNode('div','','bar');row.append(dxaiNode('span',m.name),dxaiNode('strong',m.value(r)));personal.append(row)}
    const growth=tile('성장 시뮬레이션','growth'),scale=dxaiNode('select');scale.setAttribute('aria-label','판매 규모 배율');
    for(const n of [1.5,2,3,4,5])scale.add(new Option(n+'배 판매 가정',n));scale.value=$('dxai-growth-input').value;
    if(!scale.value)scale.add(new Option($('dxai-growth-input').value+'배 판매 가정',$('dxai-growth-input').value,true,true));
    const result=dxaiNode('div');growth.append(scale,result);
    scale.onchange=()=>{$('dxai-growth-input').value=scale.value;dxaiRenderGrowth();result.replaceChildren();
        if(!r.covered30||!r.month.count||r.month.revenue<=0||r.month.quantity<=0){result.append(dxaiEmpty('30일 이상 기록과 양수인 순매출·순판매량이 필요합니다.'));return}
        for(const [key,name] of [['revenue','가정 매출'],['profit','가정 매출총이익']]){const line=dxaiNode('div','','bar');line.append(dxaiNode('span',name),dxaiNode('strong',dxaiMoney(r.month[key]===null?null:r.month[key]*scale.value)));result.append(line)}
        result.append(dxaiNode('small','최근 30일 단가·구성 유지 가정'))};scale.onchange();
}

function chooseOperation(mode){$("stock-entry").hidden=mode!=="stock";$("detail-sale-entry").hidden=mode!=="sale";document.querySelectorAll("[data-operation]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.operation===mode)));}

// Returns are stored as immutable entries attached to the original sale.
// No additional database columns are needed. Refunds are bookkeeping only.
function returnSummary(sale){return window.DaxenAnalytics.returnTotals(sale);}
function financialEvents(){return window.DaxenAnalytics.saleEvents(joinedSales());}
function returnExportRows(){
    return salesHistory.flatMap(s=>returnSummary(s).entries.map(r=>({
        판매ID:s.id,반품ID:r.id,상품명:s.productName,판매일:new Date(Number(s.createdAt)).toLocaleString("ko-KR"),반품일:new Date(r.createdAt).toLocaleString("ko-KR"),반품수량:r.quantity,환불액:r.refund,정상재고복구:r.restock?r.quantity:0,메모:r.memo||""
    })));
}
function decorateSaleRow(row,sale,moneyCell){
    const t=returnSummary(sale),cell=row.cells[row.cells.length-1];
    if(t.quantity){
        row.cells[moneyCell].append(dxaiNode("small","환불 −"+formatMoney(t.refund)+" · 순매출 "+formatMoney(Number(sale.quantity)*Number(sale.salePrice)-t.refund),"return-note"));
        for(const b of cell.querySelectorAll(".sales-edit-button,.sales-delete-button")){b.disabled=true;b.title="반품 기록을 먼저 확인하세요.";}
    }
    if(products.some(p=>p.id===sale.productId)&&t.quantity<Number(sale.quantity)){
        (cell.querySelector?.(".history-action-buttons")||cell).append(action("반품·환불",()=>openReturnDialog(sale),"return-action"));
    }
    if(t.quantity){
        const details=document.createElement("details");
        details.className="return-entries";
        details.append(dxaiNode("summary","반품 "+t.quantity+"개 · "+t.entries.length+"건"));
        for(const r of [...t.entries].reverse()){
            const block=dxaiNode("div","","return-record");
            block.append(dxaiNode("strong",r.quantity+"개 · 환불 "+formatMoney(r.refund)),dxaiNode("small",new Date(r.createdAt).toLocaleString("ko-KR")+" · "+(r.restock?"정상 재고 복구":"불량·재고 미복구")),dxaiNode("small",r.memo||""));
            block.append(action("기록 취소",()=>undoReturn(sale,r),"return-undo"));
            details.append(block);
        }
        cell.append(details);
    }
}
function commitReturnChange(sale,entries){
    if(!['guest','cloud'].includes(storageMode)||!salesHistory.includes(sale))return false;
    const snapshot=JSON.stringify({products,inventoryHistory,salesHistory});
    sale.returns=entries;
    if(!recalculateProductStocks()||!saveAllData()){
        // Restore every ledger and stock-after value if validation or persistence failed.
        const prev=JSON.parse(snapshot);
        products=prev.products;inventoryHistory=prev.inventoryHistory;salesHistory=prev.salesHistory;
        renderProducts();renderInventoryHistory();renderSalesHistory();
        showToast("처리할 수 없습니다. 반품 수량, 재고 및 저장 상태를 확인하세요.","error");
        return false;
    }
    renderProducts();renderInventoryHistory();renderSalesHistory();
    if(!$("ai-section").hidden)renderDaxenAI();
    return true;
}
function openReturnDialog(sale){
    const dialog=$("return-dialog"),form=$("return-form");
    if(dialog.open||$("return-commit").dataset.savePending==="true"||!salesHistory.includes(sale)||!['guest','cloud'].includes(storageMode))return;
    const scopeUser=currentUser?.id,scopeMode=storageMode;
    const t=returnSummary(sale),remaining=Number(sale.quantity)-t.quantity;
    if(remaining<=0)return showToast("이미 전체 반품된 판매 기록입니다.","error");
    const product=products.find(p=>p.id===sale.productId);
    if(!product)return showToast("상품을 찾을 수 없어요.","error");
    form.reset();
    $("return-product").textContent=product.name+" · "+sale.quantity+"개 판매 · "+formatMoney(sale.salePrice)+"/개";
    $("return-remaining").textContent="반품 가능 "+remaining+"개 · 이미 반품 "+t.quantity+"개";
    const q=$("return-qty"),amount=$("return-refund"),preview=$("return-preview"),error=$("return-error");
    q.max=remaining;q.value=1;error.textContent="";
    const limit=()=>Math.min(Number(q.value)*Number(sale.salePrice),Number(sale.quantity)*Number(sale.salePrice)-t.refund);
    const normal=()=>form.querySelector('input[name="return-condition"]:checked')?.value==="normal";
    const sync=(reset=false)=>{
        const n=Number(q.value),max=limit();
        amount.max=Number.isFinite(max)?Math.max(0,max):0;
        if(reset)amount.value=Number.isFinite(max)?Math.max(0,max):0;
        const valid=Number.isSafeInteger(n)&&n>=1&&n<=remaining&&amount.value!==""&&Number.isFinite(Number(amount.value))&&Number(amount.value)>=0&&Number(amount.value)<=max+1e-7;
        $("return-commit").disabled=!valid||$("return-commit").dataset.savePending==="true";
        const value=Number(amount.value),cost=hasValidCostSnapshot(sale)?Number(sale.costSnapshot):null;
        const profit=normal()?(cost===null?null:-value+n*cost):-value;
        preview.replaceChildren(
          dxaiNode("p","처리 후 재고 "+(valid?product.stock+(normal()?n:0):"—")+"개"),
          dxaiNode("p","매출 변화 "+(valid?dxaiMoney(-value):"—")),
          dxaiNode("p","매출총이익 변화 "+(valid?dxaiMoney(profit):"—"))
        );
    };
    q.oninput=()=>sync(true);amount.oninput=()=>sync();form.onchange=()=>sync();
    sync(true);
    form.onsubmit=async e=>{
        e.preventDefault();
        const button=$("return-commit");if(button.dataset.savePending==="true")return;
        if(scopeMode!==storageMode||scopeUser!==currentUser?.id||!salesHistory.includes(sale)){dialog.close();return showToast("계정 또는 데이터가 변경되었습니다.","error");}
        const r={id:createId(),quantity:Number(q.value),refund:Number(amount.value),restock:normal(),memo:$("return-memo").value.trim().slice(0,200),createdAt:Date.now()};
        const current=returnSummary(sale).entries;
        const proposed=[...current,r];
        if(!form.checkValidity()){form.reportValidity();return;}
        try{window.DaxenAnalytics.returnTotals({...sale,returns:proposed});}catch{error.textContent="반품 가능 수량과 환불 금액을 확인하세요.";return;}
        button.disabled=true;
        if(!commitReturnChange(sale,proposed)){sync();return;}
        button.dataset.savePending="true";
        const identity=storageMode+":"+String(currentUser?.id||"");
        try{await confirmOperationFeedback(button,"반품 기록을 저장했어요. 재고와 매출에 반영했습니다.",identity)}
        finally{delete button.dataset.savePending;if(identity===storageMode+":"+String(currentUser?.id||"")&&dialog.open)dialog.close()}
    };
    $("return-cancel").onclick=()=>dialog.close();
    dialog.showModal();
    q.focus();
}
async function undoReturn(sale,entry){
    if(!salesHistory.includes(sale)||!returnSummary(sale).entries.includes(entry))return;
    if(!await daxenConfirm("반품 기록을 취소할까요? 재고와 매출 조정을 되돌립니다. 실제 결제나 환불은 변경되지 않습니다."))return;
    if(!salesHistory.includes(sale)||!returnSummary(sale).entries.includes(entry))return;
    if(commitReturnChange(sale,returnSummary(sale).entries.filter(r=>r!==entry)))showToast("반품 기록을 취소했습니다.");
}
// DAXEN 12.17 · Plan previews never update subscription_plan.
const suite=(()=>{
 const el=$, esc=escapeHTML, dlg=el('sxDialog'), body=el('sxContent'), dev=['localhost','127.0.0.1','[::1]',''].includes(location.hostname);
 let level=0, book, owner, generation=0;
 const plans=['free','pro','business'], db=()=>storageMode==='guest'?sessionStorage:localStorage;
 const key=()=> 'daxen.operations.v1.'+prefKey();
 const required={cart:0,ops:1,variants:1,supply:1,bulk:1,price:2,report:2,launch:2,strategy:2};
 const won=n=>n==null?'원가 누락':formatMoney(n),sum=(arr,k)=>arr.reduce((n,x)=>n+Number(x[k]),0);
 const ymd=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
 const today=()=>ymd(new Date()), month=()=>today().slice(0,7);
 const valid=()=>owner===key()&&['guest','cloud'].includes(storageMode);
 const failure=m=>{throw Error(m)};
 const check=(ok,m)=>{if(!ok)failure(m)};
 const num=v=>{check(String(v??'').trim()!==''&&Number.isSafeInteger(+v)&&+v>=0,'금액과 수량은 0 이상의 정수로 입력하세요.');return +v};
 const product=id=>products.find(p=>p.id===id);
 const panel=(title,html)=>`<article><h3>${title}</h3>${html}</article>`;
 const option=(v,l)=>`<option value="${esc(String(v))}">${esc(String(l))}</option>`;
 const picker=(id,all=false)=>`<label>상품<select id="${id}" required>${products.filter(p=>all||isActiveProduct(p)).map(p=>option(p.id,p.name)).join('')}</select></label>`;
 const field=(name,label,type='text',value='',extra='')=>`<label>${label}<input id="${name}" type="${type}" value="${esc(String(value))}" ${type==='number'?'min="0" step="1"':'maxlength="100"'} ${extra} required></label>`;
 const table=(heads,rows)=>`<div class="sxScroll"><table><thead><tr>${heads.map(x=>`<th>${x}</th>`).join('')}</tr></thead><tbody>${rows.map(r=>'<tr>'+r.map(x=>`<td>${x}</td>`).join('')+'</tr>').join('')}</tbody></table>${rows.length?'':'<p>기록이 없어요.</p>'}</div>`;
 const tiles=items=>'<div class="businessTiles">'+items.map(([name,value,tone='neutral',extra=''])=>'<article data-tone="'+tone+'"><small>'+name+'</small><strong>'+value+'</strong>'+extra+'</article>').join('')+'</div>';
 const meter=(value,tone)=>Number.isFinite(value)&&value>=0&&value<=100?'<progress class="bizMeter" data-tone="'+tone+'" max="100" value="'+value+'" aria-label="비율"></progress>':'';
 const line=(name,value)=>`<div class="sxFlex"><span>${name}</span><b>${value}</b></div>`;
 const form=(id,html,label)=>`<form id="${id}" class="sxFlex">${html}<button class="sxPrimary">${label}</button></form>`;
 function reset(){
  generation++; el('view17').close(); dlg.close();el('catalog-register').close();productDirectMode=false;body.replaceChildren();owner=key();
  book={goals:{},expenses:[],suppliers:[],orders:[],runs:[]};
  try{Object.assign(book,JSON.parse(db().getItem(owner)||'{}'))}catch{book=null}
  el('sxFamily').replaceChildren();el('sxDev').hidden=!dev;el('sxPlan').selectedIndex=2;
  el('sxMetric').value=prefs.chartMetric||'revenue';el('sxDays').value=prefs.chartDays||'30';if(el('sxChartMode'))el('sxChartMode').value=prefs.chartMode||'cumulative';el('sxOverlay').checked=prefs.chartOverlay!==false;el('sale-history-find').value='';el('sale-history-period').value='today';el('sale-history-day').value='';el('sale-period-picker').open=false;access();
 }
 function access(){
  level=dev?el('sxPlan').selectedIndex:Math.max(0,plans.indexOf(subscriptionPlan));
  document.querySelectorAll('[data-tool]').forEach(b=>b.hidden=level<required[b.dataset.tool]);
  el('sxMetric').hidden=!level;if(!level)el('sxMetric').value='revenue';
  el('sxCompare').hidden=!level;el('sxCompareDetails').hidden=!level;
  el('sxBar').hidden=!level;
 }
 function storeBook(change){
  check(valid()&&book,'현재 계정의 기기 저장소를 확인하세요.');
  const copy=structuredClone(book);change(copy);db().setItem(owner,JSON.stringify(copy));book=copy;overview();
 }
 function commit(change,cartOnly=false){
  check(valid()&&(level||cartOnly),'세션과 플랜을 확인하세요.');
  const old=structuredClone({products,inventoryHistory,salesHistory});
  try{change();check(recalculateProductStocks()&&saveAllData(),'재고 또는 저장 공간을 확인하세요.')}
  catch(e){products=old.products;inventoryHistory=old.inventoryHistory;salesHistory=old.salesHistory;renderProducts();throw e}
  renderProducts();renderInventoryHistory();renderSalesHistory();
 }
 function bind(id,fn,event='onsubmit'){
  const session=generation;
  el(id)[event]=async e=>{e.preventDefault();el('sxError').textContent='';
   try{check(session===generation&&valid(),'계정이 변경됐어요.');await fn(e)}
   catch(err){el('sxError').textContent=err.message}};
 }
 function period(type,shift=0,at=Date.now()){
  const d=new Date(at),y=d.getFullYear(),m=d.getMonth(),t=d.getDate();
  return type==='일'?new Date(y,m,t+shift):type==='월'?new Date(y,m+shift,1):new Date(y+shift,0,1)
 }
 const between=(events,a,b)=>events.filter(x=>+x.createdAt>=+a&&+x.createdAt<+b);
 function comparison(a,b){
  if(b<=0||a==null||b==null)return '<span>비교 보류</span>';
  return a===b?'— 0%':'<strong class="'+(a>b?'sxUp':'sxDown')+'">'+(a>b?'▲ +':'▼ −')+Math.abs((a-b)*100/b).toFixed(1)+'%</strong>'
 }
 const deltaHTML=(a,b)=>b>0?`<b class="${a>b?'sxUp':a<b?'sxDown':''}">${a>b?'+':''}${((a-b)*100/b).toFixed(1)}%</b>`:'비교 보류';
 function overview(){
  if(!valid())return;
  const scope=reportScope(),now=scope.now,partial=!scope.historical,compareLabel=scope.historical?"전날 전체 대비":"어제 같은 시간 대비",daily=window.DaxenAnalytics.dailyRanges(now),events=financialEvents().filter(e=>+e.createdAt<=now), n=+el('sxDays').value, metric=el('sxMetric').value, unit=metric==='quantity'?v=>v.toLocaleString()+'개':won;
  const basePeriod=(type,shift=0)=>period(type,shift,now);
  const steps=Array.from({length:n+1},(_,i)=>basePeriod(n===12?'월':'일',i-n+1));
  const rows=between(events,steps[0],steps[n]),values=steps.slice(0,-1).map((a,i)=>sum(between(rows,a,steps[i+1]),metric));
  const missing=metric==='profit'&&rows.some(x=>x.profit==null),canOverlay=level>0&&metric==='revenue',overlay=canOverlay&&el('sxOverlay').checked===true;
  const known=rows.every(x=>x.profit!=null),shown=overlay&&known;
  el('sxOverlayWrap').hidden=!canOverlay;
  const mode=el('sxChartMode')?.value||'cumulative',bucket=n===1?'시간별':n===12?'월별':'일별';
  const metricLabel=metric==='revenue'?'매출':metric==='profit'?'매출총이익':'판매량';
  el('sxTrendLegend').textContent=(mode==='cumulative'?'기간 누적':bucket)+' '+metricLabel+(partial?' · 마지막 구간 집계 중('+ (mode==='bar'?'연한 막대':'점선')+')':n===12?' · 선택일까지 집계':' · 마감 기준');
  el('sxTrendLegend').dataset.metric=metric;
  el('sxProfitLegend').hidden=!shown;
  if(overlay&&!known)el('sxTrendLegend').textContent+=' · 원가 누락으로 이익 비교 보류';
  el('sxTitle').textContent=el('sxMetric').selectedOptions[0].text+' 추이';
  el('sxTotal').textContent=missing?'원가 누락':unit(sum(rows,metric));
  const totalLabel=el('sxTotalLabel');
  if(totalLabel)totalLabel.textContent=(n===1?'하루 합계 · '+ymd(new Date(now)):'기간 합계 · '+ymd(steps[0])+' ~ '+ymd(new Date(now)));
  const graph=el('sxGraph');graph.replaceChildren();graph.onclick=null;graph.onkeydown=null;el('sxHint').textContent='';
  if(missing)graph.innerHTML='<div class="noSales">판매 원가가 누락된 기간이에요.</div>';
  if(!missing){
   if(!rows.length){graph.innerHTML='<div class="noSales">이 기간에는 판매·반품 기록이 없어요.</div>';if(storageMode==='guest'&&window.DaxenBatch){const sample=action('예시 그래프 보기',()=>window.DaxenBatch.sampleChart(),'dx-sample-open');sample.onclick=e=>{e.stopPropagation();window.DaxenBatch.sampleChart()};graph.firstChild.append(sample)}}else if(n===1){
    const hourly=Array(new Date(now).getHours()+1).fill(0),other=hourly.slice();
    for(const e of rows){const h=new Date(+e.createdAt).getHours();hourly[h]+=e[metric];if(shown)other[h]+=e.profit;}
    plot(graph,hourly,i=>i+'시',unit,el('sxHint'),metric,{partial:partial,secondary:shown?other:null,mode})
   }else plot(graph,values,i=>ymd(steps[i]).slice(n===12?0:5,n===12?7:10),unit,el('sxHint'),metric,{partial:partial,secondary:shown?steps.slice(0,-1).map((a,i)=>sum(between(rows,a,steps[i+1]),'profit')):null,mode});
   graph.onclick=e=>{if(e.target?.tagName!=='CANVAS')details(false)};
   graph.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();details(false)}};
  }
  const prior=new Map();
  el('sxShareBasis').textContent=n===1?'순매출 비중 · '+compareLabel:'순매출 비중 · 직전 동일 길이 기간 대비';
  for(const e of (n===1?between(events,daily.previousStart,daily.previousEnd):between(events,basePeriod(n===12?'월':'일',1-2*n),steps[0]))){
   const id=product(e.productId)?.familyId||e.productId;prior.set(id,(prior.get(id)||0)+e.revenue)
  }
  const cur=between(events,basePeriod('월'),basePeriod('월',1)),prev=between(events,basePeriod('월',-1),basePeriod('월')),before=events.filter(e=>+e.createdAt<+basePeriod('일'));
  const note=(id,html)=>{const node=el('diff-'+id);if(node)node.innerHTML=html};
  const gross=l=>l.some(e=>e.profit==null)?null:sum(l,'profit');
  note('month-total-sales','전월 전체 대비 '+comparison(sum(cur,'revenue'),sum(prev,'revenue')));
  const todayRows=between(events,daily.start,daily.end), priorRows=between(events,daily.previousStart,daily.previousEnd);
  note('total-sales',compareLabel+' '+comparison(sum(todayRows,'revenue'),sum(priorRows,'revenue')));
  note('total-profit',compareLabel+' '+comparison(gross(todayRows),gross(priorRows)));
  const active=joinedProducts().filter(isActiveProduct),low=active.filter(p=>p.stock<=prefs.limit).length;
  note('low-stock',!active.length?'등록 대기':low?'⚠ 보충 필요':'✓ 재고 정상');
  el('low-stock')?.closest?.('.stat-card')?.setAttribute('data-stock-state',active.some(p=>p.stock===0)?'out':low?'low':active.length?'ok':'empty');
  el('stock-card-open').onclick=()=>{closeFloats();inboxFilter='재고 부족';if(active.some(p=>p.stock===0))inboxFilter='전체';renderInbox();el('inbox').hidden=false;el('bell').setAttribute('aria-expanded','true')};
  if(el('low-stock')?.classList?.toggle)el('low-stock').classList.toggle('healthy',!low);
  note('product-count','현재 재고 '+sum(active,'stock').toLocaleString()+'개');
  const map=new Map();
  for(const r of rows){const p=joinedProducts().find(x=>x.id===r.productId),id=p?.familyId||r.productId;if(!map.has(id))map.set(id,{p,name:p?.familyName||p?.name||r.productName,value:0});map.get(id).value+=r.revenue}
  for(const [id,last] of prior){
   if(!map.has(id)&&last>0){const p=products.find(x=>(x.familyId||x.id)===id);if(p)map.set(id,{p,name:p.familyName||p.name,value:0})}
  }
  const list=[...map.values()].filter(r=>r.value||prior.get(r.p?.familyId||r.p?.id)>0).sort((a,b)=>b.value-a.value),total=sum(rows,'revenue'),pie=total>0&&list.every(r=>r.value>=0);
  const share=el('sxShare');share.innerHTML='<div class="sxLegend"></div>';const legend=share.firstChild;
  if(!list.length){legend.textContent='해당 기간에 순매출이 없어요.'}
  const colors=['#357af7','#20baab','#9564ec','#f5a733','#eb6685','#4caada'];let start=0;
  const stops=list.map((r,i)=>{
   const color=colors[i]||'hsl('+i*137.5+' 63% 56%)',pct=pie?r.value/total*100:0,stop=color+' '+start+'% '+(start+=pct)+'%';
   const b=action('',()=>r.p&&goToInventory(r.p));b.disabled=!r.p;b.innerHTML=`<i style="background:${color}"></i><span>${esc(r.name)}</span><b>${won(r.value)} ${pie?'· '+pct.toFixed(1)+'%':''}</b>`;b.innerHTML+='<em>'+comparison(r.value,prior.get(r.p?.familyId||r.p?.id)??0)+'</em>';legend.append(b);return stop
  });
  if(pie){
   const ring=dxaiNode('div','','sxRing');ring.style.background='conic-gradient('+stops.join(',')+')';const center=dxaiNode('strong',won(total));ring.append(center);share.prepend(ring);
   const hit=e=>{const a=ring.getBoundingClientRect(),x=e.clientX-a.left-a.width/2,y=e.clientY-a.top-a.height/2;if(Math.hypot(x,y)<a.width*.35)return -1;let v=((Math.atan2(y,x)/Math.PI/2+1.25)%1)*total;return list.findIndex(r=>(v-=r.value)<=0)};
   const selectedArc=dxaiNode('div','','dx-donut-arc');selectedArc.setAttribute('aria-hidden','true');ring.append(selectedArc);
   ring.onpointermove=e=>{const i=hit(e),r=list[i];center.textContent=r?r.name+' '+(r.value/total*100).toFixed(1)+'%':won(total);if(!r){selectedArc.style.background='none';return}const a=list.slice(0,i).reduce((v,p)=>v+p.value,0)/total*100,b=a+r.value/total*100;const tone=colors[i]||'hsl('+i*137.5+' 63% 56%)';selectedArc.style.background='conic-gradient(transparent 0% '+a+'%, '+tone+' '+a+'% '+b+'%, transparent '+b+'% 100%)'};
   ring.onpointerleave=()=>{center.textContent=won(total);selectedArc.style.background='none'};ring.onclick=()=>details(true)
  }else if(list.length)share.prepend(dxaiNode('small',list.every(r=>!r.value)?'이 기간의 상품별 순매출은 0원이에요.':'환불로 음수가 있어 금액으로 표시해요.'));
  el('sxCompare').innerHTML=level?['일','월','년'].map(t=>{
   const a=basePeriod(t),b=basePeriod(t,-1),cur=sum(between(events,a,basePeriod(t,1)),'revenue'),prev=sum(between(events,b,t==='일'?daily.previousEnd:a),'revenue');
   return panel(({일:scope.historical?'선택일':'오늘',월:scope.historical?'선택 월':'이번 달',년:scope.historical?'선택 연도':'올해'})[t]+' 매출',line(won(cur),deltaHTML(cur,prev))+`<small>${t==='일'?compareLabel:'전'+t+' 전체'} ${won(prev)} · ${prev>0?(cur>prev?'+':'')+won(cur-prev):'비교 보류'}</small>`)
  }).join(''):'';
  const priority=el('sxPriority');priority.hidden=level<2||scope.historical;priority.replaceChildren();
  if(level===2&&!scope.historical){
   const risk=joinedProducts().filter(p=>isActiveProduct(p)&&p.stock<=prefs.limit).sort((a,b)=>a.stock-b.stock);
   const hits=rows.filter(x=>x.kind==='return');
   const lead=risk.length?risk[0].name+' · 재고 '+risk[0].stock+'개 남음':hits.length?'기간 내 환불 '+won(sum(hits,'refund')):list.length?'매출 상위 · '+list[0].name:'판매 내역을 등록하면 주요 변화를 알려드려요.';
   const today=between(events,basePeriod('일'),basePeriod('일',1)),yesterday=between(events,daily.previousStart,daily.previousEnd);
   const brief=(label,value,extra)=>{const node=dxaiNode('div','','blueBrief');node.append(dxaiNode('small',label),dxaiNode('strong',value));if(extra)node.append(dxaiNode('small',extra));return node};
   priority.append(brief('오늘의 브리핑',ymd(new Date()),''),brief('선택 기간 주요 정보',lead,''),brief('오늘 순매출',won(sum(today,'revenue')),'어제 같은 시간 '+won(sum(yesterday,'revenue'))),brief('재고 상태',risk.length?'확인 필요 '+risk.length+'개':active.length?'재고 정상':'상품 등록 대기',''),action('분석 보기 →',()=>open('strategy')));
  }
  if(level&&!scope.historical&&book?.goals[month()]){const g=book.goals[month()],v=sum(between(events,basePeriod('월'),basePeriod('월',1)),'revenue');el('sxCompare').insertAdjacentHTML('beforeend',panel('월 목표 '+won(g),`<progress value="${Math.max(0,v)}" max="${g}"></progress> ${(100*v/g).toFixed(1)}%`))}
 }


 function family(p){
  const root=el('sxFamily');root.replaceChildren();root.hidden=!p.familyId;
  if(!p.familyId)return;
  const group=products.filter(x=>x.familyId===p.familyId),ids=new Set(group.map(x=>x.id));
  const rows=financialEvents().filter(x=>ids.has(x.productId));
  root.append(dxaiNode('h3',p.familyName+' · 전체 재고 '+sum(group,'stock')+'개 · 누적 매출 '+won(sum(rows,'revenue'))));
  const select=document.createElement('select');select.setAttribute('aria-label','재고 및 판매 옵션 선택');
  select.innerHTML=group.map(x=>option(x.id,x.name+' · '+x.stock+'개'+(x.archived?' · 판매 종료':''))).join('');select.value=p.id;
  select.onchange=()=>goToInventory(product(select.value));root.append(dxaiNode('label','현재 선택 옵션','optionSelectLabel'),select,dxaiNode('small','SKU '+p.sku+' · 선택한 옵션에만 입출고와 판매가 기록돼요.'));
  if(level)root.append(action('옵션별 실적 비교',()=>{
   const report=getDaxenAnalyticsReport(), list=report.products.filter(x=>ids.has(x.productId));
   el('sxHeading').textContent=p.familyName+' · 옵션별 실적';el('sxError').textContent='';
   body.innerHTML='<p>최근 30일 · 오늘 제외 · 반품 반영</p>'+table(['상품','재고','순판매','매출','매출총이익','회전율'],list.map(x=>[esc(x.name),x.stock,x.monthly.quantity,won(x.monthly.revenue),won(x.monthly.profit),x.turnover==null?'기록 부족':x.turnover.toFixed(2)+'회']));
   dlg.showModal()
  }))
 }
 function skuKey(s){return String(s||'').trim().normalize('NFKC').toUpperCase()}
 function unique(batch){
  const set=new Set(products.filter(p=>!batch.some(x=>x.id===p.id)).map(p=>skuKey(p.sku)).filter(Boolean));
  for(const r of batch){const k=skuKey(r.sku);check(k&&!set.has(k),'SKU가 비어 있거나 중복돼요. '+r.sku);set.add(k)}
 }
 function variants(){
  const seed=el('catalog-register').open?['catalog-name','catalog-price','catalog-cost','catalog-stock'].map(el):el('product-entry').querySelectorAll('input'), val=i=>seed[i]?.value||'';
  const chips=(id,title,values)=>`<fieldset id="${id}"><legend>${title}</legend>${values.map(x=>`<label><input type="checkbox" value="${x}"> ${x}</label>`).join('')}<input aria-label="추가 ${title}" placeholder="직접 입력 · 쉼표로 구분"></fieldset>`;
  body.innerHTML=`<form id="sxAdd"><div class="sxFlex">${field('sxName','상품명','text',val(0))}${field('sxPrice','기본 판매가','number',val(1))}${field('sxCost','기본 원가','number',val(2))}${field('sxStock','옵션별 초기 재고','number',val(3)||0)}</div>
  ${chips('sxColor','색상',['블랙','화이트','그레이','네이비','베이지','블루','레드'])}${chips('sxSize','사이즈',['XS','S','M','L','XL','2XL','3XL','FREE'])}
  <div class="sxFlex"><label>직접 지정할 항목<input id="sxCustom" placeholder="예) 용량"></label><label>항목 값<input id="sxValues" placeholder="100ml, 200ml"></label><button type="button" id="sxMake">옵션 목록 확인</button></div>
  <small>선택한 조합만 등록돼요. 새로 조합하면 아래 입력값이 초기화돼요.</small><div id="sxRows"></div><button class="sxPrimary" id="sxRegister" disabled>선택한 옵션 등록</button></form>`;
  let combos=[],familyId=createId();
  el('sxAdd').oninput=e=>{if(!el('sxRows').contains(e.target)){el('sxRegister').disabled=true;el('sxRows').replaceChildren()}};
  bind('sxMake',()=>{
   const name=el('sxName').value.trim();check(name,'상품명을 입력하세요.');
   const v=id=>num(el(id).value),price=v('sxPrice'),cost=v('sxCost'),stock=v('sxStock');
   const parse=s=>s.split(/[,，]/).map(x=>x.trim()).filter(Boolean);
   const axis=id=>[...new Set([...el(id).querySelectorAll('input:checked')].map(x=>x.value).concat(parse(el(id).lastElementChild.value)))];
   const custom=el('sxCustom').value.trim(),extra=[...new Set(parse(el('sxValues').value))];
   check(Boolean(custom)===Boolean(extra.length),'직접 지정 항목과 값을 함께 입력하세요.');
   const axes=[['색상',axis('sxColor')],['사이즈',axis('sxSize')],[custom,extra]].filter(x=>x[1].length);
   check(axes.length&&axes.reduce((a,x)=>a*x[1].length,1)<=200,'옵션 조합을 1~200개로 선택하세요.');
   combos=axes.reduce((list,[k,values])=>list.flatMap(a=>values.map(v=>a.concat([[k,v]]))),[[]]);
   const prefix='DX-'+crypto.getRandomValues(new Uint32Array(1))[0].toString(36).toUpperCase();
   el('sxRows').innerHTML=table(['선택','조합','SKU','재고','판매가','원가'],combos.map((a,i)=>[`<input type="checkbox" checked aria-label="${i+1}번 포함">`,esc(a.map(x=>x[1]).join(' / ')),...[prefix+'-'+(i+1),stock,price,cost].map((x,j)=>`<input aria-label="${i+1}번 ${['SKU','재고','판매가','원가'][j]}" type="${j?'number':'text'}" value="${x}">`)]));
   el('sxRegister').disabled=false
  },'onclick');
  bind('sxAdd',()=>{
   check(!el('sxRegister').disabled,'조합을 먼저 확인하세요.');
   const familyName=el('sxName').value.trim();
   const batch=[...el('sxRows').querySelectorAll('tbody tr')].flatMap((row,i)=>{
    const [use,sku,stock,price,cost]=row.querySelectorAll('input');if(!use.checked)return [];
    const attrs=combos[i],name=familyName+' · '+attrs.map(a=>a[1]).join(' / ');
    return [{id:createId(),name,familyName,familyId,attrs,sku:sku.value.trim(),price:num(price.value),cost:num(cost.value),baseStock:num(stock.value),stock:num(stock.value)}]
   });
   check(batch.length,'등록할 옵션을 선택하세요.');unique(batch);
   commit(()=>products.push(...batch));dlg.close();el('product-search').value='';productFilter='active';renderProducts();showToast(batch.length+'개 옵션을 등록했어요.')
  })
 }
 function csvRows(text){
  const rows=[];let cell='',row=[],q=false;
  for(let i=0;i<text.length;i++){const ch=text[i];
   if(ch==='"'){if(q&&text[i+1]==='"'){cell+='"';i++}else q=!q}
   else if(!q&&(ch===','||ch==='\n')){row.push(cell);cell='';if(ch==='\n'){rows.push(row);row=[]}}
   else if(ch!=='\r')cell+=ch
  }
  check(!q,'CSV 따옴표가 닫히지 않았어요.');rows.push([...row,cell]);return rows
 }
 function bulk(){
  const heads=['상품ID','상품명','판매가','원가','초기재고','SKU'];
  body.innerHTML=`<p>신규 등록은 상품ID를 비우세요. 기존 상품은 ID로 찾아 이름·판매가·원가·SKU를 수정해요. 재고 수정은 입출고에서 처리하세요.</p>
  <div class="sxFlex"><button id="sxTemplate">현재 목록과 양식 받기</button><input id="sxUpload" type="file" accept=".csv"></div><small>첫 시트 · 최대 1,000행 · 금액은 정수 · 옵션명과 기존 SKU는 유지</small><div id="sxPreview"></div><button id="sxImport" class="sxPrimary" disabled>검토한 내역 저장</button>`;
  const rows=[heads,...products.map(p=>[p.id,p.name,p.price,p.cost,'',p.sku||''])];
  bind('sxTemplate',()=>{
   if(window.XLSX){const w=XLSX.utils.book_new();XLSX.utils.book_append_sheet(w,XLSX.utils.aoa_to_sheet(rows),'상품');XLSX.writeFile(w,'DAXEN_products.xlsx')}
   else downloadBlob('DAXEN_products.csv',new Blob(['\uFEFF'+rows.map(r=>r.map(csvEscape).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}))
  },'onclick');
  let batch=[],revision,version=0;
  bind('sxUpload',async e=>{
   const v=++version,session=generation,f=el('sxUpload').files[0];el('sxImport').disabled=true;el('sxPreview').replaceChildren();
   check(f&&f.size<=3000000,'3MB 이하 파일을 선택하세요.');
   const csv=/\.csv$/i.test(f.name);check(csv||window.XLSX,'엑셀 모듈을 불러오지 못했어요. CSV를 사용하세요.');
   const w=csv?null:XLSX.read(await f.arrayBuffer(),{type:'array',sheetRows:1002,sheets:0});
   const data=csv?csvRows((await f.text()).replace(/^\uFEFF/,'')):XLSX.utils.sheet_to_json(w.Sheets[w.SheetNames[0]],{header:1,defval:''});
   if(v!==version||session!==generation||!el('sxPreview')||e.target!==el('sxUpload'))return;
   check(data.shift()?.join('|')===heads.join('|')&&data.length<=1001&&!data[1000]?.some(String),'양식과 행 수를 확인하세요.');
   const seen=new Set();revision=JSON.stringify(products);
   batch=data.filter(r=>r.some(x=>String(x).trim())).map(r=>{
    const [id,name,price,cost,stock,sku='']=r.map(x=>String(x).trim()),p=product(id);
    check(name&&(!id||p)&&(!id||!seen.has(id))&&r.length<=6,'상품명 또는 ID가 잘못됐거나 중복됐어요.');seen.add(id);
    check(!p||(!stock&&(!p.familyId||p.name===name)&&(!p.sku||sku===p.sku)),'기존 재고·옵션명·기존 SKU는 양식에서 변경할 수 없어요.');
    return {...(p||{id:createId(),stock:num(stock),baseStock:num(stock)}),name,price:num(price),cost:num(cost),sku}
   });check(batch.length,'데이터가 없어요.');unique(batch.filter(p=>p.sku));
   el('sxPreview').innerHTML=table(['처리','상품','판매가','원가','재고','SKU'],batch.map(p=>[product(p.id)?'수정':'등록',esc(p.name),won(p.price),won(p.cost),p.stock,esc(p.sku)]));
   el('sxImport').disabled=false
  },'onchange');
  bind('sxImport',()=>{
   check(revision===JSON.stringify(products)&&batch.length,'목록이 변경됐어요. 다시 검토하세요.');
   commit(()=>{for(const p of batch){const existing=product(p.id);if(existing){Object.assign(existing,p);for(const x of [...salesHistory,...inventoryHistory])if(x.productId===p.id)x.productName=p.name}else products.push(p)}});
   dlg.close();showToast(batch.length+'행을 반영했어요.')
  },'onclick')
 }


 const localNote='<small>이 기기에만 저장 · 체험은 이 탭에서만 유지돼요. 다른 기기와 동기화되지 않아요.</small>';
 const removeBtn=i=>`<button data-remove="${i}">삭제</button>`;
 function removeRows(kind,page){
  body.querySelectorAll('[data-remove]').forEach(b=>b.onclick=()=>{if(b.textContent==='삭제'){b.textContent='한 번 더 눌러 삭제';return}try{storeBook(d=>d[kind].splice(+b.dataset.remove,1));open(page)}catch(e){el('sxError').textContent=e.message}})
 }
 function ops(){
  const g=book.goals[month()]||0,items=book.expenses.filter(r=>r.day.startsWith(month())),events=between(financialEvents(),period('월'),period('월',1)),cost=sum(items,'amount'),profit=events.some(r=>r.profit==null)?null:sum(events,'profit')-cost;
  const turn=getDaxenAnalyticsReport().turnover;
  body.innerHTML=localNote+tiles([['이번 달 순매출',won(sum(events,'revenue')),'blue'],['이번 달 입력 비용',won(cost),'neutral'],['매출총이익 − 입력 비용',won(profit),'gold'],['수량 기준 재고 회전율 · 최근 30일 (오늘 제외)',turn==null?'기록 부족':turn.toFixed(2)+'회','green']])+panel('월 매출 목표', (g?'<progress max="'+g+'" value="'+Math.max(0,sum(events,'revenue'))+'"></progress><small>목표 '+won(g)+' · '+(100*sum(events,'revenue')/g).toFixed(1)+'%</small>':'')+form('sxGoal',field('sxGoalValue','월 매출 목표 · 0으로 해제','number',g),'목표 저장'))+
  panel('비용 기록',form('sxExpense',field('sxDay','발생일','date',today(),`max="${today()}"`)+`<label>항목<select id="sxType">${['배송비','수수료','광고비','폐기 손실','기타'].map(x=>option(x,x)).join('')}</select></label>`+field('sxAmount','금액','number'),'비용 추가')+'<small>비용을 기록해도 재고는 바뀌지 않아요. 이미 원가에 반영한 금액은 제외하세요.</small>'+table(['날짜','항목','금액','관리'],book.expenses.map((r,i)=>[esc(r.day),esc(r.type),won(r.amount),removeBtn(i)]).reverse()));
  bind('sxGoal',()=>{storeBook(d=>d.goals[month()]=num(el('sxGoalValue').value));ops()});
  bind('sxExpense',()=>{storeBook(d=>d.expenses.push({day:el('sxDay').value,type:el('sxType').value,amount:num(el('sxAmount').value)}));ops()});removeRows('expenses','ops')
 }
 function supply(){
  const received=o=>inventoryHistory.some(h=>h.orderId===o.id),pending=book.orders.filter(o=>!o.cancel&&!o.closed&&!received(o));
  body.innerHTML=localNote+tiles([['등록 거래처',book.suppliers.length+'곳','blue'],['입고 예정 발주',pending.length+'건','gold'],['입고 예정 수량',sum(pending,'qty')+'개','green']])+panel('공급업체',form('sxVendor',field('sxVendorName','거래처명')+'<label>연락처 또는 메모<input id="sxContact" maxlength="120"></label>','거래처 추가')+
  table(['거래처','연락처 또는 메모'],book.suppliers.map(s=>[esc(s.name),esc(s.contact)])))+
  panel('발주 관리',book.suppliers.length&&products.some(isActiveProduct)?form('sxOrder',`<label>거래처<select id="sxVendorId">${book.suppliers.map(s=>option(s.id,s.name)).join('')}</select></label>`+picker('sxOrderId')+field('sxOrderQty','수량','number',1)+field('sxOrderCost','매입 단가','number',products.find(isActiveProduct).cost)+field('sxDue','입고 예정일','date',today()),'발주 기록'):'<p>판매 중인 상품과 거래처를 먼저 등록하세요.</p>')+
  '<p>발주 기록은 거래처에 전송되지 않아요. 입고 확정 시 상품 재고에 반영되며 원가는 유지돼요.</p>'+
  table(['예정일','거래처','상품','수량','매입 합계','상태'],book.orders.map((o,i)=>[esc(o.due),esc(o.vendor),esc(o.name),o.qty,won(o.qty*o.cost),inventoryHistory.some(h=>h.orderId===o.id)?'<span class="bizGrade" data-grade="excellent">입고 완료</span>':o.closed?'입고 기록 변경 확인':o.cancel?'<span class="bizGrade">취소됨</span>':`<button data-receive="${i}">입고 확정</button><button data-cancel="${i}">발주 취소</button>`]).reverse());
  bind('sxVendor',()=>{const name=el('sxVendorName').value.trim();check(name&&!book.suppliers.some(x=>x.name===name),'거래처명을 확인하세요.');storeBook(d=>d.suppliers.push({id:createId(),name,contact:el('sxContact').value}));supply()});
  if(el('sxOrder')){
   el('sxOrderId').onchange=e=>el('sxOrderCost').value=product(e.target.value).cost;
   bind('sxOrder',()=>{const p=product(el('sxOrderId').value),qty=num(el('sxOrderQty').value);check(p&&qty,'발주 수량을 확인하세요.');
    storeBook(d=>d.orders.push({id:createId(),vendor:el('sxVendorId').selectedOptions[0].text,productId:p.id,name:p.name,qty,cost:num(el('sxOrderCost').value),due:el('sxDue').value}));supply()})
  }
  body.querySelectorAll('[data-receive],[data-cancel]').forEach(b=>b.onclick=()=>{
   if(!b.dataset.sure){b.dataset.sure='1';b.textContent='한 번 더 눌러 확인';return}
   try{const receive=b.hasAttribute('data-receive'),i=+(b.dataset.receive??b.dataset.cancel),o=book.orders[i],p=product(o.productId);
    check(o&&!o.cancel&&!o.closed&&!inventoryHistory.some(h=>h.orderId===o.id),'이미 처리한 발주예요.');
    if(receive){
     check(p&&isActiveProduct(p),'판매 중인 상품만 입고할 수 있어요.');
     commit(()=>inventoryHistory.push({id:createId(),orderId:o.id,productId:p.id,productName:p.name,type:'in',quantity:o.qty,createdAt:Date.now(),date:new Date().toLocaleString('ko-KR'),memo:'발주 입고 · '+o.vendor}))
    }
    storeBook(d=>d.orders[i][receive?'closed':'cancel']=true);supply()
   }catch(e){el('sxError').textContent=e.message}
  })
 }
 function price(){
  if(!products.length){body.textContent='상품을 등록해 주세요.';return}
  body.innerHTML=`<div class="sxFlex">${picker('sxP',true)}${field('sxNew','가정 판매가','number')}${field('sxBase','기준 판매량','number',100)}${field('sxQ','가정 판매량','number',100)}${field('sxFee','개당 기타 비용','number',0)}</div><article id="sxCalc"></article><small>현재 등록 원가를 사용한 가정 계산이에요. 실제 수요 예측은 재입고 분석에서 확인하세요.</small>`;
  function calc(){
   const p=product(el('sxP').value);
   try{const price=num(el('sxNew').value),q=num(el('sxQ').value),base=num(el('sxBase').value),fee=num(el('sxFee').value),margin=price-p.cost-fee,before=base*(p.price-p.cost-fee),after=q*margin;
   el('sxCalc').innerHTML=line('예상 매출',won(price*q))+line('예상 매출총이익',won((price-p.cost)*q))+line('입력 비용 차감 후',won(after))+line('기준 대비 변화',won(after-before)+' '+deltaHTML(after,before))+line('기준 이익을 맞추려면',margin>0&&before>0?Math.ceil(before/margin)+'개':'산출 보류')}
   catch{el('sxCalc').textContent='금액과 판매량을 확인하세요.'}
  }
  el('sxP').onchange=()=>{el('sxNew').value=product(el('sxP').value).price;calc()};body.querySelectorAll('input').forEach(x=>x.oninput=calc);el('sxP').onchange()
 }
 function launch(){
  body.innerHTML=localNote+panel('판매 기간 등록',form('sxRun',picker('sxRunP',true)+field('sxRunName','출시 이름')+field('sxFrom','시작일','date',today())+field('sxTo','종료일','date',today(),`max="${today()}"`),'회차 추가'))+
  '<p>등록한 기간별 판매 속도를 비교해요. 환불은 처리일 기준이고 오늘은 진행 중인 하루로 계산해요.</p>'+
  table(['회차','상품','기간','순판매','일평균','순매출','관리'],book.runs.map((x,i)=>{
   const a=+new Date(x.a+'T00:00:00'),b=new Date(x.b+'T00:00:00');b.setDate(b.getDate()+1);const events=between(financialEvents(),a,b).filter(e=>e.productId===x.id),q=sum(events,'quantity');
   return [esc(x.name),esc(product(x.id)?.name||'삭제됨'),esc(x.a+' ~ '+x.b),q,(q/Math.round((b-a)/86400000)).toFixed(1),won(sum(events,'revenue')),removeBtn(i)]
  }));
  bind('sxRun',()=>{const id=el('sxRunP').value,name=el('sxRunName').value.trim(),a=el('sxFrom').value,b=el('sxTo').value;check(name&&a<=b&&b<=today()&&!book.runs.some(r=>r.id===id&&a<=r.b&&b>=r.a),'회차명과 날짜를 확인하세요. 같은 상품의 기간은 겹칠 수 없어요.');storeBook(d=>d.runs.push({id,name,a,b}));launch()});removeRows('runs','launch')
 }
 function strategy(){
  const r=getDaxenAnalyticsReport(),events=financialEvents(),recent=between(events,period('일',-30),period('일')),sold=recent.filter(e=>e.kind==='sale'),returns=recent.filter(e=>e.kind==='return');
  const by=new Map();for(const x of sold)by.set(x.productId,(by.get(x.productId)||0)+x.revenue);
  const total=sum(sold,'revenue'),share=total?Math.max(0,...by.values())/total:null;
  const rates=r.products.filter(x=>!x.archived),low=r.low.length;
  const grade={excellent:'우수',potential:'잠재력',weak:'부진',risk:'수익 점검',stagnant:'장기 미판매',archived:'판매 종료'};
  body.innerHTML='<p>최근 30일 완료된 기록 기준 · 오늘 제외</p>'+tiles([
   ['매출총이익률',r.month.margin==null?'산출 보류':r.month.margin.toFixed(1)+'%','gold',meter(r.month.margin,'gold')],
   ['상위 상품 매출 비중 (환불 전)',share===null?'기록 부족':(share*100).toFixed(1)+'%','purple',meter(share===null?null:share*100,'purple')],
   ['재고 부족',low+' / '+rates.length+'개',low?'warn':'green'],
   ['수량 기준 재고 회전율',r.covered30&&r.turnover!=null?r.turnover.toFixed(2)+'회':'기록 부족','blue'],
   ['반품 수량 · 환불액',-sum(returns,'quantity')+'개 · '+won(sum(returns,'refund')),'neutral'],
   ['불량 등 재입고 제외',-sum(returns.filter(x=>!x.stockDelta),'quantity')+'개','neutral']
  ])+'<div class="businessNotice">'+(low?'재고 우선 확인 · '+r.low.slice(0,3).map(x=>esc(x.name)).join(', '):'현재 기준 재고 부족 상품이 없어요.')+(share>.5?' 한 품목의 매출 비중이 절반을 넘어요. 다른 상품의 판매 추이도 확인하세요.':'')+'</div>'+
  panel('상품별 실적과 재입고',`<div class="sxFlex"><select id="sxFocus" aria-label="상품군">${option('','전체 상품')}${[...new Map(products.filter(p=>p.familyId).map(p=>[p.familyId,p.familyName]))].map(([k,v])=>option(k,v)).join('')}</select><label class="bizCheck"><input id="sxFullMetrics" type="checkbox"> 상세 지표</label></div><div id="sxRows"></div><small>첫 판매 후 30일 경과 및 최근 30일 중 3일 이상 판매 기록이 있어야 판매 속도와 재입고 수량을 추정해요. 입고 예정 물량은 별도 확인하세요.</small>`);
  const eligible=r.products.filter(x=>!x.archived&&x.dailyAverage!=null);
  if(eligible.length){
   body.insertAdjacentHTML('beforeend',panel('예상 재고 소진 추이','<select aria-label="예측 상품" id="sxForecast">'+eligible.map(x=>option(x.productId,x.name)).join('')+'</select><div id="sxProjection"></div><small>최근 30일 평균 판매 속도 유지 · 추가 입고와 반품 제외</small>'));
   el('sxForecast').onchange=()=>{
    const x=eligible.find(v=>v.productId===el('sxForecast').value);
    el('sxProjection').innerHTML=[0,7,14,21,30].map(i=>{const v=Math.max(0,x.stock-i*x.dailyAverage);return line(i?i+'일 후':'현재','<progress max="'+Math.max(1,x.stock)+'" value="'+v+'"></progress> '+Math.round(v)+'개')}).join('')
   };el('sxForecast').onchange()
  }
  el('sxFocus').onchange=el('sxFullMetrics').onchange=()=>{
   const group=el('sxFocus').value,full=el('sxFullMetrics').checked;
   el('sxRows').innerHTML=table(['상품','평가','순매출','반품 · 환불',...(full?['회전율','7일 예상 판매량','예상 소진']:[]),'권장 입고'],r.products.filter(x=>!group||product(x.productId)?.familyId===group).map(x=>{
    const m=x.monthly;
    return [esc(x.name),'<span class="bizGrade" data-grade="'+esc(x.grade)+'">'+(grade[x.grade]||'평가 보류')+'</span>',won(m.revenue),m.returnedQuantity+'개 · '+won(m.refund),...(full?[x.coverage30&&x.turnover!=null?x.turnover.toFixed(2)+'회':'—',x.dailyAverage==null||x.archived?'—':Math.round(7*x.dailyAverage)+'개',x.daysUntilStockout==null?'—':Math.ceil(x.daysUntilStockout)+'일']:[]),x.suggestedRestock==null?'기록 부족':x.suggestedRestock+'개']
   }))
  };el('sxFocus').onchange()

 }
 function report(){
  body.innerHTML=localNote+`<div class="sxFlex">${field('sxA','시작일','date',ymd(period('월')))}${field('sxB','종료일','date',today(),`max="${today()}"`)}<button id="sxExport">CSV 저장</button></div><div id="sxReport"></div>`;
  let output=[];
  function refresh(){
   const a=el('sxA').value,b=el('sxB').value;output=[];
   if(!a||!b||a>b||b>today()){el('sxReport').textContent='조회 기간을 확인하세요.';return}
   const end=new Date(b+'T00:00:00');end.setDate(end.getDate()+1);
   const events=between(financialEvents(),new Date(a+'T00:00:00'),end),expenses=book.expenses.filter(x=>x.day>=a&&x.day<=b),cost=sum(expenses,'amount');
   const profit=arr=>arr.some(x=>x.profit==null)?null:sum(arr,'profit'),gross=profit(events),refund=sum(events.filter(e=>e.kind==='return'),'refund');
   const rows=[...new Set(events.map(e=>e.productId))].map(id=>{const group=events.filter(e=>e.productId===id);return [product(id)?.name||group[0].productName,sum(group,'quantity'),sum(group,'revenue'),profit(group)??'원가 누락']});
   const heads=['상품','순판매량','순매출','매출총이익'],stats=[['순매출',sum(events,'revenue')],['환불액 (이미 반영)',refund],['매출총이익',gross],['입력 비용',cost],['비용 차감 후',gross==null?null:gross-cost]];
   output=[['조회 기간',a,b],...stats.map(([k,v])=>[k,v??'원가 누락']),heads,...rows,['비용 날짜','항목','금액'],...expenses.map(x=>[x.day,x.type,x.amount])];
   el('sxReport').innerHTML=tiles(stats.map(([k,v],i)=>[k,won(v),['blue','neutral','gold','neutral','green'][i]]))+panel('상품별 실적',table(heads,rows.map(row=>row.map(esc))))
  }
  el('sxA').onchange=el('sxB').onchange=refresh;refresh();
  bind('sxExport',()=>{refresh();check(output.length,'기간을 확인하세요.');downloadBlob('DAXEN_report.csv',new Blob(['\uFEFF'+output.map(row=>row.map(csvEscape).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}))},'onclick')
 }
 el('nightHome').onclick=()=>showWorkspacePage('dashboard-section');
 function cart(){
  const goods=products.filter(isActiveProduct), draft=goods.map(p=>({id:p.id,q:'0',price:String(p.price)}));
  body.innerHTML='<div class="cartSearch"><input type="search" id="cartFind" placeholder="상품명 · 옵션 · SKU 검색" aria-label="상품 검색"><small>오늘 판매할 상품의 수량을 입력하세요. 등록하면 재고가 자동 차감됩니다.</small></div><div class="cartColumns"><span>상품 · 재고</span><span>판매 단가</span><span>판매 수량</span><span>판매 금액</span></div><div id="cartLines"></div><div class="sxFlex cartFoot"><div><small>등록 예정 · 환불 전 판매액</small><strong id="cartTotal" aria-live="polite"></strong></div><button type="button" class="sxPrimary" id="cartSave">판매 일괄 등록</button></div>';
  const norm=x=>x.toLowerCase().replace(/\s/g,'');
  function selection(){
   const picked=[];let total=0,qty=0;
   for(const d of draft){
    const q=num(d.q);if(!q)continue;
    const p=product(d.id),price=num(d.price);
    check(p&&isActiveProduct(p)&&p.stock>=q,'판매 상태와 재고를 확인하세요.');
    total+=q*price;qty+=q;num(total);num(qty);
    picked.push({p,q,price})
   }
   return {picked,total,qty}
  }
  function update(){
   const save=el('cartSave');save.disabled=true;el('sxError').textContent='';
   try{const {picked,total,qty}=selection();el('cartTotal').textContent=picked.length+'종 · '+qty+'개 · '+won(total);save.disabled=!qty||save.dataset.savePending==="true"}
   catch(e){el('cartTotal').textContent='입력 확인';el('sxError').textContent=e.message}
  }
  function draw(){
   const term=norm(el('cartFind').value);
   el('cartLines').innerHTML=goods.map((p,i)=>norm(p.name+' '+(p.familyName||'')+' '+(p.sku||'')).includes(term)?
    '<div class="cartLine" data-row="'+i+'"><div><strong>'+esc(p.name)+'</strong><small>'+esc(p.sku||'')+' · 재고 '+p.stock+'개</small></div><label>단가(원)<input type="number" min="0" value="'+esc(draft[i].price)+'"></label><div class="cartStepper"><button type="button" aria-label="수량 감소">−</button><input aria-label="수량" type="number" min="0" max="'+p.stock+'" value="'+esc(draft[i].q)+'"><button type="button" aria-label="수량 증가">＋</button></div><strong class="cartLineTotal">₩ 0</strong></div>':'').join('')||'<p>해당하는 판매 중 상품이 없어요.</p>';
   body.querySelectorAll('[data-row].cartLine').forEach(row=>{
    const i=+row.dataset.row,d=draft[i],[price,q]=row.querySelectorAll('input'),[minus,plus]=row.querySelectorAll('button');
    const edit=()=>{d.price=price.value;d.q=q.value;minus.disabled=+q.value<=0;plus.disabled=+q.value>=goods[i].stock;row.classList?.toggle('is-selected',+q.value>0);const amount=row.querySelector?.('.cartLineTotal');if(amount)amount.textContent=Number.isFinite(+q.value*+price.value)?won(+q.value*+price.value):'—'};
    price.oninput=q.oninput=()=>{edit();update()};
    minus.onclick=()=>{q.value=Math.max(0,+q.value-1);q.oninput()};
    plus.onclick=()=>{q.value=Math.min(goods[i].stock,+q.value+1);q.oninput()};edit()
   });update()
  }
  el('cartFind').oninput=draw;draw();
  bind('cartSave',async()=>{
   const button=el('cartSave');if(button.dataset.savePending==="true")return;
   const {picked}=selection();check(picked.length&&dlg.open,'상품 수량을 선택하세요.');
   const createdAt=Date.now(),date=new Date(createdAt).toLocaleString('ko-KR'),identity=storageMode+":"+String(currentUser?.id||"");
   commit(()=>{for(const {p,q,price} of picked)salesHistory.push({id:createId(),productId:p.id,productName:p.name,quantity:q,salePrice:price,total:q*price,memo:'',costSnapshot:p.cost,createdAt,date})},true);
   button.dataset.savePending="true";button.disabled=true;
   try{await confirmOperationFeedback(button,picked.length+'종 판매 등록 완료',identity)}
   finally{delete button.dataset.savePending;if(button.isConnected&&dlg.open&&identity===storageMode+":"+String(currentUser?.id||""))dlg.close()}
  },'onclick')
 }
 const screens={cart:['판매 등록',cart],variants:['옵션 상품 등록',variants],bulk:['상품 일괄 등록 · 수정',bulk],ops:['목표 · 비용',ops],supply:['거래처 · 발주',supply],strategy:['사업 분석',strategy],price:['가격 시뮬레이션',price],launch:['출시 회차 비교',launch],report:['실적 보고서',report]};
 function open(name){
  if(!valid()||level<required[name])return;
  el('sxError').textContent='';body.replaceChildren();dlg.dataset.screen=name;el('sxHeading').textContent=screens[name][0];
  if(!dlg.open)dlg.showModal();
  try{screens[name][1]()}catch(e){el('sxError').textContent=e.message}dlg.scrollTop=0
 }
 document.querySelectorAll('[data-tool]').forEach(b=>b.onclick=()=>open(b.dataset.tool));
 el('sxBackup').onclick=()=>{
  if(valid())downloadBlob('DAXEN_'+today()+'.json',new Blob([JSON.stringify({version:1,exportedAt:new Date().toISOString(),products,inventoryHistory,salesHistory,operations:book},null,2)],{type:'application/json'}))
 };
 el('sxClose').onclick=()=>dlg.close();
 el('sxPlan').onchange=()=>{access();overview();renderProducts();updatePlanUI()};
 function chartChoice(){
  if(!valid())return;
  prefs.chartDays=el('sxDays').value;
  prefs.chartMode=el('sxChartMode')?.value||'cumulative';
  prefs.chartMetric=el('sxMetric').value;
  prefs.chartOverlay=el('sxOverlay').checked;
  savePrefs();overview();
 }
 el('sxMetric').onchange=el('sxDays').onchange=el('sxOverlay').onchange=chartChoice;
 if(el('sxChartMode'))el('sxChartMode').onchange=chartChoice;
 new MutationObserver(()=>{if(valid())overview()}).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
 // Draw at the actual CSS size so text and lines remain sharp at every screen width.
 const observedPlots=new Map(),plotSignatures=new WeakMap();
 const chartResize=typeof ResizeObserver==='function'?new ResizeObserver(entries=>{
   for(const {target} of entries){
     if(!target.isConnected){chartResize.unobserve(target);observedPlots.delete(target);continue}
     observedPlots.get(target)?.();
   }
 }):null;
 function plot(graph,values,label,unit,hint,metric,{partial=false,secondary=null,mode='line'}={}){
   const cumulative=mode==='cumulative',bars=mode==='bar';
   const accumulate=arr=>{let total=0;return arr.map(v=>total+=v)};
   if(cumulative){values=accumulate(values);if(secondary)secondary=accumulate(secondary)}
   for(const [canvas] of observedPlots){if(!canvas.isConnected){chartResize.unobserve(canvas);observedPlots.delete(canvas)}}
   const color=chartTone(metric),otherColor=chartTone('profit');
   if(!values.length||values.every(v=>v===0)&&(!secondary||secondary.every(v=>v===0))){plotSignatures.delete(graph);graph.innerHTML='<div class="noSales">모든 구간의 합계가 0이에요.</div>';return}
   const tip=dxaiNode('div','','trendTip');tip.style.width='max-content';graph.append(tip);
   const n=values.length,c=document.createElement('canvas');
   c.className='responsiveTrendCanvas';c.tabIndex=0;c.setAttribute('aria-label','좌우 방향키로 기간별 실적 확인');graph.append(c);
   const ctx=c.getContext('2d');if(!ctx)return;
   const reduced=window.matchMedia?.('(prefers-reduced-motion: reduce)');
   c.style.touchAction='pan-y';
   const all=secondary?[...values,...secondary]:values,rawLo=Math.min(0,...all),rawHi=Math.max(1,...all);
   const rawStep=(rawHi-rawLo)/4,power=10**Math.floor(Math.log10(rawStep));
   const nice=[1,2,2.5,5,10].find(v=>v*power>=rawStep)*power;
   const tick=metric==='quantity'?Math.max(1,Math.ceil(nice)):Math.max(1,nice);
   const lo=Math.floor(rawLo/tick)*tick,hi=Math.ceil(rawHi/tick)*tick;
   let focus=n-1,w=0,h=0,left=0,right=0,top=15,bottom=0,layoutKey='';
   let lastVibration=-Infinity,cursor=n===1?.5:1,tipWidth=0,tipLayoutWidth=0,canvasLeft=0;
   const x=i=>left+(right-left)*(n===1?.5:i/(n-1)),y=v=>bottom-(bottom-top)*(v-lo)/(hi-lo);
   // Each point is a real bucket. Do not invent intermediate peaks.
   function makeCurve(list){
    return {segment(ctx,k){ctx.lineTo(x(k),y(list[k]))},at(i){return list[Math.max(0,Math.min(n-1,Math.round(i)))]}};
   }
   const primaryCurve=makeCurve(values),secondaryCurve=secondary?makeCurve(secondary):null;
   function drawSeries(ctx,list,curve,tone,fillArea){
    if(bars){
      const gap=n===1?right-left:(right-left)/(n-1),bw=Math.max(1,Math.min(32,gap*.64)/(secondary?2:1));
      for(let i=0;i<n;i++){
        const baseline=y(0),yy=y(list[i]),xx=x(i)+(secondary?(fillArea?-bw/2:bw/2):0)-bw/2;
        ctx.fillStyle=tone;ctx.globalAlpha=partial&&i===n-1?.48:fillArea?.92:.67;
        ctx.fillRect(xx,Math.min(baseline,yy),bw,Math.max(list[i]===0?0:1,Math.abs(baseline-yy)));
      }
      ctx.globalAlpha=1;return;
    }
    if(fillArea){
      ctx.beginPath();ctx.moveTo(x(0),y(list[0]));for(let k=1;k<n;k++)curve.segment(ctx,k);
      ctx.lineTo(x(n-1),y(0));ctx.lineTo(x(0),y(0));ctx.closePath();
      const shade=ctx.createLinearGradient(0,top,0,bottom);shade?.addColorStop(0,tone+'26');shade?.addColorStop(.7,tone+'0a');shade?.addColorStop(1,tone+'00');ctx.fillStyle=shade||tone+'10';ctx.fill();
    }
    ctx.beginPath();ctx.moveTo(x(0),y(list[0]));for(let k=1;k<n-(partial?1:0);k++)curve.segment(ctx,k);
    ctx.lineWidth=2.3;ctx.lineJoin='round';ctx.lineCap='round';ctx.strokeStyle=tone;ctx.stroke();
    if(partial&&n>1){ctx.setLineDash([4,5]);ctx.beginPath();ctx.moveTo(x(n-2),y(list[n-2]));ctx.lineTo(x(n-1),y(list[n-1]));ctx.stroke();ctx.setLineDash([])}
   }
   // The chart itself is a static canvas. Lightweight compositor-friendly DOM
   // overlays move immediately on input, without another canvas copy or frame queue.
   const overlay=document.createElement('div');
   overlay.setAttribute('aria-hidden','true');
   Object.assign(overlay.style,{position:'absolute',pointerEvents:'none',overflow:'visible',zIndex:'1'});
   graph.append(overlay);
   function marker(tone,kind){
     const node=document.createElement('div');
     const size=kind==='halo'?20:11;
     Object.assign(node.style,{position:'absolute',top:'0',left:'0',width:size+'px',height:size+'px',borderRadius:'50%',boxSizing:'border-box',pointerEvents:'none',transition:'none',willChange:'transform',opacity:kind==='halo'?'.65':'1',background:kind==='halo'?tone+'24':tone,border:kind==='cursor'?'2px solid var(--dx-surface)':'0'});
     overlay.append(node);return node;
   }
   const guide=document.createElement('div');
   Object.assign(guide.style,{position:'absolute',top:'0',left:'0',width:'1px',background:'#9199a599',pointerEvents:'none',transition:'none',willChange:'transform'});
   overlay.append(guide);
   const primary={curve:primaryCurve,halo:marker(color,'halo'),cursor:marker(color,'cursor')};
   const tracks=[primary];
   if(secondary)tracks.push({curve:secondaryCurve,halo:marker(otherColor,'halo'),cursor:marker(otherColor,'cursor')});
   const translate=(node,xx,yy)=>{node.style.transform='translate3d('+xx+'px,'+yy+'px,0) translate(-50%,-50%)'};
   tip.style.left='0';tip.style.transition='none';tip.style.willChange='transform';tip.style.zIndex='2';
   function syncCursor(pulse=false){
     const cursorX=x(focus);
     guide.style.transform='translate3d('+cursorX+'px,'+top+'px,0)';
     const i=focus;
     for(const t of tracks){
       // Only one visible solid marker per series, gliding along the same curve as the chart.
       // The halo follows its marker instead of remaining at the nearest date.
       const markerX=cursorX,cursorY=y(t.curve.at(focus));
       translate(t.halo,markerX,cursorY);translate(t.cursor,markerX,cursorY);
       if(pulse&&!reduced?.matches&&t.halo.animate){
         t.animation?.cancel();
         t.animation=t.halo.animate([{opacity:.9},{opacity:.25}],{duration:115,easing:'ease-out'});
       }
     }
     tip.hidden=false;
     const text=label(i)+(partial&&i===n-1?' (집계 중)':'')+(cumulative?' · 누적 ':' · ')+unit(values[i])+(secondary?' / 이익 '+unit(secondary[i]):'');
     if(tip.textContent!==text||tipLayoutWidth!==w){tip.textContent=text;tipWidth=tip.offsetWidth||0;tipLayoutWidth=w}
     if(hint.textContent!==text)hint.textContent=text;
     const margin=Math.min(w/2,tipWidth/2+6),tipX=Math.max(margin,Math.min(w-margin,cursorX));
     tip.style.transform='translate3d('+ (canvasLeft+tipX)+'px,0,0) translateX(-50%)';
   }
   function paint(){
     const cssW=c.clientWidth||graph.clientWidth||680,cssH=c.clientHeight||220,dpr=Math.min(3,window.devicePixelRatio||1);
     w=cssW;h=cssH;left=(w<400?46:58)+(bars?16:0);right=Math.max(left+10,w-(bars?26:16));bottom=Math.max(top+10,h-29);
     const pw=Math.round(w*dpr),ph=Math.round(h*dpr);
     const style=getComputedStyle(document.documentElement),ink=style.getPropertyValue('--dx-muted').trim()||'#9298a4';
     const key=[pw,ph,w,h,dpr,ink].join(':');
     if(layoutKey!==key){
      layoutKey=key;if(c.width!==pw)c.width=pw;if(c.height!==ph)c.height=ph;
      ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
      ctx.font='12px system-ui, sans-serif';ctx.fillStyle=ink;ctx.textAlign='right';
    const formatter=new Intl.NumberFormat('ko-KR',{notation:'compact',maximumFractionDigits:1});
    for(let j=0;j<=Math.round((hi-lo)/tick);j++){
      const v=lo+j*tick,yy=y(v);
      ctx.fillText(formatter.format(v),left-7,yy+4,left-9);ctx.fillStyle=ink;ctx.globalAlpha=v===0?.28:.075;ctx.fillRect(left,yy,right-left,1);ctx.globalAlpha=1;
    }
    const ticks=Math.min(n,w>=680?7:w>=440?5:3),shown=new Set(Array.from({length:ticks},(_,j)=>ticks===1?0:Math.round(j*(n-1)/(ticks-1))));
    ctx.fillStyle=ink;for(const j of shown){
      ctx.textAlign=n===1?'center':j===0?'left':j===n-1?'right':'center';
      ctx.fillText(label(j),x(j),h-8,Math.max(30,(right-left)/Math.max(1,ticks-1)-5));
    }
    drawSeries(ctx,values,primaryCurve,color,true);if(secondary)drawSeries(ctx,secondary,secondaryCurve,otherColor,false);

     }
     canvasLeft=c.offsetLeft||0;
     Object.assign(overlay.style,{left:canvasLeft+'px',top:(c.offsetTop||0)+'px',width:w+'px',height:h+'px'});
     guide.style.height=(bottom-top)+'px';syncCursor();
   }
   function select(i,fraction,touch=false){
     const changed=i!==focus,moved=fraction!==cursor;
     if(!changed&&!moved)return;
     focus=i;cursor=fraction;syncCursor(changed);
     if(changed&&touch&&!reduced?.matches){
       const now=performance.now();
       if(now-lastVibration>=45){lastVibration=now;try{window.navigator?.vibrate?.(8)}catch{/* unsupported device */}}
     }
   }
   function pointer(e){
    const rect=c.getBoundingClientRect();
    if(!rect.width||!w)return;
    const px=(e.clientX-rect.left)*w/rect.width;
    const fraction=Math.max(0,Math.min(1,(px-left)/(right-left)));
    select(Math.round(fraction*(n-1)),fraction,e.pointerType==='touch'&&!!press);
   }
   let press=null,dragged=false;
   c.onpointerdown=e=>{press={x:e.clientX,y:e.clientY};dragged=false;pointer(e)};
   c.onpointermove=e=>{if(press&&Math.abs(e.clientX-press.x)>7)dragged=true;pointer(e)};
   graph.onpointermove=e=>{if(c.isConnected&&e.target!==c&&e.pointerType==='mouse')pointer(e)};
   c.onpointerup=()=>{press=null};
   c.onpointercancel=()=>{press=null;dragged=false};
   c.onpointerleave=e=>{if(e.pointerType==='mouse'&&!e.buttons)press=null};
   c.onclick=e=>{if(dragged){e.stopPropagation();dragged=false}};
   c.onkeydown=e=>{if(['ArrowRight','ArrowLeft'].includes(e.key)){e.preventDefault();const i=Math.min(n-1,Math.max(0,focus+(e.key==='ArrowRight'?1:-1)));select(i,n===1?.5:i/(n-1))}};
   paint();
   // A new range/metric or changed order totals gets a short fade, never a loop on idle refresh.
   const signature=JSON.stringify([metric,mode,partial,values,secondary,values.map((_,i)=>label(i))]);
   if(plotSignatures.get(graph)!==signature&&!reduced?.matches&&c.animate){
     const a=c.animate([{opacity:.35},{opacity:1}],{duration:240,easing:'cubic-bezier(.2,.7,.25,1)'});
     c.addEventListener('pointerdown',()=>a.cancel(),{once:true});
   }
   plotSignatures.set(graph,signature);
   if(chartResize){observedPlots.set(c,()=>{layoutKey='';paint()});chartResize.observe(c)}
 }
 const view=el('view17'),surface=el('viewBody');
 el('viewClose').onclick=()=>view.close();

 el('expandTrend').onclick=()=>details(false);
 el('expandShare').onclick=()=>details(true);
 function present(title){
  el('viewTitle').textContent=title;
  if(!view.open)view.showModal();
  view.scrollTop=0
 }
 function welcome(){if(dev&&valid())planCards()}
 function planCards(){
  if(!valid())return;
  const cards=[
   ['0','기본 운영',['상품과 재고 관리','판매와 반품 기록','매출 추이와 상품별 기여도']],
   ['9,900','운영 효율',['FREE 전체 기능','색상·사이즈별 재고와 SKU','목표·비용과 발주 관리','CSV 일괄 등록과 실적 비교']],
   ['29,900','사업 분석',['PRO 전체 기능','사업 건강도와 재입고 분석','가격 시뮬레이션','출시 회차 비교와 실적 보고서']]
  ];
  view.dataset.view='plans';
  surface.innerHTML='<p>계정당 월 예상 요금 · '+(dev?'결제 없이 기능을 미리 볼 수 있어요.':'출시 전 예상 가격이며 현재 결제할 수 없어요.')+'</p><div class="planGrid">'+cards.map(([price,desc,features],i)=>
   '<article class="planSheet" data-tier="'+i+'" data-current="'+(level===i)+'"><h3>'+plans[i].toUpperCase()+'</h3><small>'+desc+'</small><strong>'+price+'원 <small>/ 월</small></strong><ul>'+features.map(x=>'<li>'+x+'</li>').join('')+'</ul><button type="button" '+(!dev?'disabled':'')+'>'+(level===i?'현재 플랜':dev?'선택하기':'준비 중')+'</button></article>').join('')+'</div>';
  surface.querySelectorAll('.planSheet button').forEach((b,i)=>b.onclick=()=>{
   if(!dev||!valid())return;
   el('sxPlan').selectedIndex=i;
   access();overview();updatePlanUI();
   if(!el('inventory-section').hidden){const p=product(detailProductId);if(p)family(p)}
   view.close();showToast(plans[i].toUpperCase()+' 미리보기를 적용했어요.')
  });
  if(!dev)rememberPlanPicker();
  present(dev?'어떤 플랜을 살펴볼까요?':'DAXEN 이용 플랜')
 }
 function calendar(kind,anchor,events,now=new Date(),custom=null){
  const y=anchor.getFullYear(),m=anchor.getMonth(),d=anchor.getDate();
  let steps,labels;
  if(kind==='custom'&&custom){
   const first=new Date(custom.start+'T00:00:00'),last=new Date(custom.end+'T00:00:00');steps=[];
   for(const d=new Date(first);d<=last&&steps.length<366;d.setDate(d.getDate()+1))steps.push(new Date(d));
   const end=new Date(steps.at(-1));end.setDate(end.getDate()+1);steps.push(end);
   labels=steps.slice(0,-1).map(t=>ymd(t).slice(5));
  }else if(kind==='day'||kind==='1'){
   steps=Array.from({length:25},(_,i)=>new Date(y,m,d,i));
   labels=steps.slice(0,-1).map((_,i)=>i+'시')
  }else if(kind==='month'){
   steps=Array.from({length:new Date(y,m+1,0).getDate()+1},(_,i)=>new Date(y,m,i+1));
   labels=steps.slice(0,-1).map((_,i)=>(i+1)+'일')
  }else if(kind==='year'){
   steps=Array.from({length:13},(_,i)=>new Date(y,i,1));
   labels=steps.slice(0,-1).map((_,i)=>(i+1)+'월')
  }else if(kind==='all'){
   const start=events.reduce((a,e)=>Math.min(a,new Date(+e.createdAt).getFullYear()),now.getFullYear());
   steps=Array.from({length:now.getFullYear()-start+2},(_,i)=>new Date(start+i,0,1));
   labels=steps.slice(0,-1).map(t=>String(t.getFullYear()))
  }else{
   const n=+kind;
   steps=Array.from({length:n+1},(_,i)=>period(n===12?'월':'일',i-n+1,+now));
   labels=steps.slice(0,-1).map(t=>ymd(t).slice(n===12?0:5,n===12?7:10))
  }
  const rows=between(events,steps[0],steps.at(-1));
  const bins=labels.map(()=>[]);
  for(const e of rows){
   let a=0,b=steps.length-1;
   while(b-a>1){let i=(a+b)>>1;if(+e.createdAt>=+steps[i])a=i;else b=i}
   bins[a].push(e)
  }
  return {rows,steps,labels,bins}
 }
 function details(rank){
  if(!valid())return;
  const range=el('sxDays').value,now=new Date(reportScope().now),events=financialEvents().filter(e=>+e.createdAt>0&&+e.createdAt<=+now);
  view.dataset.view=rank?'ranking':'analysis';
  let anchor=now,kind=range==='1'?'day':range,metric=level?el('sxMetric').value:'revenue',mode=el('sxChartMode')?.value||'cumulative';
  const custom={start:ymd(period('일',-6,+now)),end:ymd(now)};
  const metrics={revenue:'매출',profit:'매출총이익',quantity:'판매량'};
  const periods=[['day','하루'],['7','7일'],['30','30일'],['90','90일'],['month','한 달'],['year','1년'],['all','전체'],['custom','직접 설정']];
  if(!['1','7','30','90'].includes(range))periods.splice(2,0,[range,range==='12'?'최근 12개월':'최근 '+range+'일']);
  surface.innerHTML='<div class="vTools"><div class="vTabs" id="vPeriods" aria-label="조회 기간">'+periods.map(([k,v])=>'<button data-period="'+k+'">'+v+'</button>').join('')+'</div><div class="sxFlex" id="vDates"><button id="vPrev" aria-label="이전 기간">‹</button><label id="vDate"></label><button id="vNext" aria-label="다음 기간">›</button></div></div><div class="vMetricCards" id="vMetrics" aria-label="그래프 지표">'+Object.entries(metrics).filter(([k])=>level||k==='revenue').map(([k,v])=>'<button data-measure="'+k+'"><small>'+v+'</small></button>').join('')+'</div><div class="dx-date-range" id="vCustom" hidden><label>시작일 <input type="date" id="vCustomStart"></label><label>종료일 <input type="date" id="vCustomEnd"></label><button id="vCustomApply">조회</button><small id="vCustomError" role="status"></small></div><div class="dx-chart-mode-row" id="vModeRow"><label>그래프 <select id="vChartMode"><option value="cumulative">기간 누적</option><option value="line">구간별 선</option><option value="bar">구간별 막대</option></select></label></div><div id="vResult"></div>';
  el('vMetrics').hidden=rank;el('vModeRow').hidden=rank;el('vChartMode').value=mode;el('vChartMode').onchange=()=>{mode=el('vChartMode').value;render()};
  for(const k of ['Start','End']){const input=el('vCustom'+k);input.min='1900-01-01';input.max=ymd(now);input.value=custom[k.toLowerCase()]}
  el('vCustomApply').onclick=()=>{const start=el('vCustomStart').value,end=el('vCustomEnd').value;const days=(Date.parse(end)-Date.parse(start))/86400000;
   if(!start||!end||!Number.isFinite(days)||days<0||days>365||end>ymd(now)||start<'1900-01-01'){el('vCustomError').textContent='유효한 날짜 범위(최대 366일)를 선택하세요.';return}custom.start=start;custom.end=end;el('vCustomError').textContent='';render()};
  const shift=q=>new Date(anchor.getFullYear()+(kind==='year'?q:0),kind==='year'?0:anchor.getMonth()+(kind==='month'?q:0),kind==='day'?anchor.getDate()+q:1);
  el('vPrev').onclick=()=>{anchor=shift(-1);render()};
  el('vNext').onclick=()=>{anchor=shift(1);render()};
  surface.querySelectorAll('[data-period]').forEach(b=>b.onclick=()=>{kind=b.dataset.period;anchor=now;render()});
  surface.querySelectorAll('[data-measure]').forEach(b=>b.onclick=()=>{metric=b.dataset.measure;render()});
  function render(){
   surface.querySelectorAll('[data-period],[data-measure]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.period===kind||b.dataset.measure===metric)));
   const {rows,steps,labels,bins}=calendar(kind,anchor,events,now,custom),out=el('vResult');
   const fixed=kind==='all'||kind==='custom'||/^\d+$/.test(kind);
   el('vCustom').hidden=kind!=='custom';
   el('vDates').hidden=fixed;
   if(!fixed){
    el('vPrev').disabled=shift(-1).getFullYear()<1900;
    el('vNext').disabled=shift(1)>now;
    const type=kind==='year'?'number':kind==='month'?'month':'date',len=kind==='year'?4:kind==='month'?7:10;
    el('vDate').innerHTML='<input aria-label="조회 기준일" type="'+type+'" min="'+'1900-01-01'.slice(0,len)+'" max="'+ymd(now).slice(0,len)+'" value="'+ymd(anchor).slice(0,len)+'">';
    el('vDate').firstChild.onchange=e=>{
     const v=e.target.value;
     if(v&&e.target.checkValidity()){const [y,m=1,d=1]=v.split('-').map(Number);anchor=new Date(y,m-1,d)}
     render()
    }
   }
   const amount=(list,k)=>k==='profit'&&list.some(x=>x.profit==null)?null:sum(list,k);
   const fmt=v=>metric==='quantity'?v.toLocaleString('ko-KR')+'개':won(v);
   const total=amount(rows,metric);
   if(!rank)surface.querySelectorAll('[data-measure]').forEach(b=>{
    const k=b.dataset.measure,v=amount(rows,k);
    b.innerHTML='<small>'+metrics[k]+'</small><strong>'+(k==='quantity'?v.toLocaleString()+'개':v==null?'원가 누락':won(v))+'</strong>'
   });
   out.innerHTML='<small>'+ymd(steps[0])+' ~ '+ymd(new Date(Math.min(+now,+steps.at(-1)-1)))+' · 환불 처리일 기준</small>';
   if(rank){
    const groups=new Map();
    for(const e of rows){
     const p=product(e.productId),id=p?.familyId||e.productId;
     if(!groups.has(id))groups.set(id,{p,name:p?.familyName||p?.name||e.productName,qty:0,revenue:0});
     const r=groups.get(id);r.qty+=e.quantity;r.revenue+=e.revenue
    }
    const sorted=[...groups.values()].sort((a,b)=>b.revenue-a.revenue),net=sum(rows,'revenue'),ok=net>0&&sorted.every(r=>r.revenue>=0);
    out.innerHTML+='<h3>순매출 '+won(net)+'</h3>'+table(['순위','상품명','순판매량','순매출','비중'],sorted.map((r,i)=>[i+1,r.p?'<button data-go="'+i+'">'+esc(r.name)+' ↗</button>':esc(r.name),r.qty+'개',won(r.revenue),ok?(r.revenue*100/net).toFixed(1)+'%':'—']))+(sorted.length&&!ok?'<small>순매출 합계가 0 이하이거나 음수 상품이 있어 비중을 생략했어요.</small>':'');
    out.querySelectorAll('[data-go]').forEach(b=>b.onclick=()=>{view.close();goToInventory(sorted[+b.dataset.go].p)});
   }else{
    const count=labels.filter((_,i)=>+steps[i]<=+now).length;
    const values=bins.slice(0,count).map(list=>amount(list,metric));
    if(!rows.length){out.innerHTML+='<div class="noSales">이 기간에는 판매·반품 기록이 없어요.</div>';return}
    const lines=values.map((v,i)=>{
     const prev=values[i-1],diff=v-prev;
     const change=+steps[i+1]>+now||i===0||prev==null||prev<=0||v==null?'—':diff===0?'0%':'<span class="'+(diff>0?'up17':'down17')+'">'+(diff>0?'▲ +':'▼ ')+(100*diff/prev).toFixed(1)+'%</span>';
     const list=bins[i];
     return [labels[i],won(sum(list,'revenue')),sum(list,'quantity')+'개',...(metric==='profit'?[v==null?'—':won(v)]:[]),change]
    });
    const overlay=level>0&&metric==='revenue'&&rows.every(e=>e.profit!=null);
    const secondary=overlay?bins.slice(0,count).map(list=>amount(list,'profit')):null;
    const partial=+steps[values.length]>+now;
    out.innerHTML+='<section class="vChartCard"><div class="vChartHead"><h3>'+metrics[metric]+ (mode==='cumulative'?' 기간 누적':' 추이')+'</h3><div class="vChartLegend"><span data-measure="'+metric+'">'+metrics[metric]+'</span>'+(overlay?'<span data-measure="profit">매출총이익</span>':'')+(partial?'<small>'+(mode==='bar'?'연한 막대':'점선')+': 집계 중</small>':'')+'</div></div><div id="vPlot"></div><p id="vHint" aria-live="polite"></p></section><section class="vHistory"><div class="sxFlex"><h3>기간별 판매 실적</h3><small>최신순 · 직전 구간 대비 '+metrics[metric]+' 증감률</small></div>'+table(['구간','순매출','순판매량',...(metric==='profit'?['매출총이익']:[]),'증감률'],lines.reverse())+'<small>— 진행 중이거나 비교할 수 없는 구간</small></section>';
    if(total!=null&&values.length)plot(el('vPlot'),values,i=>labels[i],fmt,el('vHint'),metric,{partial,secondary,mode});
    else el('vHint').textContent='원가가 빠진 판매 내역이 있어요.'

   }
  }
  render();present(rank?'상품별 매출 순위':'판매 상세 분석')
 }

 return {reset,overview,family,welcome,planCards,open,plot}
})();

// DAXEN-TEST. No writes to the remote inventory or sales tables.
function exampleFeed(){
 const now=Date.now(),shop='demo';
 return {shops:1,items:[{shop,sku:'HD-M',stock:5,cost:18000}],
 orders:['WEB-A2','ORDER-A1'].map((oid,i)=>({shop,oid,sku:'HD-M',qty:2+i,price:39900,cost:18000,returned:0,restored:0,status:'applied',at_ms:now-60000-i*86400000})),changes:[]};
}
function exampleChange(feed,kind){
 const f=structuredClone(feed),p=f.items[0],o=f.orders.find(x=>x.oid===(kind==='cancel'?'WEB-A2':'ORDER-A1'));
 if(kind==='hold'){
   if(!f.orders.some(x=>x.oid==='DEMO-03'))f.orders.unshift({...o,oid:'DEMO-03',qty:12,returned:0,restored:0,status:'shortage',cost:null,at_ms:Date.now()});
   return f;
 }
 if(o.status==='cancelled'||o.returned===o.qty)return f;
 const cancel=kind==='cancel',restock=kind==='normal',qty=cancel?o.qty:1;
 if(cancel)o.status='cancelled';
 else {o.returned++;if(restock)o.restored++;o.status=o.qty===o.returned?'returned':'partial'}
 if(restock||cancel)p.stock+=qty;
 f.changes.push({shop:o.shop,oid:o.oid,eid:'D'+f.changes.length,kind:cancel?'cancel':'return',restock,qty,at_ms:Date.now()});
 return f;
}
function shopInit(){
    window.DaxenShop.init({
      getAccount:()=>!DAXEN_READONLY&&storageMode==='cloud'?currentUser?.id:null,
      isGuest:()=>storageMode==='guest',
      rpc:()=>DAXEN_READONLY?Promise.reject(new Error("읽기 전용 미리보기")):supabaseClient.rpc('dx19_feed'),
      onData:(data)=>{online=data;},
      redraw:()=>{if(!appInitialized||storageMode==='locked')return;renderSalesHistory();updateDashboard();if(!$('ai-section').hidden)renderDaxenAI();},
      money:formatMoney,exampleFeed,exampleChange,
      navigate:showWorkspacePage
    });
}

