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

const supabaseClient = window.supabase.createClient(
    SUPABASE_URL,
    SUPABASE_PUBLISHABLE_KEY
);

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
let salesChart = null;
let authListenerRegistered = false;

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
    if (storageMode !== "cloud" || !currentUser) return;

    clearTimeout(cloudSaveTimer);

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
                .from("user_data")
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
                    status.textContent = "● 계정에 저장됨";
                }
            }

            return true;

        } catch (error) {
            console.error("클라우드 저장 실패:", error);

            if (currentUser?.id === userId) {
                const status = $("account-status");

                if (status) {
                    status.textContent = "● 저장 오류 - 브라우저 백업 유지";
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
    const authScreen = $("auth-screen");
    const mainApp = $("main-app");

    if (authScreen) {
        authScreen.classList.add("hidden");
        authScreen.style.display = "none";
    }

    mainApp?.classList.add("is-active");

    const status = $("account-status");
    if (status) status.textContent = modeLabel;

    const logout = $("logout-button");
    const convertButton = $("convert-account-button");

    if (logout) {
        logout.textContent = storageMode === "guest" ? "체험 종료" : "로그아웃";
    }
    if (convertButton) convertButton.style.display = storageMode === "guest" ? "inline-flex" : "none";

    initializeApp();
    updatePlanUI();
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
        .from("user_profiles")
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
        const { error: insertError } = await supabaseClient.from("user_profiles").upsert({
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

    if (!currentUser?.id) {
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
            .from("user_profiles")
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
    currentUser = user;
    try {
        const { data: saved, error } = await supabaseClient
            .from("user_data")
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
        showAuthMessage("로그인되었습니다.", true);
        showApp("● 계정 저장 사용 중");

        if (!userProfile?.selected_mode) {
            openModePicker(true);
        }
    } catch (error) {
        console.error("계정 활성화 실패:", error);
        showAuthMessage(error.message || "계정 데이터를 불러오지 못했습니다. Supabase 설정을 확인해 주세요.");
        currentUser = null;
        storageMode = "locked";
    }
}

// ========================================
// 무료체험: 탭 세션 임시 저장
// ========================================

async function startGuestMode() {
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
        authMode = mode;

        loginTab?.classList.toggle("active", mode === "login");
        signupTab?.classList.toggle("active", mode === "signup");

        if (submit) {
            submit.textContent = mode === "login" ? "로그인" : "회원가입";
        }

        if ($("auth-title")) {
            $("auth-title").textContent =
                mode === "login"
                    ? "매장 운영을 더 간편하게"
                    : "DAXEN 시작하기";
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

    loginTab?.addEventListener("click", () => setAuthMode("login"));
    signupTab?.addEventListener("click", () => setAuthMode("signup"));

    $("start-guest")?.addEventListener("click", startGuestMode);

    form?.addEventListener("submit", async event => {
        event.preventDefault();
        event.stopPropagation();

        if (!submit) return;

        const email = $("auth-email")?.value.trim();
        const password = $("auth-password")?.value;

        if (!email || !password) {
            showAuthMessage("이메일과 비밀번호를 입력해 주세요.");
            return;
        }

        if (authMode === "signup" && password.length < 12) {
            showAuthMessage("비밀번호는 12자 이상이어야 합니다.");
            return;
        }

        submit.disabled = true;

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
                error.message || "요청을 처리하지 못했습니다. 입력 내용을 확인해 주세요."
            );
        } finally {
            submit.disabled = false;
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
        showAuthMessage("계정을 만들면 현재 무료체험 데이터를 계정에 저장할 수 있습니다.", true);
    });

    $("forgot-password")?.addEventListener("click", async () => {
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
    if (storageMode === "cloud" && currentUser?.id) {
        clearTimeout(cloudSaveTimer);

        const saved = await saveCloudData();

        if (!saved) {
            showAuthMessage(
                "저장에 실패해 로그아웃을 취소했습니다. 인터넷 연결을 확인해 주세요.",
                false
            );
            return;
        }
    }

    if (storageMode === "guest") {
        clearGuestData();
    } else {
        const { error } = await supabaseClient.auth.signOut();

        if (error) {
            showAuthMessage(
                "로그아웃에 실패했습니다. 다시 시도해 주세요.",
                false
            );
            return;
        }
    }

    currentUser = null;
    storageMode = "locked";

    products = [];
    inventoryHistory = [];
    salesHistory = [];

    const mainApp = $("main-app");
    const authScreen = $("auth-screen");

    mainApp?.classList.remove("is-active");

    if (authScreen) {
        authScreen.style.display = "grid";
        authScreen.classList.remove("hidden");
    }

    $("auth-form")?.reset();

    showAuthMessage("로그아웃되었습니다.", true);
});

}

// ========================================
// 기존 로그인 복구
// ========================================

async function restoreAuthSession() {
    cleanupTrialAfterNavigation();
    setupAuthUI();
    setupDaxenControls();

    if (!authListenerRegistered) {
        authListenerRegistered = true;
        supabaseClient.auth.onAuthStateChange((event) => {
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

function getCurrentMonthRange() {
    const now = new Date();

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

    return salesHistory.filter(sale => {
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
                    return total + Number(sale.quantity);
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
        }))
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
        } else {
            inventoryStockAfter.set(event.id, stock);
        }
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
    });

    return true;
}


// ========================================
// 페이지 이동
// ========================================

const workspacePages = {
    "dashboard-section": ["대시보드", "판매와 재고를 한눈에 관리하세요."],
    "product-section": ["상품 관리", "상품 정보와 가격을 관리하세요."],
    "inventory-section": ["상품 상세", "상품별 재고와 판매 기록을 관리하세요."],
    "sales-section": ["판매 관리", "판매 기록과 매출을 관리하세요."]
};
function showWorkspacePage(id) {
    if (!Object.hasOwn(workspacePages, id) || !$(id)) return;
    Object.keys(workspacePages).forEach(key => {
        const section = $(key);
        if (section) section.hidden = key !== id;
    });
    document.querySelectorAll(".menu-item").forEach(item => {
        const active = item.getAttribute("href") === "#" + (id === "inventory-section" ? "product-section" : id);
        item.classList.toggle("active", active);
        if (active) item.setAttribute("aria-current", "page");
        else item.removeAttribute("aria-current");
    });
    $("page-title").textContent = workspacePages[id][0];
    $("page-description").textContent = workspacePages[id][1];
    window.scrollTo(0, 0);
    if (id === "dashboard-section") requestAnimationFrame(() => {
        if (!$(id).hidden && salesChart) salesChart.resize();
    });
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
    $("sales-commit").disabled = !valid;
    $("sales-minus").disabled = !product || !validQuantity || quantity-salesUnit < 1;
    $("sales-plus").disabled = !product || !validQuantity || quantity+salesUnit > product.stock;
    if (product) q.max = product.stock; else q.removeAttribute("max");
}

// ========================================
// 재고 알림 스타일 및 영역
// ========================================

function applyAlertStyles() {
    if (!$("round-store-alert-styles")) {
        const style = document.createElement("style");

        style.id = "round-store-alert-styles";

        style.textContent = `
            @media (min-width: 751px) {
                .sidebar {
                    position: fixed;
                    top: 0;
                    left: 0;
                    height: 100vh;
                    min-height: 100vh;
                    overflow-y: auto;
                    z-index: 100;
                }

                .main {
                    margin-left: 245px;
                    width: calc(100% - 245px);
                }
            }

            .topbar {
                position: static;
                top: auto;
                z-index: 90;
                background: #f5f6fa;
                padding-top: 12px;
                padding-bottom: 12px;
            }

            .round-alert-area {
                margin-top: 12px;
                margin-bottom: 8px;
                width: 100%;
            }

            .round-alert-toggle {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 12px;
                width: 100%;
                border: 1px solid #e1e4ed;
                border-radius: 11px;
                padding: 12px 15px;
                background: #fff;
                color: #30364a;
                font-size: 13px;
                font-weight: 800;
                cursor: pointer;
                text-align: left;
            }

            .round-alert-toggle.danger {
                background: #fff5f5;
                border-color: #f0cccc;
                color: #c73535;
            }

            .round-alert-toggle.urgent {
                background: #fff8f2;
                border-color: #f0d8c5;
                color: #c45b1d;
            }

            .round-alert-toggle.warning {
                background: #fffbee;
                border-color: #f0e5bd;
                color: #947014;
            }

            .round-alert-toggle.safe {
                background: #effaf3;
                border-color: #d4ecdc;
                color: #23845f;
            }

            .round-alert-summary {
                display: flex;
                align-items: center;
                flex-wrap: wrap;
                gap: 7px;
            }

            .round-alert-chevron {
                flex: 0 0 auto;
                font-size: 16px;
                transition: transform .2s;
            }

            .round-alert-toggle[aria-expanded="true"] .round-alert-chevron {
                transform: rotate(180deg);
            }

            .round-alert-details {
                display: none;
                margin-top: 8px;
                max-height: 220px;
                overflow-y: auto;
                border: 1px solid #e4e6ed;
                border-radius: 11px;
                padding: 10px;
                background: #fff;
            }

            .round-alert-details.open {
                display: block;
            }

            .round-alert-group {
                display: flex;
                flex-direction: column;
                gap: 6px;
            }

            .round-alert-group-title {
                padding: 3px 4px;
                font-size: 11px;
                font-weight: 800;
                color: #70768a;
            }

            .round-alert-product {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 12px;
                width: 100%;
                border: 1px solid #e7e9ef;
                border-radius: 8px;
                padding: 10px 12px;
                background: #fff;
                color: #34394b;
                font-size: 12px;
                font-weight: 600;
                cursor: pointer;
                text-align: left;
            }

            .round-alert-product.danger { color: #c73535; }
            .round-alert-product.urgent { color: #c45b1d; }
            .round-alert-product.warning { color: #947014; }

            .round-alert-product-name {
                overflow-wrap: anywhere;
            }

            .round-alert-stock {
                flex: 0 0 auto;
                white-space: nowrap;
                font-weight: 800;
            }

            .round-alert-empty {
                font-size: 12px;
                font-weight: 700;
            }

            .dashboard-alert-item {
                cursor: pointer;
            }

            section[id] {
                scroll-margin-top: 25px;
            }

            @media (max-width: 750px) {
                .topbar {
                    padding-top: 8px;
                    padding-bottom: 8px;
                }

                .round-alert-toggle {
                    padding: 10px 12px;
                }
            }
        `;

        document.head.appendChild(style);
    }

    if (!$("round-alert-area")) {
        const topbar = document.querySelector(".topbar");

        if (topbar) {
            const area = document.createElement("div");

            area.id = "round-alert-area";
            area.className = "round-alert-area";

            topbar.insertAdjacentElement("afterend", area);
        }
    }
}

function getAlertLevel(product) {
    if (product.stock <= 0) return "danger";
    if (product.stock <= 3) return "urgent";
    if (product.stock <= 5) return "warning";

    return "safe";
}

function renderTopAlerts() {
    const area = $("round-alert-area");

    if (!area) return;

    const alertProducts = products
        .filter(product => isActiveProduct(product) && product.stock <= 5)
        .sort((a, b) => a.stock - b.stock);

    const dangerCount = alertProducts.filter(product => product.stock <= 0).length;

    const urgentCount = alertProducts.filter(product => {
        return product.stock > 0 && product.stock <= 3;
    }).length;

    const warningCount = alertProducts.filter(product => {
        return product.stock > 3 && product.stock <= 5;
    }).length;

    let level = "safe";
    let summary = "재고 상태가 정상입니다.";

    if (dangerCount > 0) {
        level = "danger";
        summary = `품절 ${dangerCount}개`;
    } else if (urgentCount > 0) {
        level = "urgent";
        summary = `긴급 재고 ${urgentCount}개`;
    } else if (warningCount > 0) {
        level = "warning";
        summary = `재고 부족 ${warningCount}개`;
    }

    area.innerHTML = `
        <button
            type="button"
            class="round-alert-toggle ${level}"
            id="round-alert-toggle"
            aria-expanded="false"
            aria-controls="round-alert-details"
        >
            <span class="round-alert-summary">
                <span>재고 알림</span>
                <span>${summary}</span>
            </span>

            <span class="round-alert-chevron">⌄</span>
        </button>

        <div class="round-alert-details" id="round-alert-details">
            ${
                alertProducts.length === 0
                    ? `<div class="round-alert-empty">현재 재고 부족 상품이 없습니다.</div>`
                    : `
                        <div class="round-alert-group">
                            <div class="round-alert-group-title">
                                재고 확인이 필요한 상품
                            </div>

                            ${alertProducts.map(product => `
                                <button
                                    type="button"
                                    class="round-alert-product ${getAlertLevel(product)}"
                                    data-product-id="${escapeHTML(product.id)}"
                                >
                                    <span class="round-alert-product-name">
                                        ${escapeHTML(product.name)}
                                    </span>

                                    <span class="round-alert-stock">
                                        ${product.stock}개 남음
                                    </span>
                                </button>
                            `).join("")}
                        </div>
                    `
            }
        </div>
    `;

    const toggle = $("round-alert-toggle");
    const details = $("round-alert-details");

    toggle?.addEventListener("click", () => {
        const isOpen = details.classList.toggle("open");

        toggle.setAttribute("aria-expanded", String(isOpen));
    });

    area.querySelectorAll(".round-alert-product").forEach(button => {
        button.addEventListener("click", () => {
            const product = products.find(item => {
                return item.id === button.dataset.productId;
            });

            if (product) goToInventory(product);
        });
    });
}

// ========================================
// 대시보드 - 실제 누적 통계
// ========================================

function updateDashboard() {
    const productCount = products.filter(isActiveProduct).length;

    const lowStockProducts = products.filter(product => {
        return isActiveProduct(product) && product.stock <= 5;
    });

    const lowStockCount = lowStockProducts.length;

    const month = getCurrentMonthRange();
    const monthSales = getCurrentMonthSales();

    // 이번 달 실제 누적 매출
    const monthRevenue = monthSales.reduce((total, sale) => {
        return total + (
            Number(sale.quantity) * Number(sale.salePrice)
        );
    }, 0);

    // 전체 기간 실제 누적 매출
    const allTimeRevenue = salesHistory.reduce((total, sale) => {
        return total + (
            Number(sale.quantity) * Number(sale.salePrice)
        );
    }, 0);

    // 원가 기록이 있는 이번 달 판매만 이익 계산
    const validProfitSales = monthSales.filter(sale => {
        return hasValidCostSnapshot(sale);
    });

    const monthProfit = validProfitSales.reduce((total, sale) => {
        const cost = Number(sale.costSnapshot);

        return total + (
            (Number(sale.salePrice) - cost) *
            Number(sale.quantity)
        );
    }, 0);

    // 대시보드 제목
    if ($("month-total-sales-label")) {
        $("month-total-sales-label").textContent =
            `${month.monthLabel} 누적 매출`;
    }

    if ($("all-total-sales-label")) {
        $("all-total-sales-label").textContent = "전체 누적 매출";
    }

    if ($("month-total-profit-label")) {
        $("month-total-profit-label").textContent =
            `${month.monthLabel} 누적 이익`;
    }

    // 이번 달 실제 매출
    if ($("month-total-sales")) {
        $("month-total-sales").textContent =
            formatMoney(monthRevenue);
    }

    // 전체 실제 매출
    if ($("total-sales")) {
        $("total-sales").textContent =
            formatMoney(allTimeRevenue);
    }

    // 이번 달 실제 이익
    if ($("total-profit")) {
        $("total-profit").textContent =
            formatMoney(monthProfit);
    }

    // 이익 계산 기준 안내
    if ($("month-profit-note")) {
        $("month-profit-note").textContent =
            validProfitSales.length > 0
                ? `원가 기록이 있는 판매 ${validProfitSales.length}건 기준`
                : "원가 기록이 있는 판매 내역 없음";
    }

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
                    const product = products.find(item => {
                        return item.id === card.dataset.productId;
                    });

                    if (product) goToInventory(product);
                });
            });
        }
    }

    renderTopAlerts();
    renderSalesChart();
}

// ========================================
// 상품 목록
// ========================================

function renderProducts() {
    updateInventoryOptions();
    updateSalesOptions();
    const list = $("product-list");
    if (!list) return;
    list.replaceChildren();
    const query = ($("product-search")?.value || "").trim().toLowerCase();
    products.forEach((product, index) => {
        if (productFilter !== "all" && (productFilter === "active") !== isActiveProduct(product)) return;
        if (!String(product.name).toLowerCase().includes(query)) return;
        list.appendChild(makeProductRow(product, index));
    });
    $("product-entry").replaceChildren(...(productFilter === "archived" ? [] : [makeProductRow(null, null)]));
    document.querySelectorAll("[data-filter]").forEach(b => { b.setAttribute("aria-pressed", String(b.dataset.filter === productFilter)); });
    $("product-filter-count").textContent = `판매 중 ${products.filter(isActiveProduct).length}개 · 판매 종료 ${products.filter(p => !isActiveProduct(p)).length}개`;
    refreshProductDetail();
    updateDashboard();
}

function makeProductRow(product, index) {
    const row = document.createElement("tr");
    row.className = product ? "grid-product-row" : "grid-new-row";
    if (product) row.dataset.productId = product.id;
    const fields = {};
    for (const [key, label] of [["name","상품명"],["price","판매가"],["cost","원가"],["stock","초기 재고"]]) {
        const cell = row.insertCell();
        if (product && key === "stock") {
            cell.textContent = product.stock + "개";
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
        if (product && !isActiveProduct(product)) input.readOnly = true;
        fields[key] = input;
        cell.appendChild(input);

    }
    if (product && !isActiveProduct(product)) {
        const records = salesHistory.filter(s => s.productId === product.id);
        const info = document.createElement("small"); info.className="archive-summary";
        info.textContent = `누적 판매 ${records.reduce((a,s)=>a+Number(s.quantity),0)}개 · 매출 ${formatMoney(records.reduce((a,s)=>a+Number(s.quantity)*Number(s.salePrice),0))}`;
        row.cells[0].appendChild(info);
    }
    const profit = row.insertCell();
    profit.className = "grid-profit";
    const actions = row.insertCell();
    const save = document.createElement("button");
    save.type = "button";
    save.className = "grid-save";
    save.textContent = "저장";
    actions.appendChild(save);
    const values = () => ({name: fields.name.value.trim(), price: Number(fields.price.value), cost: Number(fields.cost.value), stock: product ? product.stock : Number(fields.stock.value)});
    function refresh() {
        const v = values();
        const valid = Object.values(fields).every(f => f.value.trim() && f.checkValidity()) && v.name && [v.price,v.cost,v.stock].every(n=>Number.isFinite(n)&&n>=0) && Number.isInteger(v.stock);
        profit.textContent = valid ? formatMoney((v.price-v.cost)*v.stock) : "—";
        save.disabled = (product && !isActiveProduct(product)) || !valid || (product && ["name","price","cost"].every(k=>v[k]===product[k]));
    }
    async function commit() {
        refresh();
        if (save.disabled) return;
        const v = values();
        if (storageMode !== "guest" && storageMode !== "cloud") return;
        if (product && products[index] !== product) { showToast("상품 목록이 변경되었습니다. 다시 입력해 주세요.", "error"); return; }
        if (v.cost > v.price && !await daxenConfirm("원가가 판매 가격보다 높습니다. 계속할까요?")) return;
        if (product && products[index] !== product) return;
        const snapshot = JSON.stringify({products, inventoryHistory, salesHistory});
        if (product) {
            products[index] = {...product, name:v.name, price:v.price, cost:v.cost};
            inventoryHistory.forEach(h=>{if(h.productId===product.id) h.productName=v.name;});
            salesHistory.forEach(s=>{if(s.productId===product.id) s.productName=v.name;});
        } else products.push({id:createId(), ...v, baseStock:v.stock});
        if (!recalculateProductStocks() || !saveAllData()) {
            const previous = JSON.parse(snapshot);
            products=previous.products; inventoryHistory=previous.inventoryHistory; salesHistory=previous.salesHistory;
            renderProducts(); renderInventoryHistory(); renderSalesHistory();
            $("product-grid-status").textContent="저장 실패 · 다시 입력해 주세요";
            return;
        }
        if(storageMode === "cloud") $("account-status").textContent="● 계정 저장 대기 중";
        renderProducts(); renderInventoryHistory(); renderSalesHistory();
        $("product-grid-status").textContent=storageMode === "cloud" ? "변경 반영 · 계정 저장 상태 확인" : "임시 저장 완료";
        if (!product) $("product-entry").querySelector("input")?.focus();
    }
    for (const input of Object.values(fields)) {
        input.addEventListener("input", refresh);
        input.addEventListener("keydown", e=>{
            if(e.isComposing || e.keyCode===229) return;
            if(e.key==="Enter") {e.preventDefault(); commit();}
            if(e.key==="Escape") {e.preventDefault(); for(const [k,f] of Object.entries(fields)) f.value=product ? product[k] : ""; refresh();}
        });
    }
    save.addEventListener("click",commit);
    if(product) {
        const link=document.createElement("button"); link.type="button"; link.className="detail-link"; link.textContent="상세 관리 →"; link.addEventListener("click",()=>goToInventory(product)); actions.prepend(link);
        const del=document.createElement("button"); del.type="button"; del.className="grid-delete"; del.textContent="영구 삭제";
        const archive = document.createElement("button"); archive.type="button"; archive.className="grid-save archive-action"; archive.textContent=isActiveProduct(product)?"판매 종료":"판매 재개";
        archive.addEventListener("click",()=>{if(products[index]===product) toggleProductArchive(index);}); actions.appendChild(archive);
        del.addEventListener("click",()=>{if(products[index]===product) deleteProduct(index);}); actions.appendChild(del);
    }
    refresh();
    return row;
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
}

async function toggleProductArchive(index) {
    const product = products[index];
    if (!product || !["guest", "cloud"].includes(storageMode)) return;
    const ending = isActiveProduct(product);
    if (!await daxenConfirm(`${product.name} 상품을 ${ending ? "판매 종료" : "판매 재개"}할까요? 기존 매출과 재고 기록은 유지됩니다.`)) return;
    if (products[index] !== product) return;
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
}
function setupProductEvents() {
    document.querySelectorAll("[data-filter]").forEach(b => b.addEventListener("click", () => {productFilter=b.dataset.filter; renderProducts();}));
    $("open-product-list").addEventListener("click", () => { productFilter="active"; $("product-search").value=""; showWorkspacePage("product-section"); renderProducts(); });
    $("chart-switch").addEventListener("click", toggleChartView);
    $("sales-chart").addEventListener("click", toggleChartView);
    $("product-search").addEventListener("input", renderProducts);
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
    $("stock-commit").disabled = !valid || delta === 0;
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

    form?.addEventListener("submit", event => {
        event.preventDefault();
        event.stopPropagation();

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

        form.reset();
        resetStockAdjustment();

        renderProducts();
        renderInventoryHistory();

        showToast(
            type === "in"
                ? "입고가 등록되었습니다!"
                : "출고가 등록되었습니다!"
        );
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

    const sortedHistory = inventoryHistory.filter(h => h.productId === detailProductId).sort((a, b) => {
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

        const typeText = history.type === "in" ? "입고" : "출고";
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

    form?.addEventListener("submit", event => {
        event.preventDefault();
        event.stopPropagation();

        const productId = $("sales-product").value;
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

        form.reset();

        renderProducts();
        renderSalesHistory();

        showToast("판매가 등록되었습니다! · 저장 상태를 확인해 주세요.");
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

    const sortedHistory = [...salesHistory].sort((a, b) => {
        return Number(b.createdAt) - Number(a.createdAt);
    });

    if (sortedHistory.length === 0) {
        historyList.innerHTML = `
            <tr>
                <td colspan="6">아직 판매 기록이 없습니다.</td>
            </tr>
        `;

        return;
    }

    sortedHistory.forEach(sale => {
        const row = document.createElement("tr");

        const dateText = sale.date || new Date(
            Number(sale.createdAt)
        ).toLocaleString("ko-KR");

        row.innerHTML = `
            <td>${escapeHTML(dateText)}</td>

            <td>${escapeHTML(sale.productName || "삭제된 상품")}${sale.memo ? `<div class="inventory-record-memo">${escapeHTML(String(sale.memo))}</div>` : ""}</td>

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

    const values = await daxenFields("판매 기록 수정", "판매 수량과 개당 판매 가격을 수정하세요.", [
        {label:"판매 수량", type:"number", value:sale.quantity, min:1, step:1},
        {label:"판매 단가 (원)", type:"number", value:sale.salePrice, min:0, step:"any"},
        {label:"메모 (선택 사항)", type:"text", value:sale.memo || "", required:false, maxLength:200}
    ]);
    if (!values || !salesHistory.includes(sale)) return;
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

    if (!await daxenConfirm(
        "이 판매 기록을 삭제할까요?\n삭제하면 해당 상품의 재고가 복구됩니다."
    )) {
        return;
    }

    if (salesHistory[index]?.id !== saleId) return;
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
    if (!product || !products.some(p=>p.id===product.id)) return;
    detailProductId = product.id;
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
    $("detail-name").textContent=product.name;
    $("detail-status").textContent=active?"판매 중":"판매 종료";
    $("detail-archived").hidden=active;
    $("inventory-form").hidden=!active;
    $("inventory-product").value=active?product.id:"";
    updateStockAdjustment();
    const records=salesHistory.filter(s=>s.productId===product.id).sort((a,b)=>Number(b.createdAt)-Number(a.createdAt));
    const summary=$("detail-summary"); summary.replaceChildren();
    for(const [label,value] of [["현재 재고",product.stock+"개"],["판매 가격",formatMoney(product.price)],["원가",formatMoney(product.cost)],["누적 판매",records.reduce((a,s)=>a+Number(s.quantity),0)+"개"],["누적 매출",formatMoney(records.reduce((a,s)=>a+Number(s.quantity)*Number(s.salePrice),0))]]) {const card=document.createElement("div"); const caption=document.createElement("small");caption.textContent=label;const strong=document.createElement("strong");strong.textContent=value;card.append(caption,strong);summary.append(card);}
    const list=$("detail-sales");list.replaceChildren();
    for(const sale of records){const row=list.insertRow();for(const value of [sale.date||new Date(Number(sale.createdAt)).toLocaleString("ko-KR"),sale.quantity+"개",formatMoney(sale.salePrice),formatMoney(sale.quantity*sale.salePrice)])row.insertCell().textContent=value;if(sale.memo){const memo=document.createElement("div");memo.className="inventory-record-memo";memo.textContent=sale.memo;row.cells[0].append(memo);}}
    if(!records.length){const cell=list.insertRow().insertCell();cell.colSpan=4;cell.textContent="판매 기록이 없습니다.";}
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

function openModePicker(force = false) {
    if (!currentUser && storageMode !== "guest") return;
    const modal = $("mode-picker-modal");
    if (!modal) return;
    modal.dataset.force = force ? "1" : "0";
    openModal("mode-picker-modal");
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
    if (profileLabel) profileLabel.textContent = planText;
    const settingsMode = $("settings-mode-label");
    if (settingsMode) settingsMode.textContent = `${modeText} · ${planText}`;
    const email = $("settings-email");
    if (email) email.textContent = currentUser?.email || "무료체험 · 계정 연결 전";
    const status = $("account-status");
    if (status && storageMode === "cloud" && (currentMode === "pro" || currentMode === "business") && subscriptionPlan !== currentMode) {
        status.textContent = `● ${modeText} 모드 · FREE 기능 사용 중`;
    }
}

function setupDaxenControls() {
    document.querySelectorAll(".mode-detail-button").forEach(button => {
        button.addEventListener("click", () => openModeDetails(button.dataset.mode));
    });
    $("close-mode-picker")?.addEventListener("click", () => {
        if (currentUser && userProfile?.selected_mode) closeModal("mode-picker-modal");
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
        if (currentUser) await saveSelectedMode("free");
        else currentMode = "free";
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
    const text = String(value ?? "");
    return `"${text.replace(/"/g, '""')}"`;
}

function exportAllCSV() {
    const datasets = [
        { name: "products", rows: products.map(p => ({ 상품명:p.name, SKU:p.sku || "", 판매가:p.price, 원가:p.cost, 현재재고:p.stock, 기본재고:p.baseStock, 판매상태:isActiveProduct(p)?"판매 중":"판매 종료" })) },
        { name: "inventory", rows: inventoryHistory.map(h => ({ 날짜:h.date || new Date(Number(h.createdAt)).toLocaleString("ko-KR"), 상품명:h.productName, 유형:h.type === "in" ? "입고" : "출고", 수량:h.quantity, 변경후재고:h.stockAfter ?? "", 메모:h.memo || "" })) },
        { name: "sales", rows: salesHistory.map(s => ({ 날짜:s.date || new Date(Number(s.createdAt)).toLocaleString("ko-KR"), 상품명:s.productName, 판매수량:s.quantity, 판매단가:s.salePrice, 총매출:Number(s.quantity) * Number(s.salePrice), 원가:s.costSnapshot ?? "", 메모:s.memo || "" })) }
    ];
    const stamp = new Date().toISOString().slice(0,10);
    datasets.forEach(dataset => {
        const headers = dataset.rows.length ? Object.keys(dataset.rows[0]) : (dataset.name === "products" ? ["상품명","SKU","판매가","원가","현재재고","기본재고"] : dataset.name === "inventory" ? ["날짜","상품명","유형","수량","변경후재고","메모"] : ["날짜","상품명","판매수량","판매단가","총매출","원가"]);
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
        ["판매기록", salesHistory.map(s => ({ 날짜:s.date || new Date(Number(s.createdAt)).toLocaleString("ko-KR"), 상품명:s.productName, 판매수량:s.quantity, 판매단가:s.salePrice, 총매출:Number(s.quantity) * Number(s.salePrice), 원가:s.costSnapshot ?? "", 메모:s.memo || "" }))]
    ];
    sheets.forEach(([name, rows]) => {
        const sheet = XLSX.utils.json_to_sheet(rows);
        XLSX.utils.book_append_sheet(workbook, sheet, name);
    });
    XLSX.writeFile(workbook, `DAXEN_데이터_${new Date().toISOString().slice(0,10)}.xlsx`);
    showToast("Excel 파일을 내보냈습니다.");
}

let showContribution = false;
function toggleChartView() { showContribution = !showContribution; renderSalesChart(); }
function renderSalesChart() {
    const canvas = $("sales-chart");
    if (!canvas || !window.Chart) return;
    const labels = [];
    const values = [];
    const todayDate = new Date();
    for (let offset = 6; offset >= 0; offset--) {
        const date = new Date(todayDate.getFullYear(), todayDate.getMonth(), todayDate.getDate() - offset);
        const key = `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")}`;
        labels.push(`${date.getMonth()+1}/${date.getDate()}`);
        const total = salesHistory.reduce((sum, sale) => {
            const saleAt = new Date(Number(sale.createdAt));
            const saleDate = `${saleAt.getFullYear()}-${String(saleAt.getMonth()+1).padStart(2,"0")}-${String(saleAt.getDate()).padStart(2,"0")}`;
            return sum + (saleDate === key ? Number(sale.quantity) * Number(sale.salePrice) : 0);
        }, 0);
        values.push(total);
    }
    if (salesChart) salesChart.destroy();
    const breakdown = $("chart-breakdown");
    breakdown.hidden = !showContribution;
    $("chart-layout").classList.toggle("contribution-layout",showContribution);
    breakdown.replaceChildren();
    $("chart-title").textContent = showContribution ? "최근 7일 상품별 매출 기여도" : "최근 7일 매출";
    $("chart-description").textContent = showContribution ? "판매 종료 상품 포함 · 그래프 클릭 시 매출 추이로 돌아가기" : "그래프를 클릭하면 상품별 매출 기여도를 확인할 수 있습니다.";
    $("chart-switch").textContent = showContribution ? "← 전체 매출 그래프로 돌아가기" : "상품별 매출 기여도 보기 →";
    if (showContribution) {
        const start = new Date(todayDate.getFullYear(),todayDate.getMonth(),todayDate.getDate()-6).getTime();
        const end = new Date(todayDate.getFullYear(),todayDate.getMonth(),todayDate.getDate()+1).getTime();
        const grouped = new Map();
        for (const s of salesHistory) {
            const at = Number(s.createdAt); if (!(at >= start && at < end)) continue;
            const key = s.productId || s.productName;
            const product = products.find(p=>p.id===s.productId);
            const item = grouped.get(key) || {name:product?.name || s.productName || "미확인 상품", product, revenue:0, quantity:0};
            item.revenue += Number(s.quantity)*Number(s.salePrice); item.quantity += Number(s.quantity); grouped.set(key,item);
        }
        const items = [...grouped.values()].sort((a,b)=>b.revenue-a.revenue);
        const total = items.reduce((a,b)=>a+b.revenue,0);
        const colors = items.map((_,i)=>`hsl(${(220+i*137.508)%360},72%,48%)`);
        for (const [i,item] of items.entries()) {
            const line = document.createElement("div"); line.className="contribution-row";
            const name = document.createElement("span"); name.textContent=item.name+(item.product?.archived ? " (판매 종료)" : ""); name.style.borderLeft=`5px solid ${colors[i]}`;
            const value = document.createElement("span"); value.textContent=`${item.quantity}개 · ${formatMoney(item.revenue)} · `; const pct=document.createElement("strong"); pct.textContent=`${total>0?(item.revenue/total*100).toFixed(1):"0"}%`; value.append(pct);
            line.append(name,value); breakdown.append(line);
        }
        if (!total) { const msg=document.createElement("p"); msg.textContent="이 기간의 매출이 없어 기여도를 계산할 수 없습니다."; breakdown.prepend(msg); }
        salesChart = new Chart(canvas,{type:"doughnut",plugins:[{id:"daxenCenter",afterDraw(chart){const {ctx,chartArea:a}=chart;if(!a)return;const x=(a.left+a.right)/2,y=(a.top+a.bottom)/2;ctx.save();ctx.textAlign="center";ctx.textBaseline="middle";ctx.fillStyle=getComputedStyle(document.documentElement).getPropertyValue("--dx-ink").trim()||"#17243a";ctx.font="12px Arial";if(chart.getActiveElements().length){ctx.restore();return;}ctx.fillText("최근 7일 매출",x,y-12);ctx.font="bold 16px Arial";ctx.fillText(formatMoney(total),x,y+10,Math.max(40,(a.bottom-a.top)*.43));ctx.restore();}}],data:{labels:items.map(x=>x.name),datasets:[{data:items.map(x=>x.revenue),backgroundColor:colors,borderWidth:0,hoverOffset:8}]},options:{responsive:true,maintainAspectRatio:false,plugins:{legend:{display:false},tooltip:{position:"nearest",callbacks:{label:ctx=>ctx.label+" · "+(total>0?(ctx.raw/total*100).toFixed(1):0)+"%",afterLabel:ctx=>formatMoney(ctx.raw)+" · "+items[ctx.dataIndex].quantity+"개"}}}}});
        return;
    }
    salesChart = new Chart(canvas, {
        type: "line",
        data: { labels, datasets: [{ label:"매출", data:values, borderColor:"#0866ff", backgroundColor:"rgba(8,102,255,.12)", fill:true, tension:.3, borderWidth:2, pointRadius:3, pointBackgroundColor:"#0866ff" }] },
        options: { responsive:true, maintainAspectRatio:false, plugins:{ legend:{display:false}, tooltip:{ callbacks:{ label:ctx => `${Number(ctx.raw).toLocaleString("ko-KR")}원` } } }, scales:{ y:{ beginAtZero:true, ticks:{ callback:value => Number(value).toLocaleString("ko-KR") + "원" }, grid:{color:"#eeeeec"} }, x:{grid:{display:false}} } }
    });
}

// ========================================
// DAXEN 초기화
// ========================================

const DAXEN_THEME_KEY = "daxenTheme";

function applyTheme(theme) {
    const selectedTheme = theme === "dark" ? "dark" : "light";

    document.documentElement.setAttribute("data-theme", selectedTheme);

    const themeSelect = $("theme-select");

    if (themeSelect) {
        themeSelect.value = selectedTheme;
    }

    document.querySelector('meta[name="theme-color"]')
        ?.setAttribute(
            "content",
            selectedTheme === "dark" ? "#111111" : "#f5f6f8"
        );
}

function initializeTheme() {
    let savedTheme = "light";

    try {
        savedTheme = localStorage.getItem(DAXEN_THEME_KEY) || "light";
    } catch (error) {
        console.warn("테마 설정을 불러오지 못했습니다.", error);
    }

    applyTheme(savedTheme);

    $("theme-select")?.addEventListener("change", event => {
        const selectedTheme = event.target.value === "dark" ? "dark" : "light";

        applyTheme(selectedTheme);

        try {
            localStorage.setItem(DAXEN_THEME_KEY, selectedTheme);
        } catch (error) {
            console.warn("테마 설정을 저장하지 못했습니다.", error);
        }
    });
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

    applyAlertStyles();

    setupNavigation();
    document.querySelectorAll('[data-detail-tab]').forEach(b=>b.addEventListener('click',()=>{document.querySelectorAll('[data-detail-tab]').forEach(t=>t.setAttribute('aria-pressed',String(t===b))); $("detail-inventory-pane").hidden=b.dataset.detailTab!=="inventory"; $("detail-sales-pane").hidden=b.dataset.detailTab!=="sales";}));
    setupStockAdjustment();
    $("detail-back").addEventListener("click",()=>showWorkspacePage("product-section"));
    setupProductEvents();
    setupInventoryEvents();
    setupSalesEvents();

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
