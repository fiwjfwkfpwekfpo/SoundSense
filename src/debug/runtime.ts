import { loadDebugTranslations } from '../ui/i18n';

export async function loadDebugTools() {
  const [diagnostics, screen, hud, panel, profiler, trace, frameSample, connectivity] = await Promise.all([
    import('./diagnostics'),
    import('./Diagnostics.svelte'),
    import('./TraceHud.svelte'),
    import('./DebugPanel.svelte'),
    import('./profiler.svelte'),
    import('./trace.svelte'),
    import('./frame-sample'),
    import('./connectivity'),
    loadDebugTranslations(),
  ]);
  return {
    createDiagnostics: diagnostics.createDiagnostics,
    createConnectivity: connectivity.createConnectivity,
    Diagnostics: screen.default,
    TraceHud: hud.default,
    DebugPanel: panel.default,
    Profiler: profiler.Profiler,
    Trace: trace.Trace,
    sampleTransition: frameSample.sampleTransition,
  };
}

export type DebugTools = Awaited<ReturnType<typeof loadDebugTools>>;
