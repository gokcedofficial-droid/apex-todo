// ==========================================
// APEX - TAM ENTEGRE UYGULAMA MOTORU
// ==========================================

const APEX_CONFIG = {
  SUPABASE_URL: "",
  SUPABASE_ANON_KEY: "",
};

const WORKSPACE_KEY = "apex_workspace_id";
const LOCAL_TASKS_PREFIX = "apex_tasks_";

let supabaseClient = null;

function generateSyncCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const part = (len) =>
    Array.from({ length: len }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
  return `APEX-${part(4)}-${part(4)}`;
}

function getWorkspaceId() {
  let id = localStorage.getItem(WORKSPACE_KEY);
  if (!id) {
    id = generateSyncCode();
    localStorage.setItem(WORKSPACE_KEY, id);
  }
  return id;
}

function setWorkspaceId(newCode) {
  const cleaned = newCode.trim().toUpperCase();
  if (!cleaned || cleaned.length < 6) {
    throw new Error("Lütfen geçerli bir eşleştirme kodu girin.");
  }
  localStorage.setItem(WORKSPACE_KEY, cleaned);
  return cleaned;
}

function isCloudEnabled() {
  return Boolean(
    APEX_CONFIG.SUPABASE_URL &&
    APEX_CONFIG.SUPABASE_ANON_KEY &&
    window.supabase
  );
}

function getClient() {
  if (!isCloudEnabled()) return null;
  if (!supabaseClient) {
    supabaseClient = window.supabase.createClient(
      APEX_CONFIG.SUPABASE_URL,
      APEX_CONFIG.SUPABASE_ANON_KEY
    );
  }
  return supabaseClient;
}

function getLocalTasks(workspaceId) {
  try {
    const raw = localStorage.getItem(LOCAL_TASKS_PREFIX + workspaceId);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveLocalTasks(workspaceId, taskList) {
  localStorage.setItem(LOCAL_TASKS_PREFIX + workspaceId, JSON.stringify(taskList));
}

async function fetchTasks() {
  const workspaceId = getWorkspaceId();
  const client = getClient();

  if (client) {
    const { data, error } = await client
      .from("apex_tasks")
      .select("*")
      .eq("workspace_id", workspaceId)
      .order("created_at", { ascending: false });

    if (error) throw error;
    return data || [];
  }

  return getLocalTasks(workspaceId);
}

async function createTask(taskInput) {
  const workspaceId = getWorkspaceId();
  const client = getClient();

  const newTask = {
    id: (window.crypto && window.crypto.randomUUID) ? window.crypto.randomUUID() : `task_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    workspace_id: workspaceId,
    title: taskInput.title.trim(),
    notes: (taskInput.notes || "").trim(),
    scope: taskInput.scope,
    priority: taskInput.priority,
    deadline: taskInput.deadline || null,
    completed: false,
    completed_at: null,
    created_at: new Date().toISOString(),
  };

  if (client) {
    const { data, error } = await client
      .from("apex_tasks")
      .insert([newTask])
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  const taskList = getLocalTasks(workspaceId);
  taskList.unshift(newTask);
  saveLocalTasks(workspaceId, taskList);
  return newTask;
}

async function updateTask(taskId, updates) {
  const workspaceId = getWorkspaceId();
  const client = getClient();

  if (client) {
    const { data, error } = await client
      .from("apex_tasks")
      .update(updates)
      .eq("id", taskId)
      .eq("workspace_id", workspaceId)
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  const taskList = getLocalTasks(workspaceId);
  const idx = taskList.findIndex((t) => t.id === taskId);
  if (idx === -1) throw new Error("Görev bulunamadı.");
  taskList[idx] = { ...taskList[idx], ...updates };
  saveLocalTasks(workspaceId, taskList);
  return taskList[idx];
}

async function deleteTask(taskId) {
  const workspaceId = getWorkspaceId();
  const client = getClient();

  if (client) {
    const { error } = await client
      .from("apex_tasks")
      .delete()
      .eq("id", taskId)
      .eq("workspace_id", workspaceId);

    if (error) throw error;
    return true;
  }

  const taskList = getLocalTasks(workspaceId).filter((t) => t.id !== taskId);
  saveLocalTasks(workspaceId, taskList);
  return true;
}

// ==========================================
// ARAYÜZ VE ETKİLEŞİM MANTIĞI
// ==========================================

const PRIORITY_WEIGHT = {
  critical: 1,
  high: 2,
  medium: 3,
  low: 4,
};

const PRIORITY_META = {
  critical: { dot: "p-dot-critical", label: "Kritik", text: "text-red-400" },
  high: { dot: "p-dot-high", label: "Yüksek", text: "text-amber-400" },
  medium: { dot: "p-dot-medium", label: "Orta", text: "text-blue-400" },
  low: { dot: "p-dot-low", label: "Düşük", text: "text-slate-400" },
};

const SCOPE_CONFIG = {
  daily: {
    telemetry: "Günlük İlerleme",
    title: "Günlük Görevler",
    desc: "Bugün tamamlanması hedeflenen yüksek odaklı görevler.",
    placeholder: "Bugün için yeni görev ekle... (Enter ile kaydet)",
  },
  weekly: {
    telemetry: "Haftalık İlerleme",
    title: "Haftalık Hedefler",
    desc: "Bu haftanın bütününe yayılan kritik hedefler ve teslimler.",
    placeholder: "Bu hafta için yeni hedef ekle... (Enter ile kaydet)",
  },
  monthly: {
    telemetry: "Aylık İlerleme",
    title: "Aylık Strateji & Hedefler",
    desc: "Bu ayın vizyonuna ve büyük sınırlarına ulaştıracak hedefler.",
    placeholder: "Bu ay için stratejik hedef ekle... (Enter ile kaydet)",
  },
  calendar: {
    telemetry: "Genel Başarı Oranı",
    title: "İnteraktif Takvim & Arşiv",
    desc: "Tarihlere göre planlamanı incele ve geçmiş tüm başarılarını keşfet.",
    placeholder: "",
  },
};

let tasks = [];
let activeTab = "daily";

// Takvim Durumu
let calendarCursor = new Date();
let selectedDateKey = getLocalDateKey(new Date());
let archiveSearchQuery = "";
let archiveFilterMode = "all"; // all, completed, active

// DOM Elemanları
const taskListEl = document.getElementById("task-list-container");
const todayDateEl = document.getElementById("today-date-label");
const syncStatusDot = document.getElementById("sync-status-dot");
const streakCountEl = document.getElementById("streak-count");

// Telemetri
const telemetryTitleEl = document.getElementById("telemetry-title");
const scopeRatioEl = document.getElementById("scope-ratio");
const scopePercentEl = document.getElementById("scope-percent");
const scopeProgressBarEl = document.getElementById("scope-progress-bar");

// Dönem Bilgi Şeridi
const viewHeaderStrip = document.getElementById("view-header-strip");
const viewTitleEl = document.getElementById("view-title");
const viewDescriptionEl = document.getElementById("view-description");
const dateRangeTextEl = document.getElementById("date-range-text");

// Quick Add Elemanları
const inlineAddContainer = document.getElementById("inline-add-container");
const quickTitleInput = document.getElementById("quick-title-input");
const quickSubmitBtn = document.getElementById("quick-submit-btn");
const toggleOptionsBtn = document.getElementById("toggle-options-btn");
const quickOptionsRow = document.getElementById("quick-options-row");
const quickPrioritySelect = document.getElementById("quick-priority-select");
const quickDeadlineInput = document.getElementById("quick-deadline-input");
const quickNotesInput = document.getElementById("quick-notes-input");

// Sync Modal Elemanları
const syncModal = document.getElementById("sync-modal");
const currentSyncCodeEl = document.getElementById("current-sync-code");
const syncCodeInput = document.getElementById("sync-code-input");
const toastEl = document.getElementById("toast");

function showToast(message) {
  if (!toastEl) return;
  toastEl.textContent = message;
  toastEl.classList.remove("hidden");
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => {
    toastEl.classList.add("hidden");
  }, 2200);
}

function copyToClipboard(text) {
  if (navigator.clipboard && window.isSecureContext) {
    return navigator.clipboard.writeText(text).then(() => true).catch(() => fallbackCopy(text));
  }
  return Promise.resolve(fallbackCopy(text));
}

function fallbackCopy(text) {
  const textArea = document.createElement("textarea");
  textArea.value = text;
  textArea.style.position = "fixed";
  textArea.style.left = "-9999px";
  textArea.style.top = "0";
  document.body.appendChild(textArea);
  textArea.focus();
  textArea.select();
  let success = false;
  try {
    success = document.execCommand("copy");
  } catch {
    success = false;
  }
  document.body.removeChild(textArea);
  return success;
}

function getLocalDateKey(dateObj) {
  const d = new Date(dateObj);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function formatDateTR(dateStr) {
  if (!dateStr) return "";
  const d = new Date(dateStr);
  return d.toLocaleString("tr-TR", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatDateOnlyTR(dateStr) {
  if (!dateStr) return "";
  const d = new Date(dateStr);
  return d.toLocaleDateString("tr-TR", {
    day: "numeric",
    month: "long",
    year: "numeric",
    weekday: "long",
  });
}

function getDateRangeForScope(scope) {
  const now = new Date();

  if (scope === "daily") {
    return now.toLocaleDateString("tr-TR", {
      day: "numeric",
      month: "long",
      year: "numeric",
      weekday: "long",
    });
  }

  if (scope === "weekly") {
    const curr = new Date(now);
    const day = curr.getDay();
    const diffToMonday = curr.getDate() - day + (day === 0 ? -6 : 1);
    const monday = new Date(curr.setDate(diffToMonday));
    const sunday = new Date(curr.setDate(monday.getDate() + 6));

    const mDay = monday.getDate();
    const mMonth = monday.toLocaleDateString("tr-TR", { month: "short" });
    const sDay = sunday.getDate();
    const sMonth = sunday.toLocaleDateString("tr-TR", { month: "short", year: "numeric" });

    return `${mDay} ${mMonth} – ${sDay} ${sMonth}`;
  }

  if (scope === "monthly") {
    const year = now.getFullYear();
    const monthIndex = now.getMonth();
    const lastDay = new Date(year, monthIndex + 1, 0).getDate();
    const monthName = now.toLocaleDateString("tr-TR", { month: "long", year: "numeric" });
    return `1 – ${lastDay} ${monthName}`;
  }

  return "Tüm Zamanlar";
}

function sortTasks(list) {
  return [...list].sort((a, b) => {
    const pDiff = (PRIORITY_WEIGHT[a.priority] || 9) - (PRIORITY_WEIGHT[b.priority] || 9);
    if (pDiff !== 0) return pDiff;

    const aTime = a.deadline ? new Date(a.deadline).getTime() : Number.MAX_SAFE_INTEGER;
    const bTime = b.deadline ? new Date(b.deadline).getTime() : Number.MAX_SAFE_INTEGER;
    if (aTime !== bTime) return aTime - bTime;

    return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
  });
}

function calculateStreak(allTasks) {
  const completedDays = new Set(
    allTasks
      .filter((t) => t.completed && t.completed_at)
      .map((t) => getLocalDateKey(t.completed_at))
  );

  if (completedDays.size === 0) return 0;

  let streak = 0;
  const cursor = new Date();
  const todayKey = getLocalDateKey(cursor);

  if (!completedDays.has(todayKey)) {
    cursor.setDate(cursor.getDate() - 1);
  }

  while (completedDays.has(getLocalDateKey(cursor))) {
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }

  return streak;
}

function updateTelemetry() {
  const cfg = SCOPE_CONFIG[activeTab] || SCOPE_CONFIG.daily;
  if (telemetryTitleEl) {
    telemetryTitleEl.innerHTML = `
      <i data-lucide="target" class="w-4 h-4 text-blue-400 pointer-events-none"></i>
      <span>${cfg.telemetry}</span>
    `;
  }

  let scopedTasks = [];
  if (activeTab === "calendar") {
    scopedTasks = tasks;
  } else {
    scopedTasks = tasks.filter((t) => t.scope === activeTab);
  }

  const total = scopedTasks.length;
  const doneCount = scopedTasks.filter((t) => t.completed).length;
  const pct = total === 0 ? 0 : Math.round((doneCount / total) * 100);

  if (scopeRatioEl) scopeRatioEl.textContent = `${doneCount} / ${total}`;
  if (scopePercentEl) scopePercentEl.textContent = `${pct}%`;
  if (scopeProgressBarEl) scopeProgressBarEl.style.width = `${pct}%`;

  const streak = calculateStreak(tasks);
  if (streakCountEl) streakCountEl.textContent = String(streak);
}

function updateSyncBadge() {
  if (!syncStatusDot) return;
  if (isCloudEnabled()) {
    syncStatusDot.innerHTML = `<span class="w-1.5 h-1.5 rounded-full bg-blue-400"></span> Bulut`;
    syncStatusDot.className =
      "inline-flex items-center gap-1.5 text-[11px] font-mono-tech px-2.5 py-0.5 rounded-full border border-blue-500/25 bg-blue-500/10 text-blue-300";
  } else {
    syncStatusDot.innerHTML = `<span class="w-1.5 h-1.5 rounded-full bg-amber-400"></span> Lokal`;
    syncStatusDot.className =
      "inline-flex items-center gap-1.5 text-[11px] font-mono-tech px-2.5 py-0.5 rounded-full border border-zinc-800 bg-zinc-900/80 text-zinc-400";
  }
}

function updateTabStyles() {
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    const isActive = btn.dataset.tab === activeTab;
    if (isActive) {
      btn.className =
        "tab-btn px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold bg-[#1C202C] text-white transition shadow-sm cursor-pointer select-none whitespace-nowrap";
    } else {
      btn.className =
        "tab-btn px-4 py-2 rounded-lg text-xs sm:text-sm font-medium text-zinc-400 hover:text-zinc-200 transition cursor-pointer select-none whitespace-nowrap";
    }
  });

  const cfg = SCOPE_CONFIG[activeTab] || SCOPE_CONFIG.daily;

  if (viewHeaderStrip) {
    if (activeTab === "calendar") {
      viewHeaderStrip.style.display = "none";
    } else {
      viewHeaderStrip.style.display = "flex";
      if (viewTitleEl) viewTitleEl.innerHTML = `<span>${cfg.title}</span>`;
      if (viewDescriptionEl) viewDescriptionEl.textContent = cfg.desc;
      if (dateRangeTextEl) dateRangeTextEl.textContent = getDateRangeForScope(activeTab);
    }
  }

  if (inlineAddContainer) {
    if (activeTab === "calendar") {
      inlineAddContainer.style.display = "none";
    } else {
      inlineAddContainer.style.display = "block";
      if (quickTitleInput) {
        quickTitleInput.placeholder = cfg.placeholder;
      }
    }
  }
}

function escapeHtml(str) {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function renderTaskCard(task, showScope = false) {
  const pMeta = PRIORITY_META[task.priority] || PRIORITY_META.medium;
  const now = Date.now();
  const isOverdue = !task.completed && task.deadline && new Date(task.deadline).getTime() < now;

  return `
    <div class="linear-card rounded-2xl p-4 sm:p-5 flex items-start gap-4 group ${task.completed ? "opacity-55" : ""}">
      <input
        type="checkbox"
        class="linear-checkbox mt-1 cursor-pointer"
        data-action="toggle"
        data-id="${task.id}"
        ${task.completed ? "checked" : ""}
      />

      <div class="flex-1 min-w-0">
        <div class="flex items-center gap-2 mb-1.5 flex-wrap">
          <span class="p-dot ${pMeta.dot}" title="Önem: ${pMeta.label}"></span>
          <span class="text-xs font-semibold ${pMeta.text} font-mono-tech">${pMeta.label}</span>
          ${showScope ? `<span class="text-[10px] font-mono-tech text-zinc-400 uppercase px-1.5 py-0.5 rounded bg-[#151820] border border-[#242936]">${task.scope}</span>` : ""}
          ${
            task.deadline
              ? `<span class="inline-flex items-center gap-1.5 text-xs font-mono-tech ${isOverdue ? "text-red-400 font-semibold" : "text-zinc-400"}">
                   <i data-lucide="clock" class="w-3.5 h-3.5 pointer-events-none"></i>
                   ${formatDateTR(task.deadline)}${isOverdue ? " (Gecikti)" : ""}
                 </span>`
              : ""
          }
        </div>

        <p class="text-[15px] sm:text-base font-semibold leading-snug break-words ${task.completed ? "line-through text-zinc-500" : "text-zinc-100"}">
          ${escapeHtml(task.title)}
        </p>

        ${task.notes ? `<p class="text-xs sm:text-sm text-zinc-400 mt-1.5 leading-relaxed break-words">${escapeHtml(task.notes)}</p>` : ""}

        ${
          task.completed && task.completed_at
            ? `<p class="text-[11px] font-mono-tech text-zinc-500 mt-2">Tamamlanma: ${formatDateTR(task.completed_at)}</p>`
            : ""
        }
      </div>

      <div class="flex items-center gap-1.5 shrink-0 opacity-80 sm:opacity-0 group-hover:opacity-100 transition-opacity">
        <button type="button" data-action="delete" data-id="${task.id}" class="p-2 rounded-xl text-zinc-400 hover:text-red-400 hover:bg-[#1A1E29] transition cursor-pointer" title="Sil">
          <i data-lucide="trash-2" class="w-4 h-4 pointer-events-none"></i>
        </button>
      </div>
    </div>
  `;
}

// ==========================================
// İNTERAKTİF TAKVİM & ARŞİV GÖRÜNÜMÜ
// ==========================================

function getTasksForDateKey(dateKey) {
  return tasks.filter((t) => {
    const isCompletedOnDate = t.completed && t.completed_at && getLocalDateKey(t.completed_at) === dateKey;
    const isDeadlineOnDate = t.deadline && getLocalDateKey(t.deadline) === dateKey;
    const isCreatedOnDate = t.created_at && getLocalDateKey(t.created_at) === dateKey;
    return isCompletedOnDate || isDeadlineOnDate || isCreatedOnDate;
  });
}

function renderCalendarView() {
  const year = calendarCursor.getFullYear();
  const month = calendarCursor.getMonth();
  const todayKey = getLocalDateKey(new Date());

  const monthName = calendarCursor.toLocaleDateString("tr-TR", { month: "long", year: "numeric" });

  // Ayın günleri
  const firstDayOfMonth = new Date(year, month, 1);
  const lastDayOfMonth = new Date(year, month + 1, 0);
  const totalDays = lastDayOfMonth.getDate();

  // Pazartesi = 0 olacak şekilde ilk günün haftadaki yeri
  let startDay = firstDayOfMonth.getDay() - 1;
  if (startDay < 0) startDay = 6;

  let calendarCellsHtml = "";

  // Boş hücreler (Önceki ayın kalan günleri)
  const prevMonthLastDay = new Date(year, month, 0).getDate();
  for (let i = startDay - 1; i >= 0; i--) {
    const dNum = prevMonthLastDay - i;
    calendarCellsHtml += `
      <div class="calendar-cell empty-cell other-month opacity-20">
        <span class="day-number text-xs text-zinc-600 font-mono-tech">${dNum}</span>
      </div>
    `;
  }

  // Ayın günleri
  for (let d = 1; d <= totalDays; d++) {
    const cellDate = new Date(year, month, d);
    const dateKey = getLocalDateKey(cellDate);
    const dayTasks = getTasksForDateKey(dateKey);
    const isToday = dateKey === todayKey;
    const isSelected = dateKey === selectedDateKey;

    let dotHtml = "";
    if (dayTasks.length > 0) {
      const hasCritical = dayTasks.some((t) => t.priority === "critical" && !t.completed);
      const hasDone = dayTasks.some((t) => t.completed);
      const hasPending = dayTasks.some((t) => !t.completed);

      dotHtml = `
        <div class="day-activity-bar">
          ${hasCritical ? '<span class="activity-dot activity-dot-critical"></span>' : ""}
          ${hasPending && !hasCritical ? '<span class="activity-dot activity-dot-pending"></span>' : ""}
          ${hasDone ? '<span class="activity-dot activity-dot-done"></span>' : ""}
        </div>
      `;
    }

    calendarCellsHtml += `
      <div
        class="calendar-cell ${isToday ? "today-cell" : ""} ${isSelected ? "selected-day" : ""} ${dayTasks.length > 0 ? "has-tasks" : ""}"
        data-date-key="${dateKey}"
      >
        <span class="day-number text-xs sm:text-sm font-mono-tech ${isToday ? "text-blue-400 font-bold" : "text-zinc-300"}">${d}</span>
        ${dotHtml}
      </div>
    `;
  }

  // Seçilen güne ait görevler
  const selectedDayTasks = getTasksForDateKey(selectedDateKey);
  const selectedDayLabel = formatDateOnlyTR(selectedDateKey);

  // Arşiv Listesi Filtresi
  let filteredArchiveTasks = [...tasks];
  if (archiveFilterMode === "completed") {
    filteredArchiveTasks = filteredArchiveTasks.filter((t) => t.completed);
  } else if (archiveFilterMode === "active") {
    filteredArchiveTasks = filteredArchiveTasks.filter((t) => !t.completed);
  }

  if (archiveSearchQuery.trim()) {
    const q = archiveSearchQuery.toLowerCase();
    filteredArchiveTasks = filteredArchiveTasks.filter(
      (t) => t.title.toLowerCase().includes(q) || (t.notes && t.notes.toLowerCase().includes(q))
    );
  }

  const totalAllTasks = tasks.length;
  const totalCompletedAll = tasks.filter((t) => t.completed).length;

  let html = `
    <!-- Takvim Kartı -->
    <div class="bg-[#0F1116] border border-[#1E222C] rounded-2xl p-5 sm:p-6 mb-6 shadow-xl">
      <!-- Takvim Üst Başlığı & Gezinme -->
      <div class="flex items-center justify-between mb-5">
        <div>
          <h2 class="text-base sm:text-lg font-bold text-white capitalize flex items-center gap-2">
            <i data-lucide="calendar" class="w-4 h-4 text-blue-400 pointer-events-none"></i>
            <span>${monthName}</span>
          </h2>
          <p class="text-xs text-zinc-500 mt-0.5">Tarihlere tıklayarak o güne ait görevleri incele.</p>
        </div>

        <div class="flex items-center gap-1.5">
          <button
            type="button"
            id="cal-prev-btn"
            class="p-2 rounded-xl bg-[#141720] hover:bg-[#1C202C] text-zinc-300 border border-[#242936] transition cursor-pointer"
            title="Önceki Ay"
          >
            <i data-lucide="chevron-left" class="w-4 h-4 pointer-events-none"></i>
          </button>
          <button
            type="button"
            id="cal-today-btn"
            class="px-3 py-1.5 rounded-xl bg-[#141720] hover:bg-[#1C202C] text-xs font-mono-tech text-zinc-300 border border-[#242936] transition cursor-pointer"
          >
            Bugün
          </button>
          <button
            type="button"
            id="cal-next-btn"
            class="p-2 rounded-xl bg-[#141720] hover:bg-[#1C202C] text-zinc-300 border border-[#242936] transition cursor-pointer"
            title="Sonraki Ay"
          >
            <i data-lucide="chevron-right" class="w-4 h-4 pointer-events-none"></i>
          </button>
        </div>
      </div>

      <!-- Gün Başlıkları (Pzt, Sal, ...) -->
      <div class="grid grid-cols-7 gap-1 mb-2 text-center">
        <span class="text-[11px] font-mono-tech font-semibold text-zinc-500">Pzt</span>
        <span class="text-[11px] font-mono-tech font-semibold text-zinc-500">Sal</span>
        <span class="text-[11px] font-mono-tech font-semibold text-zinc-500">Çar</span>
        <span class="text-[11px] font-mono-tech font-semibold text-zinc-500">Per</span>
        <span class="text-[11px] font-mono-tech font-semibold text-zinc-500">Cum</span>
        <span class="text-[11px] font-mono-tech font-semibold text-zinc-400">Cmt</span>
        <span class="text-[11px] font-mono-tech font-semibold text-zinc-400">Paz</span>
      </div>

      <!-- Gün Izgarası -->
      <div class="calendar-grid" id="calendar-days-grid">
        ${calendarCellsHtml}
      </div>
    </div>

    <!-- Seçilen Gün Dökümü Paneli -->
    <div class="bg-[#0F1116] border border-[#1E222C] rounded-2xl p-5 sm:p-6 mb-8">
      <div class="flex items-center justify-between pb-4 border-b border-[#1A1D26] mb-4">
        <div>
          <span class="text-[11px] uppercase tracking-wider text-blue-400 font-mono-tech font-semibold block">Seçilen Günün Görevleri</span>
          <h3 class="text-sm sm:text-base font-bold text-white capitalize mt-0.5">${selectedDayLabel}</h3>
        </div>
        <span class="px-2.5 py-1 rounded-full bg-[#141720] border border-[#242936] text-xs font-mono-tech text-zinc-400">
          ${selectedDayTasks.length} Görev
        </span>
      </div>

      ${
        selectedDayTasks.length > 0
          ? `<div class="space-y-3">${selectedDayTasks.map((t) => renderTaskCard(t, true)).join("")}</div>`
          : `<div class="text-center py-6 text-xs text-zinc-500">Bu tarihe ait tamamlanmış veya planlanmış bir görev bulunmuyor.</div>`
      }
    </div>

    <!-- Bugüne Kadar Yazılan TÜM Görevler (Geniş Arşiv & Arama) -->
    <div class="bg-[#0F1116] border border-[#1E222C] rounded-2xl p-5 sm:p-6 shadow-xl">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-5 border-b border-[#1A1D26] mb-5">
        <div>
          <h3 class="text-base sm:text-lg font-bold text-white flex items-center gap-2">
            <i data-lucide="archive" class="w-4 h-4 text-blue-400 pointer-events-none"></i>
            <span>Tüm Görevler Kütüphanesi</span>
          </h3>
          <p class="text-xs text-zinc-500 mt-0.5">Bugüne kadar yazdığın her şey (${totalCompletedAll} / ${totalAllTasks} tamamlandı).</p>
        </div>

        <!-- Filtre Sekmeleri -->
        <div class="flex p-0.5 rounded-lg bg-[#141720] border border-[#242936] w-fit">
          <button type="button" data-archive-filter="all" class="px-2.5 py-1 rounded text-xs font-medium transition ${archiveFilterMode === "all" ? "bg-[#1E2330] text-white" : "text-zinc-400"}">Tümü</button>
          <button type="button" data-archive-filter="completed" class="px-2.5 py-1 rounded text-xs font-medium transition ${archiveFilterMode === "completed" ? "bg-[#1E2330] text-white" : "text-zinc-400"}">Tamamlananlar</button>
          <button type="button" data-archive-filter="active" class="px-2.5 py-1 rounded text-xs font-medium transition ${archiveFilterMode === "active" ? "bg-[#1E2330] text-white" : "text-zinc-400"}">Aktifler</button>
        </div>
      </div>

      <!-- Arama Kutusu -->
      <div class="relative mb-4">
        <i data-lucide="search" class="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"></i>
        <input
          id="archive-search-input"
          type="text"
          value="${escapeHtml(archiveSearchQuery)}"
          placeholder="Tüm görevler arasında ara..."
          class="w-full pl-10 pr-4 py-2.5 rounded-xl bg-[#08090C] border border-[#242936] focus:border-blue-400 focus:outline-none text-xs sm:text-sm text-zinc-200 placeholder-zinc-600"
        />
      </div>

      <!-- Arşiv Listesi -->
      ${
        filteredArchiveTasks.length > 0
          ? `<div class="space-y-3">${sortTasks(filteredArchiveTasks).map((t) => renderTaskCard(t, true)).join("")}</div>`
          : `<div class="text-center py-8 text-xs sm:text-sm text-zinc-500">Aradığın kriterde bir görev bulunamadı.</div>`
      }
    </div>
  `;

  taskListEl.innerHTML = html;
}

function render() {
  updateTabStyles();
  updateTelemetry();
  updateSyncBadge();

  if (activeTab === "calendar") {
    renderCalendarView();
    if (window.lucide) window.lucide.createIcons();
    return;
  }

  const scoped = tasks.filter((t) => t.scope === activeTab);
  const active = sortTasks(scoped.filter((t) => !t.completed));
  const done = sortTasks(scoped.filter((t) => t.completed));

  if (scoped.length === 0) {
    const cfg = SCOPE_CONFIG[activeTab];
    taskListEl.innerHTML = `
      <div class="bg-[#0F1116] border border-[#1E222C] rounded-2xl p-10 text-center">
        <div class="w-12 h-12 rounded-2xl bg-[#151820] border border-[#242936] flex items-center justify-center mx-auto mb-3">
          <i data-lucide="compass" class="w-6 h-6 text-blue-400 pointer-events-none"></i>
        </div>
        <p class="text-sm font-semibold text-zinc-300 mb-1">${cfg.title} henüz boş</p>
        <p class="text-xs text-zinc-500 max-w-sm mx-auto">Yukarıdaki çubuktan hedefini yazıp Enter'a bas. Önem derecesi ve deadline'a göre otomatik sıralanacak.</p>
      </div>
    `;
    if (window.lucide) window.lucide.createIcons();
    return;
  }

  let html = "";
  if (active.length > 0) {
    html += `<div class="space-y-3">${active.map((t) => renderTaskCard(t)).join("")}</div>`;
  }

  if (done.length > 0) {
    html += `
      <div class="pt-6">
        <div class="flex items-center gap-3 mb-3">
          <span class="text-xs font-mono-tech uppercase tracking-wider text-zinc-500">Tamamlananlar (${done.length})</span>
          <div class="h-px flex-1 bg-[#1E222C]"></div>
        </div>
        <div class="space-y-3">${done.map((t) => renderTaskCard(t)).join("")}</div>
      </div>
    `;
  }

  taskListEl.innerHTML = html;
  if (window.lucide) window.lucide.createIcons();
}

async function handleQuickAdd() {
  const title = quickTitleInput.value.trim();
  if (!title) {
    showToast("Lütfen bir görev başlığı yazın.");
    quickTitleInput.focus();
    return;
  }

  const payload = {
    title,
    scope: activeTab === "calendar" ? "daily" : activeTab,
    priority: quickPrioritySelect.value || "medium",
    deadline: quickDeadlineInput.value ? new Date(quickDeadlineInput.value).toISOString() : null,
    notes: quickNotesInput.value.trim(),
  };

  try {
    const created = await createTask(payload);
    tasks.unshift(created);
    quickTitleInput.value = "";
    quickNotesInput.value = "";
    quickDeadlineInput.value = "";
    quickOptionsRow.classList.add("hidden");
    render();
    showToast("Görev eklendi.");
  } catch (err) {
    console.error(err);
    showToast("Görev eklenirken hata oluştu.");
  }
}

// Sync Modal Controls
function openSyncModal() {
  currentSyncCodeEl.textContent = getWorkspaceId();
  syncCodeInput.value = "";
  syncModal.classList.remove("hidden");
  syncModal.classList.add("flex");
  if (window.lucide) window.lucide.createIcons();
}

function closeSyncModal() {
  syncModal.classList.add("hidden");
  syncModal.classList.remove("flex");
}

async function loadData() {
  try {
    tasks = await fetchTasks();
    render();
  } catch (err) {
    console.error(err);
    showToast("Veriler yüklenemedi.");
  }
}

// --- EVENT LISTENERS ---

// Sekmeler
const scopeTabsEl = document.getElementById("scope-tabs");
if (scopeTabsEl) {
  scopeTabsEl.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-tab]");
    if (!btn) return;
    activeTab = btn.dataset.tab;
    render();
  });
}

// Quick Add Events
if (quickSubmitBtn) {
  quickSubmitBtn.addEventListener("click", (e) => {
    e.preventDefault();
    handleQuickAdd();
  });
}

if (quickTitleInput) {
  quickTitleInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      handleQuickAdd();
    }
  });
}

if (toggleOptionsBtn) {
  toggleOptionsBtn.addEventListener("click", (e) => {
    e.preventDefault();
    quickOptionsRow.classList.toggle("hidden");
  });
}

// Sync Modal Events
const openSyncBtn = document.getElementById("open-sync-btn");
if (openSyncBtn) {
  openSyncBtn.addEventListener("click", (e) => {
    e.preventDefault();
    openSyncModal();
  });
}

const closeSyncBtn = document.getElementById("close-sync-modal");
if (closeSyncBtn) {
  closeSyncBtn.addEventListener("click", (e) => {
    e.preventDefault();
    closeSyncModal();
  });
}

if (syncModal) {
  syncModal.addEventListener("click", (e) => {
    if (e.target === syncModal) closeSyncModal();
  });
}

const copySyncBtn = document.getElementById("copy-sync-btn");
if (copySyncBtn) {
  copySyncBtn.addEventListener("click", async (e) => {
    e.preventDefault();
    const success = await copyToClipboard(getWorkspaceId());
    if (success) {
      showToast("Eşleştirme kodu kopyalandı!");
    } else {
      showToast("Kod kopyalanamadı, lütfen elle seçin.");
    }
  });
}

const syncForm = document.getElementById("sync-form");
if (syncForm) {
  syncForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const newCode = setWorkspaceId(syncCodeInput.value);
      closeSyncModal();
      showToast(`Bağlandı: ${newCode}`);
      await loadData();
    } catch (err) {
      showToast(err.message || "Geçersiz kod.");
    }
  });
}

// Takvim ve Arşiv Dinamik Etkileşimleri (Delegasyon)
if (taskListEl) {
  taskListEl.addEventListener("click", async (e) => {
    // Takvim Önceki Ay
    if (e.target.closest("#cal-prev-btn")) {
      e.preventDefault();
      calendarCursor.setMonth(calendarCursor.getMonth() - 1);
      render();
      return;
    }

    // Takvim Sonraki Ay
    if (e.target.closest("#cal-next-btn")) {
      e.preventDefault();
      calendarCursor.setMonth(calendarCursor.getMonth() + 1);
      render();
      return;
    }

    // Takvim Bugün Butonu
    if (e.target.closest("#cal-today-btn")) {
      e.preventDefault();
      calendarCursor = new Date();
      selectedDateKey = getLocalDateKey(new Date());
      render();
      return;
    }

    // Takvimde Bir Güne Tıklanması
    const dayCell = e.target.closest("[data-date-key]");
    if (dayCell) {
      e.preventDefault();
      selectedDateKey = dayCell.dataset.dateKey;
      render();
      return;
    }

    // Arşiv Filtresi Butonları (Tümü, Tamamlananlar, Aktifler)
    const filterBtn = e.target.closest("[data-archive-filter]");
    if (filterBtn) {
      e.preventDefault();
      archiveFilterMode = filterBtn.dataset.archiveFilter;
      render();
      return;
    }

    // Silme Butonu
    const deleteBtn = e.target.closest('[data-action="delete"]');
    if (deleteBtn) {
      e.preventDefault();
      const id = deleteBtn.dataset.id;
      try {
        await deleteTask(id);
        tasks = tasks.filter((t) => t.id !== id);
        render();
        showToast("Görev silindi.");
      } catch (err) {
        console.error(err);
        showToast("Görev silinemedi.");
      }
      return;
    }
  });

  // Checkbox Tamamlama
  taskListEl.addEventListener("change", async (e) => {
    if (e.target.matches('input[data-action="toggle"]')) {
      const id = e.target.dataset.id;
      const isChecked = e.target.checked;
      const updates = {
        completed: isChecked,
        completed_at: isChecked ? new Date().toISOString() : null,
      };
      try {
        const updated = await updateTask(id, updates);
        tasks = tasks.map((t) => (t.id === id ? updated : t));
        render();
        if (isChecked) showToast("Görev tamamlandı.");
      } catch (err) {
        console.error(err);
        showToast("Durum güncellenemedi.");
      }
    }
  });

  // Arşiv Arama Çubuğu
  taskListEl.addEventListener("input", (e) => {
    if (e.target.id === "archive-search-input") {
      archiveSearchQuery = e.target.value;
      // Cursor kaybolmaması için sadece arşiv listesini güncelle
      const container = e.target.closest(".shadow-xl");
      if (container) {
        render();
        const searchInput = document.getElementById("archive-search-input");
        if (searchInput) {
          searchInput.focus();
          searchInput.setSelectionRange(searchInput.value.length, searchInput.value.length);
        }
      }
    }
  });
}

// Tarih Bilgisi
if (todayDateEl) {
  todayDateEl.textContent = new Date().toLocaleDateString("tr-TR", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
}

// Başlat
document.addEventListener("DOMContentLoaded", () => {
  loadData();
});
if (document.readyState === "complete" || document.readyState === "interactive") {
  loadData();
}
