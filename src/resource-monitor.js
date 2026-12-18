let aiState = { ready: false, loading: false, generating: false };
let gpuInfo = null;
let gpuAvailable = false;
let pageMemoryBytes = null;
let pageMemorySource = null;
let memorySampleInFlight = false;

function formatMegabytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "Nedostupné";
  return `${(bytes / (1024 * 1024)).toFixed(0)} MB`;
}

function setText(id, value) {
  const node = document.getElementById(id);
  if (node) node.textContent = value;
}

function renderResourceSnapshot() {
  const heap = performance.memory;
  const usedHeap = heap?.usedJSHeapSize;
  const totalHeap = heap?.totalJSHeapSize;
  const deviceMemory = Number(navigator.deviceMemory);
  const cores = Number(navigator.hardwareConcurrency);
  const measuredBytes = Number.isFinite(pageMemoryBytes) ? pageMemoryBytes : usedHeap;
  const ramValue = formatMegabytes(measuredBytes);

  setText("resource-ram", ramValue);
  setText("resource-ram-detail", Number.isFinite(pageMemoryBytes)
    ? "odhad celej stránky · API prehliadača"
    : Number.isFinite(usedHeap)
      ? `${formatMegabytes(totalHeap)} alokovaný JS heap · bez AI/GPU pamäte`
      : "prehliadač neposkytuje údaj o pamäti");
  setText("resource-monitor-short", Number.isFinite(measuredBytes) ? `RAM ${ramValue}` : "RAM —");
  setText("resource-device-ram", Number.isFinite(deviceMemory) && deviceMemory > 0
    ? `≈ ${deviceMemory} GB`
    : "Nedostupné");
  setText("resource-cpu", "—");
  setText("resource-cpu-detail", Number.isFinite(cores) && cores > 0
    ? `${cores} logických vlákien · % vyťaženia skryté`
    : "prehliadač neposkytuje údaje");

  setText("resource-gpu", gpuInfo || (gpuAvailable ? "WebGPU dostupné" : "Nedostupné"));
  setText("resource-gpu-detail", aiState.generating
    ? "AI počíta cez WebGPU · % vyťaženia skryté"
    : aiState.loading
      ? "AI pripravuje WebGPU · % vyťaženia skryté"
      : gpuAvailable
        ? "GPU dostupné · % vyťaženia skryté"
        : "WebGPU nie je dostupné");

  const activity = aiState.generating
    ? "AI generuje odpoveď"
    : aiState.loading
      ? "AI načítava model"
      : aiState.ready
        ? "AI pripravená"
        : "AI neaktívna";
  setText("resource-ai-state", activity);
  const toggle = document.querySelector(".resource-monitor-toggle");
  if (toggle) toggle.classList.toggle("is-active", aiState.ready || aiState.loading || aiState.generating);
}

async function samplePageMemory() {
  if (memorySampleInFlight || document.hidden) return;
  if (typeof performance.measureUserAgentSpecificMemory !== "function" || !globalThis.crossOriginIsolated) return;
  memorySampleInFlight = true;
  try {
    const result = await performance.measureUserAgentSpecificMemory();
    if (Number.isFinite(result?.bytes)) {
      pageMemoryBytes = result.bytes;
      pageMemorySource = "page";
    }
  } catch {
    // This optional browser API can be blocked by browser privacy or isolation policy.
  } finally {
    memorySampleInFlight = false;
    renderResourceSnapshot();
  }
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
    if (open) samplePageMemory();
  };
  toggle.addEventListener("click", () => setOpen(panel.hidden));
  document.addEventListener("click", (event) => {
    if (!root.contains(event.target)) setOpen(false);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") setOpen(false);
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      renderResourceSnapshot();
      samplePageMemory();
    }
  });

  renderResourceSnapshot();
  inspectGPU();
  window.setInterval(() => {
    if (!document.hidden) renderResourceSnapshot();
  }, 3000);
  window.setInterval(samplePageMemory, 15000);
}
