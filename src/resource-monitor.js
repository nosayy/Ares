let aiState = { ready: false, loading: false, generating: false };
let gpuInfo = null;
let gpuAvailable = false;

function formatMegabytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "Nedostupné";
  return `${(bytes / (1024 * 1024)).toFixed(0)} MB`;
}

function setText(id, value) {
  const node = document.getElementById(id);
  if (node) node.textContent = value;
}

function renderResourceSnapshot() {
  const memory = performance.memory;
  const used = memory?.usedJSHeapSize;
  const total = memory?.totalJSHeapSize;
  const heapValue = Number.isFinite(used) ? formatMegabytes(used) : "Nedostupné";
  const deviceMemory = Number(navigator.deviceMemory);
  const cores = Number(navigator.hardwareConcurrency);

  setText("resource-ram", heapValue);
  setText("resource-ram-detail", Number.isFinite(total)
    ? `z ${formatMegabytes(total)} alokovaného JS heapu`
    : "prehliadač neposkytuje presný údaj");
  setText("resource-monitor-short", Number.isFinite(used) ? `RAM ${formatMegabytes(used)}` : "RAM —");
  setText("resource-device-ram", Number.isFinite(deviceMemory) && deviceMemory > 0
    ? `≈ ${deviceMemory} GB`
    : "Nedostupné");
  setText("resource-cpu", "Nedostupné");
  setText("resource-cpu-detail", Number.isFinite(cores) && cores > 0
    ? `${cores} logických vlákien · bez % záťaže`
    : "prehliadač neposkytuje údaje");

  const gpuName = gpuInfo || (gpuAvailable ? "WebGPU dostupné" : "Nedostupné");
  setText("resource-gpu", gpuName);
  setText("resource-gpu-detail", aiState.ready || aiState.generating
    ? "AI používa WebGPU · % záťaže skryté"
    : aiState.loading
      ? "AI pripravuje WebGPU · % záťaže skryté"
      : gpuAvailable
        ? "GPU nájdené · % záťaže skryté"
        : "WebGPU nie je dostupné");

  const activity = aiState.generating
    ? "AI generuje odpoveď"
    : aiState.loading
      ? "AI načítava model"
      : aiState.ready
        ? "AI pripravená"
        : "AI neaktívna";
  setText("resource-ai-state", activity);
  const dot = document.querySelector(".resource-monitor-toggle");
  if (dot) dot.classList.toggle("is-active", aiState.ready || aiState.loading || aiState.generating);
}

async function inspectGPU() {
  if (!navigator.gpu?.requestAdapter) {
    gpuAvailable = false;
    renderResourceSnapshot();
    return;
  }
  try {
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
    gpuAvailable = Boolean(adapter);
    if (adapter) {
      const info = adapter.info || (typeof adapter.requestAdapterInfo === "function" ? await adapter.requestAdapterInfo() : null);
      gpuInfo = [info?.description, info?.device, info?.architecture]
        .filter((value) => typeof value === "string" && value.trim())
        .join(" · ") || null;
    }
  } catch {
    gpuAvailable = false;
    gpuInfo = null;
  }
  renderResourceSnapshot();
}

export function updateResourceAIState(nextState) {
  aiState = { ...aiState, ...nextState };
  renderResourceSnapshot();
}

export function initResourceMonitor() {
  const root = document.getElementById("resource-monitor");
  const toggle = document.getElementById("resource-monitor-toggle");
  const panel = document.getElementById("resource-monitor-panel");
  if (!root || !toggle || !panel) return;

  const setOpen = (open) => {
    panel.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
  };
  toggle.addEventListener("click", () => setOpen(panel.hidden));
  document.addEventListener("click", (event) => {
    if (!root.contains(event.target)) setOpen(false);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") setOpen(false);
  });

  renderResourceSnapshot();
  inspectGPU();
  window.setInterval(renderResourceSnapshot, 2500);
}
