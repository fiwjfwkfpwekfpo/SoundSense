import { loadDebugTranslations } from '../ui/i18n';

export async function loadDebugTools() {
  const [diagnostics, screen, hud, panel, profiler, trace, frameSample] = await Promise.all([
    import('./diagnostics'),
    import('./Diagnostics.svelte'),
    import('./TraceHud.svelte'),
    import('./DebugPanel.svelte'),
    import('./profiler.svelte'),
    import('./trace.svelte'),
    import('./frame-sample'),
    loadDebugTranslations(),
  ]);
  return {
    createDiagnostics: diagnostics.createDiagnostics,
    Diagnostics: screen.default,
    TraceHud: hud.default,
    DebugPanel: panel.default,
    Profiler: profiler.Profiler,
    Trace: trace.Trace,
    sampleTransition: frameSample.sampleTransition,
  };
}

export type DebugTools = Awaited<ReturnType<typeof loadDebugTools>>;
