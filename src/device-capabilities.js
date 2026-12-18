const checks = [
  { id: "webgpu", label: "WebGPU", detail: "GPU výpočty v prehliadači; dostupnosť ešte nezaručuje výkon modelu." },
  { id: "webgl2", label: "WebGL 2", detail: "Grafická akcelerácia pre vizualizácie a herné nástroje." },
  { id: "wasm", label: "WebAssembly", detail: "Spúšťanie natívne skompilovaného výpočtového kódu v prehliadači." },
  { id: "workers", label: "Web Workers", detail: "Možnosť presunúť výpočty mimo hlavného UI vlákna." },
  { id: "indexeddb", label: "IndexedDB", detail: "Lokálna databáza pre projekty, poznámky a neskoršie úlohy." },
  { id: "serviceworker", label: "Service Worker", detail: "Základ offline fungovania aplikácie." },
  { id: "storage", label: "Persistent storage", detail: "Možnosť požiadať prehliadač o ochranu lokálnych dát pred automatickým vymazaním." }
];

export async function inspectDeviceCapabilities() {
  const results = [];
  for (const check of checks) {
    let available = false;
    let note = "Nedostupné";
    try {
      switch (check.id) {
        case "webgpu": {
          if (navigator.gpu?.requestAdapter) {
            const adapter = await navigator.gpu.requestAdapter();
            available = Boolean(adapter);
            note = available ? "GPU adaptér nájdený; výkon a kompatibilitu modelu treba zmerať." : "Prehliadač nevrátil GPU adaptér.";
          }
          break;
        }
        case "webgl2": {
          const canvas = document.createElement("canvas");
          const gl = canvas.getContext("webgl2");
          available = Boolean(gl);
          note = available ? "WebGL 2 je dostupné." : "WebGL 2 nie je dostupné.";
          gl?.getExtension("WEBGL_lose_context")?.loseContext();
          break;
        }
        case "wasm": available = typeof WebAssembly === "object"; note = available ? "WebAssembly je dostupné." : "WebAssembly nie je dostupné."; break;
        case "workers": available = typeof Worker === "function"; note = available ? "Web Workers sú dostupné." : "Web Workers nie sú dostupné."; break;
        case "indexeddb": available = "indexedDB" in globalThis; note = available ? "Lokálna databáza je dostupná." : "IndexedDB nie je dostupné."; break;
        case "serviceworker": available = "serviceWorker" in navigator; note = available ? "Service Worker API je dostupné; vyžaduje HTTPS." : "Service Worker API nie je dostupné."; break;
        case "storage": {
          available = Boolean(navigator.storage?.persist);
          note = available ? "Prehliadač podporuje žiadosť o trvalejšie úložisko." : "Persistent Storage API nie je dostupné.";
          break;
        }
      }
    } catch (error) {
      note = `Kontrola zlyhala: ${error.message}`;
    }
    results.push({ ...check, available, note });
  }
  let estimate = null;
  try {
    estimate = await navigator.storage?.estimate?.();
  } catch { /* Storage estimates are optional. */ }
  let persistent = null;
  try {
    persistent = await navigator.storage?.persisted?.();
  } catch { /* Persistence status is optional. */ }
  return {
    results,
    device: {
      platform: navigator.userAgentData?.platform || navigator.platform || "Neznáme",
      memoryHint: navigator.deviceMemory ? `${navigator.deviceMemory} GB (orientačný údaj prehliadača)` : "Prehliadač údaj neposkytuje",
      coresHint: navigator.hardwareConcurrency ? String(navigator.hardwareConcurrency) : "Neznáme",
      online: navigator.onLine,
      storageUsage: estimate?.usage,
      storageQuota: estimate?.quota,
      persistent
    }
  };
}